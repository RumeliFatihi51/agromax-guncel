import { createHash } from "node:crypto";
import type { SqlClient, Store } from "../db/store";
import { uid } from "../organizations/service";
import { geometryHash } from "../../server/analysis-jobs.js";
import { readOpenSentinelLayers } from "../../server/open-sentinel.js";
import { fetchSpatialRaster, fetchSpatialSpectralPair, satelliteStatus } from "../../server/satellite.js";
import { openSentinelMethod, openSentinelProvider } from "../../shared/open-sentinel.js";
import { scoped } from "../terra-brain/service";
import { dayNumber, localDay } from "./engine";
import type { Manifest, Point, evaluateParcel } from "./engine";
import { screenSpatialDecline, spatialMethod } from "./spatial-engine";
import type { Raster } from "./spatial-engine";
import { readAttributions, refreshAttribution } from "./attribution-store";
import { createRegionalVisit } from "./region-audit";
import { notifyFieldLearning } from "./reassessment-queue";

type Frame = { analysis: string; day: string; from: string; to: string; scene?: string };
type Geometry = Parameters<typeof screenSpatialDecline>[0];
type Recipe = { provider: string; method: string; geometry: string; resolution: number; frames: [Frame,Frame,Frame] };
type Job = { id: string; field_id: string; geometry: string; attempt_id: string; attempts: number; manifest: Recipe };
const gap=(a: Point,b: Point)=>dayNumber(a.day)-dayNumber(b.day);

function savedFrame(result: { observations?: unknown; scenes?: unknown }, point: Point, open: boolean): Frame|null {
  if (!Array.isArray(result.observations)) return null;
  const observation=result.observations.find(row=>localDay(row.from)===point.day && row.stats?.NDVI?.mean===point.mean);
  if (!observation) return null;
  const {from,to}=observation as {from: string;to: string};
  const duration=Date.parse(to)-Date.parse(from);
  if (!Number.isFinite(duration) || duration<=0 || duration>86400000) return null;
  const frame={analysis:point.id,day:point.day,from,to};
  if (!open) return frame;
  if (!Array.isArray(result.scenes)) return null;
  const matching=result.scenes.filter(scene=>{
    const at=Date.parse(scene.properties?.datetime);
    return typeof scene.id==="string" && at>=Date.parse(from) && at<Date.parse(to);
  });
  return matching.length===1 ? {...frame,scene:matching[0].id} : null;
}
export async function queueSpatial(tx: SqlClient,org: string,field: string,run: string,manifest: Manifest,
  result: ReturnType<typeof evaluateParcel>) {
  const current=result.indices.NDVI.latest;
  if (!current || result.synthetic || ["missing","stale"].includes(result.indices.NDVI.status)) return;
  const [provider,method,resolutionText]=current.cohort.split("/");
  const open=provider===openSentinelProvider && method===openSentinelMethod;
  const oauth=(provider==="sentinelhub" || provider==="cdse") && method==="s2-l2a-v3";
  const resolution=Number(resolutionText);
  if ((!open && !oauth) || !Number.isFinite(resolution) || resolution<10 || resolution>100) return;
  const prior=manifest.series.NDVI.filter(p=>p.cohort===current.cohort && p.coverage>=.65 && p.mean>=-1 && p.mean<=1 &&
    gap(current,p)>=3 && gap(current,p)<=42).reverse();
  const earlier=prior[0];
  const older=earlier && prior.find(p=>gap(earlier,p)>=3);
  if (!older || !earlier) return;

  const selected=[older,earlier,current] as const;
  const ids=[...new Set(selected.map(p=>p.id))];
  const known=(await tx.query(`select id,result from farm_analysis_jobs where user_id=$1 and field_id=$2 and geometry_hash=$3
    and state='completed' and id=any($4::text[])`,[org,field,manifest.geometry,ids])).rows;
  const frames=selected.map(point=>{
    const saved=known.find(row=>row.id===point.id);
    if (!saved?.result) return null;
    const history=JSON.parse(String(saved.result));
    return history.provider===provider && history.method===method && history.resolution===resolution && !history.demo
      ? savedFrame(history,point,open) : null;
  });
  if (frames.some(frame=>frame===null)) return;
  const recipe={provider:provider!,method:method!,geometry:manifest.geometry,resolution,frames:frames as Recipe["frames"]};
  const fingerprint=createHash("sha256").update(JSON.stringify([spatialMethod,recipe.geometry,provider,method,resolution,
    recipe.frames.map(frame=>frame.scene ?? [frame.from,frame.to])])).digest("hex");
  const inserted = await tx.query(`insert into field_learning.spatial_jobs(id,org_id,field_id,run_id,geometry,fingerprint,manifest)
    values($1,$2,$3,$4,$5,$6,$7::jsonb) on conflict(org_id,field_id,fingerprint) do nothing returning id`,
    [uid(),org,field,run,manifest.geometry,fingerprint,JSON.stringify(recipe)]);
  if (!inserted.rows.length) {
    const [existing]=(await tx.query(`select id from field_learning.spatial_jobs where org_id=$1 and field_id=$2 and fingerprint=$3
      and state='ready' and result->>'state'='ready'`,[org,field,fingerprint])).rows;
    if (existing && !("archival" in manifest)) await refreshAttribution(tx,org,field,manifest.geometry,String(existing.id));
  }
  return inserted.rows[0] ? {id:String(inserted.rows[0].id),created:true} : null;
}

export async function spatialStatus(tx: SqlClient,org: string,field: string,geometry: string,point: Point|null) {
  if (!point) return null;
  const [job]=(await tx.query(`select id,state,attempts,manifest,result,error_code as "reason" from field_learning.spatial_jobs
    where org_id=$1 and field_id=$2 and geometry=$3 and manifest #>> '{frames,2,day}'=$4
      and concat(manifest->>'provider','/',manifest->>'method','/',manifest->>'resolution')=$5
    order by created_at desc,id desc limit 1`,[org,field,geometry,point.day,point.cohort])).rows;
  if (!job) return null;
  const measurements=job.state==="ready" ? (await tx.query(`select id,region_id as "regionId",metric,measured_on as day,payload
    from field_learning.spatial_measurements where org_id=$1 and field_id=$2 and job_id=$3
    order by measured_on desc,created_at desc,id desc limit 40`,[org,field,job.id])).rows : [];
  const attribution=job.state==="ready" ? await readAttributions(tx,org,field,String(job.id)) : null;
  return {id:String(job.id),state:String(job.state),attempts:Number(job.attempts),manifest:job.manifest as Recipe,
    result:job.result as ReturnType<typeof screenSpatialDecline>|null,reason:job.reason as string|null,measurements,attribution};
}
async function claim(tx: SqlClient,org: string) {
  const locked=(await tx.query("select pg_try_advisory_xact_lock(hashtextextended($1,43)) as locked",[org])).rows[0]?.locked;
  if (!locked) return null;
  const provider=satelliteStatus();
  if (provider.configured) await tx.query(`update field_learning.spatial_jobs
    set state='queued',attempts=0,available_at=now(),error_code=null
    where org_id=$1 and state='unavailable' and error_code='provider_unconfigured' and manifest->>'provider'=$2`,[org,provider.provider]);
  await tx.query(`update field_learning.spatial_jobs set state='failed',attempt_id=null,lease_until=null,error_code='lease_exhausted'
    where org_id=$1 and state='running' and lease_until<=now() and attempts>=3`,[org]);
  const [row]=(await tx.query(`update field_learning.spatial_jobs j set state='running',attempts=j.attempts+1,
    attempt_id=$2,lease_until=now()+interval '4 minutes'
    where j.org_id=$1 and j.id=(select id from field_learning.spatial_jobs
      where org_id=$1 and attempts<3 and available_at<=now() and (state='queued' or (state='running' and lease_until<=now()))
        and not exists(select 1 from field_learning.spatial_jobs where org_id=$1 and state='running' and lease_until>now())
      order by available_at,created_at,id limit 1 for update skip locked)
    returning j.id,j.field_id,j.geometry,j.attempt_id,j.attempts,j.manifest`,[org,uid()])).rows;
  return row as Job|undefined;
}
async function fieldGeometry(tx: SqlClient,org: string,job: Job, lock = false): Promise<Geometry|null> {
  const [row]=(await tx.query(`select body from farm_records where user_id=$1 and id=$2 and kind='field' ${lock?"for share":""}`,[org,job.field_id])).rows;
  if (!row) return null;
  const field=JSON.parse(String(row.body));
  return !field.deletedAt && !field.demo && field.geometry && geometryHash(field.geometry)===job.geometry ? field.geometry : null;
}

type SceneRasters={ndvi:Raster;ndmi?:Raster};
type RasterSource = (geometry: Geometry, recipe: Recipe, frame: Frame, signal: AbortSignal) => Promise<Raster|SceneRasters>;
const download: RasterSource = async (geometry,recipe,frame,signal) => {
  signal.throwIfAborted();
  const paired=process.env.AGROMAX_LEARNING_SPECTRAL_PAIR_ENABLED!=="false";
  const open=recipe.provider===openSentinelProvider&&frame.scene;
  const size=Math.max(20,recipe.resolution);
  let layers;
  if (open) {
    layers=paired?await readOpenSentinelLayers(geometry,open,["NDVI","NDMI"],signal,size)
      .catch(error=>{signal.throwIfAborted();if(![400,404,422,502,503].includes(error.status))throw error;return null;}):null;
    if(!layers)layers=await readOpenSentinelLayers(geometry,open,["NDVI"],signal,size);
    if(layers.NDVI?.date!==frame.day || layers.NDMI&&layers.NDMI.date!==frame.day)
      throw Object.assign(new Error("Archived scene date changed."),{status:422});
  } else {
    const provider=satelliteStatus();
    if(!provider.configured||provider.provider!==recipe.provider)
      throw Object.assign(new Error("Raster provider is unavailable in this worker."),{status:503,code:"provider_unconfigured"});
    layers=paired?await fetchSpatialSpectralPair(geometry,frame,signal)
      .catch(error=>{signal.throwIfAborted();if(![400,422,502].includes(error.status))throw error;return null;}):null;
    if(!layers)layers={NDVI:await fetchSpatialRaster(geometry,"NDVI",frame,signal)};
  }
  signal.throwIfAborted();
  const geometryHash=recipe.geometry;
  if(!layers.NDVI||layers.NDVI.provider!==recipe.provider)throw Object.assign(new Error("Raster source differs."),{status:422});
  return {ndvi:{...layers.NDVI,geometryHash} as Raster,
    ...(layers.NDMI&&{ndmi:{...layers.NDMI,geometryHash} as Raster})};
};

export async function workSpatial(store: Store,org: string,source: RasterSource=download) {
  const job=await scoped(store,org,tx=>claim(tx,org));
  if (!job) return false;
  let state="ready", reason: string|null=null;
  let result: ReturnType<typeof screenSpatialDecline>|null=null;
  try {
    const geometry=await scoped(store,org,tx=>fieldGeometry(tx,org,job));
    if (!geometry) state="superseded";
    else {
      const primary:Raster[]=[],moisture:Raster[]=[];
      const deadline=AbortSignal.timeout(125_000);
      for (const frame of job.manifest.frames) {
        const raster=await source(geometry,job.manifest,frame,deadline);
        if("ndvi" in raster) {
          primary.push(raster.ndvi);
          if(raster.ndmi)moisture.push(raster.ndmi);
        } else primary.push(raster);
      }
      result=screenSpatialDecline(geometry,primary as [Raster,Raster,Raster],
        moisture.length===3?moisture as [Raster,Raster,Raster]:undefined);
    }
  } catch (error) {
    const failure=error as {status?: number;code?: string};
    const retryable=!failure.status || failure.status===429 || failure.status>=500;
    state=failure.code==="provider_unconfigured" || !retryable ? "unavailable" : job.attempts<3 ? "queued" : "failed";
    reason=failure.code==="provider_unconfigured" ? failure.code : retryable ? "raster_download_failed" : "raster_rejected";
    console.warn(JSON.stringify({event:"field_learning.spatial_attempt",jobId:job.id,state,reason,attempt:job.attempts}));
  }
  await scoped(store,org,async tx=>{
    if (!await fieldGeometry(tx,org,job,true)) { state="superseded"; result=null; reason="geometry_changed"; }
    const completed=await tx.query(`update field_learning.spatial_jobs set state=$4,result=$5::jsonb,error_code=$6,
      available_at=case when $4='queued' then now()+($7::int*interval '1 minute') else clock_timestamp() end,attempt_id=null,lease_until=null
      where org_id=$1 and id=$2 and attempt_id=$3 and state='running' and lease_until>now() returning id`,
    [org,job.id,job.attempt_id,state,result ? JSON.stringify(result) : null,reason,2**job.attempts]);
    if (completed.rows.length && state==="ready" && result?.state==="ready" && result.regions.length) {
      await refreshAttribution(tx,org,job.field_id,job.geometry,job.id);
      await createRegionalVisit(tx,org,{ field:job.field_id,geometry:job.geometry,job:job.id,result });
      await notifyFieldLearning(tx,{org,field:job.field_id,geometry:job.geometry,source:job.id,kind:"spatial_analysis"});
    }
  });
  return true;
}
