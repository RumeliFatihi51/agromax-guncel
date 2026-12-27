import {profileForCrop} from "./crop-intelligence/catalog";
import { addDays } from "./water-pilot";
import { scoped } from "../terra-brain/service";
import type { SqlClient, Store } from "../db/store";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import { geometryHash } from "../../server/analysis-jobs.js";
import { projectSubject, readHistory } from "./earth-store";
import { collectPeers, cohortKey, profileFor, regionalBacktest, regionalPolicy, weekFor,
  type PeerCase, type Texture, type WeeklyRelease } from "./regional-intelligence-engine";

export const regionalNotFound=()=>new DomainError("REGIONAL_NOT_FOUND","Parsel veya bölgesel kayıt bulunamadı.",404);
const conflict=(message:string)=>new DomainError("REGIONAL_CONFLICT",message,409);
const maxRows=5000;
const columnList=`r.org_id as org,r.field_id as field,r.id,r.report_id as report,r.geometry,r.consent_version as version,r.season,r.cohort,r.profile,
  r.satellite,r.local_alert as "localAlert",r.enrolled_at as "enrolledAt",r.reviewed_at as "reviewedAt",r.outcome,r.notification`;
type Stored=PeerCase&{report:string;notification:{week:string;kind:string}|null};
const asISO=(value:unknown)=>new Date(String(value)).toISOString();
const materialize=(row:Record<string,unknown>)=>({...row,enrolledAt:asISO(row.enrolledAt),
  reviewedAt:row.reviewedAt?asISO(row.reviewedAt):null}) as Stored;
const publicRecord=(row:Stored)=>({id:row.id,report:row.report,season:row.season,enrolledAt:row.enrolledAt,reviewedAt:row.reviewedAt,
  satellite:row.satellite,localAlert:row.localAlert,outcome:row.outcome?{day:row.outcome.day,state:row.outcome.state}:null,
  notice:row.notification,profile:publicProfile(row.profile)});
const publicProfile=({block:_discard,...rest}:PeerCase["profile"])=>rest;
const real=(raw:unknown,geometry:string)=>{
  const value=JSON.parse(String(raw));
  return !value.deletedAt&&!value.demo&&!value.synthetic&&geometryHash(value.geometry)===geometry;
};

export async function consent(tx:SqlClient,org:string) {
  const [row]=(await tx.query("select allowed,version,at from field_learning.regional_consent where org_id=$1",[org])).rows;
  return {allowed:row?.allowed===true,version:Number(row?.version??0),at:row?.at??null};
}
export async function changeRegionalConsent(tx:SqlClient,org:string,actor:string,allowed:boolean,expected:number) {
  await tx.query("select id from organizations where id=$1 for no key update",[org]);
  const current=await consent(tx,org);
  if(current.version!==expected)throw conflict("Paylaşım izni değişti. Güncel durumu aç.");
  if(current.allowed===allowed)return current;
  const [value]=(await tx.query(`insert into field_learning.regional_consent(org_id,allowed,version,actor)
    values($1,$2,$3,$4) on conflict(org_id) do update set allowed=excluded.allowed,version=excluded.version,actor=excluded.actor,at=clock_timestamp()
    returning allowed,version,at`,[org,allowed,expected+1,actor])).rows;
  await tx.query("insert into field_learning.regional_consent_history(org_id,allowed,version,actor,at) values($1,$2,$3,$4,$5)",
    [org,allowed,expected+1,actor,value!.at]);
  return value;
}

export async function latestCase(tx:SqlClient,org:string,field:string,geometry:string) {
  const [row]=(await tx.query(`select ${columnList} from field_learning.regional_cases r join field_learning.regional_consent c
    on c.org_id=r.org_id and c.allowed and c.version=r.consent_version
    where r.org_id=$1 and r.field_id=$2 and r.geometry=$3 order by r.enrolled_at desc,r.id desc limit 1`,[org,field,geometry])).rows;
  return row?materialize(row):null;
}
export async function enrollRegional(tx:SqlClient,org:string,field:string,geometry:string,soil:Texture,soilSource:string,now:Date) {
  await tx.query("select id from organizations where id=$1 for no key update",[org]);
  const share=await consent(tx,org);
  if(!share.allowed)throw conflict("Önce işletme paylaşım izni gerekli.");
  const [report]=(await tx.query(`select r.id,r.field_id as field,r.geometry,r.season,r.issued_at as "issuedAt",r.manifest,r.result,
    f.body::jsonb->>'name' as name, f.body::jsonb->>'crop' as crop from field_learning.pilot_reports r
    join farm_records f on (f.user_id,f.id)=(r.org_id,r.field_id)
    where r.org_id=$1 and r.field_id=$2 and r.geometry=$3 and not r.synthetic and r.issued_at<=$4
    order by r.issued_at desc,r.id desc limit 1`,[org,field,geometry,now])).rows;
  const subject=report&&projectSubject(report as unknown as Parameters<typeof projectSubject>[0]);
  // Readings that arrived after the issue time cannot be turned into a historical warning.
  if(!subject||subject.day!==now.toISOString().slice(0,10)||subject.physical===null)
    throw new DomainError("REGIONAL_INPUT_REQUIRED","Güncel sınırda bugüne ait tam su dengesi ve üç günlük fizik tahmini gerekli.",422);
  const [x0,y0,x1,y1]=subject.footprint;
  const crop=profileForCrop(report?.crop);
  if(crop!=="winter-wheat-fao56-v1")
    throw new DomainError("REGIONAL_CROP_DATA_REQUIRED","Bu ürün için kayıtlı ve doğrulanmış bölgesel su pilotu henüz yok. Ürün araştırması ve gelişim takvimi gerekli.",422);
  const profile=profileFor({...subject.profile,crop:String(report.crop),soil,longitude:(x0+x1)/2,latitude:(y0+y1)/2});
  const [row]=(await tx.query(`insert into field_learning.regional_cases
    (org_id,field_id,id,report_id,geometry,consent_version,season,cohort,profile,satellite,local_alert)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)
    on conflict(org_id,field_id,report_id,consent_version) do nothing returning id`,
    [org,field,uid(),subject.id,geometry,share.version,subject.season,cohortKey(profile),JSON.stringify({...profile,soilSource}),
      !!subject.profile.index,subject.physical>=subject.threshold])).rows;
  if(!row)throw conflict("Bu hesap ve izin sürümüyle parsel zaten kaydedildi.");
  return row.id;
}
export async function reviewRegional(tx:SqlClient,org:string,field:string,geometry:string,id:string,actor:string,reviewer:string,note:string,now:Date) {
  await tx.query("select id from organizations where id=$1 for no key update",[org]);
  const [row]=(await tx.query(`select ${columnList} from field_learning.regional_cases r join field_learning.regional_consent c
    on c.org_id=r.org_id and c.version=r.consent_version and c.allowed
    where (r.org_id,r.field_id,r.id,r.geometry)=($1,$2,$3,$4) for update of r`,[org,field,id,geometry])).rows;
  if(!row)throw regionalNotFound();
  if(row.reviewedAt)throw conflict("Bu ölçüm daha önce doğrulandı.");
  const history=await readHistory(tx,org,now.toISOString(),field);
  const match=history.valid.find(item=>item.id===row.report&&item.geometry===geometry);
  if(!match||history.truncated)throw new DomainError("REGIONAL_REVIEW_DATA","Aynı tahminle eşleştirilmiş, geçerli üç günlük saha ölçümü gerekli.",422);
  const outcome={day:match.validation.day,state:match.validation.observed>=match.threshold?"confirmed":"cleared",
    measurement:match.validation.measurement,match:match.validation.id,actor,reviewer,note};
  await tx.query(`update field_learning.regional_cases set outcome=$3::jsonb,reviewed_at=clock_timestamp()
    where org_id=$1 and id=$2`,[org,id,JSON.stringify(outcome)]);
  return {id,state:outcome.state};
}

async function withRegionalReader<T>(tx:SqlClient,run:()=>Promise<T>) {
  await tx.query("select set_config('agromax.regional_service','yes',true)");
  try{return await run();}finally{await tx.query("select set_config('agromax.regional_service','',true)");}
}
async function regionalInputs(tx:SqlClient,cohort?:string) {
  const rows=(await tx.query(`select ${columnList},f.body from field_learning.regional_cases r
    join field_learning.regional_consent c on (c.org_id,c.version)=(r.org_id,r.consent_version) and c.allowed
    join farm_records f on (f.user_id,f.id)=(r.org_id,r.field_id)
    where r.reviewed_at is not null and r.reviewed_at>=now()-interval '5 years'
      and ($1::text is null or r.cohort=$1)
    order by r.reviewed_at desc,r.id limit $2`,[cohort??null,maxRows+1])).rows;
  return {limited:rows.length>maxRows,cases:rows.slice(0,maxRows).filter(row=>real(row.body,String(row.geometry))).map(materialize)};
}
function reportFor(input:Awaited<ReturnType<typeof regionalInputs>>,now:Date){
  return regionalBacktest(input.cases,now.toISOString(),input.limited);
}
async function sealedWeek(tx:SqlClient,cohort:string,week:string,inputs?:PeerCase[]) {
  let [row]=(await tx.query("select members,summary from field_learning.regional_weekly where cohort=$1 and week=$2",[cohort,week])).rows;
  if(!row){
    const historical=inputs?{cases:inputs,limited:false}:await regionalInputs(tx,cohort);
    const sealed=historical.limited?{members:[],summary:null}:collectPeers(cohort,week,historical.cases);
    [row]=(await tx.query(`insert into field_learning.regional_weekly(cohort,week,members,summary)
      values($1,$2,$3::jsonb,$4::jsonb) on conflict do nothing returning members,summary`,
      [cohort,week,JSON.stringify(sealed.members),JSON.stringify(sealed.summary)])).rows;
    if(!row)[row]=(await tx.query("select members,summary from field_learning.regional_weekly where cohort=$1 and week=$2",[cohort,week])).rows;
  }
  const release=row as unknown as WeeklyRelease|undefined;
  if(!release?.summary)return null;
  const verified=(await tx.query(`select r.id,f.body,r.geometry from jsonb_to_recordset($1::jsonb) m(org text,field text,id text,geometry text,version int)
    join field_learning.regional_consent c on c.org_id=m.org and c.allowed and c.version=m.version
    join field_learning.regional_cases r on (r.org_id,r.id,r.field_id,r.geometry,r.consent_version)=(m.org,m.id,m.field,m.geometry,m.version)
    join farm_records f on (f.user_id,f.id)=(m.org,m.field)`,[JSON.stringify(release.members)])).rows;
  if(verified.length!==release.members.length||verified.some(row=>!real(row.body,String(row.geometry))))return null;
  return release.summary;
}
export const alertText="Benzer koşullardaki tarlalarda su stresi doğrulandı. Bu hafta kök bölgesi nemini kontrol et.";
const active=(row:Stored,day:string)=>row.enrolledAt.slice(0,10)>=weekFor(day)&&day<=addDays(row.enrolledAt.slice(0,10),3)&&!row.outcome;
async function recordNotice(tx:SqlClient,org:string,id:string,week:string) {
  await tx.query("select pg_advisory_xact_lock(hashtext($1))",["regional-notice:"+org]);
  const alert={week,kind:"water_stress"};
  await tx.query(`update field_learning.regional_cases r set notification=$3::jsonb
    where r.org_id=$1 and r.id=$2 and r.notification is null and r.outcome is null
      and exists(select 1 from field_learning.regional_consent c where c.org_id=r.org_id and c.version=r.consent_version and c.allowed)
      and not exists(select 1 from field_learning.regional_cases old where (old.org_id,old.field_id)=(r.org_id,r.field_id)
        and old.notification->>'week'=$4)`,[org,id,JSON.stringify(alert),week]);
  return alert;
}
export async function regionalField(tx:SqlClient,org:string,field:string,geometry:string,now:Date) {
  const share=await consent(tx,org);
  const day=now.toISOString().slice(0,10),week=weekFor(day);
  const row=share.allowed?await latestCase(tx,org,field,geometry):null;
  const history=(await tx.query(`select ${columnList} from field_learning.regional_cases r
    where org_id=$1 and field_id=$2 and notification is not null order by enrolled_at desc,id desc limit 30`,[org,field])).rows.map(materialize);
  const pending=share.allowed?(await tx.query(`select ${columnList} from field_learning.regional_cases r
    where org_id=$1 and field_id=$2 and geometry=$3 and consent_version=$4 and outcome is null
    order by enrolled_at desc,id desc limit 30`,[org,field,geometry,share.version])).rows.map(materialize)
    .map(item=>({id:item.id,enrolledAt:item.enrolledAt})):[];
  if(!row)return {consent:share,case:null,cluster:null,alert:null,report:null,pending,history:history.map(publicRecord)};
  const score=await withRegionalReader(tx,async()=>{
    const inputs=await regionalInputs(tx);
    const report=reportFor(inputs,now);
    const cluster=active(row,day)&&!inputs.limited?await sealedWeek(tx,row.cohort,week,inputs.cases):null;
    return {report,cluster};
  });
  let alert=null;
  if(score.cluster&&score.report.state==="eligible"&&!row.localAlert&&active(row,day)){
    alert=await recordNotice(tx,org,row.id,week);
  }
  // Diagnostics with a small holdout or small subgroup are withheld as well.
  const publicReport=score.report.farms>=regionalPolicy.minimumFarms&&score.report.pairs>=regionalPolicy.minimumPairs?
    {...score.report,bySoil:score.report.bySoil.filter(item=>item.pairs>=10&&item.farms>=regionalPolicy.k).map(({soil,local,regional})=>({
      soil,localFalseAlarm:local.fp+local.tn>=10?local.falseAlarm:null,
      regionalFalseAlarm:regional.fp+regional.tn>=10?regional.falseAlarm:null,
    }))}:{state:score.report.state,maximumFalseAlarm:regionalPolicy.maximumFalseAlarm};
  return {consent:share,case:publicRecord(row),cluster:score.cluster,alert,report:publicReport,pending,history:history.map(publicRecord)};
}

type ClusterView={summary:NonNullable<WeeklyRelease["summary"]>;alert:boolean};
/** Only public bands leave the privileged aggregation transaction. */
export async function regionalClusters(tx:SqlClient,rows:{farm:string;field:string;geometry:string|null}[],allowedOrgs:string[],now:Date) {
  const result=new Map<string,ClusterView>();
  if(!rows.length||!allowedOrgs.length)return result;
  const day=now.toISOString().slice(0,10),week=weekFor(day);
  return withRegionalReader(tx,async()=>{
    const candidates=(await tx.query(`select distinct on(r.field_id) ${columnList}
      from field_learning.regional_cases r join field_learning.regional_consent c on c.org_id=r.org_id and c.version=r.consent_version and c.allowed
      where r.org_id=any($1::text[]) and r.field_id=any($2::text[]) and r.enrolled_at>=$3::date
      order by r.field_id,r.enrolled_at desc,r.id desc`,[allowedOrgs,rows.map(row=>row.field),week])).rows.map(materialize);
    if(!candidates.length)return result;
    const inputs=await regionalInputs(tx);
    if(inputs.limited)return result;
    const allowed=reportFor(inputs,now).state==="eligible";
    const geometry=new Map(rows.map(row=>[row.field,row.geometry]));
    const clusters=new Map<string,Awaited<ReturnType<typeof sealedWeek>>>();
    for(const row of candidates){
      if(!active(row,day)||geometry.get(row.field)!==row.geometry)continue;
      if(!clusters.has(row.cohort))clusters.set(row.cohort,await sealedWeek(tx,row.cohort,week,inputs.cases));
      const summary=clusters.get(row.cohort);
      if(summary)result.set(row.field,{summary,alert:allowed&&!row.localAlert});
    }
    return result;
  });
}

export async function regionalTriage(tx:SqlClient,rows:{farm:string;field:string;geometry:string|null}[],allowedOrgs:string[],now:Date) {
  const clusters=await regionalClusters(tx,rows,allowedOrgs,now);
  return new Set([...clusters].flatMap(([field,row])=>row.alert?[field]:[]));
}
export async function regionalOverview(tx:SqlClient,org:string,now:Date) {
  if(!(await consent(tx,org)).allowed)return {items:[],truncated:false};
  const week=weekFor(now.toISOString().slice(0,10));
  const rows=(await tx.query(`select f.id as field,f.body from farm_records f
    where f.user_id=$1 and f.kind='field' and f.body::jsonb->>'deletedAt' is null
      and coalesce(f.body::jsonb->>'demo','false')<>'true' and coalesce(f.body::jsonb->>'synthetic','false')<>'true'
      and exists(select 1 from field_learning.regional_cases r join field_learning.regional_consent c
        on (c.org_id,c.version)=(r.org_id,r.consent_version) and c.allowed
        where (r.org_id,r.field_id)=(f.user_id,f.id) and r.enrolled_at >= $2::date and r.outcome is null)
    order by f.id limit 201`,[org,week])).rows;
  const parcels=rows.slice(0,200).map(row=>{
    const parcel=JSON.parse(String(row.body));
    return {farm:org,field:String(row.field),name:String(parcel.name??""),geometry:parcel.geometry?geometryHash(parcel.geometry):null};
  });
  const matches=await regionalClusters(tx,parcels,[org],now);
  return {items:parcels.flatMap(({field,name})=>{
    const value=matches.get(field);
    return value?[{field,name,...value}]:[];
  }),truncated:rows.length>200};
}
export async function workRegionalIntelligence(store:Store,org:string,now=new Date()){
  return scoped(store,org,async tx=>{
    if(!(await consent(tx,org)).allowed)return false;
    const week=weekFor(now.toISOString().slice(0,10));
    const candidates=(await tx.query(`select distinct on(r.field_id) ${columnList},f.body
      from field_learning.regional_cases r join field_learning.regional_consent c on c.org_id=r.org_id and c.version=r.consent_version and c.allowed
      join farm_records f on (f.user_id,f.id)=(r.org_id,r.field_id)
      where r.org_id=$1 and r.enrolled_at>=$2::date and r.outcome is null
        and not exists(select 1 from field_learning.regional_cases old where (old.org_id,old.field_id)=(r.org_id,r.field_id)
          and old.notification->>'week'=$2::text)
      order by r.field_id,r.enrolled_at desc,r.id desc limit 40`,[org,week])).rows
      .filter(row=>real(row.body,String(row.geometry))).map(materialize);
    const targets=candidates.map(row=>({farm:org,field:row.field,geometry:row.geometry}));
    const eligible=await regionalTriage(tx,targets,[org],now);
    for(const row of candidates)if(eligible.has(row.field))await recordNotice(tx,org,row.id,week);
    return eligible.size>0;
  });
}
