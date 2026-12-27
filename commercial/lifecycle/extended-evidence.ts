import type {SqlClient} from "../db/store";
import {fingerprint} from "../terra-brain/kernel";
import {marketScope} from "../operations/trade-market-engine";
import {dealScope,priceReport} from "../operations/trade-benchmarks";
import {originVerification} from "../operations/origin";
import {pool} from "../operations/macro-api";
import {project as stationProject} from "../station/service";
import {projectRun,runSummary} from "../microclimate/store";
import {isOrgScope,orgModules} from "./scope";
import type {Keys,Module,Snapshot,Reading} from "./evidence";

const extended=new Set<Module>([...orgModules,"station-mesh","solar","health-watch"]);
const count=(rows:any[],predicate:(r:any)=>boolean)=>rows.filter(predicate).length;
const numeric=(n:unknown):n is number=>typeof n==="number"&&Number.isFinite(n);
const read=(value:unknown,unit:string,label:string,low:unknown=null,high:unknown=null):Reading|null=>numeric(value)?{value,unit,label,low:numeric(low)?low:null,high:numeric(high)?high:null}:null;
const canonical=(x:unknown)=>JSON.parse(JSON.stringify(x));
export async function extendedSnapshot(tx:SqlClient,keys:Keys,module:Module,sample:boolean):Promise<Snapshot|null>{
 if(!extended.has(module))return null;
 if(orgModules.has(module)!==isOrgScope(keys))throw Error("Lifecycle scope mismatch");
 const org=keys[0],query=async(sql:string,args:unknown[]=[org])=>(await tx.query(sql,args)).rows as any[];
 let prediction:Reading|null=null,severity=0,reference=false,recordId:string|null=null,at:string|null=null;
 const metrics:Record<string,unknown>={},missing:string[]=[],sources:string[]=[];
 const source=(value:unknown)=>sources.push(fingerprint(canonical(value)));
 if(module==="fleet"){
  const rows=await query("select id,version,data,updated_at from field_learning.fleet_assets where org_id=$1 order by id");
  const unavailable=count(rows,r=>r.data.enabled===false);
  metrics.inventory=rows.length;metrics.unavailable=unavailable;metrics.enabled=rows.length-unavailable;
  prediction=rows.length?read(rows.length-unavailable,"araç","Etkin araç sayısı"):null;
  severity=unavailable?70:0;source(rows);
  const plans=await query("select id,digest,result_digest,manifest,result,created_at from field_learning.fleet_plans where org_id=$1 order by created_at desc,id desc limit 1");
  const p=plans[0];if(p&&fingerprint(p.manifest)===p.digest&&fingerprint(p.result)===p.result_digest){recordId=p.id;at=new Date(p.created_at).toISOString();metrics.planVerified=true;metrics.plannedSegments=Array.isArray(p.result.segments)?p.result.segments.length:0;metrics.blocked=p.result.state==="blocked";metrics.blockingReasons=Array.isArray(p.result.blocking)?p.result.blocking.length:0;source(p.result_digest);}
  else missing.push("Doğrulanmış görev planı");
  missing.push("Fiziksel araç telemetrisi ve gerçekleşen görev kaydı");
 }else if(module==="station-mesh"){
  const rows=await query("select id,version,config,updated_at from field_learning.field_stations where org_id=$1 and field_id=$2 and geometry=$3 order by id",keys);
  metrics.stations=rows.length;metrics.configuration=rows.map(r=>({battery:r.config.battery,reserve:r.config.reserve,wind:r.config.wind,windLimit:r.config.windLimit,rainLock:r.config.rainLock}));
  const actions=await query("select kind,state,source_digest from field_learning.automation_actions where org_id=$1 and field_id=$2 and geometry=$3 order by id",keys);
  metrics.drafts=count(actions,r=>r.state==="draft");metrics.deferred=count(actions,r=>r.state==="deferred");
  const batteries=rows.map(r=>r.config.battery).filter(numeric);
  prediction=batteries.length?read(Math.min(...batteries),"%","Kayıtlı en düşük istasyon bataryası"):null;
  severity=Number(metrics.deferred)>0?70:0;reference=true;source(rows);source(actions);
  const last=(await query("select r.id,r.manifest,r.digest,r.summary,r.created_at from field_learning.station_rehearsals r join field_learning.field_stations s on s.org_id=r.org_id and s.field_id=r.field_id and s.id=r.station_id where r.org_id=$1 and r.field_id=$2 and s.geometry=$3 and r.manifest->>'geometry'=$3 order by r.created_at desc,r.id desc limit 1",keys))[0];
  if(last&&fingerprint(last.manifest)===last.digest){const replay=stationProject(last.manifest);if(fingerprint(replay)===last.summary.resultDigest){metrics.rehearsal={phase:replay.phase,dispatchMinute:replay.dispatchMinute,queuedOffline:replay.queuedOffline};recordId=last.id;at=new Date(last.created_at).toISOString();source(last.digest);source(last.summary.resultDigest);}}
  missing.push("Canlı donanım telemetrisi ve uçuş onayı");
 }else if(module==="clearing"){
  const rows=await query("select id,state,availability_paused,closes,data from field_learning.clearing_entries where org_id=$1 order by id");
  const bookings=await query("select id,state,amount,starts,ends from field_learning.clearing_bookings where provider=$1 or demander=$1 order by id");
  metrics.available=count(rows,r=>r.state==="open"&&!r.availability_paused&&Date.parse(r.closes)>Date.now());
  metrics.paused=count(rows,r=>r.availability_paused);metrics.confirmed=count(bookings,r=>r.state==="confirmed");metrics.pending=count(bookings,r=>r.state==="pending");
  prediction=read(metrics.available,"ilan","Kullanılabilir işletme ilanı");severity=Number(metrics.paused)?65:0;source(rows);source(bookings);source(metrics.available);
  missing.push("Gerçekleşen taşıma ve makine hizmeti ölçümü");
 }else if(module==="solar"){
  const rows=await query("select id,state,version,plan,updated_at from field_learning.application_plans where org_id=$1 and field_id=$2 and geometry=$3 and plan->>'origin'='solar' and state<>'cancelled' order by updated_at desc,id desc limit 1",keys);
  const r=rows[0];if(r){const standard=r.plan.solar?.standard,optimized=r.plan.costMinor/100;
   if(numeric(standard)&&numeric(optimized)){prediction=read(standard-optimized,"TRY","Takvim senaryosundaki enerji gideri farkı");metrics.standard=standard;metrics.optimized=optimized;}
   metrics.gridKwh=r.plan.solar?.gridKwh;metrics.hours=r.plan.solar?.hours;metrics.state=r.state;recordId=r.id;at=new Date(r.updated_at).toISOString();source(r);
  }reference=true;missing.push("Sayaç ve gerçekleşmiş elektrik faturası eşleşmesi");
 }else if(module==="health-watch"){
  const rows=await query("select category,created_at from field_learning.health_checks where org_id=$1 and field_id=$2 and geometry=$3 and created_at>=now()-interval '30 days' order by created_at,category",keys);
  metrics.observations=rows.length;metrics.disease=count(rows,r=>r.category==="disease");metrics.pest=count(rows,r=>r.category==="pest");metrics.clear=count(rows,r=>r.category==="clear");
  prediction=rows.length?read(Number(metrics.disease)+Number(metrics.pest),"gözlem","Kayıtlı 30 günlük bulgu"):null;source(rows);
  const barrier=await query("select id,state,version,plan from field_learning.application_plans where org_id=$1 and field_id=$2 and geometry=$3 and plan->>'origin'='manual-barrier' order by updated_at desc,id desc limit 1",keys);
  metrics.barrier=barrier[0]?{state:barrier[0].state,version:barrier[0].version}:null;source(barrier);
  const climate=(await query("select manifest,digest,result_digest,summary from field_learning.environment_runs where org_id=$1 and field_id=$2 and geometry=$3 and kind='climate' order by created_at desc,id desc limit 1",keys))[0];
  if(climate&&fingerprint(climate.manifest)===climate.digest){const run=projectRun(climate.manifest);if(fingerprint(run)===climate.result_digest){metrics.weather=runSummary(climate.manifest,run as any);source(climate.result_digest);}}
  if(!metrics.weather)missing.push("Güncel doğrulanmış hava provası");
  severity=Number(metrics.disease)+Number(metrics.pest)>0?65:0;missing.push("Yerinde uzman doğrulaması; bulaşma yönü ve ilaç dozu çıkarılamaz");
 }else if(module==="trade"){
  await marketScope(tx);await dealScope(tx);
  const lots=await query("select id,mode,state,stock,availability_paused,ends,product from trade.market_lots where org_id=$1 order by id");
  const offers=await query("select mode,count(*)::int n from trade.market_lots l join trade.market_offers o on o.lot=l.id where o.org_id=$1 group by mode order by mode");
  const admissions=await query("select state,count(*)::int n from trade.admissions where org_id=$1 group by state order by state");
  const messages=(await query("select count(*)::int n from trade.deal_messages m join trade.deal_rooms r on r.id=m.room where $1 in(r.owner,r.guest)"))[0];
  const deals=(await query("select count(*)::int n,count(*) filter(where coalesce((s.data->>'frozen')::numeric,0)>0)::int frozen,count(*) filter(where coalesce((s.data->>'held')::numeric,0)>0)::int escrowheld,count(*) filter(where coalesce(s.data->>'closed','false')<>'true' and c.data#>>'{delivery,to}'<to_char(now() at time zone 'Europe/Istanbul','YYYY-MM-DD'))::int overdue,coalesce(sum((select count(*) from jsonb_array_elements(s.data->'tickets') t where t->>'accepted'='false')),0)::int pendingscale from trade.settlements s join trade.market_contracts c on c.id=s.id where $1 in(s.seller,s.buyer)"))[0];
  metrics.activeLots=count(lots,r=>r.state==="open"&&!r.availability_paused&&Date.parse(r.ends)>Date.now());metrics.auctions=count(lots,r=>r.mode==="auction"&&r.state==="open");metrics.rfq=count(lots,r=>r.mode==="rfq"&&r.state==="open");metrics.offers=offers;metrics.admissions=admissions;metrics.messageCount=messages.n;metrics.settlementCount=deals.n;metrics.disputes=deals.frozen;metrics.escrowHeld=deals.escrowheld;metrics.overdue=deals.overdue;metrics.pendingScale=deals.pendingscale;
  const tracked=(await query("select product,region,grade from trade.market_watch where org_id=$1 order by product,region,grade limit 1"))[0];
  if(tracked){
   await tx.query("select set_config('agromax.benchmark_product',$1,true),set_config('agromax.benchmark_region',$2,true),set_config('agromax.benchmark_grade',$3,true)",[tracked.product,tracked.region,tracked.grade]);
   const samples=await query("select seller,buyer,price::float8 price,badge from trade.settlement_samples where product=$1 and region=$2 and grade=$3 and closed_at>=now()-interval '90 days'",[tracked.product,tracked.region,tracked.grade]);
   const band=priceReport(samples,org);if(band){metrics.priceBand=band;prediction=read(band.median,"kuruş","Anonim fiyat medyanı",band.low,band.high);}
  }
  prediction??=read(metrics.activeLots,"ilan","Aktif işletme ilanı");
  severity=deals.frozen||deals.overdue||deals.pendingscale||admissions.some(r=>r.state==="review"&&r.n>0)?70:0;source(metrics);
  missing.push("Bağımsız ticari sonuç ve kalite kabulü");if(!metrics.priceBand)missing.push("Gizlilik eşiğini geçen fiyat kıyası");
 }else if(module==="origins"){
  const states=await originVerification(tx,org,{});
  metrics.total=states.length;metrics.verified=count(states,r=>r.state==="verified");metrics.blocked=count(states,r=>r.state==="unverified");metrics.revoked=count(states,r=>r.state==="revoked");metrics.private=count(states,r=>r.state==="private");
  prediction=states.length?read(metrics.verified,"parti","Özeti güncel doğrulanmış parti"):null;severity=Number(metrics.blocked)?75:0;source(states);missing.push("İptal ve uyuşmazlık varsa yetkili insan incelemesi");
 }else if(module==="macro"){
  const allowed=(await query("select allowed from field_learning.regional_consent where org_id=$1"))[0]?.allowed;
  const day=new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"});
  const groups=allowed?await pool(tx,day):[];
  metrics.releasedGroups=groups.map(g=>({province:g.province,basin:g.basin,crop:g.crop,tonnes:g.tonnes,demand:g.demand,spread:g.spread,stress:g.stress}));
  prediction=groups.length?read(groups.reduce((n,g)=>n+g.tonnes,0),"ton","Yalnız yayımlanabilir anonim rekolte toplamı"):null;
  reference=true;source(metrics);if(!allowed)missing.push("Bölgesel paylaşım izni");if(!groups.length)missing.push("Anonimlik ve yoğunlaşma eşiğini geçen güncel grup");missing.push("Bağımsız gerçekleşen hasat ve rezerv ölçümü");
 }
 if(!prediction)missing.push("Karşılaştırılabilir güncel kayıt");
 const related=isOrgScope(keys)?[]:await query("select module,severity,summary,source_digest digest from field_learning.ai_insights where org_id=$1 and field_id=$2 and geometry=$3 and module<>$4 and module not like 'lifecycle:%' order by severity desc,module limit 4",[...keys,module]);
 const data=canonical({geometry:keys[2],module,recordId,recordDigest:sources.length?fingerprint(sources):null,at,sample,reference,prediction,metrics,missing,severity,sourceDigests:[...sources,...related.map(r=>r.digest)],outcome:null,activeLearning:[],related});
 return {...data,digest:fingerprint(data)};
}

