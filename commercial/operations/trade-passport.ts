import type {Store,SqlClient} from "../db/store";
import {geometryHash} from "../../server/analysis-jobs.js";
import {fingerprint} from "../terra-brain/kernel";
import {computeReport,type Manifest as RoiManifest} from "./roi-mrv/model";
import {seasonPackage,simulateSeason,type SeasonManifest} from "./season-finance-model";
import {audit,blocked,lockOrg,missing,readTrade,reader,send,userBlocked} from "./trade-core";
import {scoped} from "../terra-brain/service";

export type Passport={org_id:string;field_id:string;id:string;geometry:string;tier:number;version:number;region:string};
export async function getPassport(tx:SqlClient,id:string){
  const [row]=(await tx.query("select * from trade.passports where id=$1",[id])).rows;
  return row as unknown as Passport|undefined;
}
const allowedCrop=new Set(["wheat","barley","corn","maize","sunflower","rice","fruit","vegetable","cotton","olive","grape",
  "buğday","kışlık buğday","arpa","mısır","ayçiçeği","çeltik","pamuk","zeytin","üzüm","çilek","kanola","patates"]);
const grade=(n:number)=>n<.35?"low":n<.7?"medium":"high";
const badge=(passport:Passport,code:string,proof:string,method:string)=>{
  const receipt={schema:"agromax-trade-badge-v1",passport:passport.id,code,method,
    commitment:fingerprint({passport:passport.id,method,geometry:passport.geometry,proof})};
  return {...receipt,digest:fingerprint(receipt)};
};
const current=(body:Record<string,unknown>,geometry:string)=>!body.demo&&!body.synthetic&&!body.deletedAt&&body.geometry&&geometryHash(body.geometry)===geometry;
const source=(id:unknown,method:unknown)=>String(id)+":"+String(method);

export async function passportPayload(tx:SqlClient,p:Passport,tier:number){
  // Switch the data read to the passport owner after access has already been decided.
  await tx.query("select set_config('agromax.terra_org',$1,true)",[p.org_id]);
  await reader(tx,false);
  const [record]=(await tx.query("select body from farm_records where user_id=$1 and id=$2 and kind='field'",[p.org_id,p.field_id])).rows;
  const field=record?JSON.parse(String(record.body)):null;
  if(!field||!current(field,p.geometry))throw missing();
  const args=[p.org_id,p.field_id,p.geometry];
  const [match]=(await tx.query(`select m.id,m.result,m.created_at,r.digest as report_digest,d.digest as measurement_digest
    from field_learning.pilot_matches m join field_learning.pilot_reports r
    on (r.org_id,r.field_id,r.id)=(m.org_id,m.field_id,m.report_id) and not r.synthetic and r.geometry=m.geometry
    join terra_brain.datasets d on (d.org_id,d.field_id,d.id)=(m.org_id,m.field_id,m.measurement_id)
    where m.org_id=$1 and m.field_id=$2 and m.geometry=$3 and d.geometry_version=$3 and d.kind='moisture'
      and d.metadata->>'origin'='measurement' and d.metadata->>'permissionConfirmed'='true'
      and coalesce(d.metadata->>'synthetic','false')='false'
      and trim(coalesce(d.metadata->>'source','')) !~* '^(qa|demo|test|fixture|sentetik|synthetic)([[:space:]:._-]|$)'
      and jsonb_typeof(m.result->'observedMm')='number' and jsonb_typeof(m.result->'physicalMm')='number'
    order by m.created_at desc,m.id desc limit 1`,args)).rows;
  const [water]=(await tx.query(`select result,manifest,issued_at from field_learning.pilot_reports
    where org_id=$1 and field_id=$2 and geometry=$3 and not synthetic and issued_at>clock_timestamp()-interval '30 days'
    order by issued_at desc,id desc limit 1`,args)).rows;
  const review=water?.result as {water?:{capacityMm?:number;observedMm?:number;depletionMm?:number;fresh?:boolean}}|undefined;
  const waterRatio=review?.water?.fresh&&Number(review.water.capacityMm)>0?Number(review.water.observedMm??review.water.depletionMm)/Number(review.water.capacityMm):null;
  const [vegetation]=(await tx.query(`select j.id, j.result::jsonb as analysis
    from farm_analysis_jobs j join job_executions x on x.job_id=j.id
    where j.user_id=$1 and j.field_id=$2 and j.state='completed' and j.geometry_hash=$3
      and x.plan->>'provider' in ('cdse','sentinelhub') and j.result::jsonb->>'method'='s2-l2a-v3'
      and x.completed_at>clock_timestamp()-interval '30 days' order by x.completed_at desc limit 1`,args)).rows;
  const analysis=vegetation?.analysis as {observations?:Array<{from:string;stats?:{NDVI?:{mean:number;coverage:number}}}>}|undefined;
  const latest=analysis?.observations?.filter(x=>x.stats?.NDVI?.coverage!==undefined&&x.stats.NDVI.coverage>=.7&&
    Date.parse(x.from)>Date.now()-30*86400_000).at(-1)?.stats?.NDVI;
  const vegetationScore=latest&&Number.isFinite(latest.mean)?Math.round(Math.max(0,Math.min(1,latest.mean))*100):null;
  const [season]=(await tx.query(`select s.profile_config->'calendar' as calendar from field_learning.zone_seasons s
    join field_learning.zone_boundaries b on (s.org_id,s.field_id,s.boundary_id)=(b.org_id,b.field_id,b.id)
    where s.org_id=$1 and s.field_id=$2 and b.field_revision=$3 and b.state='active'
    and s.profile_config ? 'calendar'
    order by s.sowing_day desc,s.id desc limit 1`,args)).rows;
  const day=new Date().toISOString().slice(0,10);
  const calendar=season?.calendar as {sowing:string;development:string;mid:string;late:string;end:string}|null;
  const phase=calendar&&day>=calendar.sowing&&day<=calendar.end?
    day<calendar.development?"initial":day<calendar.mid?"development":day<calendar.late?"mid":"late":null;
  const [spray]=(await tx.query(`select p.id,p.version,p.outcome from field_learning.application_plans p
    where p.org_id=$1 and p.field_id=$2 and p.geometry=$3 and p.state='completed' and p.plan->>'kind'='protection'
    and jsonb_typeof(p.plan->'approval')='object'
    and exists(select 1 from jsonb_array_elements(p.outcome->'zones') zone
      join farm_platform_records obs on obs.user_id=p.org_id and obs.field_id=p.field_id and obs.id=zone #>> '{linked,id}'
       and obs.status<>'archived' and obs.kind='observation' and obs.body::jsonb #>> '{fieldSnapshot,geometryHash}'=$3
      where zone->>'disposition' in ('done','partial') and (zone->>'areaHa')::numeric>0)
    order by p.updated_at desc,p.id desc limit 1`,args)).rows;
  const [mrv]=(await tx.query(`select id,manifest,digest,result_digest from field_learning.roi_mrv_reports
    where org_id=$1 and field_id=$2 and geometry=$3 and kind='mrv' and boundary_id='parcel'
    order by created_at desc,id desc limit 1`,args)).rows;
  const mrvVerified=mrv?computeReport(mrv.manifest as RoiManifest):null;
  const mrvSummary=mrvVerified?.digest===mrv?.digest&&mrvVerified?.resultDigest===mrv?.result_digest&&mrvVerified?.result.kind==="mrv"?mrvVerified.result:null;
  const badges=[
    ...(match?[badge(p,"water_balance",source(match.report_digest,match.measurement_digest),"measured-root-match-v1")]:[]),
    ...(spray?[badge(p,"controlled_application",source(spray.id,spray.version),"2A-reviewed-completion")]:[]),
    ...(vegetation&&vegetationScore!==null&&match?[badge(p,"satellite_field",source(vegetation.id,match.measurement_digest),"current-satellite-and-measurement")]:[]),
    ...(mrv&&mrvSummary?[badge(p,"mrv_report",String(mrv.result_digest),"2C-mrv")]:[]),
  ];
  const crop=String(field.crop??"").toLocaleLowerCase("tr");
  const output={schema:"agromax-field-passport-v1",id:p.id,tier,region:p.region,crop:allowedCrop.has(crop)?crop:null,phase,
    waterStress:waterRatio!==null&&Number.isFinite(waterRatio)?grade(waterRatio):null,vegetation:vegetationScore!==null?"observed":null,vegetationScore,badges};
  if(tier<2)return output;
  const [offer]=(await tx.query(`select e.data->'harvest' as harvest,e.opens,e.closes
    from field_learning.clearing_entries e join field_learning.clearing_consent c on c.org_id=e.org_id and c.allowed and c.version=e.consent_version
    where e.org_id=$1 and e.field_id=$2 and e.data->>'geometry'=$3 and e.state='open' and e.closes>clock_timestamp()
      and e.data->'harvest' is not null and e.data->'harvest' <> 'null'::jsonb order by e.created_at desc limit 1`,args)).rows;
  const [roi]=(await tx.query(`select manifest,digest,result_digest from field_learning.roi_mrv_reports
    where org_id=$1 and field_id=$2 and geometry=$3 and kind='roi' and boundary_id='parcel'
    order by created_at desc limit 1`,args)).rows;
  const rm=roi?.manifest as RoiManifest|undefined,rc=rm?computeReport(rm):null;
  const range=rm&&rm.request.kind==="roi"&&rc&&rc.digest===roi?.digest&&rc.resultDigest===roi.result_digest?
    rm.request.options[0]?.yieldKgHa.map(y=>Math.round(y*rm.zone.areaM2/10000))??null:null;
  const yields=(await tx.query(`select extract(year from (a.data->>'on')::date)::int as season,
      (a.data->>'saleableKg')::numeric as kg
    from field_learning.season_twin_actuals a join field_learning.season_twin_runs r on (a.org_id,a.field_id,a.run_id)=(r.org_id,r.field_id,r.id)
    where r.org_id=$1 and r.field_id=$2 and r.geometry=$3 and a.data->>'on' ~ '^\\d{4}-\\d{2}-\\d{2}$'
      and jsonb_typeof(a.data->'saleableKg')='number' order by season desc limit 12`,args)).rows;
  const harvest=offer?{from:offer.opens,to:offer.closes,interval:offer.harvest}:range?{from:null,to:null,interval:{low:range[0],high:range[2],source:"roi"}}:null;
  const buyer={harvest,yields,mrv:mrvSummary?{water:mrvSummary.water,emissions:{grossKgCo2e:mrvSummary.emissions.grossKgCo2e,
    incomplete:mrvSummary.emissions.incomplete}}:null};
  if(tier<3)return {...output,...buyer};
  const [finance]=(await tx.query(`select manifest,digest,result_digest from field_learning.season_finance_runs
    where org_id=$1 and field_id=$2 and geometry=$3 order by created_at desc limit 1`,args)).rows;
  const fm=finance?.manifest as SeasonManifest|undefined;
  const result=fm&&fingerprint(fm)===finance?.digest?simulateSeason(fm):null;
  const financePackage=fm&&result&&fingerprint(result)===finance?.result_digest?seasonPackage(fm,result):null;
  const observations=(await tx.query(`select d.kind,d.metadata->>'observedOn' as observed,d.metadata->>'measurementMethod' as method,
      d.metadata->>'source' as source,d.digest,d.rows
    from terra_brain.datasets d where d.org_id=$1 and d.field_id=$2 and d.geometry_version=$3 and d.kind='moisture'
      and d.metadata->>'origin'='measurement' and d.metadata->>'permissionConfirmed'='true'
      and coalesce(d.metadata->>'synthetic','false')='false' and jsonb_array_length(d.rows)<=500
    order by d.created_at desc limit 8`,args)).rows;
  const applications=(await tx.query(`select p.id,p.plan,p.outcome from field_learning.application_plans p
    where p.org_id=$1 and p.field_id=$2 and p.geometry=$3 and p.state='completed' order by updated_at desc limit 20`,args)).rows;
  return {...output,...buyer,geometry:field.geometry,observations,finance:financePackage,applications};
}
export async function visiblePassport(tx:SqlClient,id:string,org?:string,actor?:string){
  await reader(tx);
  const p=await getPassport(tx,id);
  if(!p||!p.tier||!(await readTrade(tx,p.org_id))?.verified||await blocked(tx,p.org_id,p.org_id))throw missing();
  let level=1;
  if(org&&org!==p.org_id){
    if(await blocked(tx,org,p.org_id))throw missing();
    if(actor&&await userBlocked(tx,org,actor,p.org_id))return {passport:p,payload:await passportPayload(tx,p,1)};
    const profile=await readTrade(tx,org);
    if(profile?.verified&&profile.sectors.includes("buyer")&&actor){
      const [grant]=(await tx.query(`select tier,nda,accepted_by from trade.grants
        where org_id=$1 and passport=$2 and buyer=$3 and version=$4 and not revoked and expires>clock_timestamp()`,
        [p.org_id,id,org,p.version])).rows;
      if(grant)level=Math.min(p.tier,Number(grant.tier)===3&&grant.nda&&grant.accepted_by?3:2);
    }
  }
  if(org===p.org_id)level=p.tier;
  return {passport:p,payload:await passportPayload(tx,p,level)};
}
type BadgeProof={code:string;digest:string};
export async function recordBadgeVersion(store:Store,p:Passport,badges:BadgeProof[]){
  if(!p.tier)return;
  const snapshot=badges.map(({code,digest})=>({code,digest}));
  await scoped(store,p.org_id,async tx=>{
    const prior=async()=> (await tx.query("select version,snapshot from trade.badge_states where org_id=$1 and passport=$2",[p.org_id,p.id])).rows[0];
    const same=(row:Record<string,unknown>|undefined)=>Number(row?.version)===p.version&&fingerprint(row?.snapshot)===fingerprint(snapshot);
    if(same(await prior()))return;
    await lockOrg(tx,p.org_id);
    const current=await getPassport(tx,p.id),previous=await prior();
    if(!current?.tier||current.version!==p.version||same(previous))return;
    if(snapshot.length||Array.isArray(previous?.snapshot)&&previous.snapshot.length)
      await audit(tx,p.org_id,"system:field-evidence","passport_badges_updated",{passport:p.id,version:p.version,
        before:previous?.snapshot??[],after:snapshot});
    await tx.query(`insert into trade.badge_states(org_id,passport,version,snapshot) values($1,$2,$3,$4::jsonb)
      on conflict(org_id,passport) do update set version=$3,snapshot=$4::jsonb`,[p.org_id,p.id,p.version,JSON.stringify(snapshot)]);
  });
}
export async function publicTrade(request:Request,store:Store){
  if(new URL(request.url).pathname.startsWith("/api/v1/origin/")) return (await import("./origin")).publicOrigin(request,store);
  const m=new URL(request.url).pathname.match(/^\/api\/v1\/trade\/public\/([a-f0-9]{32})$/);
  if(!m||request.method!=="GET")return;
  const {passport,payload}=await scoped(store,"public-trade",tx=>visiblePassport(tx,m[1]!),true);
  await recordBadgeVersion(store,passport,payload.badges);
  return send(payload);
}
