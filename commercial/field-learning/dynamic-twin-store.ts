import type { SqlClient } from "../db/store";
import { uid } from "../organizations/service";
import { DomainError } from "../core/errors";
import { fingerprint } from "../terra-brain/kernel";
import { decisionsForTwin } from "./decision-api";
import { discoveryDetail, discoveryIndex } from "./discovery-store";
import { addDays, dailyIrrigation, measuredRootDepletion } from "./water-pilot";
import { sourcesFor } from "./water-pilot-store";
import { runDynamicTwin, twinDigest, twinMethod, type TwinSnapshot, type TwinInput } from "./dynamic-twin";

export type TwinScope={org:string;field:string;geometry:string};
type Result=Extract<ReturnType<typeof runDynamicTwin>,{state:"ready"}>;
type Run={id:string;geometry:string;season:number;digest:string;resultDigest:string;manifest:TwinSnapshot;result:Result;createdAt:string};
const columns=`id,geometry,season,digest,result_digest as "resultDigest",manifest,result,
  to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt"`;

export async function prepareTwin(tx:SqlClient,scope:TwinScope,now:string,report?:string) {
  const access=await decisionsForTwin(tx,scope,report);
  if (!access) return {state:"review_required"} as const;
  const {row,verified}=access;
  if (!verified || row.geometry!==scope.geometry) return {state:"source_changed"} as const;
  const review=row.manifest.review!;
  if (review.status==="needs_review") return {state:"source_conflict"} as const;
  const forecast=row.result.forecast;
  const today=now.slice(0,10);
  if (!forecast || !row.result.water) return {state:"forecast_required"} as const;
  if (!row.synthetic && (forecast.issuedOn!==today || row.result.recommendation.validThrough<today))
    return {state:"forecast_stale"} as const;
  const cases=await discoveryIndex(tx,scope,now);
  const investigation=cases.find(item=>item.current&&!item.synthetic&&!row.synthetic);
  const detail=investigation ? await discoveryDetail(tx,scope,investigation.id,now) : null;
  const control=detail?.reproducible ? detail.review.result.controls[0] : null;
  const discovery=investigation&&control ? {id:investigation.id,day:investigation.signal.day,method:detail!.review.method,
    control:{key:control.key,title:control.title}} : null;
  return {state:"ready", report:row.id, season:row.season, synthetic:row.synthetic, forecast, discovery,
    initialSource:row.result.sourceRunId ?? row.id, water:row.result.water, recommendation:review.recommendation,
  } as const;
}
export async function saveTwin(tx:SqlClient,scope:TwinScope&{actor:string}, input:TwinInput, now:string) {
  const source=await prepareTwin(tx,scope,now);
  if (source.state!=="ready" || input.report!==source.report)
    throw new DomainError("DYNAMIC_TWIN_SOURCE_CHANGED","Güncel başlangıç kaydını yükleyip tekrar dene.",409);
  const manifest:TwinSnapshot={method:twinMethod,geometry:scope.geometry,season:source.season,synthetic:source.synthetic,
    input,forecast:source.forecast,discovery:source.discovery,initialSource:source.initialSource};
  const result=runDynamicTwin(manifest);
  if (result.state!=="ready") return {state:result.state,details:result};
  const digest=twinDigest(manifest);
  await tx.query(`insert into field_learning.dynamic_twin_runs(id,org_id,field_id,report_id,geometry,season,digest,result_digest,manifest,result,created_by,created_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12::timestamptz) on conflict(org_id,field_id,digest) do nothing`,
  [uid(),scope.org,scope.field,input.report,scope.geometry,source.season,digest,fingerprint(result),JSON.stringify(manifest),JSON.stringify(result),scope.actor,now]);
  const [row]=(await tx.query("select id from field_learning.dynamic_twin_runs where org_id=$1 and field_id=$2 and digest=$3",[scope.org,scope.field,digest])).rows;
  return {state:"ready",id:String(row!.id)} as const;
}
export async function listTwins(tx:SqlClient,scope:TwinScope) {
  return (await tx.query(`select id,geometry,created_at as "createdAt",season,manifest->'input'->>'goal' as goal,
    manifest->'synthetic' as synthetic,result->'dates' as dates from field_learning.dynamic_twin_runs
    where org_id=$1 and field_id=$2 order by created_at desc,id desc limit 24`,[scope.org,scope.field])).rows;
}
export async function readTwin(tx:SqlClient,scope:TwinScope,id:string,now:string,match=true) {
  const row=(await tx.query(`select ${columns} from field_learning.dynamic_twin_runs where org_id=$1 and field_id=$2 and id=$3`,
    [scope.org,scope.field,id])).rows[0] as unknown as Run|undefined;
  if (!row) throw new DomainError("DYNAMIC_TWIN_NOT_FOUND","İkiz koşumu bulunamadı.",404);
  const verified=row.manifest.method===twinMethod&&twinDigest(row.manifest)===row.digest&&
    fingerprint(row.result)===row.resultDigest&&fingerprint(runDynamicTwin(row.manifest))===row.resultDigest;
  const sameBoundary=row.geometry===scope.geometry;
  const live=sameBoundary&&!row.manifest.synthetic&&row.manifest.forecast.issuedOn===now.slice(0,10)
    ? await decisionsForTwin(tx,scope) : null;
  const active=!!(verified&&live?.verified&&live.row.id===row.manifest.input.report&&live.row.manifest.review?.status!=="needs_review");
  const outcomes=verified&&match&&sameBoundary&&!row.manifest.synthetic ? await matchTwin(tx,scope,row,now) : [];
  const outcomeHistory=match?(await tx.query(`select result,created_at as "recordedAt"
    from field_learning.dynamic_twin_outcomes where org_id=$1 and field_id=$2 and run_id=$3
    order by created_at desc,digest limit 60`,[scope.org,scope.field,id])).rows:[];
  return {...row,verified,active,sameBoundary,outcomes,outcomeHistory};
}

async function matchTwin(tx:SqlClient,scope:TwinScope,run:Run,now:string,known?:Awaited<ReturnType<typeof sourcesFor>>) {
  const {forecast}=run.manifest;
  if (forecast.issuedOn!==run.createdAt.slice(0,10) || run.result.dates[0]!>now.slice(0,10)) return [];
  const sources=known??await sourcesFor(tx,scope,run.season,now);
  const measured=sources.filter(row=>!row.metadata.synthetic&&row.metadata.origin==="measurement");
  const soilId=forecast.balance.sources.find(row=>row.kind==="soil")?.id;
  if (!soilId || !sources.some(row=>row.id===soilId)) return [];
  return run.result.dates.flatMap((day,i)=>{
    if (day>=now.slice(0,10)) return [];
    const measurement=measured.find(row=>row.kind==="moisture"&&row.rows.some(item=>"date" in item&&item.date===day));
    const log=measured.find(row=>row.kind==="irrigation"&&row.rows.some(item=>"date" in item&&item.date===day));
    if (!measurement || !log || Date.parse(measurement.availableAt)<=Date.parse(run.createdAt) ||
        Date.parse(log.availableAt)<=Date.parse(run.createdAt)) return [];
    const days=run.result.dates.slice(0,i+1);
    const actual=dailyIrrigation(log,forecast.bridge?[forecast.issuedOn,...days]:days);
    const observedMm=measuredRootDepletion(measurement,day,run.result.soil,soilId);
    if (!actual || observedMm===null || forecast.bridge&&actual[0]!.grossMm!==(forecast.irrigation.find(item=>item.date===forecast.issuedOn)?.grossMm??0)) return [];
    return run.result.options.filter(plan=>days.every((date,j)=>(plan.plan.find(entry=>entry.date===date)?.grossMm??0)===
      actual[j+(forecast.bridge?1:0)]?.grossMm)).map(plan=>{
      const predictedMm=plan.traces[0]!.rows[i]!.depletionMm;
      return {day,option:plan.key,observedMm,predictedMm,errorMm:predictedMm-observedMm,
        measurement:measurement.id,measurementDigest:measurement.digest,irrigation:log.id,irrigationDigest:log.digest};
    });
  });
}

export async function archiveTwinOutcomes(tx:SqlClient,scope:TwinScope,now:string) {
  const from=addDays(now.slice(0,10),-30);
  const rows=(await tx.query(`select ${columns} from field_learning.dynamic_twin_runs
    where org_id=$1 and field_id=$2 and geometry=$3 and created_at>=$4::date and created_at<$5::date
      and manifest->>'synthetic'='false' order by created_at desc,id desc limit 64`,
    [scope.org,scope.field,scope.geometry,from,now.slice(0,10)])).rows as unknown as Run[];
  const bySeason=new Map<number,Awaited<ReturnType<typeof sourcesFor>>>();
  for (const run of rows) {
    if (twinDigest(run.manifest)!==run.digest || fingerprint(run.result)!==run.resultDigest) continue;
    let sources=bySeason.get(run.season);
    if (!sources) {
      sources=await sourcesFor(tx,scope,run.season,now);
      bySeason.set(run.season,sources);
    }
    const matches=await matchTwin(tx,scope,run,now,sources);
    if (matches.length) await tx.query(`insert into field_learning.dynamic_twin_outcomes(org_id,field_id,run_id,digest,result)
      select $1,$2,$3,entry.digest,entry.result from jsonb_to_recordset($4::jsonb) as entry(digest text,result jsonb)
      on conflict(org_id,field_id,run_id,digest) do nothing`,
      [scope.org,scope.field,run.id,JSON.stringify(matches.map(result=>({digest:fingerprint(result),result})))]);
  }
}
