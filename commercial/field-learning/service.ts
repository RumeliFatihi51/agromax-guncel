import { createHash } from "node:crypto";
import type { SqlClient, Store } from "../db/store";
import { geometryHash } from "../../server/analysis-jobs.js";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import { shadowAssessment } from "./experiments";
import { refreshWaterPilot, waterPilotEnabled } from "./water-pilot-store";
import { seedSampleStudy } from "../terra-brain/sample-study";
import { footprintOf } from "./geography";
import { activeTrial, recordTrialPrediction } from "./trials";
import { queueSpatial } from "./spatial-service";
import { scoped } from "../terra-brain/service";
import { fieldScope } from "./zone-twin/zones";
import { refreshZoneReasoning } from "./zone-reason/refresh";
import { dayNumber, evaluateParcel, indexNames, learningMethod, localDay } from "./engine";
import type { Evidence, Feedback, Manifest, Outcome, Season } from "./engine";
import { publishFilizCoverSignal } from "./filiz-signals";
import { refreshDiscovery } from "./discovery-store";
import { archiveTwinOutcomes } from "./dynamic-twin-store";

export const learningEnabled = () => process.env.AGROMAX_FIELD_LEARNING_ENABLED === "true";
type Field = { id: string; body: string };
const revisionOf = (field: Field) => {
  const body = JSON.parse(field.body);
  if (body.deletedAt || !body.geometry) throw new DomainError("GEOMETRY_REQUIRED","Güncel parsel sınırı gerekli.",422);
  return { body, geometry: geometryHash(body.geometry) };
};
export async function fieldForLearning(tx: SqlClient, org: string, id: string, lock = false) {
  const field = (await tx.query(
    `select id,body from farm_records where user_id=$1 and id=$2 and kind='field'
     and body::jsonb->>'deletedAt' is null ${lock ? "for update" : ""}`,[org,id])).rows[0];
  if (!field) throw new DomainError("NOT_FOUND","Parsel bulunamadı.",404);
  return field as Field;
}
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
export async function loadManifest(tx: SqlClient, org: string, field: Field, day: string, cutoff: string): Promise<Manifest> {
  const { body, geometry } = revisionOf(field);
  const args = [org,field.id,geometry];
  const manifest: Manifest = { geometry, footprint: footprintOf(body.geometry), synthetic: body.demo === true, day, crop: typeof body.crop === "string" ? body.crop : null,
    seasons: [], series: { NDVI: [], NDMI: [] }, fieldEvidence: [], feedback: [] };
  // Select a bounded, traceable window of immutable analysis results for the exact geometry.
  const analyses = (await tx.query(`select id,result from farm_analysis_jobs
    where user_id=$1 and field_id=$2 and geometry_hash=$3 and state='completed' and result is not null and coalesce(finished_at,created_at)::timestamptz<=$4::timestamptz
    order by coalesce(finished_at,created_at) desc,id desc limit 36`,[...args,cutoff])).rows;
  for (const analysis of analyses.reverse()) {
    const result = JSON.parse(String(analysis.result));
    if (Boolean(result.demo) !== manifest.synthetic || !result.provider || !result.method || !Array.isArray(result.observations)) continue;
    const cohort = [result.provider,result.method,result.resolution ?? null].join("/");
    for (const observation of result.observations.slice(-400)) {
      const observed = localDay(observation.from ?? observation.date);
      if (!observed || observed > day) continue;
      for (const metric of indexNames) {
        const stat = observation.stats?.[metric];
        if (finite(stat?.mean) && finite(stat?.coverage) && stat.coverage <= 1)
          manifest.series[metric].push({ day: observed, mean: stat.mean, coverage: stat.coverage, id: String(analysis.id), cohort });
      }
    }
  }
  for (const metric of indexNames) {
    const source = manifest.series[metric];
    source.sort((a,b)=>a.day.localeCompare(b.day));
    // Each day/cohort is represented by its highest-coverage observation; the most recent import breaks ties.
    const unique = new Map<string, typeof source[number]>();
    for (const point of source) {
      const key = point.day + "/" + point.cohort;
      if ((unique.get(key)?.coverage ?? -1) <= point.coverage) unique.set(key,point);
    }
    manifest.series[metric] = [...unique.values()].slice(-700);
  }
  const records = (await tx.query(`select id,kind, data from domain_records
    where organization_id=$1 and field_id=$2 and deleted_at is null and kind in ('season','irrigation') and updated_at<=$3::timestamptz
    order by created_at desc,id desc limit 350`,[org,field.id,cutoff])).rows;
  for (const row of records) {
    const d = row.data as {sowingDate?: string; harvestDate?: string; date?: string; state?: string; volumeM3?: number; crop?: string; cropName?: string; fieldContext?: {geometryHash?: string}};
    const start=localDay(d.sowingDate);
    const end=localDay(d.harvestDate);
    if (row.kind==="season" && start && start<=day && typeof d.crop==="string") {
      manifest.seasons.push({id:String(row.id),crop:typeof d.cropName==="string"&&d.cropName.trim()?d.cropName.trim():d.crop,start,end} satisfies Season);
    }
    const date=localDay(d.date);
    if (row.kind==="irrigation" && date && date<=day && d.state==="applied" && d.fieldContext?.geometryHash===geometry && finite(d.volumeM3))
      manifest.fieldEvidence.push({id:String(row.id),day:date,kind:"irrigation",unit:"m³",value:d.volumeM3});
  }
  manifest.seasons.sort((a,b)=>a.start.localeCompare(b.start)||a.id.localeCompare(b.id));
  const station = (await tx.query(`select id, body from farm_platform_records where user_id=$1 and field_id=$2
    and kind='observation' and status <> 'archived' and updated_at::timestamptz<=$3::timestamptz order by updated_at desc,id desc limit 150`,[org,field.id,cutoff])).rows;
  for (const row of station) {
    const entry=JSON.parse(String(row.body));
    const sensor=entry.payload?.sensor;
    const date=localDay(entry.payload?.observedAt);
    if (entry.fieldSnapshot?.geometryHash===geometry && sensor?.metric==="soilMoisture" && date && date<=day &&
      finite(sensor.value) && sensor.value>=0 && sensor.value<=100)
      manifest.fieldEvidence.push({id:String(row.id),day:date,kind:"moisture",unit:"% hacim",value:sensor.value});
  }
  const weather=(await tx.query(`select key,body,fetched_at as "availableAt" from observation_cache where organization_id=$1 and field_id=$2
    and geometry_version=$3 and provider='nasa-power' and fetched_at<=$4::timestamptz order by fetched_at desc,key desc limit 12`,[...args,cutoff])).rows;
  const seenRain=new Set<string>();
  for (const record of weather) {
    const data=record.body as {methodVersion?: string; observations?: {date: string;values?:{PRECTOTCORR?:number}}[]};
    for (const row of (data.observations ?? [])) {
      const date=localDay(row.date);
      const value=row.values?.PRECTOTCORR;
      if (!date || date>day || seenRain.has(date) || !finite(value) || value<0) continue;
      seenRain.add(date);
      manifest.fieldEvidence.push({id:String(record.key),day:date,kind:"rain",unit:"mm/gün",value,
        sourceVersion:data.methodVersion,availableAt:new Date(String(record.availableAt)).toISOString(),
        resolution:"0,5° enlem × 0,625° boylam · standart meteoroloji ızgarası"} satisfies Evidence);
    }
  }
  manifest.fieldEvidence.sort((a,b)=>a.day.localeCompare(b.day)||a.id.localeCompare(b.id));
  manifest.feedback=(await tx.query(`select f.id,f.run_id as "runId",f.observed_on as day,f.outcome
    from field_learning.feedback f join field_learning.runs r on r.org_id=f.org_id and r.field_id=f.field_id and r.id=f.run_id
    where f.org_id=$1 and f.field_id=$2 and r.geometry=$3 and f.created_at<=$4::timestamptz order by f.created_at desc,f.id desc limit 250`,[...args,cutoff])).rows as unknown as Feedback[];
  return manifest;
}

export async function assess(tx: SqlClient, org: string, field: Field, now = new Date()) {
  const manifest = await loadManifest(tx,org,field,now.toISOString().slice(0,10),now.toISOString());
  const baseline = evaluateParcel(manifest);
  const current = manifest.seasons.filter(s=>s.start<=manifest.day && (!s.end || s.end>=manifest.day));
  const trial = await activeTrial(tx,org);
  const candidate = trial ? null : await shadowAssessment(tx,org,field.id,baseline,current.length===1 ? current[0]!.crop : null,manifest.footprint);
  const result = candidate ? { ...baseline, candidate } : baseline;
  const { day: _day, ...inputs } = manifest;
  const digest = createHash("sha256").update(JSON.stringify([learningMethod,inputs,result])).digest("hex");
  const [saved] = (await tx.query(`insert into field_learning.runs(id,org_id,field_id,geometry,digest,method,manifest,result)
    values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) on conflict (org_id,field_id,digest) do nothing returning id`,
  [uid(),org,field.id,manifest.geometry,digest,learningMethod,JSON.stringify(manifest),JSON.stringify(result)])).rows;
  const id = String(saved?.id ?? (await tx.query("select id from field_learning.runs where org_id=$1 and field_id=$2 and digest=$3",[org,field.id,digest])).rows[0]?.id);
  await tx.query(`insert into field_learning.work(org_id,field_id,last_checked,latest_run) values ($1,$2,now(),$3)
    on conflict (org_id,field_id) do update set latest_run=excluded.latest_run,last_checked=excluded.last_checked,last_error=null`,[org,field.id,id]);
  await queueSpatial(tx,org,field.id,id,manifest,result);
  if (trial) await recordTrialPrediction(tx,org,field.id,id,manifest,baseline,trial);
  if (waterPilotEnabled(org)) {
    const {body}=revisionOf(field);
    if (manifest.synthetic) {
      const known=await tx.query(`select 1 from terra_brain.jobs where org_id=$1 and field_id=$2 and geometry_version=$3
        and key like 'example-water-balance-v3:%' limit 1`,[org,field.id,manifest.geometry]);
      if (!known.rows.length)
        await seedSampleStudy(tx,{org,field:field.id,actor:"sample-study",legacy:false},{...body,geometryVersion:manifest.geometry});
    }
    const cutoff=manifest.synthetic && now.toISOString().slice(0,10)===new Date().toISOString().slice(0,10) ?
      new Date().toISOString() : now.toISOString();
    await refreshWaterPilot(tx,{org,field:field.id,geometry:manifest.geometry},manifest,baseline,id,body.location,cutoff);
  }
  await refreshDiscovery(tx, { org, field: field.id, geometry: manifest.geometry }, manifest, baseline, now.toISOString());
  if (!manifest.synthetic && waterPilotEnabled(org))
    await archiveTwinOutcomes(tx,{org,field:field.id,geometry:manifest.geometry},now.toISOString());
  await publishFilizCoverSignal(tx, org, field.id, manifest, result, now);
  return { id, geometry: manifest.geometry, day: manifest.day, result };
}
export async function workLearning(store: Store, org: string) {
  if (!learningEnabled()) return false;
  return scoped(store,org,async tx=>{
    const field=(await tx.query(`select f.id,f.body from farm_records f left join field_learning.work q on q.field_id=f.id and q.org_id=f.user_id
      where f.user_id=$1 and f.kind='field' and f.body::jsonb->>'geometry' is not null and f.body::jsonb->>'deletedAt' is null
      and (q.last_checked is null or q.last_checked < now()-interval '5 minutes')
      order by q.last_checked asc nulls first,f.id limit 1 for update of f skip locked`,[org])).rows[0];
    if (!field) return false;
    await tx.query("savepoint assess_field");
    try {
      await assess(tx,org,field as Field);
    } catch (error) {
      await tx.query("rollback to savepoint assess_field");
      const code=String((error as {code?: string})?.code ?? "ASSESSMENT_FAILED").slice(0,80);
      await tx.query(`insert into field_learning.work(org_id,field_id,last_checked,last_error) values ($1,$2,now(),$3)
        on conflict (org_id,field_id) do update set last_checked=excluded.last_checked,last_error=excluded.last_error`,[org,field.id,code]);
      console.warn(JSON.stringify({event:"field_learning.assessment_failed",fieldId:field.id,code}));
    } finally {
      await tx.query("release savepoint assess_field");
    }
    await tx.query("savepoint refresh_field_zones");
    try {
      await refreshZoneReasoning(tx,fieldScope(org,String(field.id),"field-learning-worker",String(field.body)));
    } catch(error) {
      await tx.query("rollback to savepoint refresh_field_zones");
      console.warn(JSON.stringify({event:"field_learning.zone_refresh_failed",fieldId:field.id,
        code:(error as {code?:string}).code??"REASON_REFRESH_ERROR"}));
    } finally {
      await tx.query("release savepoint refresh_field_zones");
    }
    return true;
  });
}
export async function learnFeedback(tx: SqlClient, org: string, field: Field, actor: string, input: {
  runId: string; day: string; outcome: Outcome; note: string;
}) {
  const { geometry }=revisionOf(field);
  const run=(await tx.query("select result,geometry,manifest->>'day' as day,manifest->>'archival' as archival from field_learning.runs where org_id=$1 and field_id=$2 and id=$3",[org,field.id,input.runId])).rows[0];
  if (!run) throw new DomainError("NOT_FOUND","Değerlendirme bulunamadı.",404);
  const result=run.result as ReturnType<typeof evaluateParcel>;
  if (run.geometry!==geometry) throw new DomainError("GEOMETRY_CHANGED","Parsel sınırı değişti.",409);
  if (run.archival==="true" || result.rating==="needs_data" || result.synthetic || !result.indices.NDVI.latest ||
    input.day < String(run.day) || input.day > new Date().toISOString().slice(0,10) ||
    dayNumber(input.day)-dayNumber(String(run.day))>14)
    throw new DomainError("INVALID_OUTCOME","Gözlem tarihi ve değerlendirme türünü kontrol et.",422);
  const [sameObservation]=(await tx.query(`select f.run_id,f.observed_on,f.outcome,f.note
    from field_learning.feedback f join field_learning.runs r on r.org_id=f.org_id and r.field_id=f.field_id and r.id=f.run_id
    where f.org_id=$1 and f.field_id=$2 and f.actor_id=$3 and r.geometry=$4
    and r.result #>> '{indices,NDVI,latest,day}'=$5 limit 1`,
  [org,field.id,actor,geometry,result.indices.NDVI.latest.day])).rows;
  if (sameObservation) {
    if (sameObservation.run_id===input.runId && sameObservation.observed_on===input.day &&
        sameObservation.outcome===input.outcome && sameObservation.note===input.note) return assess(tx,org,field);
    throw new DomainError("OUTCOME_EXISTS","Bu uydu gözlemi için saha sonucun daha önce kaydedildi.",409);
  }
  const values=[uid(),org,field.id,input.runId,actor,input.day,input.outcome,input.note];
  const [saved]=(await tx.query(`insert into field_learning.feedback(id,org_id,field_id,run_id,actor_id,observed_on,outcome,note)
    values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (org_id,run_id,actor_id) do nothing returning id`,values)).rows;
  if (!saved) {
    const prior=(await tx.query(`select id,observed_on,outcome,note from field_learning.feedback where org_id=$1 and run_id=$2 and actor_id=$3`,[org,input.runId,actor])).rows[0];
    if (prior?.observed_on!==input.day || prior?.outcome!==input.outcome || prior?.note!==input.note)
      throw new DomainError("OUTCOME_EXISTS","Bu değerlendirme için gözlemin daha önce kaydedildi.",409);
  }
  return assess(tx,org,field);
}
