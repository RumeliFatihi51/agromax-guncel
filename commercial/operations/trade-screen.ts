import {lockTradeResources} from "./trade-market-engine";
import {queueOcr,type RiskEvidence} from "./moderation-v2";
import {rate,state as modelState} from "./active-risk";
import {z} from "zod";
import type {SqlClient} from "../db/store";
import {uid} from "../organizations/service";
import {audit,blocked,issue,reader} from "./trade-core";
import {screenInput,communicationFlags,imageFingerprint,duplicateFlags,type ImagePrint} from "./trade-policy";

export async function screenTrade(tx:SqlClient,org:string,actor:string,verified:boolean,x:z.infer<typeof screenInput>,evidence:RiskEvidence[]=[]){
  await lockTradeResources(tx,["org:"+org,...(x.images.length?["moderation:images"]:[])]);
  await reader(tx);
  if(await blocked(tx,org,org))throw issue("Ticaret erişimi engellendi.",403);
  const [usage]=(await tx.query(`select count(*) as "byOrg",count(*) filter(where actor=$3) as "byActor" from trade.admissions
    where org_id=$1 and kind=$2 and at>=date_trunc('day',clock_timestamp() at time zone 'UTC') at time zone 'UTC'`,[org,x.kind,actor])).rows;
  const daily=verified?(x.kind==="listing"?60:120):(x.kind==="listing"?3:5);
  if(Number(usage?.byOrg)>=daily||Number(usage?.byActor)>=(verified?daily/2:daily))throw issue("Günlük ilan veya teklif sınırına ulaştın.",429);
  let prints:ImagePrint[];
  try{prints=x.images.map(imageFingerprint);}catch(error){throw issue((error as Error).message);}
  const recent=prints.length?(await tx.query(`select images from trade.admissions where jsonb_array_length(images)>0
    and at>clock_timestamp()-interval '180 days' order by at desc,id limit 5000`)).rows.flatMap(r=>r.images as ImagePrint[]):[];
  const hashes=prints.map(p=>p.exact);
  const exact=hashes.length&&(await tx.query(`select 1 from trade.admissions where images @> any($1::jsonb[]) limit 1`,
    [hashes.map(value=>JSON.stringify([{exact:value}]))])).rows.length>0;
  const [ref]=(await tx.query(`select amount from trade.references where commodity=$1 and currency=$2
    and at>clock_timestamp()-interval '30 days'`,[x.commodity,x.currency])).rows;
  const flags=[...new Set([...duplicateFlags(prints,recent),...(exact?["duplicate_exact"]:[]),
    ...(ref&&x.price*2<Number(ref.amount)?["low_price"]:[]),...communicationFlags(x.messages??"")])];
  const assessment=rate(x.messages??"",(await modelState(tx)).active);
  if(ref&&x.kind==="offer"&&x.price>Number(ref.amount)*4)flags.push("price_spike");
  if(evidence.length){assessment.evidence.push(...evidence);assessment.reasons.push(...evidence.map(e=>e.description));assessment.score=Math.max(assessment.score,evidence.some(e=>e.code==="actor_correlation"||e.code==="seller_membership")?95:70);}
  if(assessment.score>=50)flags.push("risk_review");
  if(flags.length)assessment.score=Math.max(assessment.score,55);
  const key=uid(),state=flags.length?"review":"ready";
  await tx.query(`insert into trade.admissions(org_id,id,actor,kind,commodity,price,currency,images,state,flags,assessment)
    values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,$11::jsonb)`,
    [org,key,actor,x.kind,x.commodity,x.price,x.currency,JSON.stringify(prints),state,JSON.stringify(flags),JSON.stringify(assessment)]);
  for(const [i,p] of prints.entries()){const bytes=Buffer.from(x.images[i]!,"base64");await queueOcr(tx,org,{admission:key,digest:p.exact,media:bytes[0]===137?"image/png":"image/jpeg",bytes:bytes.length,encoded:x.images[i]});}
  await audit(tx,org,actor,"market_screened",{admission:key,state,flags});
  return {id:key,state,flags};
}
