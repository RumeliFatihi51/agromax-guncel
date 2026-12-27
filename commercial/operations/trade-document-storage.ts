import {createHash} from "node:crypto";
import {privateObjects,supabaseObjectConfig} from "../files/private-store";
import {issue} from "./trade-core";

type DocumentBackend="local"|"remote";
export function documentStorageStatus(){
  const requested=process.env.AGROMAX_TRADE_DOCUMENT_STORAGE??(process.env.VERCEL?"remote":"local");
  const configured=requested==="local" || requested==="remote" && !!supabaseObjectConfig();
  return {requested,configured,backend:configured?requested:null};
}
export async function storeDocument(org:string,digest:string,bytes:Buffer,media:string){
  const storage=documentStorageStatus();
  if(!storage.configured)throw issue("Özel belge deposu yapılandırılmamış.",503);
  const backend=storage.backend as DocumentBackend;
  const key="trade-documents/"+org+"/"+digest;
  await privateObjects({remote:backend==="remote"}).put(key,bytes,media);
  return {key,backend};
}
export async function documentBytes(row:Record<string,unknown>){
  let bytes:Buffer;
  if(row.object_key){
    const expected="trade-documents/"+row.org_id+"/"+row.digest;
    if(row.object_key!==expected||!["local","remote"].includes(String(row.object_backend)))throw issue("Belge yolu doğrulanamadı.",409);
    try{
      if(row.object_backend==="remote"&&!supabaseObjectConfig())throw Error("remote storage unavailable");
      bytes=Buffer.from(await privateObjects({remote:row.object_backend==="remote"}).get(expected));
    }catch{throw issue("Belge deposuna erişilemiyor.",503);}
  }else bytes=Buffer.from(String(row.encoded??""),"base64");
  if(!bytes.length||bytes.length>300000||createHash("sha256").update(bytes).digest("hex")!==row.digest)
    throw issue("Belge özeti doğrulanamadı.",409);
  return bytes;
}
