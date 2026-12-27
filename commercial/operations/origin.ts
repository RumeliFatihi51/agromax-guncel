import {documentBytes} from "./trade-document-storage";
import {DomainError} from "../core/errors";
import {createHash} from "node:crypto";
import {verifyDealChain} from "./trade-deal-evidence";
import {relief,reliefSvg,waitingWindow} from "./origin-relief";
import type {PhysicsManifest} from "../terrain/physics-model";
import {z} from "zod";
import QR from "qrcode";
import PDFDocument from "pdfkit";
import {resolveFont} from "./roi-mrv/exports";
import type {SqlClient,Store} from "../db/store";
import type {WorkspaceRequest} from "../core/api";
import {uid} from "../organizations/service";
import {scoped} from "../terra-brain/service";
import {fingerprint} from "../terra-brain/kernel";
import {marketScope} from "./trade-market-engine";
import {dealScope} from "./trade-benchmarks";
import {catalog} from "./trade-catalog";
import {audit,missing,issue,send,reader} from "./trade-core";
import {visiblePassport} from "./trade-passport";
import {computeReport,type Manifest} from "./roi-mrv/model";
import type {DealState} from "./trade-settlement-model";

const key=z.string().regex(/^[a-f0-9]{32}$/);
const batch=z.object({deal:key,ticket:key,passport:key,harvest:z.iso.date(),variety:z.string().trim().min(1).max(64).regex(/^[\p{L}\p{N} .()-]+$/u)}).strict();
type Batch=z.infer<typeof batch>;
type RecordRow=Batch&{id:string;org_id:string;digest:string;state:string};
const columns="id,org_id,deal,ticket,passport,harvest::text as harvest,variety,digest,state";
const product=(id:string)=>catalog.find(c=>c.id===id)?.name??id;
const badges:Record<string,string>={water_balance:"Su dengesi",controlled_application:"Kontrollü uygulama",satellite_field:"Uydu ve saha",mrv_report:"MRV raporu"};

async function collect(tx:SqlClient,org:string,b:Batch,id:string){
 const [c]=(await tx.query(`select c.data,c.digest,s.data as settlement,l.data as lot from trade.market_contracts c
 join trade.settlements s on s.id=c.id join trade.market_lots l on c.lot=l.id
 where c.org_id=$1 and c.id=$2`,[org,b.deal])).rows;
 if(!c)throw missing();
 const d=c.data as {unit:string;product:string;passport?:string;source?:{field?:string;geometry?:string}};
 const s=c.settlement as DealState,t=s.tickets.find(v=>v.id===b.ticket&&v.accepted);
 if(s.frozen)throw issue("Uyuşmazlık sonuçlanana kadar yayın durduruldu.",409);
 if(!t||!["kg","ton"].includes(d.unit)||t.quantity!==t.gross-t.tare||t.quantity<=0||b.harvest>t.day)throw missing();
 const history=(await tx.query("select * from trade.settlement_events where deal=$1 order by serial",[b.deal])).rows;
 const receive=history.find(r=>r.id===t.id),acceptance=history.find(r=>(r.data as {command:{ticket?:string;action:string}}).command.action==="accept"&&(r.data as {command:{ticket:string}}).command.ticket===t.id);
 if(!receive||!acceptance||!verifyDealChain(b.deal,history))throw missing();
 const docs=(await tx.query("select id,encoded,digest,org_id,object_key,object_backend from trade.trade_documents where deal=$1 and org_id=$2 and id=any($3::text[]) order by id",[b.deal,org,t.documents])).rows;
 if(docs.length!==t.documents.length)throw missing();
 for(const doc of docs)await documentBytes(doc);
 const {passport:p,payload}=await visiblePassport(tx,b.passport);
 if(p.org_id!==org||(d.passport&&d.passport!==p.id)||(d.source?.field&&d.source.field!==p.field_id)||(d.source?.geometry&&d.source.geometry!==p.geometry))throw missing();
 const args=[org,p.field_id,p.geometry,b.harvest];
 const apps=(await tx.query(`select id,version,plan,outcome from field_learning.application_plans where org_id=$1 and field_id=$2 and geometry=$3
 and state='completed' and outcome->>'day'<=$4 and plan->>'kind'='protection' order by id`,args)).rows;
 const [m]=(await tx.query(`select manifest,digest,result_digest from field_learning.roi_mrv_reports where org_id=$1 and field_id=$2 and geometry=$3
 and kind='mrv' and boundary_id='parcel' and manifest#>>'{period,from}' <= $4 and manifest#>>'{period,through}' >= $4 order by created_at desc,id desc limit 1`,args)).rows;
 const report=m?computeReport(m.manifest as Manifest):null;
 if(m&&(report?.digest!==m.digest||report?.resultDigest!==m.result_digest))throw missing();
 const r=report?.result.kind==="mrv"?report.result:null;
 const [terrain]=(await tx.query("select manifest,digest from field_learning.physics_twin_runs where org_id=$1 and field_id=$2 and geometry=$3 order by created_at desc,id desc limit 1",args.slice(0,3))).rows;
 if(terrain&&fingerprint(terrain.manifest)!==terrain.digest)throw missing();
 const info={relief:terrain&&p.tier>=2?relief((terrain.manifest as PhysicsManifest).surface):null,id,product:product(d.product),variety:b.variety,harvest:b.harvest,tons:t.quantity/(d.unit==="kg"?1000:1),region:p.region,
  water:p.tier<2||r?.water.appliedM3PerKg==null?null:r.water.appliedM3PerKg*1000,
  carbon:p.tier<2||!r||r.emissions.incomplete.length||r.emissions.intensityKgCo2eKg==null?null:r.emissions.intensityKgCo2eKg*1000,
  protection:waitingWindow(apps as unknown as Parameters<typeof waitingWindow>[0],b.harvest),
  badges:payload.badges.map(v=>badges[v.code]).filter(Boolean),score:payload.vegetationScore};
 const digest=fingerprint({schema:"origin-v1",info,org,deal:b.deal,contract:c.digest,data:c.data,lot:c.lot,ticket:t,receive:receive.digest,acceptance:acceptance.digest,documents:docs.map(doc=>doc.digest),surface:terrain?.digest??null,
   passport:p.id,revision:p.version,geometry:p.geometry,apps,mrv:m?.digest??null,proofs:payload.badges});
 return {info,digest};
}
// Seller-only verification uses the same evidence chain as the QR endpoint.
export async function originVerification(tx:SqlClient,org:string,filter:{lot?:string;deal?:string}){
 await tx.query("select set_config('agromax.deal_read','yes',true)");
 const rows=(await tx.query(`select o.* from trade.origins o join trade.market_contracts c on c.id=o.deal
 where o.org_id=$1 and c.org_id=$1 and ($2::text is null or c.lot=$2) and ($3::text is null or c.id=$3)
 order by o.created_at desc limit 20`,[org,filter.lot??null,filter.deal??null])).rows as unknown as RecordRow[];
 const states:{id:string;state:string}[]=[];
 for(const row of rows){
  if(row.state!=="active"){states.push({id:row.id,state:row.state});continue;}
  try{
   const result=await collect(tx,org,row,row.id);
   states.push({id:row.id,state:result.digest===row.digest?"verified":"unverified"});
  }catch(error){
   if(!(error instanceof DomainError))throw error;
   // Domain rejection or invalid record cannot produce a verified badge.
   states.push({id:row.id,state:"unverified"});
  }finally{
   await tx.query("select set_config('agromax.terra_org',$1,true)",[org]);
   await reader(tx);
  }
 }
 return states;
}
type Info=Awaited<ReturnType<typeof collect>>["info"];
const metric=(n:number|null)=>n==null?"Veri yok":n.toLocaleString("tr-TR",{maximumFractionDigits:3});
const lines=(i:Info)=>[i.product+" · "+i.variety,i.region+" · "+i.harvest+" · "+metric(i.tons)+" ton",
 "Su (m³/ton) · "+metric(i.water),"Karbon (kg CO₂e/ton) · "+metric(i.carbon),i.protection,i.badges.join(" · ")||"Ek rozet yok"];
const esc=(s:string)=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
export async function publicOrigin(request:Request,store:Store){
 const u=new URL(request.url);
 if(!u.pathname.startsWith("/api/v1/origin/")||request.method!=="GET")return;
 const [,id,hash]=/^\/api\/v1\/origin\/([a-f0-9]{32})\/([a-f0-9]{64})$/.exec(u.pathname)??[];
 function page(title:string,status:number,i?:Info){
   return new Response(`<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AgroMax · Menşe</title>
   <style>body{background:#f2f6f5;color:#123e42;font:16px/1.6 system-ui;padding:4vw}main{max-width:540px;margin:auto;background:white;padding:6%;border-radius:22px;overflow-wrap:anywhere}h1{font-size:23px;color:${i?"#137453":"#a52d14"}}p{border-bottom:1px solid #dde7e3;padding-bottom:10px}</style>
   <main><b>AgroMax　 /　 MENŞE</b><h1>${title}</h1>${i?lines(i).map(x=>"<p>"+esc(x)+"</p>").join("")+
   reliefSvg(i.relief)+
   "<p>Parti "+id+"</p>SHA-256<br>"+hash+"<p>Yalnızca kayıt bütünlüğünü doğrular. Fiziksel ürün veya kalıntı sertifikası değildir.</p>":""}</main></html>`,
   {status,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'","Referrer-Policy":"no-referrer"}});
 }
 const invalid=()=>page("Doğrulanamadı",404);
 if(!id||!hash)return invalid();
 return scoped(store,"public-origin",async tx=>{
  await tx.query("select set_config('agromax.origin_id',$1,true)",[id]);
  const [row]=(await tx.query("select "+columns+" from trade.origins where id=$1",[id])).rows as unknown as RecordRow[];
  if(!row||row.state==="private")return invalid();
  if(hash!==row.digest)return page("Özet Uyuşmuyor",409);
  if(row.state==="revoked")return page("İptal Edildi",410);
  await marketScope(tx);await dealScope(tx);
  await tx.query("select set_config('agromax.terra_org',$1,true)",[row.org_id]);
  const current=await collect(tx,row.org_id,row,id);
  return current.digest===hash?page("Kayıt Doğrulandı · Özet Eşleşti",200,current.info):page("Özet Uyuşmuyor",409);
 },true).catch(invalid);
}
export async function originPdf(info:Info,url:string,hash:string){
 const doc=new PDFDocument({size:"A5",margin:30,font:await resolveFont() as unknown as string});
 const chunks:Buffer[]=[];
 const result=new Promise<Buffer>((done,fail)=>{doc.on("data",v=>chunks.push(v));doc.on("end",()=>done(Buffer.concat(chunks)));doc.on("error",fail)});
 doc.fillColor("#12464b").fontSize(18).text("AgroMax  /  Menşe pasaportu");
 doc.fontSize(10).moveDown().text("Parti "+info.id);
 for(const line of lines(info))doc.moveDown(.4).text(line);
 doc.image(await QR.toBuffer(url,{width:720,margin:4}),110,250,{width:200});
 doc.fontSize(8).text("SHA-256  "+hash,30,464,{width:350}).moveDown().text("Güncel durum için kodu okutun. Kayıt özeti, resmi sertifika değildir.");
 doc.end();return result;
}
export async function origins(tx:SqlClient,w:WorkspaceRequest,id:string|undefined,org:string,actor:string){
 if(!id&&w.method==="GET"){
  const rows=(await tx.query("select "+columns+" from trade.origins where org_id=$1 order by created_at desc",[org])).rows;
  const fields=(await tx.query("select id,region from trade.passports where org_id=$1 and tier>0",[org])).rows;
  const deals=(await tx.query(`select c.id,c.data->>'product' product,c.data->>'passport' passport,l.data->>'harvest' harvest,s.data
    from trade.market_contracts c join trade.settlements s on s.id=c.id join trade.market_lots l on l.id=c.lot
    where c.org_id=$1 and c.data->>'unit' in ('kg','ton') order by c.created_at desc`,[org])).rows;
  return send({rows,fields,tickets:deals.flatMap(c=>(c.data as DealState).tickets.filter(t=>t.accepted).map(t=>({deal:c.id,ticket:t.id,disputed:Boolean((c.data as DealState).frozen),product:product(String(c.product)),day:t.day,passport:c.passport,harvest:c.harvest})))});
 }
 if(!id){
  const b=batch.parse(w.body),newId=uid();
  const {digest}=await collect(tx,org,b,newId);
  await reader(tx);
  const result=await tx.query(`insert into trade.origins(id,org_id,deal,ticket,passport,harvest,variety,digest) values($1,$2,$3,$4,$5,$6,$7,$8)
    on conflict(deal,ticket) do nothing returning id`,[newId,org,b.deal,b.ticket,b.passport,b.harvest,b.variety,digest]);
  if(!result.rows.length)throw issue("Bu teslimat için pasaport zaten var.",409);
  await audit(tx,org,actor,"origin_created",{id:newId,digest});
  return send({id:newId,digest},201);
 }
 const [row]=(await tx.query("select "+columns+" from trade.origins where org_id=$1 and id=$2",[org,id])).rows as unknown as RecordRow[];
 if(!row)throw missing();
 if(w.method==="POST"){
  const {state}=z.object({state:z.enum(["private","revoked","active"])}).strict().parse(w.body);
  if(row.state==="revoked")throw issue("İptal edilen parti tekrar açılamaz.",409);
  await tx.query("update trade.origins set state=$3 where org_id=$1 and id=$2",[org,id,state]);
  await audit(tx,org,actor,"origin_"+state,{id,digest:row.digest});
  return send({state});
 }
 if(row.state!=="active")throw missing();
 const {info,digest}=await collect(tx,org,row,id);
 if(digest!==row.digest)throw issue("Özet uyuşmuyor.",409);
 const url=new URL("/api/v1/origin/"+id+"/"+digest,process.env.AGROMAX_ORIGIN_PUBLIC_URL||w.options.baseURL||"http://127.0.0.1:5173").href;
 if(w.url.searchParams.get("format")==="pdf")return new Response(new Uint8Array(await originPdf(info,url,digest)),{headers:{"Content-Type":"application/pdf","Content-Disposition":"attachment; filename=AgroMax-"+id+".pdf","Cache-Control":"no-store"}});
 return send({info,url,digest,svg:await QR.toString(url,{type:"svg",margin:4})});
}
