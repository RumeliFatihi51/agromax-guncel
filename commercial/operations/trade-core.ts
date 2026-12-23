import {createCipheriv,createDecipheriv,createHash,randomBytes} from "node:crypto";
import {Secret,TOTP} from "otpauth";
import {z} from "zod";
import type {SqlClient} from "../db/store";
import {DomainError} from "../core/errors";
import {fingerprint} from "../terra-brain/kernel";
import {checkKinds,staff} from "./trade-policy";

export const issue=(message:string,status=422)=>new DomainError("TRADE",message,status);
export const missing=()=>issue("Ticaret kaydı bulunamadı veya erişim kapalı.",404);
export const send=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
export const otp=z.string().regex(/^\d{6}$/);
export type Staff=typeof staff[number];

export async function readTrade(tx:SqlClient,org:string){
  const [row]=(await tx.query("select data from trade.profiles where org_id=$1",[org])).rows;
  const profile=(row?.data??null) as {name:string;sectors:string[];threshold:number;verified:boolean;verifiedUntil?:string}|null;
  return profile?{...profile,verified:profile.verified&&Date.parse(profile.verifiedUntil??"")>Date.now()}:null;
}
export async function reader(tx:SqlClient,enabled=true){
  await tx.query("select set_config('agromax.trade_reader',$1,true)",[enabled?"yes":"no"]);
}
export async function lockOrg(tx:SqlClient,org:string){
  await tx.query("select id from organizations where id=$1 for no key update",[org]);
}
export async function audit(tx:SqlClient,org:string,actor:string,type:string,summary:Record<string,unknown>={}){
  await lockOrg(tx,org);
  const [last]=(await tx.query("select seq,digest from trade.audit where org_id=$1 order by seq desc limit 1",[org])).rows;
  const seq=Number(last?.seq??0)+1,prior=String(last?.digest??"0".repeat(64));
  const payload={actor,type,summary,at:new Date().toISOString()};
  const digest=fingerprint({org,seq,prior,payload});
  await tx.query("insert into trade.audit(org_id,seq,prior,digest,payload) values($1,$2,$3,$4,$5::jsonb)",[org,seq,prior,digest,JSON.stringify(payload)]);
}
export async function auditView(tx:SqlClient,org:string){
  const rows=(await tx.query("select seq,prior,digest,payload from trade.audit where org_id=$1 order by seq desc limit 100",[org])).rows.reverse();
  const valid=rows.every((row,i)=>fingerprint({org,seq:row.seq,prior:row.prior,payload:row.payload})===row.digest&&
    (!i||rows[i-1]?.digest===row.prior));
  return {valid,window:rows.reverse()};
}
export async function roles(tx:SqlClient,org:string,actor:string){
  return (await tx.query("select roles from trade.roles where org_id=$1 and actor=$2",[org,actor])).rows[0]?.roles as Staff[]|undefined??[];
}
export async function blocked(tx:SqlClient,a:string,b:string){
  return (await tx.query(`select 1 from trade.blocks where (org_id=$1 and peer=$2) or (org_id=$2 and peer=$1)
    union all select 1 from trade.admissions where org_id in ($1,$2) and state='rejected' and (assessment->>'restrictedUntil')::timestamptz>now()
    union all select 1 from trade.blacklist where org_id in ($1,$2) limit 1`,[a,b])).rows.length>0;
}
export async function userBlocked(tx:SqlClient,org:string,actor:string,peerOrg:string,peerActor?:string){
  return (await tx.query(`select 1 from trade.user_blocks
    where (org_id=$1 and actor=$2 and peer_org=$3 and ($4::text is null or peer_actor=$4))
       or (peer_org=$1 and peer_actor=$2 and org_id=$3 and ($4::text is null or actor=$4)) limit 1`,
  [org,actor,peerOrg,peerActor??null])).rows.length>0;
}
export const isReviewer=(actor:string)=>String(process.env.AGROMAX_TRADE_REVIEWERS??"").split(",").map(x=>x.trim()).includes(actor);

function key(secret:string){return createHash("sha256").update("agromax-trade-totp-v1\0").update(secret).digest();}
function seal(value:string,secret:string,scope:string){
  const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key(secret),iv);
  cipher.setAAD(Buffer.from(scope));
  const data=Buffer.concat([cipher.update(value,"utf8"),cipher.final()]);
  return [iv,cipher.getAuthTag(),data].map(x=>x.toString("base64url")).join(".");
}
function unseal(value:string,secret:string,scope:string){
  const [iv,tag,data]=value.split(".").map(x=>Buffer.from(x,"base64url"));
  const cipher=createDecipheriv("aes-256-gcm",key(secret),iv!);
  cipher.setAAD(Buffer.from(scope));
  cipher.setAuthTag(tag!);
  return Buffer.concat([cipher.update(data!),cipher.final()]).toString("utf8");
}
const generator=(secret:Secret,label:string)=>new TOTP({issuer:"AgroMax Trade",label,secret,algorithm:"SHA1",digits:6,period:30});
export async function enrollFactor(tx:SqlClient,org:string,actor:string,email:string,secret:string){
  const current=(await tx.query("select enabled,created_at from trade.factors where org_id=$1 and actor=$2",[org,actor])).rows[0];
  if(current?.enabled)throw issue("Etkin doğrulayıcı için işletme destek süreci gerekli.",409);
  if(current&&Date.now()-new Date(String(current.created_at)).getTime()<60_000)throw issue("Yeni kurulum için bir dakika bekle.",429);
  const token=new Secret({size:20});
  await tx.query(`insert into trade.factors(org_id,actor,sealed) values($1,$2,$3) on conflict(org_id,actor)
    do update set sealed=$3,last_step=-1,created_at=clock_timestamp()`,[org,actor,seal(token.base32,secret,org+"/"+actor)]);
  await audit(tx,org,actor,"factor_enrollment");
  return {key:token.base32,uri:generator(token,email).toString()};
}
// Return false so a failed attempt commits its throttle counter.
export async function checkFactor(tx:SqlClient,org:string,actor:string,secret:string,code:string,enable=false,now=Date.now()){
  const [row]=(await tx.query("select * from trade.factors where org_id=$1 and actor=$2 for update",[org,actor])).rows;
  if(!row||enable&&row.enabled||!enable&&!row.enabled)return false;
  if(!row.enabled&&now-new Date(String(row.created_at)).getTime()>10*60_000)return false;
  const recent=now-new Date(String(row.attempt_window)).getTime()<10*60_000;
  if(recent&&Number(row.failures)>=5)return false;
  const token=generator(Secret.fromBase32(unseal(String(row.sealed),secret,org+"/"+actor)),actor);
  const delta=token.validate({token:code,timestamp:now,window:1});
  const step=Math.floor(now/30000)+(delta??0);
  if(delta===null||step<=Number(row.last_step)){
    await tx.query("update trade.factors set failures=$3,attempt_window=$4 where org_id=$1 and actor=$2",
      [org,actor,recent?Number(row.failures)+1:1,recent?row.attempt_window:new Date(now)]);
    return false;
  }
  await tx.query("update trade.factors set enabled=true,last_step=$3,failures=0,attempt_window=$4 where org_id=$1 and actor=$2",
    [org,actor,step,new Date(now)]);
  if(enable)await audit(tx,org,actor,"factor_verified");
  return true;
}

const checkResult=z.object({
  state:z.enum(["pending","verified","rejected"]), provider:z.string().min(2).max(60),
  receipt:z.string().regex(/^[A-Za-z0-9._:-]{3,120}$/).optional(), challenge:z.string().regex(/^[A-Za-z0-9._:-]{8,160}$/).optional(),
}).strict();
export type BrokerAction={action:"start";kind:Exclude<typeof checkKinds[number],"email">;subject:string;value:string}|
  {action:"confirm";kind:"phone"|"tax"|"mersis"|"cks";subject:string;challenge:string;code?:string};
export type VerificationAdapter=(request:BrokerAction)=>Promise<z.infer<typeof checkResult>>;
export function configuredAdapter():VerificationAdapter|null{
  const raw=process.env.AGROMAX_TRADE_VERIFY_URL,bearer=process.env.AGROMAX_TRADE_VERIFY_TOKEN;
  if(!raw||!bearer)return null;
  const url=new URL(raw);
  if(url.protocol!=="https:"||url.username||url.password||url.hash||url.search)throw issue("Kurumsal doğrulama bağlayıcısı yapılandırması geçersiz.",503);
  return async input=>{
    const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+bearer},
      body:JSON.stringify({schema:"agromax-kyb-v1",...input}),redirect:"error",signal:AbortSignal.timeout(6000)});
    if(!res.ok)throw issue("Doğrulama sağlayıcısı yanıt vermedi.",503);
    const out=checkResult.parse(await res.json());
    if(out.state==="verified"&&!out.receipt)throw issue("Sağlayıcı doğrulama fişi gerekli.",502);
    if(input.kind==="phone"&&input.action==="start"&&(out.state!=="pending"||!out.challenge))
      throw issue("Telefon için tek kullanımlık doğrulama isteği gerekli.",502);
    return out;
  };
}
export async function refreshVerified(tx:SqlClient,org:string){
  const rows=(await tx.query("select kind,expires from trade.checks where org_id=$1 and state='verified' and (expires is null or expires>clock_timestamp())",[org])).rows;
  const checks=new Map(rows.map(row=>[row.kind,row.expires?new Date(String(row.expires)).getTime():0]));
  const expires=Math.min(checks.get("email")??0,checks.get("phone")??0,
    Math.max(checks.get("tax")??0,checks.get("mersis")??0,checks.get("cks")??0));
  await tx.query("update trade.profiles set data=data||$2::jsonb where org_id=$1",
    [org,JSON.stringify({verified:expires>Date.now(),verifiedUntil:expires?new Date(expires).toISOString():null})]);
}
