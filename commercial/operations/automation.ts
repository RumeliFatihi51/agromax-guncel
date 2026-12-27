import type {SqlClient} from "../db/store";
import {fingerprint} from "../terra-brain/kernel";
import {projectRun,runSummary,type RunManifest} from "../microclimate/store";
import {readinessFor} from "../station/service";
import {configSchema} from "../station/model";
import type {Keys} from "../lifecycle/evidence";

export async function frostScout(tx:SqlClient,keys:Keys,actor:string,sample:boolean,now=new Date()){
 if(sample)return [];
 const climate=(await tx.query("select manifest,digest,result_digest from field_learning.environment_runs where org_id=$1 and field_id=$2 and geometry=$3 and kind='climate' and created_at>=$4::timestamptz-interval '24 hours' order by created_at desc,id desc limit 1",[...keys,now])).rows[0];
 if(!climate||fingerprint(climate.manifest)!==climate.digest)return [];
 const m=climate.manifest as RunManifest;
 if(m.kind!=="climate"||m.synthetic)return [];
 const run=projectRun(m);if(fingerprint(run)!==climate.result_digest)return [];
 const summary=runSummary(m,run);
 if(summary.kind!=="climate"||!summary.frost||Date.parse(summary.frost.until)<=+now)return [];
 const frost=summary.frost;
 const winds=run.kind==="climate"?run.frames.filter(frame=>frame.at>=frost.from&&frame.at<=frost.until).flatMap(frame=>frame.values.flatMap(v=>typeof v?.wind==="number"?[v.wind]:[])):[];
 const forecastWind=winds.length?Math.max(...winds):null;
 const stations=(await tx.query("select id,config,version,updated_at from field_learning.field_stations where org_id=$1 and field_id=$2 and geometry=$3 order by id",keys)).rows;
 const results:{state:string;reason:string}[]=[];
 for(const station of stations){
  const parsed=configSchema.safeParse(station.config);if(!parsed.success)continue;
  const c=parsed.data;
  let asset:string|undefined,ready:Awaited<ReturnType<typeof readinessFor>>|null=null;
  for(const candidate of c.daily?[c.daily.asset]:c.assets){const check=await readinessFor(tx,keys[0],keys[1],keys[2],c,candidate,c.daily?.fleet??null);if(check.eligible){asset=candidate;ready=check;break;}}
  const stationLocked=c.maintenance||c.lid==="fault"||c.service?.some(v=>v.state==="queued");
  const fresh=+now-Date.parse(String(station.updated_at))<=24*3600000;
  const reason=!fresh?"İstasyon ayarları güncel değil":!ready?.eligible?"Uygun keşif aracı yok":stationLocked?"İstasyon bakım kilidi":forecastWind===null?"Tahmin rüzgâr verisi eksik":c.rainLock||Math.max(c.wind,forecastWind)>Math.min(c.windLimit,ready.windLimit)?"Hava kilidi":(c.battery-c.reserve)*c.capacityWh/100<ready.flightWh?"Pil/yedek enerji yetersiz":!c.backhaul?"İletişim yolu kapalı":"Operatör onayı ve canlı uçuş güvenliği gerekli";
  const safe=fresh&&ready?.eligible&&!stationLocked&&forecastWind!==null&&!c.rainLock&&Math.max(c.wind,forecastWind)<=Math.min(c.windLimit,ready.windLimit)&&(c.battery-c.reserve)*c.capacityWh/100>=ready.flightWh&&c.backhaul;
  const id=fingerprint({kind:"frost_scout",keys,station:station.id,day:frost.from.slice(0,10)});
  const source=fingerprint({climate:climate.result_digest,station:station.id,version:station.version,ready,forecastWind,reason});
  const prior=(await tx.query("select state,proposal_id from field_learning.automation_actions where org_id=$1 and id=$2 for update",[keys[0],id])).rows[0];
  if(prior?.state==="draft"){
   if(safe){results.push({state:"draft",reason:"Operatör onayı bekleyen kayıt var"});continue;}
   if(prior.proposal_id)await tx.query("update assistant_proposals set state='rejected' where id=$1 and organization_id=$2 and state='pending'",[prior.proposal_id,keys[0]]);
   await tx.query("update field_learning.automation_actions set state='expired',source_digest=$3,data=$4::jsonb,updated_at=clock_timestamp() where org_id=$1 and id=$2",[keys[0],id,source,JSON.stringify({reason,configurationOnly:true})]);
   results.push({state:"expired",reason});continue;
  }
  if(prior?.state==="expired"){results.push({state:"expired",reason:"Güvenlik koşulu değişti; yeni operatör değerlendirmesi gerekiyor"});continue;}
  const proposal=safe?fingerprint({id,actor}).slice(0,32):null;
  if(proposal)await tx.query("insert into assistant_proposals(id,organization_id,user_id,kind,payload,state,expires_at) values($1,$2,$3,'task',$4::jsonb,'pending',$5) on conflict(id) do nothing",[proposal,keys[0],actor,JSON.stringify({fieldId:keys[1],geometry:keys[2],name:"Don riski · istasyon keşif kontrolü (uçuş onayı gerekli)",date:frost.from.slice(0,10)}),frost.until]);
  const state=safe?"draft":"deferred";
  await tx.query("insert into field_learning.automation_actions as a(org_id,id,kind,field_id,geometry,resource,state,source_digest,data,proposal_id) values($1,$2,'frost_scout',$3,$4,$5,$6,$7,$8::jsonb,$9) on conflict(org_id,id) do update set state=excluded.state,source_digest=excluded.source_digest,data=excluded.data,proposal_id=excluded.proposal_id,updated_at=clock_timestamp() where a.source_digest<>excluded.source_digest and a.state='deferred'",[keys[0],id,keys[1],keys[2],station.id,state,source,JSON.stringify({reason,frostFrom:frost.from,frostUntil:frost.until,asset:asset??null,configurationOnly:true}),proposal]);
  results.push({state,reason});
 }
 return results;
}

export async function syncCapacity(tx:SqlClient,org:string,asset:string,version:number,enabled:boolean){
 // The existing clearing lock serializes new reservations and inventory changes.
 await tx.query("select id from field_learning.clearing_gate where id=1 for update");
 const entries=(await tx.query("update field_learning.clearing_entries set availability_paused=$3 where org_id=$1 and data->>'asset'=$2 and state='open' and availability_paused<>$3 returning id",[org,asset,!enabled])).rows;
 const lots=(await tx.query("update trade.market_lots l set availability_paused=$3 from trade.market_capacity_entries m join field_learning.clearing_entries e on e.id=m.entry where l.id=m.lot and l.org_id=$1 and e.org_id=$1 and e.data->>'asset'=$2 and l.state='open' and l.availability_paused<>$3 returning l.id",[org,asset,!enabled])).rows;
 const data={asset,version,entries:entries.length,lots:lots.length,enabled};
 const id=fingerprint({kind:"capacity_sync",org,asset,version});
 await tx.query("insert into field_learning.automation_actions(org_id,id,kind,resource,state,source_digest,data) values($1,$2,'capacity_sync',$3,$4,$5,$6::jsonb) on conflict do nothing",[org,id,asset,enabled?"resumed":"paused",fingerprint(data),JSON.stringify(data)]);
 return data;
}
