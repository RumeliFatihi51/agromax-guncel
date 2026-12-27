import type {SqlClient} from "../db/store";
import {fingerprint} from "../terra-brain/kernel";
import {runModel} from "../agronomy/api";
import {project as projectStation} from "../station/service";
import {evidence} from "./guide-evidence";

export type Insight={module:string;severity:number;summary:string;metrics:Record<string,unknown>;confidence:"recorded"|"research"|"review"};
export async function collectInsights(tx:SqlClient,keys:string[],manager:boolean):Promise<Insight[]>{
 const one=async(sql:string,params=keys):Promise<any>=>(await tx.query(sql,params)).rows[0];
 const where=" where org_id=$1 and field_id=$2 and geometry=$3";
 const latest=" order by created_at desc,id desc limit 1";
 const list:Insight[]=[];
 const add=(module:string,summary:string,metrics:Record<string,unknown>,severity=0,confidence:Insight["confidence"]="recorded")=>list.push({module,summary,metrics,severity,confidence});
 const growth=await one("select * from field_learning.agronomy_runs"+where+" and kind='growth'"+latest);
 const soil=await one("select * from field_learning.agronomy_runs"+where+" and kind='soil'"+latest);
 const terrain=await one("select * from field_learning.physics_twin_runs"+where+latest);
 const verified=(r:any)=>r&&fingerprint(r.manifest)===r.digest;
 const more=await evidence(tx,keys,verified(terrain)?terrain:null,verified(growth)?growth:null,manager,null);
 if(verified(growth)){
  const r=runModel(growth.manifest);
  if(r.kind==="growth"&&fingerprint(r)===growth.result_digest){
   const today=new Date().toISOString().slice(0,10);
   const curves=r.curves.filter(c=>c.climate==="normal");
   const current=curves.flatMap(c=>c.days.filter(d=>d.date===today));
   const stress=current.reduce((v,d)=>Math.max(v,d.criticalMemory),0);
   add("growth-twin","Bitki büyüme hesabı; çeşit verim bandı ve kritik evre stres hafızası. Gelir ve sezon riski incelemesinde kullan.",{comparison:r.comparison,current,criticalStress:stress},stress>0?75:0,"research");
  }
 }
 if(verified(soil)&&soil.summary?.risks?.length)add("soil-twin","Toprak senaryo riski; reçete miktarı değiştirilmeden tahlil ve sezon riski yeniden incelenmeli.",{risks:soil.summary.risks,missing:soil.summary.missing},65,"research");
 if(more.physics)add("physics-twin","Arazi su bütçesi senaryosu. Yüzey akışı erozyon kontrolü, biriken su göllenme kontrolü gerektirir.",more.physics,more.physics.runs.some(r=>(r.pooled??0)>0||r.runoff>0)?75:0,"research");
 if(more.delta)add("war-room","Kaydedilmiş alternatif sezonun ana plana göre farkı.",more.delta,more.delta.stress>0?65:0,"research");
 if(more.fleet)add("fleet","Bu parselin kayıtlı filo planı; çalışma öncesi kapasite ve hava koşullarını doğrula.",{state:more.fleet.state},more.fleet.state==="scheduled"?0:65,"research");
 if(more.clearing?.active)add("clearing","Parselin açık kaynak havuzu kayıtları.",more.clearing);
 const station=await one("select count(*)::int as count,min(next_at) as next from field_learning.field_stations"+where);
 if(station?.count){
  const weather=await one("select summary from field_learning.environment_runs"+where+" and kind='climate'"+latest);
  const blocked=await one("select count(*)::int as count from field_learning.field_stations"+where+" and ((config->>'wind')::float8>(config->>'windLimit')::float8 or config->>'rainLock'='true')");
  const frost=weather?.summary?.synthetic===false&&Date.parse(weather.summary.frost?.until)>Date.now()?weather.summary.frost:null;
  const rehearsal=await one("select manifest,digest,summary from field_learning.station_rehearsals where org_id=$1 and field_id=$2 and manifest->>'geometry'=$3"+latest);
  let result;
  if(rehearsal&&fingerprint(rehearsal.manifest)===rehearsal.digest){
   const r=projectStation(rehearsal.manifest);
   if(fingerprint(r)===rehearsal.summary.resultDigest)result={phase:r.phase,dispatchMinute:r.dispatchMinute,queuedOffline:r.queuedOffline};
  }
  add("station-mesh","İstasyon takvimi. Don keşfi ve rüzgâr kilidi operatör kontrolü gerektirir.",{...station,weatherLocked:blocked?.count,frost,rehearsal:result??null},blocked?.count?85:frost?75:0,"research");
 }
 const health=await one("select category,created_at from field_learning.health_checks"+where+" order by created_at desc,category limit 1");
 if(health)add("health-watch","Son saha sağlık kontrolü.",health,health.category==="clear"?0:60,"recorded");
 const solar=await one("select plan->'solar' as solar,plan->>'day' as day,state from field_learning.application_plans"+where+" and plan ? 'solar' and state='approved'"+latest);
 if(solar)add("solar","Onaylı pompa takvimi ve enerji maliyeti.",solar,0,"research");
 if(manager){
  const origin=await one("select count(*)::int as count from trade.origins o join trade.passports p on p.id=o.passport and p.org_id=o.org_id where p.org_id=$1 and p.field_id=$2 and p.geometry=$3 and o.state='active'");
  if(origin?.count)add("origins","Etkin menşe kayıtları; sevkten önce doğrulama sayfasını kontrol et.",origin);
  const trade=await one("select count(*)::int as count from trade.passports"+where);
  if(trade?.count)add("trade","Tarla pasaportu kaydı var. Ticari güven ve paylaşım izinleri kendi ekranından doğrulanır.",trade);
  const macro=await one("select e.harvest::text as harvest,e.as_of::text as day from field_learning.macro_entries e join field_learning.regional_consent c on c.org_id=e.org_id and c.allowed and c.version=e.consent_version where e.org_id=$1 and e.field_id=$2",keys.slice(0,2));
  if(macro)add("macro","İzinli havza katılım kaydı. Güncel rekolte toplulaştırması ayrıca kontrol edilmeli.",macro);
 }
 return list;
}
export async function saveInsights(tx:SqlClient,keys:string[],rows:Insight[]){
 await tx.query("delete from field_learning.ai_insights where org_id=$1 and field_id=$2 and (geometry<>$3 or (module not like 'lifecycle:%' and not(module=any($4::text[]))))",[...keys,rows.map(r=>r.module)]);
 for(const row of rows){
  const digest=fingerprint(JSON.parse(JSON.stringify(row)));
  await tx.query(`insert into field_learning.ai_insights as a(org_id,field_id,geometry,module,severity,summary,metrics,confidence,source_digest)
  values($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)
  on conflict(org_id,field_id,module) do update set geometry=excluded.geometry,severity=excluded.severity,summary=excluded.summary,metrics=excluded.metrics,confidence=excluded.confidence,source_digest=excluded.source_digest,updated_at=now()
  where a.source_digest<>excluded.source_digest or a.geometry<>excluded.geometry`,[...keys,row.module,row.severity,row.summary,JSON.stringify(row.metrics),row.confidence,digest]);
 }
}

