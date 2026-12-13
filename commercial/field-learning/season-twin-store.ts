import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import { fingerprint, weather } from "../terra-brain/kernel";
import { verifyScope, type Scope } from "../terra-brain/service";
import { addDays, businessDay, planInput } from "../operations/farm-planner";
import { availabilityBlockers, availabilityFor, reservation } from "../operations/resource-calendar";
import { applicationBill, grossLiters } from "./zone-economics/pricing";
import { architectDiscovery } from "./architect-context";
import { decisionsForTwin } from "./decision-api";
import { listTwins, readTwin } from "./dynamic-twin-store";
import { activityCost, checkSchedule, computeSeason, overlappingResources, seasonMethod, type SeasonInput, type WaterOption, type WorkSlot, type harvestActual } from "./season-twin";
import type { z } from "zod";
import { activeDatasetAt } from "./dataset-correction-store";
import { containsPoint } from "../../shared/spatial.js";

const missing = () => new DomainError("SEASON_TWIN_NOT_FOUND","Sezon çalışması bulunamadı.",404);
const conflict = (message:string) => new DomainError("SEASON_TWIN_CHANGED",message,409);
type Field = Awaited<ReturnType<typeof verifyScope>> & {area?:number; crop?:string; sowingDate?:string};
type Owner = Scope & {geometry:string; parcel:Field};
type StoredRecord = {id:string;kind:string;version:number;data:Record<string,unknown>};
type Actual = z.infer<typeof harvestActual>;

export async function readSeasonBasis(tx:SqlClient,owner:Owner,start:string,through:string,now:string) {
  const {org,field,geometry,parcel} = owner;
  const [rows,analyses,twins,investigations,decision,datasets] = await Promise.all([
    tx.query(`select id,kind,version,data from domain_records where organization_id=$1 and field_id=$2
      and deleted_at is null and updated_at<=$5::timestamptz and kind in ('season','irrigation','nutrition','soil','cost','evaluation','protection')
      and (kind='soil' or kind='season' and data->>'sowingDate'<=$4 and coalesce(data->>'harvestDate',$4)>=$3
        or data->>'date' between $3 and $4)
      order by updated_at desc,id limit 301`,[org,field,start,through,now]),
    tx.query(`select id,coalesce(finished_at,created_at) as "recordedAt",result::jsonb->>'source' as source,md5(result) as revision
      from farm_analysis_jobs where user_id=$1 and field_id=$2 and geometry_hash=$3 and state='completed' and result is not null
      and coalesce(finished_at,created_at)::timestamptz<=$4::timestamptz
      order by coalesce(finished_at,created_at)::timestamptz desc,id desc limit 3`,[org,field,geometry,now]),
    listTwins(tx,owner),
    architectDiscovery(tx,owner,now),
    decisionsForTwin(tx,owner),
    tx.query(`select id, kind, digest, metadata,
      case when kind='weather' then rows when kind='soil' then rows else null end as rows
      from terra_brain.datasets d where org_id=$1 and field_id=$2 and geometry_version=$3
      and created_at<=$5::timestamptz and season between $4 and $6
      and ${activeDatasetAt("d","$5")}
      and kind in ('soil','weather','moisture','irrigation','forecast_weather')
      order by created_at desc,id desc limit 30`,[org,field,geometry,Number(start.slice(0,4)),now,Number(through.slice(0,4))]),
  ]);
  const records = (rows.rows.slice(0,300) as StoredRecord[]).map(row=>({
    ...row, current: (row.data.fieldContext as {geometryHash?:string}|undefined)?.geometryHash===geometry,
  }));
  const latest = decision?.verified && decision.row.geometry===geometry && decision.row.result.recommendation.validThrough>=now.slice(0,10)
    ? {id:decision.row.id,validThrough:decision.row.result.recommendation.validThrough,
      title:decision.row.manifest.review!.recommendation.title,reason:decision.row.manifest.review!.recommendation.reason,
      weather:decision.row.result.forecast?.future.id??null, synthetic:decision.row.synthetic} : null;
  const findings = investigations.filter(row=>row.current).map(item=>({
    id:item.id,review:item.review,analysis:item.analysis,day:item.day,status:item.status,regional:!!item.region,
    synthetic:item.synthetic,control:item.control?.instruction??null,
  }));
  const temperatureDay=businessDay(new Date(now));
  const candidates=datasets.rows.filter(row=>row.kind==="weather" && Array.isArray(row.rows) &&
    (parcel.demo || !(row.metadata as {synthetic?:boolean}).synthetic)).map(row=>({
    row,days:(row.rows as unknown[]).flatMap(raw=>{
      const item=weather.safeParse(raw);
      return item.success && item.data.date>=addDays(start,-90) && item.data.date<=through && item.data.date<temperatureDay
        ? [{day:item.data.date,meanC:item.data.temperature_c}]:[];
    }),
  }));
  const temperature=candidates.find(item=>item.days.length);
  const sources = {
    field:{name:parcel.name,area:parcel.area??null,crop:parcel.crop??null,sowing:parcel.sowingDate??null,geometry,sample:!!parcel.demo},
    season:{start,through},
    records,
    truncated:rows.rows.length>300,
    analyses:analyses.rows,
    decision:latest,
    findings,
    datasets:datasets.rows.map(({rows,...meta})=>meta),
    thermal:temperature?{id:String(temperature.row.id),metadata:temperature.row.metadata,days:temperature.days}:null,
  };
  return {...sources, stamp:fingerprint(sources), variants:twins.filter(row=>row.geometry===geometry)};
}

type Basis = Awaited<ReturnType<typeof readSeasonBasis>>;
type Manifest = {
  method: typeof seasonMethod; input: SeasonInput; basis: Omit<Basis,"variants">; water: WaterOption[];
  waterDigest: string | null; waterSynthetic: boolean; previous: string|null;
};
type Result = ReturnType<typeof computeSeason>;
type Run = {id:string;geometry:string;digest:string;manifest:Manifest;result:Result;resultDigest:string;createdAt:string};

export async function seasonWater(tx:SqlClient,owner:Owner,id:string,now:string) {
  const run=await readTwin(tx,owner,id,now,false);
  if(!run.verified || !run.sameBoundary) throw conflict("Su koşumu güncel parsel sınırı ve saklanan hesapla eşleşmelidir.");
  const tariff=run.manifest.input.tariff;
  const dates=run.result.dates;
  const options:WaterOption[]=run.result.options.map(option=>({
    key:option.key,from:dates[0]!,through:dates.at(-1)!,volumeM3:option.volumeM3,
    final:option.traces.map(track=>({condition:track.key,stress:track.stress,depletionMm:track.finalMm})),
    applications:option.plan.map(item=>{
      const liters=grossLiters(item.grossMm,run.result.areaM2);
      const bill=tariff&&liters>0?applicationBill(liters,tariff):null;
      return {day:item.date,waterM3:liters/1000,costMinor:bill?.totalMinor??null,minutes:bill?.workMinutes??null};
    }).filter(row=>row.waterM3>0),
    costMinor:option.bill?.totalMinor??null,lowMinor:option.prices?.minMinor??null,highMinor:option.prices?.maxMinor??null,
    excluded:option.excluded,
  }));
  return {digest:run.resultDigest,synthetic:run.manifest.synthetic,active:run.active,options};
}

export async function history(tx:SqlClient,owner:Owner) {
  return (await tx.query(`select id,geometry,created_at as "createdAt",previous,manifest->'input'->>'title' as title,
    manifest->'input'->>'sowing' as sowing, manifest->'input'->>'through' as through
    from field_learning.season_twin_runs where org_id=$1 and field_id=$2 order by created_at desc,id desc limit 24`,
  [owner.org,owner.field])).rows;
}

export async function readSeason(tx:SqlClient,scope:{org:string;field:string},id:string) {
  const [row]=(await tx.query(`select id,geometry,digest,manifest,result,result_digest as "resultDigest",
    created_at as "createdAt" from field_learning.season_twin_runs where org_id=$1 and field_id=$2 and id=$3`,[scope.org,scope.field,id])).rows as unknown as Run[];
  if (!row) throw missing();
  const verified=row.manifest.method===seasonMethod && row.digest===fingerprint(row.manifest) &&
    row.resultDigest===fingerprint(row.result) &&
    row.resultDigest===fingerprint(computeSeason(row.manifest.input,scope.field,row.manifest.basis.field.area??0,row.manifest.water,
      row.manifest.basis.thermal?.days));
  if (!verified) throw conflict("Sezon kaydı arşiv girdileriyle yeniden üretilemedi.");
  return row;
}

export function preserveSeasonExpenses(live:Manifest["basis"], parent:Run) {
  const ids=new Set(parent.manifest.input.plans.flatMap(plan=>plan.activities.flatMap(row=>row.costRecord?[row.costRecord]:[])));
  const frozen=parent.manifest.basis.records.filter(row=>ids.has(row.id));
  if(!frozen.length)return live;
  const saved=new Map(frozen.map(row=>[row.id,row]));
  const rows=live.records.map(row=>saved.get(row.id)??row);
  const present=new Set(rows.map(row=>row.id));
  const {stamp:_stamp,...inputs}=live;
  const result={...inputs,records:[...rows,...frozen.filter(row=>!present.has(row.id))]};
  return {...result,stamp:fingerprint(result)};
}

export function decisionRecords(records:Manifest["basis"]["records"],input:SeasonInput) {
  const expenses=new Set(input.plans.flatMap(plan=>plan.activities.flatMap(row=>row.costRecord?[row.costRecord]:[])));
  return records.filter(row=>row.kind!=="cost"||expenses.has(row.id)).sort((a,b)=>a.id.localeCompare(b.id));
}

export async function saveSeason(tx:SqlClient,owner:Owner,input:SeasonInput,stamp:string,previous:string|null,now:string,
  preserveExpenses=false) {
  const {variants,...live}=await readSeasonBasis(tx,owner,input.sowing,input.through,now);
  let basis=live;
  if (live.stamp!==stamp) throw conflict("Sezon girdileri güncellendi. Kaynakları yenileyip önizlemeyi tekrar aç.");
  if(previous) {
    const parent=await readSeason(tx,owner,previous);
    if(parent.geometry!==owner.geometry || parent.manifest.input.sowing!==input.sowing || parent.manifest.input.through!==input.through)
      throw conflict("Yeni sürüm aynı parsel sınırı ve sezon penceresine bağlı olmalı.");
    if(preserveExpenses)basis=preserveSeasonExpenses(live,parent);
  }
  const water=input.waterRun?await seasonWater(tx,owner,input.waterRun,now):null;
  if(input.discovery && !basis.findings.some(item=>item.id===input.discovery))
    throw conflict("Seçilen saha bulgusu güncel kaynak listesinde bulunamadı.");
  if(water && input.plans.some(plan=>!water.options.some(option=>option.key===plan.waterOption)))
    throw conflict("Seçilen su seçeneği bu koşumda yok.");
  return publishSeason(tx,owner,input,basis,water,previous);
}

export async function repriceSeason(tx:SqlClient,owner:Owner,before:Run,record:StoredRecord) {
  const {basis,input,water,waterDigest,waterSynthetic}=before.manifest;
  if(before.geometry!==owner.geometry || !basis.records.some(row=>row.id===record.id && row.current))
    throw conflict("Gider kaydı koşumun parsel sınırında bulunamadı.");
  const {stamp:_stamp,...contents}=basis;
  const sources={...contents,records:basis.records.map(row=>row.id===record.id?{...record,current:true}:row)};
  return publishSeason(tx,owner,input,{...sources,stamp:fingerprint(sources)},
    waterDigest===null?null:{options:water,digest:waterDigest,synthetic:waterSynthetic},before.id);
}

async function publishSeason(tx:SqlClient,owner:Owner,input:SeasonInput,basis:Manifest["basis"],
  water:Pick<Awaited<ReturnType<typeof seasonWater>>,"options"|"digest"|"synthetic">|null,previous:string|null) {
  const normalized={...input,plans:input.plans.map(plan=>({...plan,activities:plan.activities.map(item=>{
    if(!item.costRecord)return item;
    const source=basis.records.find(row=>row.id===item.costRecord&&row.current&&row.kind==="cost"&&row.data.currency==="TRY");
    const amount=source?.data.amountMinor;
    if(typeof amount!=="number" || !Number.isSafeInteger(amount) || amount<0 || amount>10_000_000_000)
      throw conflict("Bağlı gider bulunamadı, sınırı değişti veya planın tutar sınırını aşıyor.");
    return {...item,costMinor:amount};
  })}))};
  const manifest:Manifest={method:seasonMethod,input:normalized,basis,water:water?.options??[],waterSynthetic:water?.synthetic??false,waterDigest:water?.digest??null,previous};
  const result=computeSeason(normalized,owner.field,basis.field.area??0,manifest.water,basis.thermal?.days);
  const digest=fingerprint(manifest);
  const [row]=(await tx.query(`insert into field_learning.season_twin_runs
    (org_id,field_id,id,geometry,previous,digest,manifest,result,result_digest,created_by)
    values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10) on conflict(org_id,field_id,digest) do nothing returning id`,
  [owner.org,owner.field,uid(),owner.geometry,previous,digest,JSON.stringify(manifest),JSON.stringify(result),fingerprint(result),owner.actor])).rows;
  const saved=row??(await tx.query("select id from field_learning.season_twin_runs where org_id=$1 and field_id=$2 and digest=$3",[owner.org,owner.field,digest])).rows[0];
  return readSeason(tx,owner,String(saved!.id));
}

export async function seasonDetail(tx:SqlClient,owner:Owner,id:string,now:string) {
  const run=await readSeason(tx,owner,id);
  const {input,basis}=run.manifest;
  const current=owner.geometry===run.geometry;
  const live=current?await readSeasonBasis(tx,owner,input.sowing,input.through,now):null;
  const old = run.manifest.previous ? await readSeason(tx,owner,run.manifest.previous) : null;
  const sections = ["field","records","analyses","decision","findings","datasets","thermal"] as const;
  const changes:string[]=live ? sections.filter(key=>key==="records"?
    fingerprint(decisionRecords(live.records,input))!==fingerprint(decisionRecords(basis.records,input)):
    fingerprint(live[key])!==fingerprint(basis[key])) : ["geometry"];
  const water=input.waterRun&&current ? await seasonWater(tx,owner,input.waterRun,now) : null;
  if(water && !water.active && !water.synthetic) changes.push("water");
  const verification=input.waterRun&&current&&!run.manifest.waterSynthetic ? await readTwin(tx,owner,input.waterRun,now) : null;
  const actuals=(await tx.query(`select data,created_at as "createdAt" from field_learning.season_twin_actuals
    where org_id=$1 and field_id=$2 and run_id=$3 order by created_at,mutation limit 100`,[owner.org,owner.field,id])).rows.map(row=>row.data as Actual);
  const jobs=(await tx.query(`select id,state,plan->>'title' as title,plan->>'day' as day,
    plan->'seasonTwin'->>'option' as option, outcome->>'cost' as cost,outcome->>'water' as water,outcome->>'observedOn' as "observedOn"
    from field_learning.farm_operations where org_id=$1 and field_id=$2 and plan #>> '{seasonTwin,run}'=$3 order by created_at,id`,
  [owner.org,owner.field,id])).rows;
  const evidence=live?.records??basis.records;
  const ledgerIdentity=(rows:typeof evidence)=>rows.filter(row=>row.kind==="cost").map(row=>[row.id,row.version])
    .sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
  const ledgerChanged=!!live&&fingerprint(ledgerIdentity(live.records))!==fingerprint(ledgerIdentity(basis.records));
  const actualLedger=evidence.filter(row=>row.kind==="cost"&&row.current&&typeof row.data.date==="string"&&row.data.date<=businessDay(new Date(now)))
    .reduce((ledger,row)=>{
      const value=row.data.amountMinor;
      if(typeof value!=="number"||!Number.isSafeInteger(value))return ledger;
      const currency=String(row.data.currency);
      if(ledger[currency]===null)return ledger;
      const sum=(ledger[currency]??0)+value;
      ledger[currency]=Number.isSafeInteger(sum)?sum:null;
      return ledger;
    },{} as Record<string,number|null>);
  const comparisons=input.plans.map((_,index)=>{
    const entries=actuals.filter(row=>row.plan===index);
    const estimate=run.result.plans[index]?.cases?.[1];
    const saleableKg=entries.length ? entries.reduce((sum,row)=>sum+row.saleableKg,0):null;
    const revenueMinor=entries.length&&entries.every(row=>row.revenueMinor!==null) ? entries.reduce((sum,row)=>sum+row.revenueMinor!,0):null;
    return {index,count:entries.length,saleableKg,revenueMinor,
      harvestDeltaKg:saleableKg!==null&&estimate?saleableKg-estimate.saleableKg:null,
      revenueDeltaMinor:revenueMinor!==null&&estimate?.revenueMinor!=null?revenueMinor-estimate.revenueMinor:null};
  });
  return {run,current,changes,changed:changes.length>0,basisStamp:live?.stamp??null,waterActive:water?.active??null,
    previous:old&&{id:old.id,plans:old.result.plans.map(row=>({title:row.title,costMinor:row.costMinor,waterM3:row.waterM3,
      marginMinor:row.cases?.[1]?.marginMinor??null}))},
    actuals,actualLedger,ledgerChanged,ledgerTruncated:live?.truncated??basis.truncated,jobs,comparisons,
    waterMatches: verification?.outcomes??[]};
}

export async function recordHarvest(tx:SqlClient,owner:Owner,runId:string,data:Actual,now:string) {
  const run=await readSeason(tx,owner,runId);
  const plan=run.manifest.input.plans[data.plan];
  const day=businessDay(new Date(now));
  if(!plan || owner.geometry!==run.geometry || run.manifest.basis.field.sample || run.manifest.waterSynthetic ||
    data.on < plan.sowing || data.on > addDays(plan.harvest,180) || data.on>day || data.paidOn&&data.paidOn>day)
    throw conflict("Hasat kaydı güncel gerçek parsele, seçeneğe ve geçmiş bir tarihe bağlı olmalı.");
  const [known]=(await tx.query(`select mutation,data from field_learning.season_twin_actuals
    where org_id=$1 and field_id=$2 and run_id=$3 and (mutation=$4 or lower(data->>'reference')=lower($5)) limit 1`,
  [owner.org,owner.field,runId,data.mutation,data.reference])).rows;
  if(known) {
    const {mutation: _stored, ...stored}=known.data as Actual;
    const {mutation: _request, ...incoming}=data;
    if(fingerprint(stored)!==fingerprint(incoming)) throw conflict("Bu hasat kaydı veya referansı daha önce kullanıldı.");
    return;
  }
  const [count]=(await tx.query(`select count(*)::int as n from field_learning.season_twin_actuals
    where org_id=$1 and field_id=$2 and run_id=$3`,[owner.org,owner.field,runId])).rows;
  if (Number(count?.n)>=100) throw conflict("Bu koşumun hasat kaydı sınırına ulaşıldı.");
  await tx.query(`insert into field_learning.season_twin_actuals (org_id,field_id,run_id,mutation,plan,data,actor)
    values ($1,$2,$3,$4,$5,$6::jsonb,$7)`,[owner.org,owner.field,runId,data.mutation,data.plan,JSON.stringify(data),owner.actor]);
}

export async function scheduleReview(tx:SqlClient,org:string,items:{field:string;row:Result["plans"][number]}[],
  limit:Pick<SeasonInput,"dailyWaterM3"|"dailyWorkMinutes"|"budgetMinor">,today:string) {
  const days=items.flatMap(item=>item.row.calendar.filter(work=>work.day>=today).map(work=>work.day));
  const booked=days.length?(await tx.query(`select field_id as field,plan->>'title' as title,plan->>'day' as day,plan->>'team' as team,
    plan->>'equipment' as equipment,(plan->>'start')::int as start,(plan->>'minutes')::int as minutes,
    case when plan->>'kind'='irrigation' then coalesce((outcome->>'water')::float,(plan->>'water')::float) else 0 end as "waterM3"
    from field_learning.farm_operations where org_id=$1 and state in ('approved','completed') and plan->>'day'=any($2::text[])
    limit 2001`,[org,[...new Set(days)]])).rows as unknown as WorkSlot[]:[];
  if(booked.length>2000)throw conflict("Çakışma denetimi için daha küçük bir iş aralığı seç.");
  const proposed=items.flatMap(item=>item.row.calendar.filter(work=>work.day>=today));
  const review=checkSchedule([...proposed,...booked],limit);
  const windows=await availabilityFor(tx,org,days);
  if(windows.incomplete)throw conflict("Kaynak takvimi için daha kısa bir tarih aralığı seç.");
  for(const work of proposed){
    if(!work.minutes)continue;
    for(const window of availabilityBlockers(reservation(work),windows.windows))
      review.push({day:work.day,code:window.kind+"_unavailable",work:[work.title,window.name]});
  }
  // Offer a reversible change on the same day. Changing dates would also change payment,
  // water-model and crop-stage assumptions, which require a new scenario.
  const blockedDates=new Set(review.filter(row=>["water_limit","water_unknown","labor_limit","schedule_capacity"].includes(row.code)).map(row=>row.day));
  const proposals=[];
  let attempts=0;
  for(const work of proposed) {
    if(proposals.length>=6||attempts>=400)break;
    if(!work.minutes || blockedDates.has(work.day) || !review.some(row=>
      row.day===work.day && /_(conflict|unavailable)$/.test(row.code)&&row.work.includes(work.title)))continue;
    const nearby=[...proposed.filter(other=>other!==work&&other.day===work.day),...booked.filter(other=>other.day===work.day)];
    const times=Array.from({length:Math.max(0,Math.floor((1200-work.minutes-360)/15)+1)},(_,i)=>360+i*15)
      .sort((a,b)=>Math.abs(a-work.start)-Math.abs(b-work.start)||a-b);
    for(const start of times) {
      if(attempts++>=400)break;
      if(nearby.some(other=>overlappingResources({...work,start},other).length))continue;
      if(availabilityBlockers(reservation({...work,start}),windows.windows).length)continue;
      proposals.push({field:work.field,day:work.day,title:work.title,from:work.start,to:start});
      break;
    }
  }
  const portfolioCost=items.every(item=>item.row.costMinor!==null)?items.reduce((sum,item)=>sum+item.row.costMinor!,0):null;
  const budget=limit.budgetMinor===null ? null : portfolioCost===null ? "cost_unknown" : portfolioCost>limit.budgetMinor?"budget_limit":null;
  return {review,budget,portfolioCost,work:proposed.length,proposals};
}

export async function handoff(tx:SqlClient,owner:Owner,id:string,choice:number,now:string) {
  const run=await readSeason(tx,owner,id);
  const option=run.result.plans[choice];
  const input=run.manifest.input;
  if(!option)throw missing();
  const existing=(await tx.query(`select id from field_learning.farm_operations where org_id=$1 and field_id=$2 and
    plan #>> '{seasonTwin,run}'=$3 and plan #>> '{seasonTwin,option}'=$4 order by id`,
  [owner.org,owner.field,id,String(choice)])).rows;
  if(existing.length) return existing.map(row=>row.id);
  const detail=await seasonDetail(tx,owner,id,now);
  if(detail.changed||run.manifest.basis.field.sample||run.manifest.waterSynthetic||!option.eligible)
    throw conflict("Saha taslağı için güncel, uygulanabilir ve gerçek parsel planı gerekli.");
  const today=businessDay(new Date(now));
  const review=await scheduleReview(tx,owner.org,[{field:owner.field,row:option}],input,today);
  if(review.review.length||review.budget) throw conflict("Onaylı Saha işleri veya kaynak sınırlarıyla çakışma var.");
  const items=input.plans[choice]!.activities.map((entry,activity)=>({entry,activity}))
    .filter(({entry})=>entry.minutes>0&&entry.day>=today);
  const [capacity]=(await tx.query(`select count(*)::int as n from field_learning.farm_operations where org_id=$1 and state in ('draft','approved')`,[owner.org])).rows;
  if(Number(capacity?.n)+items.length>200 || !items.length) throw conflict("Aktarılabilir gelecek işi bulunamadı veya açık iş sınırı doldu.");
  const study=input.discovery ? (await architectDiscovery(tx,owner,now,input.discovery))[0] : null;
  const point=study?.region?.point;
  const check=study?.current && !study.synthetic && point && containsPoint(owner.parcel.geometry,point)
    ? {study:study.id,review:study.review,analysis:study.analysis,day:study.day,synthetic:false,coordinates:point,
      instruction:study.control?.instruction[0]??"Bölgedeki saha durumunu kaydet.",point:"target"} : null;
  const ids=[];
  for(const {entry:item,activity} of items) {
    const cost=activityCost(item);
    const plan={...planInput.parse({title:item.title,kind:item.category==="irrigation"?"irrigation":item.category==="inspection"?"inspection":"desk",
      day:item.day,start:item.start,minutes:item.minutes,team:item.team,equipment:item.equipment,priority:2,
      water:item.category==="irrigation"?item.waterM3:0,cost:cost===null?null:cost/100,maxRain:null,dependency:null,
      notes:"Sezon İkizi · "+run.manifest.input.title+" · "+option.title}), seasonTwin:{run:id,option:choice,activity},
      ...(item.category==="inspection"&&check?{source:check}:{})};
    const op=uid();
    await tx.query(`insert into field_learning.farm_operations(org_id,id,field_id,geometry,state,plan)
      values($1,$2,$3,$4,'draft',$5::jsonb)`,[owner.org,op,owner.field,owner.geometry,JSON.stringify(plan)]);
    await tx.query(`insert into field_learning.farm_operation_events(org_id,operation_id,id,actor,kind,revision,payload)
      values($1,$2,$3,$4,'created',1,$5::jsonb)`,[owner.org,op,uid(),owner.actor,JSON.stringify({plan})]);
    ids.push(op);
  }
  return ids;
}
