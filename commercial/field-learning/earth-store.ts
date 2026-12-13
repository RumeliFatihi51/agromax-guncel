import type { SqlClient, Store } from "../db/store";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { fingerprint } from "../terra-brain/kernel";
import { geometryHash } from "../../server/analysis-jobs.js";
import { containsPoint } from "../../shared/spatial.js";
import { activeDatasetAt } from "./dataset-correction-store";
import { architectDiscovery } from "./architect-context";
import { isFootprint } from "./geography";
import { dayNumber, localDay, type Point } from "./engine";
import { addDays, pilotMethod, type calculatePilot, type ObservationMatch } from "./water-pilot";
import { getEarthProtocol, forwardReadiness } from "./earth-protocol";
import { earthMethod, earthHistoricalMethods, earthPolicy, earthProfile, compareFields, selectAnalogues, transferAssessment, publicAggregate, median,
  type Subject, type Historical, type EarthQuestion, type ReleaseCandidate } from "./earth-engine";

type PilotResult=ReturnType<typeof calculatePilot>;
type RawReport={
  id:string; field:string; name:string; geometry:string; season:number; issuedAt:Date|string;
  manifest:{method:string;eligible:boolean;footprint:unknown;sowing:string;region?:unknown;
    balance:NonNullable<PilotResult["forecast"]>["balance"]|null; vegetation?:{indices?:{NDVI?:{latest?:Point;recentChange?:number|null;ids?:string[]}}}};
  result:PilotResult;
};
type Match=ObservationMatch;
type RawCase=RawReport & {matched?:Match; matchId?:string; matchAvailable?:Date|string};
type Scope={org:string;field:string;geometry:string};
const cap=900;
const iso=(value:Date|string)=>new Date(value).toISOString();
const fail=(code:string,message:string,status:number)=>new DomainError(code,message,status);
const realParcel=(body:{demo?:boolean;synthetic?:boolean;deletedAt?:string})=>!body.demo&&!body.synthetic&&!body.deletedAt;
const columns=`r.id,r.field_id as field,r.geometry,r.season,r.issued_at as "issuedAt",r.manifest-'recipe' as manifest,r.result,
  f.body::jsonb->>'name' as name`;

export function projectSubject(row:RawReport):Subject|null {
  const {manifest,result}=row;
  const dated=localDay(result?.forecast?.issuedOn??result?.water?.day);
  const sowing=localDay(manifest?.sowing);
  const water=result?.water;
  if(!dated||!sowing||!water||manifest.method!==pilotMethod||!manifest.eligible||result.synthetic||
    !isFootprint(manifest.footprint)||!manifest.balance||dayNumber(dated)<dayNumber(sowing)||
    dayNumber(dated)-dayNumber(water.day)>2||water.day>dated)return null;
  const base=manifest.balance;
  const anchor=water.day;
  const window=Array.from({length:7},(_,i)=>addDays(anchor,i-6));
  const days=new Map(base.input.days.map(day=>[day.date,day]));
  const applied=new Map(base.input.scenarios[0]?.irrigation.map(row=>[row.date,row.grossMm]));
  if(window.some(day=>!days.has(day)||!applied.has(day)))return null;
  const ndvi=manifest.vegetation?.indices?.NDVI;
  const latest=ndvi?.latest;
  const index=latest&&latest.coverage>=.8&&latest.day<=dated&&dayNumber(dated)-dayNumber(latest.day)<=15&&
    typeof ndvi?.recentChange==="number" ? {cohort:latest.cohort,change:ndvi.recentChange} : null;
  const profile=earthProfile.safeParse({
    crop:"winter_wheat",age:dayNumber(dated)-dayNumber(sowing),rootCm:water.rootDepthCm,capacity:water.capacityMm,
    fillGap:(result.forecast?.initialMm??water.depletionMm)/water.capacityMm,
    rain:window.reduce((sum,day)=>sum+days.get(day)!.effectiveRainMm,0),
    irrigation:window.reduce((sum,day)=>sum+applied.get(day)!,0),
    gdd:window.reduce((sum,day)=>sum+Math.max(0,days.get(day)!.meanTempC-base.input.baseTemperatureC),0), index,
  });
  if(!profile.success||!Number.isFinite(water.thresholdMm)||water.thresholdMm<0||water.thresholdMm>profile.data.capacity)return null;
  const prediction=result.outlook?.find(item=>item.horizon===earthPolicy.validationHorizon);
  const validMm=(value:number|null|undefined)=>Number.isFinite(value)&&value!>=0&&value!<=profile.data.capacity?value!:null;
  return {id:row.id,field:row.field,name:row.name,geometry:row.geometry,season:row.season,issuedAt:iso(row.issuedAt),
    day:dated,footprint:manifest.footprint,profile:profile.data,physical:validMm(prediction?.physicalMm),
    persistence:validMm(prediction?.persistenceMm),threshold:water.thresholdMm,
    sources:[...new Set([...base.sources.map(source=>source.id),...(result.forecast?.future.id?[result.forecast.future.id]:[]),
      ...(index?ndvi?.ids??[]:[])])]};
}

export async function readHistory(tx:SqlClient,org:string,cutoff:string,field?:string) {
  const rows=(await tx.query(`select ${columns},m.result as matched,m.id as "matchId",m.created_at as "matchAvailable",f.body
    from field_learning.pilot_matches m join field_learning.pilot_reports r on r.org_id=m.org_id and r.field_id=m.field_id and r.id=m.report_id
    join farm_records f on f.user_id=r.org_id and f.id=r.field_id and f.kind='field'
    join terra_brain.datasets dm on dm.org_id=m.org_id and dm.field_id=m.field_id and dm.id=m.measurement_id
    join terra_brain.datasets di on di.org_id=m.org_id and di.field_id=m.field_id and di.id=m.irrigation_id
    where m.org_id=$1 and not r.synthetic and m.horizon=$2 and r.issued_at<=$3::timestamptz and m.created_at<=$3::timestamptz
      and ($4::text is null or m.field_id=$4) and ${activeDatasetAt("dm","$3")} and ${activeDatasetAt("di","$3")}
    order by m.created_at desc,m.id limit $5`,[org,earthPolicy.validationHorizon,cutoff,field??null,cap+1])).rows as unknown as (RawCase&{body:string})[];
  const seen=new Set<string>();
  const valid=rows.slice(0,cap).flatMap((row):Historical[]=>{
    const parcel=JSON.parse(row.body);
    if(!realParcel(parcel)||geometryHash(parcel.geometry)!==row.geometry)return [];
    const subject=projectSubject(row), match=row.matched;
    if(!subject||!match||!row.matchId||!row.matchAvailable||match.reportId!==row.id||match.horizon!==earthPolicy.validationHorizon||
      match.field!==row.field||match.geometry!==row.geometry||match.season!==row.season||
      match.issueDay!==subject.day||match.targetDay!==addDays(subject.day,earthPolicy.validationHorizon)||
      !Number.isFinite(match.observedMm)||match.observedMm<0||match.observedMm>subject.profile.capacity||match.availableAt>cutoff||
      subject.physical===null||subject.persistence===null||Math.abs(subject.physical-match.physicalMm)>1e-6||
      Math.abs(subject.persistence-match.persistenceMm)>1e-6)return [];
    const key=subject.field+"/"+subject.season+"/"+match.targetDay;
    if(seen.has(key))return [];
    seen.add(key);
    return [{...subject,validation:{id:row.matchId,day:match.targetDay,availableAt:iso(row.matchAvailable),observed:match.observedMm,
      measurement:match.measurementId,irrigation:match.irrigationId}}];
  });
  return {valid,truncated:rows.length>cap};
}

type Consent={version:number;allowed:boolean;geometry:string;updatedAt:Date|string};
export async function readConsent(tx:SqlClient,scope:Scope) {
  const [row]=(await tx.query(`select version,allowed,geometry,updated_at as "updatedAt"
    from field_learning.earth_consent where org_id=$1 and field_id=$2`,[scope.org,scope.field])).rows as unknown as Consent[];
  return {version:row?.version??0,allowed:row?.allowed===true&&row.geometry===scope.geometry,updatedAt:row?.updatedAt??null};
}
export async function changeConsent(tx:SqlClient,scope:Scope,actor:string,allowed:boolean,expected:number) {
  await tx.query("select id from organizations where id=$1 for update",[scope.org]);
  const old=await readConsent(tx,scope);
  if(old.version!==expected)throw fail("EARTH_CONSENT_CHANGED","Paylaşım izni değişti. Ekranı yenile.",409);
  const version=expected+1;
  const values=[scope.org,scope.field,scope.geometry,version,allowed,actor];
  await tx.query(`insert into field_learning.earth_consent(org_id,field_id,geometry,version,allowed,actor_id)
    values($1,$2,$3,$4,$5,$6) on conflict(org_id,field_id) do update set
    geometry=excluded.geometry,version=excluded.version,allowed=excluded.allowed,actor_id=excluded.actor_id,updated_at=clock_timestamp()`,values);
  await tx.query(`insert into field_learning.earth_consent_events(org_id,field_id,geometry,version,allowed,actor_id)
    values($1,$2,$3,$4,$5,$6)`,values);
  return readConsent(tx,scope);
}

export function releasePeriod(date:Date) {
  const month=Math.floor(date.getUTCMonth()/3)*3;
  return {key:date.getUTCFullYear()+"-Q"+(month/3+1),cutoff:new Date(Date.UTC(date.getUTCFullYear(),month,1)).toISOString()};
}
type Published = NonNullable<ReturnType<typeof publicAggregate>>;

export async function readSharedSummary(tx:SqlClient,now:Date) {
  await tx.query("select set_config('agromax.earth_release','true',true)");
  const [record]=(await tx.query(`select summary,members from field_learning.earth_releases where period=$1`,[releasePeriod(now).key])).rows;
  if(!record)return null;
  const members=record.members as Published["members"];
  const current=(await tx.query(`select c.org_id,c.field_id,c.version,c.geometry,f.body
    from field_learning.earth_consent c join farm_records f on f.user_id=c.org_id and f.id=c.field_id and f.kind='field'
    where c.allowed and c.field_id=any($1::text[])`,[members.map(member=>member.field)])).rows;
  const stillAllowed=members.every(member=>current.some(row=>{
    if(row.org_id!==member.org||row.field_id!==member.field||row.version!==member.version||row.geometry!==member.geometry)return false;
    const field=JSON.parse(String(row.body));
    return realParcel(field)&&geometryHash(field.geometry)===member.geometry;
  }));
  // Suppress a withdrawn cohort completely. Do not issue a second variant for the same period.
  if(!stillAllowed)return null;
  const [previous]=(await tx.query("select current_setting('agromax.terra_org',true) as scope")).rows;
  try {
    for(const org of new Set(members.map(member=>member.org))) {
      const required=members.filter(member=>member.org===org&&member.datasets?.length)
        .flatMap(member=>member.datasets!.map(id=>({field:member.field,id})));
      if(!required.length)continue;
      await tx.query("select set_config('agromax.terra_org',$1,true)",[org]);
      const [state]=(await tx.query(`select count(*) as valid from jsonb_to_recordset($2::jsonb) as needed(field text,id text)
        join terra_brain.datasets dm on dm.org_id=$1 and dm.field_id=needed.field and dm.id=needed.id
        where ${activeDatasetAt("dm","$3")}`,[org,JSON.stringify(required),now.toISOString()])).rows;
      if(Number(state?.valid)!==required.length)return null;
    }
  } finally {
    await tx.query("select set_config('agromax.terra_org',$1,true)",[previous?.scope??""]);
  }
  return {period:releasePeriod(now).key,...record.summary as Published["summary"]};
}

export async function publishEarthRelease(store:Store,now=new Date()) {
  const {key,cutoff}=releasePeriod(now);
  return store.transaction(async tx=>{
    await tx.query("set transaction isolation level repeatable read");
    await tx.query("select set_config('agromax.earth_release','true',true)");
    if((await tx.query("select 1 from field_learning.earth_releases where period=$1",[key])).rows.length)return {period:key,state:"sealed"};
    const optIns=(await tx.query(`select c.org_id,c.field_id,c.version,c.geometry,f.body
      from field_learning.earth_consent c join farm_records f on f.user_id=c.org_id and f.id=c.field_id and f.kind='field'
      where c.allowed and c.updated_at<=$1::timestamptz order by c.org_id,c.field_id limit 1201`,[cutoff])).rows;
    if(optIns.length>1200)return {period:key,state:"capacity"};
    const candidates:ReleaseCandidate[]=[];
    const orgs=[...new Set(optIns.map(item=>String(item.org_id)))];
    for(const org of orgs) {
      await tx.query("select set_config('agromax.terra_org',$1,true)",[org]);
      const history=await readHistory(tx,org,cutoff);
      if(history.truncated)continue;
      for(const entry of optIns.filter(item=>item.org_id===org)) {
        const latest=history.valid.find(item=>item.field===entry.field_id&&item.geometry===entry.geometry&&
          item.validation.day>=addDays(cutoff.slice(0,10),-730));
        if(!latest)continue;
        candidates.push({org,field:latest.field,version:Number(entry.version),geometry:latest.geometry,
          season:latest.season,footprint:latest.footprint,depletion:latest.validation.observed/latest.profile.capacity,
          datasets:[latest.validation.measurement,latest.validation.irrigation]});
      }
    }
    const aggregate=publicAggregate(candidates);
    if(!aggregate)return {period:key,state:"suppressed"};
    const inserted=await tx.query(`insert into field_learning.earth_releases(period,summary,members)
      values($1,$2::jsonb,$3::jsonb) on conflict(period) do nothing returning period`,
      [key,JSON.stringify(aggregate.summary),JSON.stringify(aggregate.members)]);
    return {period:key,state:inserted.rows.length?"published":"sealed"};
  });
}

type ObservedIntervention = {
  run:string; field:string; option:string; day:string; observedMm:number; changeMm:number;
  grossMm:number; measurement:string; irrigation:string; estimatedVolumeM3:number|null; estimatedCostMinor:number|null;
};
async function interventionEvidence(tx:SqlClient,scope:Scope,target:Subject) {
  const cutoff=target.issuedAt;
  const rows=(await tx.query(`select ${columns},t.id as "twinId",t.result as twin,t.manifest #> '{forecast,initialMm}' as initial,
      o.digest as "outcomeDigest",o.result as outcome,o.created_at as "outcomeAt",f.body
    from field_learning.dynamic_twin_outcomes o
    join field_learning.dynamic_twin_runs t on t.org_id=o.org_id and t.field_id=o.field_id and t.id=o.run_id
    join field_learning.pilot_reports r on r.org_id=t.org_id and r.field_id=t.field_id and r.id=t.report_id and r.geometry=t.geometry
    join farm_records f on f.user_id=r.org_id and f.id=r.field_id and f.kind='field'
    join terra_brain.datasets dm on dm.org_id=t.org_id and dm.field_id=t.field_id and dm.id=o.result->>'measurement'
    join terra_brain.datasets di on di.org_id=t.org_id and di.field_id=t.field_id and di.id=o.result->>'irrigation'
    where t.org_id=$1 and t.field_id<>$2 and not r.synthetic and t.manifest->>'synthetic'='false'
      and o.created_at<=$3::timestamptz and t.created_at<=$3::timestamptz and r.issued_at<=$3::timestamptz
      and ${activeDatasetAt("dm","$3")} and ${activeDatasetAt("di","$3")}
    order by o.created_at desc,t.id limit 181`,[scope.org,scope.field,cutoff])).rows as unknown as
    (RawReport&{twinId:string;body:string;initial:number;outcomeDigest:string;outcomeAt:Date|string;
      twin:{areaM2:number;options:{key:string;plan:{date:string;grossMm:number}[];bill?:{totalMinor:number;volumeLiters:number}}[]};
      outcome:{day:string;option:string;observedMm:number;measurement:string;irrigation:string}})[];
  const candidates:Historical[]=[];
  const records=new Map<string,ObservedIntervention>();
  const measurements=new Set<string>();
  for(const row of rows.slice(0,180)) {
    const parcel=JSON.parse(row.body);
    if(!realParcel(parcel)||geometryHash(parcel.geometry)!==row.geometry)continue;
    const subject=projectSubject(row),measurement=row.outcome;
    if(!subject||!measurement||measurement.day!==addDays(subject.day,3)||!Number.isFinite(measurement.observedMm)||
      measurement.observedMm<0||measurement.observedMm>subject.profile.capacity||!Number.isFinite(row.initial))continue;
    const option=row.twin?.options.find(value=>value.key===measurement.option);
    if(!option)continue;
    const key=[row.field,measurement.day,measurement.measurement,measurement.irrigation].join("/");
    if(measurements.has(key))continue;
    measurements.add(key);
    const id=row.outcomeDigest;
    const window=option.plan.filter(value=>value.date<=measurement.day);
    const appliesLater=option.plan.some(item=>item.date>measurement.day&&item.grossMm>0);
    const grossMm=window.reduce((sum,item)=>sum+item.grossMm,0);
    records.set(id,{run:row.twinId,field:row.field,option:measurement.option,day:measurement.day,observedMm:measurement.observedMm,
      changeMm:measurement.observedMm-row.initial,grossMm,measurement:measurement.measurement,irrigation:measurement.irrigation,
      estimatedVolumeM3:option.bill&&!appliesLater?option.bill.volumeLiters/1000:null,
      estimatedCostMinor:option.bill&&!appliesLater?option.bill.totalMinor:null});
    candidates.push({...subject,validation:{id,day:measurement.day,availableAt:iso(row.outcomeAt),observed:measurement.observedMm,
      measurement:measurement.measurement,irrigation:measurement.irrigation}});
  }
  const selected=selectAnalogues(target,candidates,"water").matched.map(({row})=>records.get(row.validation.id)!);
  const groups=[false,true].map(watered=>{
    const found=selected.filter(item=>(item.grossMm>0)===watered);
    return {watered,sites:found.length,medianGrossMm:found.length>=3?median(found.map(item=>item.grossMm)):null,
      medianChangeMm:found.length>=3?median(found.map(item=>item.changeMm)):null};
  });
  return {records:selected,groups,truncated:rows.length>180,interpretation:"observational"};
}


export async function prepareEarthStudy(tx:SqlClient,scope:Scope,question:EarthQuestion,now:string) {
  const [raw]=(await tx.query(`select ${columns} from field_learning.pilot_reports r
    join farm_records f on f.user_id=r.org_id and f.id=r.field_id and f.kind='field'
    where r.org_id=$1 and r.field_id=$2 and r.geometry=$3 and not r.synthetic
      and r.issued_at<=$4::timestamptz and r.manifest->>'eligible'='true'
    order by r.issued_at desc,r.id desc limit 1`,[scope.org,scope.field,scope.geometry,now])).rows as unknown as RawReport[];
  const target=raw?projectSubject(raw):null;
  const history=target?await readHistory(tx,scope.org,target.issuedAt):{valid:[],truncated:false};
  const transfer=target&&question==="water"?transferAssessment(history.valid,history.truncated):null;
  const analogues=target?compareFields(target,history.valid,question):null;
  if (analogues&&transfer?.state!=="review_ready") analogues.shadowMm=null;
  const archived=target&&question==="water"?await interventionEvidence(tx,scope,target):null;
  const [discovery]=target ? (await architectDiscovery(tx,scope,now)).filter(item=>!item.synthetic&&item.current&&item.region?.point) : [];
  const [twin]=target?(await tx.query(`select id from field_learning.dynamic_twin_runs where org_id=$1 and field_id=$2
    and geometry=$3 and report_id=$4 and manifest->>'synthetic'='false' and created_at<=$5::timestamptz order by created_at desc limit 1`,
    [scope.org,scope.field,scope.geometry,target.id,now])).rows:[];
  const state=!target||analogues?.state!=="observational"?"needs_data":"research";
  const safeTarget=target&&((({footprint:_excluded,...rest}:Subject)=>rest)(target));
  const prospective=question==="water"?forwardReadiness(await getEarthProtocol(tx,scope,target?.issuedAt??now),history.valid,history.truncated):null;
  return {method:earthMethod,question,prospective,state,target:safeTarget,analogues,transfer,archived,
    cutoff:target?.issuedAt??null,truncated:history.truncated,scope:{field:scope.field,geometry:scope.geometry},
    missing:!target?["Güncel sınırda uygun Trakya kışlık buğdayı pilot raporu ve kesintisiz 7 günlük su bütçesi"]:
      [...(question==="cover"&&!target.profile.index?["Aynı yöntemle alınmış, kalite eşiğini geçen iki NDVI gözlemi"]:[]),
        ...(analogues?.state==="needs_data"?["En az 3 coğrafi olarak bağımsız, koşulları benzer parsel ve geçerli saha eşleşmesi"]:[])],
    discovery:discovery?{id:discovery.id,analysis:discovery.analysis,point:discovery.region?.point,reference:discovery.region?.reference}:null,
    twin:twin?String(twin.id):null,
    nextStep:question==="water"?(discovery?"İşaretli bölgede ve karşılaştırma noktasında güncel kök bölgesi nemini ölç.":"Parselde güncel kök bölgesi nem profilini ölç."):(discovery?"Aynı gelişim döneminde hedef ve karşılaştırma alanındaki bitki örtüsünü ölç.":"Parselde güncel bitki örtüsü gözlemini kaydet.")};
}

type Study=Awaited<ReturnType<typeof prepareEarthStudy>>;
export async function saveEarthStudy(tx:SqlClient,scope:Scope,actor:string,receipt:Study) {
  if(!receipt.target)throw fail("EARTH_INPUT_MISSING","Koşum için doğrulanmış parsel profili gerekiyor.",422);
  const digest=fingerprint(receipt);
  const [row]=(await tx.query(`insert into field_learning.earth_runs(org_id,id,field_id,geometry,question,digest,receipt,actor_id)
    values($1,$2,$3,$4,$5,$6,$7::jsonb,$8) on conflict(org_id,field_id,digest) do nothing returning id`,
    [scope.org,uid(),scope.field,scope.geometry,receipt.question,digest,JSON.stringify(receipt),actor])).rows;
  if(row)return String(row.id);
  return String((await tx.query(`select id from field_learning.earth_runs where org_id=$1 and field_id=$2 and digest=$3`,
    [scope.org,scope.field,digest])).rows[0]!.id);
}

export async function readEarthStudy(tx:SqlClient,scope:Scope,id:string) {
  const [row]=(await tx.query(`select geometry,created_at as "createdAt",digest,receipt from field_learning.earth_runs
    where org_id=$1 and field_id=$2 and id=$3`,[scope.org,scope.field,id])).rows;
  if(!row)throw fail("EARTH_RUN_NOT_FOUND","Ağ incelemesi bu parselde bulunamadı.",404);
  const study=row.receipt as Study;
  if(fingerprint(study)!==row.digest||!earthHistoricalMethods.has(study.method))throw fail("EARTH_RUN_INVALID","Kayıtlı incelemenin özeti doğrulanamadı.",409);
  const operations=(await tx.query(`select id,state,plan->>'title' as title,case when jsonb_typeof(outcome)='object' then outcome-'photo' end as outcome
    from field_learning.farm_operations where org_id=$1 and field_id=$2 and plan->>'earthRun'=$3 order by created_at desc limit 30`,
    [scope.org,scope.field,id])).rows;
  const target=study.target;
  const checked=target&&study.question==="water"&&target.physical!==null&&row.geometry===scope.geometry?
    (await readHistory(tx,scope.org,new Date().toISOString(),scope.field)).valid.find(item=>item.id===target.id) : null;
  const observed=checked?{...checked.validation,baselineErrorMm:target!.physical!-checked.validation.observed,
    state:checked.validation.observed>=target!.threshold?"threshold_met":"below_threshold",
    thresholdMm:target!.threshold, shadowErrorMm:study.analogues?.shadowMm==null?null:study.analogues.shadowMm-checked.validation.observed}:null;
  return {id,receipt:study,digest:row.digest,current:row.geometry===scope.geometry,
    actionable:row.geometry===scope.geometry&&!!target&&addDays(target.day,7)>=new Date().toISOString().slice(0,10),createdAt:iso(row.createdAt as Date|string),operations,observed};
}

export async function verifyEarthHandoff(tx:SqlClient,scope:Scope,id:string,discovery:string|undefined,geometry:unknown,now:string) {
  const data=await readEarthStudy(tx,scope,id);
  const target=data.receipt.target;
  if(!data.current||!target||addDays(target.day,7)<now.slice(0,10))
    throw fail("EARTH_RUN_STALE","Ağ incelemesinin saha kontrol süresi doldu. Yeni inceleme oluştur.",409);
  if(discovery&&(data.receipt.discovery?.id!==discovery||!data.receipt.discovery.point||!containsPoint(geometry,data.receipt.discovery.point)))
    throw fail("EARTH_DISCOVERY_MISMATCH","Harita bulgusu bu incelemeye ait değil.",409);
  return {instruction:data.receipt.nextStep,expires:addDays(target.day,7)};
}
