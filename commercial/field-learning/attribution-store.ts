import type { SqlClient } from "../db/store";
import { uid } from "../organizations/service";
import { fingerprint, methodVersion } from "../terra-brain/kernel";
import type { BalanceManifest, BalanceResult } from "../terra-brain/kernel";
import { dayNumber, localDay } from "./engine";
import type { evaluateParcel, Manifest } from "./engine";
import { attributionMethod, explainChange, explainSpatialChange } from "./attribution";
import type { AttributionManifest, AttributionResult, Measurement, WaterContext } from "./attribution";
import type { screenSpatialDecline } from "./spatial-engine";

type StoredContext={manifest:BalanceManifest;output:{result:BalanceResult};id:string};
export function recordedWaterContext(runs: StoredContext[], anchor: string, sowing: string): WaterContext|null {
  for (const run of runs) {
    const model=run.output?.result;
    const baseline=model?.scenarios?.[0];
    const plan=run.manifest?.input?.scenarios?.[0];
    const measuredIrrigation=run.manifest?.sources?.find(row=>row.kind==="irrigation" && row.metadata?.origin==="measurement");
    const soil=run.manifest?.sources?.find(row=>row.kind==="soil" && row.metadata?.origin==="measurement");
    const weather=run.manifest?.sources?.find(row=>row.kind==="weather" && ["measurement","provider"].includes(row.metadata?.origin));
    if (!measuredIrrigation || !baseline || !plan || baseline.name!==plan.name ||
      !soil || !weather ||
      model.methodVersion!==methodVersion || model.calibration!=="unvalidated_pilot" ||
      run.manifest.input.sowingDate!==sowing) continue;
    const end=baseline.days.findIndex(day=>day.date===anchor);
    if (end<4) continue;
    const period=baseline.days.slice(Math.max(0,end-6),end+1);
    // Explicit daily entries are needed to distinguish a measured zero from an undocumented day.
    const recordedDays=new Map(plan.irrigation.map(row=>[row.date,row.grossMm]));
    if (!period.every((day,i)=>localDay(day.date)===day.date &&
      (i===0 || dayNumber(day.date)-dayNumber(period[i-1]!.date)===1) &&
      recordedDays.has(day.date) && recordedDays.get(day.date)===day.grossIrrigationMm &&
      [day.depletionMm,day.potentialEtMm,day.actualEtMm].every(Number.isFinite) &&
      day.depletionMm>=0 && day.depletionMm<=model.capacityMm+1e-6 &&
      day.potentialEtMm>=0 && day.actualEtMm>=0 && day.actualEtMm<=day.potentialEtMm+1e-6) ||
      !Number.isFinite(model.readilyAvailableMm) || !Number.isFinite(run.manifest.input.soil.rootDepthM)) continue;
    return { id:run.id,irrigationId:measuredIrrigation.id,method:model.methodVersion,windowEnd:anchor,windowDays:period.length,
      stressDays:period.filter(day=>day.potentialEtMm-day.actualEtMm>1e-6).length,depletionMm:baseline.days[end]!.depletionMm,
      readilyAvailableMm:model.readilyAvailableMm,rootDepthCm:Math.round(run.manifest.input.soil.rootDepthM*1000)/10 };
  }
  return null;
}

async function waterHistory(tx: SqlClient,org: string,field: string,geometry: string,anchor: string,source: Manifest) {
  const candidates=source.seasons.filter(s=>s.start<=anchor && (!s.end || s.end>=anchor));
  if (source.synthetic || candidates.length!==1) return null;
  const rows=(await tx.query(`select id,manifest,output from terra_brain.jobs where org_id=$1 and field_id=$2
    and geometry_version=$3 and state='succeeded' and kind='water_balance'
    and output #>> '{verification,decision}'='accepted' and manifest #>> '{input,sowingDate}'=$4
    and output #> '{result,scenarios,0,days}' @> jsonb_build_array(jsonb_build_object('date',$5::text))
    order by ended_at desc,id desc limit 14`,[org,field,geometry,candidates[0]!.start,anchor])).rows as unknown as StoredContext[];
  return recordedWaterContext(rows,anchor,candidates[0]!.start);
}

export async function refreshAttribution(tx:SqlClient,org:string,field:string,geometry:string,jobId:string) {
  const [job]=(await tx.query(`select s.id,s.manifest #>> '{frames,2,day}' as anchor,s.manifest as recipe,s.result,
    r.manifest as "runManifest",r.result as "runResult"
    from field_learning.spatial_jobs s join field_learning.runs r on r.org_id=s.org_id and r.field_id=s.field_id and r.id=s.run_id
    where s.org_id=$1 and s.field_id=$2 and s.geometry=$3 and s.id=$4 and s.state='ready' for update of s`,[org,field,geometry,jobId])).rows;
  if (!job) return;
  const spatial=job.result as ReturnType<typeof screenSpatialDecline>|null;
  const anchor=localDay(job.anchor);
  if (spatial?.state!=="ready" || !spatial.regions.length || !anchor) return;
  const recipe=job.recipe as {provider:string;method:string;resolution:number;frames:{analysis:string}[]};
  const [active]=(await tx.query(`select r.manifest,r.result from field_learning.work w join field_learning.runs r
    on r.org_id=w.org_id and r.field_id=w.field_id and r.id=w.latest_run
    where w.org_id=$1 and w.field_id=$2 and r.geometry=$3 and r.result #>> '{indices,NDVI,latest,day}'=$4
    and r.result #>> '{indices,NDVI,latest,cohort}'=$5 limit 1`,
    [org,field,geometry,anchor,[recipe.provider,recipe.method,recipe.resolution].join("/")])).rows;
  const source=(active?.manifest ?? job.runManifest) as Manifest;
  if (source.synthetic) return;
  const rows=(await tx.query(`select id,region_id as "regionId",metric,measured_on as date,payload
    from field_learning.spatial_measurements where org_id=$1 and field_id=$2 and job_id=$3 and measured_on between $4 and $5
    order by measured_on desc,created_at desc,id desc limit 241`,
    [org,field,jobId,anchor,new Date((dayNumber(anchor)+7)*86400000).toISOString().slice(0,10)])).rows;
  const reference=((active?.result ?? job.runResult) as ReturnType<typeof evaluateParcel>).indices.NDVI.reference;
  const manifest:AttributionManifest={
    spatialJob:jobId,anchor,geometry,validCoverage:spatial.commonCoverage,broadShare:spatial.broadDeclineShare,
    satelliteIds:[...new Set(recipe.frames.map(row=>row.analysis))],
    regions:spatial.regions.map(region=>({id:region.id,meanChange:region.meanChange,pixels:region.pixels,hasReference:!!region.comparison})),
    measurements:rows.slice(0,240) as unknown as Measurement[],
    water:await waterHistory(tx,org,field,geometry,anchor,source),
    seasonal:reference ? {seasons:reference.seasons,sourceIds:reference.ids,difference:reference.deviation} : null,
    truncated:rows.length>240,
  };
  const digest=fingerprint([attributionMethod,manifest]);
  const [previous]=(await tx.query(`select version,result,digest from field_learning.attributions where org_id=$1 and field_id=$2 and job_id=$3
    order by version desc limit 1`,[org,field,jobId])).rows;
  if (previous?.digest===digest) return;
  const result=explainSpatialChange(manifest);
  const changes=explainChange((previous?.result as AttributionResult|undefined)??null,result);
  await tx.query(`insert into field_learning.attributions(id,org_id,field_id,job_id,version,digest,manifest,result,changes)
    values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb) on conflict (org_id,job_id,digest) do nothing`,
    [uid(),org,field,jobId,Number(previous?.version??0)+1,digest,JSON.stringify(manifest),JSON.stringify(result),JSON.stringify(changes)]);
}

type AttributionRevision={id:string;version:number;result:AttributionResult;changes:ReturnType<typeof explainChange>;createdAt:string|Date};
type AttributionDetail=AttributionRevision & {manifest:AttributionManifest};
type AttributionHistory={latest:AttributionRevision|null;history:Pick<AttributionRevision,"id"|"version"|"createdAt">[]};
export function readAttributions(tx:SqlClient,org:string,field:string,jobId:string):Promise<AttributionHistory>;
export function readAttributions(tx:SqlClient,org:string,field:string,jobId:string,version:number):Promise<AttributionDetail|null>;
export async function readAttributions(tx:SqlClient,org:string,field:string,jobId:string,version?:number):Promise<AttributionHistory|AttributionDetail|null> {
  if (version!==undefined) {
    const [entry]=(await tx.query(`select id,version,manifest,result,changes,created_at as "createdAt"
      from field_learning.attributions where org_id=$1 and field_id=$2 and job_id=$3 and version=$4`,[org,field,jobId,version])).rows;
    return (entry as AttributionDetail|undefined)??null;
  }
  const rows=(await tx.query(`select id,version,result,changes,created_at as "createdAt" from field_learning.attributions
    where org_id=$1 and field_id=$2 and job_id=$3 order by version desc limit 12`,[org,field,jobId])).rows as unknown as AttributionRevision[];
  return {latest:rows[0]??null,history:rows.map(({id,version,createdAt})=>({id,version,createdAt}))};
}
