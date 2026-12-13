import type { SqlClient } from "../db/store";
import { reviewDecision, type DecisionReview } from "./decision-review";
import { activeShadowDecision } from "./shadow-registry";
import { refreshIrrigationFollowUps } from "./irrigation-follow-up-store";
import { activeDatasetAt } from "./dataset-correction-store";
import { readRegionMemory } from "./region-memory-store";
import { assessWaterDrift } from "./water-drift";
import type { ScoredDay } from "./water-drift";
import { uid } from "../organizations/service";
import { fingerprint, prepareBalance, weather } from "../terra-brain/kernel";
import { enqueue } from "../terra-brain/service";
import { geographicPolicy, independentSite, isFootprint, uniqueSites } from "./geography";
import { dayNumber, localDay } from "./engine";
import type { Manifest, evaluateParcel } from "./engine";
import { addDays, calculatePilot, dailyIrrigation, matchObservation, pilotMethod } from "./water-pilot";
import type { BalanceRun, Horizon, PilotInput, PilotSource, ShadowCalibration, PilotForecast } from "./water-pilot";
import { backtestMethod,backtestMethods, runWaterBacktest } from "./water-backtest";
import type { BacktestManifest, BacktestRow, ReviewLimits } from "./water-backtest";

export function waterPilotEnabled(org: string) {
  return process.env.AGROMAX_WATER_PILOT_ENABLED === "true" &&
    (process.env.AGROMAX_WATER_PILOT_ORGS??"").split(",").some(value=>value.trim()===org);
}

type Scope={org:string;field:string;geometry:string};
type PilotResult=ReturnType<typeof calculatePilot>;
const sourceProjection=(source:PilotSource) => ({id:source.id, kind:source.kind, digest:source.digest,
  availableAt:source.availableAt, ...source.metadata});
const moment=(timestamp: string|Date) => new Date(timestamp).toISOString();
const supportedCrops=new Set(["kışlık buğday","kislik bugday","winter wheat","winter-wheat","winter_wheat"]);
const supportedProvince = (location: unknown) => typeof location==="string" &&
  /(?:^|[^\p{L}])(edirne|tekirdağ|kırklareli)(?:$|[^\p{L}])/u.test(location.toLocaleLowerCase("tr-TR"));
function seasonAt(manifest:Manifest) {
  const active=manifest.seasons.filter(season=>season.start<=manifest.day && (!season.end || season.end>=manifest.day));
  return active.length===1 ? active[0]! : null;
}
const sampleSowing="2025-10-20";
type BaselineTemplate=BalanceRun & {actor:string;legacy:boolean};

export async function sourcesFor(tx:SqlClient,scope:Scope,season:number,cutoff:string) {
  const rows=(await tx.query(`select id,kind,digest,metadata,rows,created_at as "availableAt" from terra_brain.datasets d
    where org_id=$1 and field_id=$2 and geometry_version=$3 and season=$4 and created_at<=$5::timestamptz
      and ${activeDatasetAt("d","$5")}
    order by created_at desc,id desc limit 250`,[scope.org,scope.field,scope.geometry,season,cutoff])).rows as unknown as PilotSource[];
  return rows.map(row=>({...row,availableAt:moment(row.availableAt)}));
}

async function queueUpdatedBalance(tx:SqlClient,scope:Scope,season:number,source:BaselineTemplate,
  sources:PilotSource[],cutoff:string) {
  const previous=source.manifest;
  const start=previous.input.days[0]?.date;
  if (!start) return;
  const ids=previous.sources;
  const soil=sources.find(row=>row.kind==="soil" && row.id===ids.find(item=>item.kind==="soil")?.id && row.metadata.origin==="measurement");
  const met=sources.find(row=>row.kind==="weather" && ["measurement","provider"].includes(row.metadata.origin) &&
    row.rows.some(item=>"date" in item && item.date===start));
  if (!soil || !met || soil.metadata.synthetic || met.metadata.synthetic) return;
  const days=met.rows.map(row=>weather.parse(row).date).sort();
  if (days[0]!==start || days.some((day,index)=>day!==addDays(start,index) || day>localDay(cutoff)!)) return;
  const oldLast=previous.input.days.at(-1)!.date;
  if (days.at(-1)!<oldLast) return;
  const log=sources.find(row=>row.kind==="irrigation" && row.metadata.origin==="measurement" &&
    !row.metadata.synthetic && dailyIrrigation(row,days)!==null && row.rows.length===days.length);
  if (!log || met.id===ids.find(row=>row.kind==="weather")?.id && log.id===ids.find(row=>row.kind==="irrigation")?.id) return;
  const baseline=previous.input.scenarios[0]!, alternative=previous.input.scenarios[1]!;
  const parameters=previous.input;
  const manifest=prepareBalance({kind:"water_balance",season,geometryVersion:scope.geometry,soilId:soil.id,
    weatherId:met.id,irrigationId:log.id,parameters:{
      sowingDate:parameters.sowingDate,depletionFraction:parameters.soil.depletionFraction,
      systemEfficiency:parameters.systemEfficiency,baseTemperatureC:parameters.baseTemperatureC,
      waterCostMinorPerM3:parameters.waterCostMinorPerM3,maxVolumeM3:parameters.maxVolumeM3,maxCostMinor:parameters.maxCostMinor},
    baseline,alternative},[soil,met,log],previous.areaM2,cutoff);
  const digest=fingerprint([scope,season,manifest.methodVersion,manifest.sources,manifest.input]);
  const known=await tx.query(`select 1 from terra_brain.jobs where org_id=$1 and key=$2`,[scope.org,"pilot-balance:"+digest]);
  if (known.rows.length) return;
  const queue=await tx.query(`select count(*) as total from terra_brain.jobs where org_id=$1 and state in ('queued','running')`,[scope.org]);
  if (Number(queue.rows[0]?.total)>=20) return;
  try {
    await enqueue(tx,{...scope,actor:source.actor,legacy:source.legacy},season,scope.geometry,"pilot-balance:"+digest,digest,
      {kind:"water_balance",manifest});
  } catch(error) {
    if ((error as {code?:string}).code!=="QUEUE_FULL") throw error;
  }
}

async function latestShadow(tx:SqlClient,scope:Scope,manifest:Manifest,cutoff:string):Promise<ShadowCalibration|null> {
  if (!isFootprint(manifest.footprint)) return null;
  const selected=await activeShadowDecision(tx,scope.org,cutoff);
  if (selected?.action==="pause") return null;
  const [row]=(await tx.query(`select id,output->'results' as results,manifest->>'method' as method,
      manifest->'cases' as cases from terra_brain.jobs where org_id=$1 and kind='pilot_backtest' and state='succeeded'
      and ended_at<=$2::timestamptz and ($3::text is null or id=$3) order by ended_at desc,id desc limit 1`,
    [scope.org,cutoff,selected?.jobId??null])).rows;
  if (!row || !backtestMethods.some(method=>method===row.method) || !Array.isArray(row.cases)) return null;
  const sites=uniqueSites((row.cases as BacktestRow[]).filter(item=>isFootprint(item.footprint)));
  if (!sites.length || !independentSite(scope.field,manifest.footprint,{policy:geographicPolicy,training:sites,holdout:[]},true)) return null;
  const latest=(row.cases as BacktestRow[]).reduce((day, item)=>item.targetDay>day ? item.targetDay : day,"");
  if (latest>=manifest.day) return null;
  const adaptive=selected?.variant==="adaptive_residual";
  const limits=(row.results as ReturnType<typeof runWaterBacktest>["results"]).flatMap((result):ShadowCalibration["limits"]=>{
    if (result.etScale===null) return [];
    const base={horizon:result.horizon as Horizon,etScale:result.etScale};
    if (adaptive) return result.adaptive?.status==="review_ready" && result.adaptive.artifact && result.adaptive.uncertainty ?
      [{...base,artifact:result.adaptive.artifact,radiusMm:result.adaptive.uncertainty.radiusMm}] : [];
    return result.status==="review_ready" && result.interval ? [{...base,radiusMm:result.interval.radiusMm}] : [];
  });
  return limits.length ? {id:String(row.id),limits} : null;
}

async function buildWaterStudy(tx:SqlClient,scope:Scope,manifest:Manifest,
  vegetation: ReturnType<typeof evaluateParcel>, vegetationRunId:string|null, location:unknown, cutoff:string, record:boolean) {
  const active=seasonAt(manifest);
  const sowing=manifest.synthetic ? sampleSowing : active?.start??null;
  const season=Number(sowing?.slice(0,4) ?? manifest.day.slice(0,4));
  const inTrakya=manifest.footprint && manifest.footprint[0]>=25.5 && manifest.footprint[2]<=29.1 &&
    manifest.footprint[1]>=39.9 && manifest.footprint[3]<=42.2;
  const eligible=manifest.synthetic || !!inTrakya && supportedProvince(location) && !!active &&
    supportedCrops.has(active.crop.trim().toLocaleLowerCase("tr-TR"));
  const sources=await sourcesFor(tx,scope,season,cutoff);
  const balances=(await tx.query(`select id,manifest,output,actor_id as actor,legacy,ended_at as "availableAt" from terra_brain.jobs
    where org_id=$1 and field_id=$2 and geometry_version=$3 and season=$4 and kind='water_balance' and state='succeeded'
      and ended_at<=$5::timestamptz and manifest #>> '{input,sowingDate}'=$6
    order by ended_at desc,id desc limit 12`,[scope.org,scope.field,scope.geometry,season,cutoff,sowing])).rows as unknown as BaselineTemplate[];
  const [spatial]=(await tx.query(`select id,result #>> '{regions,0,id}' as region from field_learning.spatial_jobs
    where org_id=$1 and field_id=$2 and geometry=$3 and state='ready'
      and manifest #>> '{frames,2,day}'=$4 and manifest #>> '{frames,2,analysis}'=$5 and available_at<=$6::timestamptz
    order by available_at desc,id desc limit 1`,
    [scope.org,scope.field,scope.geometry,vegetation.indices.NDVI.latest?.day??null,vegetation.indices.NDVI.latest?.id??null,cutoff])).rows;
  const regionReview=spatial?.region && !manifest.synthetic && vegetation.indices.NDVI.status!=="stale" ?
    await readRegionMemory(tx,scope.org,scope.field,scope.geometry,String(spatial.id),new Date(cutoff)) : null;
  const priority=regionReview?.regions[0];
  const region=spatial?.region ? {job:String(spatial.id),id:priority?.id??String(spatial.region),
    ...(priority && {reason:priority.reasonText,measurementIds:priority.fieldAssessment?.measurementIds??[],
      trigger:priority.trajectory.trigger,historyJobIds:priority.trajectory.evidenceJobs})} : null;
  const shadow=eligible && !manifest.synthetic ? await latestShadow(tx,scope,manifest,cutoff) : null;
  if (record && !manifest.synthetic) {
    await refreshMatches(tx,scope,season,sources,cutoff);
    await refreshIrrigationFollowUps(tx,scope,season,sources,cutoff);
  }
  const scored=eligible && !manifest.synthetic ? (await tx.query(`select distinct on (horizon,result->>'targetDay')
      result from field_learning.pilot_matches where org_id=$1 and field_id=$2 and geometry=$3 and season=$4
        and (result->>'availableAt')::timestamptz<=$5::timestamptz and created_at<=$5::timestamptz
        and result->>'targetDay'>=(($5::timestamptz at time zone 'UTC')::date-120)::text
      order by horizon,result->>'targetDay' desc,created_at desc,id desc limit 363`,
      [scope.org,scope.field,scope.geometry,season,cutoff])).rows : [];
  const monitoring=scored.length ? assessWaterDrift(scored.map(row=>row.result as ScoredDay),cutoff) : undefined;
  const input={cutoff,synthetic:manifest.synthetic,eligible,sowing,sources,shadow,monitoring,
    balances:balances.map(row=>({...row,availableAt:moment(row.availableAt)})),vegetation,region};
  const { result, review, verifiedInput } = reviewDecision(input);
  const knownSources=sources.map(sourceProjection);
  const usedBalance=balances.find(row=>row.id===result.sourceRunId);
  const frozen={method:pilotMethod,policy:geographicPolicy,day:manifest.day,field:scope.field,geometry:scope.geometry,
    season,sowing,eligible,footprint:manifest.footprint??null,
    vegetationRunId,vegetation:{rating:vegetation.rating,indices:vegetation.indices,evidence:vegetation.evidence},
    fieldSources:manifest.fieldEvidence,region,balance:usedBalance?.manifest??null, sources:knownSources};
  const replaySources=new Set([result.water?.measurementId,result.forecast?.future.id,...usedBalance?.manifest.sources.map(row=>row.id)??[]]);
  const recipe: PilotInput={...verifiedInput,
    sources:sources.filter(source=>replaySources.has(source.id) || (source.kind==="moisture" &&
      source.rows.some(row=>"date" in row && row.date===result.water?.day))).slice(0,250),
    balances:verifiedInput.balances.filter(row=>row.id===result.sourceRunId)};
  const digest=fingerprint([frozen,result,review]);
  return {result,digest,frozen,recipe,review,season,eligible,usedBalance,sources};
}

export async function reconstructWaterStudy(tx:SqlClient,scope:Scope,manifest:Manifest,
  vegetation:ReturnType<typeof evaluateParcel>,location:unknown,cutoff:string) {
  const study=await buildWaterStudy(tx,scope,manifest,vegetation,null,location,cutoff,false);
  return {schemaVersion:1,mode:"current_method_historical_inputs",cutoff,digest:study.digest,
    geometry:scope.geometry,season:study.season,result:publicResult(study.result,study.review),review:study.review,sources:study.frozen.sources,
    vegetation:study.frozen.vegetation};
}

export async function refreshWaterPilot(tx:SqlClient,scope:Scope,manifest:Manifest,
  vegetation: ReturnType<typeof evaluateParcel>, vegetationRunId:string, location:unknown, cutoff:string) {
  if (!waterPilotEnabled(scope.org)) return null;
  const {result,digest,frozen,recipe,review,season,eligible,usedBalance,sources}=
    await buildWaterStudy(tx,scope,manifest,vegetation,vegetationRunId,location,cutoff,true);
  if (await tx.query(`insert into field_learning.pilot_reports
    (id,org_id,field_id,geometry,season,digest,issued_at,synthetic,manifest,result)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb) on conflict(org_id,field_id,geometry,season,digest) do nothing returning id`,
    [uid(),scope.org,scope.field,scope.geometry,season,digest,cutoff,manifest.synthetic,JSON.stringify({...frozen,recipe,review}),JSON.stringify(result)])
    .then(query=>query.rows.length>0)) {
    // A stable alert key prevents repeated polling, duplicate workers and same-day data refreshes from notifying again.
    if (!manifest.synthetic && review.status === "reviewed" && ["soil","vegetation","field"].includes(result.recommendation.code)) {
      const key=fingerprint([pilotMethod,scope.org,scope.field,scope.geometry,season,result.recommendation.code,
        result.recommendation.code==="soil" ? Math.floor(dayNumber(manifest.day)/7) : vegetation.indices.NDVI.latest?.day]).slice(0,32);
      await tx.query(`insert into farm_notifications(id,user_id,type,title,message,field_id,created_at)
        values($1,$2,'field_learning',$3,$4,$5,$6) on conflict(id) do nothing`,
        [key,scope.org,result.recommendation.title,result.recommendation.reason,scope.field,cutoff]);
    }
  }
  if (!manifest.synthetic) {
    if (eligible && usedBalance && review.status !== "needs_review") await queueUpdatedBalance(tx,scope,season,usedBalance,sources,cutoff);
  }
  return result;
}

async function refreshMatches(tx:SqlClient, scope:Scope, season:number, sources:PilotSource[], cutoff:string) {
  const measurements=sources.filter(row=>row.kind==="moisture" && row.metadata.origin==="measurement" && !row.metadata.synthetic);
  const logs=sources.filter(row=>row.kind==="irrigation" && row.metadata.origin==="measurement" && !row.metadata.synthetic);
  if (!measurements.length || !logs.length) return;
  const firstDay=measurements.reduce((day,row)=>row.rows.reduce((previous,item)=>
    "date" in item && typeof item.date==="string" && item.date<previous ? item.date : previous,day),localDay(cutoff)!);
  const reports=(await tx.query(`select distinct on ((issued_at at time zone 'UTC')::date,(item.value->>'horizon')::int)
      id, issued_at as "issuedAt",result->'forecast' as forecast,(item.value->>'horizon')::int as horizon,
      item.value #>> '{predictionInterval,modelId}' as "modelId",item.value->'candidateMm' as "candidateMm",
      coalesce(item.value #>> '{predictionInterval,variant}','et_multiplier') as variant
    from field_learning.pilot_reports
      cross join lateral jsonb_array_elements(result->'outlook') item(value)
    where org_id=$1 and field_id=$2 and geometry=$3 and season=$4 and not synthetic
      and issued_at<=$5::timestamptz and issued_at>=($6::date-7)::timestamp at time zone 'UTC'
      and jsonb_typeof(result->'forecast')='object' and item.value->>'state'='research_only'
    order by (issued_at at time zone 'UTC')::date,(item.value->>'horizon')::int,issued_at,id limit 1100`,
    [scope.org,scope.field,scope.geometry,season,cutoff,firstDay])).rows as unknown as {id:string;issuedAt:string|Date;forecast:PilotForecast;horizon:Horizon;modelId:string|null;candidateMm:number|null;variant:string}[];
  for (const report of reports) {
    const {horizon}=report;
    const date=addDays(report.forecast.issuedOn,horizon);
    const measurement=measurements.find(row=>row.rows.some(item=>"date" in item && item.date===date));
    // Use the newest explicit version with a record on the final day. Missing days and corrections never become assumed zero.
    const irrigation=logs.find(row=>row.rows.some(item=>"date" in item && item.date===date));
    if (!measurement || !irrigation) continue;
    const matched=matchObservation({...scope,...report,issuedAt:moment(report.issuedAt),season},horizon,measurement,irrigation);
    if (!matched) continue;
    const {forecast:_forecast,...data}=matched;
    const shadow=report.modelId && Number.isFinite(report.candidateMm) ? {modelId:report.modelId,estimateMm:report.candidateMm,variant:report.variant} : null;
    await tx.query(`insert into field_learning.pilot_matches
      (id,org_id,field_id,geometry,season,report_id,horizon,measurement_id,irrigation_id,result)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
      on conflict(org_id,report_id,horizon,measurement_id,irrigation_id) do nothing`,
      [uid(),scope.org,scope.field,scope.geometry,season,report.id,horizon,measurement.id,irrigation.id,JSON.stringify({...data,...(shadow && {shadow})})]);
  }
}

function publicResult(result:PilotResult, review?:DecisionReview) {
  const {forecast,...summary}=result;
  const recommendation = review?.status === "needs_review"
    ? { ...summary.recommendation, ...review.recommendation, code: "collect", location: null }
    : summary.recommendation;
  return {...summary,recommendation,forecast:forecast ? {issuedOn:forecast.issuedOn,
    source:{id:forecast.future.id,digest:forecast.future.digest,...forecast.future.metadata},initialMm:forecast.initialMm,
    irrigation:forecast.irrigation,bridge:forecast.bridge??null,assumption:"no_additional_irrigation",
    limits:{maxVolumeM3:forecast.balance.input.maxVolumeM3,maxCostMinor:forecast.balance.input.maxCostMinor} } : null};
}
export async function readWaterPilot(tx:SqlClient,scope:Scope, options:{season?:number;asOf?:string}={}) {
  const args=[scope.org,scope.field,scope.geometry,options.season??null,options.asOf??null];
  const [latest]=(await tx.query(`select id,season,geometry,issued_at as "issuedAt",digest,result,manifest->'review' as review
    from field_learning.pilot_reports where org_id=$1 and field_id=$2 and geometry=$3
      and ($4::int is null or season=$4) and ($5::date is null or issued_at<($5::date+1)::timestamp at time zone 'UTC')
    order by issued_at desc,id desc limit 1`,args)).rows;
  const history=(await tx.query(`select id,season,geometry,issued_at as "issuedAt",result #>> '{recommendation,title}' as title
    from field_learning.pilot_reports where org_id=$1 and field_id=$2 and ($3::int is null or season=$3)
      and ($4::date is null or issued_at<($4::date+1)::timestamp at time zone 'UTC')
    order by issued_at desc,id desc limit 30`,[scope.org,scope.field,options.season??null,options.asOf??null])).rows;
  const matches=latest ? (await tx.query(`select distinct on (report_id,horizon) report_id as "reportId",horizon,
      result->>'targetDay' as "targetDay", (result->>'observedMm')::float8 as "observedMm",
      (result->>'physicalMm')::float8 as "physicalMm", (result->>'persistenceMm')::float8 as "persistenceMm",
      measurement_id as "measurementId",created_at as "matchedAt"
    from field_learning.pilot_matches where org_id=$1 and field_id=$2 and geometry=$3 and season=$4 and
      ($5::date is null or created_at<($5::date+1)::timestamp at time zone 'UTC')
    order by report_id,horizon,created_at desc,id desc`,[...args.slice(0,3),latest.season,options.asOf??null])).rows
    .sort((a,b)=>String(b.targetDay).localeCompare(String(a.targetDay))).slice(0,12) : [];
  const current=latest?.result as PilotResult|undefined;
  const [prior]=latest && current ? (await tx.query(`select id,issued_at as "issuedAt",result->'recommendation' as recommendation
      from field_learning.pilot_reports where org_id=$1 and field_id=$2 and geometry=$3 and season=$4
        and (issued_at,id)<($5::timestamptz,$6)
        and (result #>> '{recommendation,code}' is distinct from $7
          or result #>> '{recommendation,reason}' is distinct from $8)
      order by issued_at desc,id desc limit 1`,[scope.org,scope.field,scope.geometry,latest.season,latest.issuedAt,
      latest.id,current.recommendation.code,current.recommendation.reason])).rows : [];
  const older=prior?.recommendation as PilotResult["recommendation"]|undefined;
  const previousIds=new Set(older?.sourceIds??[]);
  const decisionChange=older && current ? {reportId:prior?.id,previousAt:prior?.issuedAt,previousTitle:older.title,
    previousReason:older.reason,newSources:current.recommendation.sourceIds.filter(id=>!previousIds.has(id))} : null;
  return {asOf:options.asOf??null,currentGeometry:scope.geometry,decisionChange,
    report:latest ? {...latest,result:publicResult(latest.result as PilotResult, latest.review as DecisionReview | undefined)} : null,history,matches};
}
export async function readPilotReport(tx:SqlClient,scope:Scope,id:string) {
  const [report]=(await tx.query(`select id,season,geometry,issued_at as "issuedAt",digest,manifest,result
    from field_learning.pilot_reports where org_id=$1 and field_id=$2 and id=$3`,[scope.org,scope.field,id])).rows;
  if (!report) return null;
  const record=report.manifest as {recipe:PilotInput};
  const replayVerified=!!record.recipe && fingerprint(calculatePilot(record.recipe))===fingerprint(report.result);
  const evaluations=(await tx.query(`select id,horizon,measurement_id as "measurementId",irrigation_id as "irrigationId",
      created_at as "matchedAt",result from field_learning.pilot_matches where org_id=$1 and field_id=$2 and report_id=$3
    order by created_at desc,id desc limit 100`,[scope.org,scope.field,id])).rows;
  return {schemaVersion:1,currentGeometry:scope.geometry,id:String(report.id),season:Number(report.season),
    geometry:String(report.geometry),issuedAt:report.issuedAt as string|Date,digest:String(report.digest),
    manifest:report.manifest,result:report.result,replayVerified,evaluations};
}

export async function collectBacktest(tx:SqlClient,org:string,limits:ReviewLimits,reason:string,cutoff:string):Promise<BacktestManifest> {
  const rows=(await tx.query(`with matched as (
      select distinct on (m.report_id,m.horizon) m.result,r.manifest->'footprint' as footprint,m.created_at,m.id,
        to_char(r.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "issuedAt"
      from field_learning.pilot_matches m join field_learning.pilot_reports r on r.org_id=m.org_id and r.field_id=m.field_id and r.id=m.report_id
      where m.org_id=$1 and m.created_at<=$2::timestamptz and not r.synthetic
      order by m.report_id,m.horizon,m.created_at desc,m.id desc
    )
    select result,footprint,"issuedAt" from matched order by created_at desc,id desc limit 4001`,[org,cutoff])).rows;
  return {method:backtestMethod,cutoff,limits,reason,truncated:rows.length>4000,
    cases:rows.slice(0,4000).flatMap(row=>isFootprint(row.footprint) ? [{...(row.result as Omit<BacktestRow,"footprint">),footprint:row.footprint,issuedAt:String(row.issuedAt)}] : [])};
}
