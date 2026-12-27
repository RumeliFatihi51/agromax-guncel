import {storeDocument,documentBytes} from "./trade-document-storage";
import {queueOcr} from "./moderation-v2";
import {createHash} from "node:crypto";
import {z} from "zod";
import type {SqlClient} from "../db/store";
import {uid} from "../organizations/service";
import {fingerprint} from "../terra-brain/kernel";
import {imageFingerprint,tradeId} from "./trade-policy";
import {issue,missing} from "./trade-core";

const documentInput=z.object({kind:z.enum(["photo","laboratory","scale"]),media:z.enum(["image/jpeg","image/png","application/pdf"]),
  encoded:z.string().min(16).max(400000)}).strict();
export async function saveDealFile(tx:SqlClient,org:string,scope:{room?:string;deal?:string},body:unknown){
  const x=documentInput.parse(body);
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(x.encoded))throw issue("Belge kodlaması geçersiz.");
  const bytes=Buffer.from(x.encoded,"base64");
  if(bytes.toString("base64")!==x.encoded)throw issue("Belge kodlaması geçersiz.");
  if(x.media==="application/pdf"){
    if(x.kind==="photo"||bytes.subarray(0,5).toString()!=="%PDF-"||!bytes.subarray(-2048).includes(Buffer.from("%%EOF")))throw issue("Geçerli PDF fişi gerekli.");
  }else{
    if(x.media==="image/png"&&bytes[0]!==137||x.media==="image/jpeg"&&bytes[0]!==255)throw issue("Görsel biçimi eşleşmiyor.");
    try{imageFingerprint(x.encoded);}catch{throw issue("Geçerli ve en fazla 2 MP PNG/JPEG gerekli.");}
  }
  const id=uid(),digest=createHash("sha256").update(bytes).digest("hex");
  const result=(await tx.query("select count(*)::int as n from trade.trade_documents where org_id=$1 and (room=$2 or deal=$3)",
    [org,scope.room??null,scope.deal??null])).rows[0];
  if(Number(result?.n)>=40)throw issue("Dosya kotasına ulaşıldı.",429);
  const stored=await storeDocument(org,digest,bytes,x.media);
  await tx.query("insert into trade.trade_documents(id,org_id,room,deal,kind,media,digest,encoded,object_key,object_backend) values($1,$2,$3,$4,$5,$6,$7,'',$8,$9)",
    [id,org,scope.room??null,scope.deal??null,x.kind,x.media,digest,stored.key,stored.backend]);
  await queueOcr(tx,org,{document:id,digest,media:x.media,bytes:bytes.length});
  return {id,digest,kind:x.kind};
}
export async function ownFiles(tx:SqlClient,org:string,scope:{room?:string;deal?:string},ids:string[]){
  if(!ids.length)return [];
  const result=(await tx.query("select id,kind,media,digest from trade.trade_documents where org_id=$1 and (room=$2 or deal=$3) and id=any($4::text[]) order by id",
    [org,scope.room??null,scope.deal??null,ids])).rows;
  if(result.length!==ids.length)throw missing();
  return result;
}
export async function deliverFile(tx:SqlClient,file:string,scope:{room?:string;deal?:string}){
  const [r]=(await tx.query("select media,encoded,digest,org_id,object_key,object_backend from trade.trade_documents where id=$1 and (room=$2 or deal=$3)",
    [tradeId.parse(file),scope.room??null,scope.deal??null])).rows;
  if(!r)throw missing();
  const bytes=await documentBytes(r);
  const ext=r.media==="application/pdf"?"pdf":r.media==="image/png"?"png":"jpg";
  return new Response(Buffer.from(bytes),{headers:{"Content-Type":"application/octet-stream","Content-Disposition":'attachment; filename="agromax-'+file+"."+ext+'"',
    "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"sandbox"}});
}
export async function addChain(tx:SqlClient,kind:"message"|"event",link:string,org:string,actor:string,token:string,id:string,data:unknown){
  const [table,field]=kind==="message"?["deal_messages","room"]:["settlement_events","deal"];
  const [last]=(await tx.query("select serial,digest from trade."+table+" where "+field+"=$1 order by serial desc limit 1",[link])).rows;
  const serial=Number(last?.serial??0)+1,prior=String(last?.digest??"0".repeat(64));
  const digest=fingerprint({link,org,actor,token,id,serial,prior,data});
  await tx.query("insert into trade."+table+"(id,"+field+",org_id,actor,token,serial,prior,digest,data) values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)",
    [id,link,org,actor,token,serial,prior,digest,JSON.stringify(data)]);
  return {id,serial,digest};
}
export function verifyDealChain(link:string,rows:Record<string,unknown>[]){
  return rows.every((row,index)=>row.prior===(index?rows[index-1]!.digest:"0".repeat(64))&&row.serial===index+1&&
    row.digest===fingerprint({link,org:row.org_id,actor:row.actor,token:row.token,id:row.id,serial:row.serial,prior:row.prior,data:row.data}));
}
