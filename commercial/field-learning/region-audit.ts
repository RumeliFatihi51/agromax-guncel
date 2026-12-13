import { createHash } from "node:crypto";
import type { SqlClient } from "../db/store";
import { uid } from "../organizations/service";
import { geographicBlock, isFootprint } from "./geography";
import { dayNumber, localDay } from "./engine";
import { independentRegionSite, predictRegion, regionBaseline, regionStudyMethod } from "./region-study";
import type { RegionalModel } from "./region-study";
import { regionCohortSql, regionSeasonJoin } from "./region-season";
import type { screenSpatialDecline } from "./spatial-engine";

const samplingMethod = "regional-paired-visit-v1";
type ReadySpatial = Extract<ReturnType<typeof screenSpatialDecline>, { state: "ready" }>;
type AuditSource = { field: string; geometry: string; job: string; result: ReadySpatial };
const day = (at: number) => new Date(at * 86400000).toISOString().slice(0, 10);

export function sampleRegionalVisit(result: ReadySpatial, key: string) {
  // Select a target using only the frozen list of available comparison points.
  // Candidate and baseline votes cannot change which region gets a visit.
  const digest = createHash("sha256").update(key).digest();
  const regions = result.regions.filter(region => region.comparison).sort((a, b) => a.id.localeCompare(b.id));
  return regions.length ? regions[digest.readUInt32BE() % regions.length] : undefined;
}

export async function createRegionalVisit(tx: SqlClient, org: string, source: AuditSource) {
  const [record] = (await tx.query(`select
      s.manifest #>> '{frames,2,day}' as day,
      to_char(s.available_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "issuedAt",
      ${regionCohortSql} as cohort, r.manifest->'footprint' as footprint
    from field_learning.spatial_jobs s join field_learning.runs r
      on (r.org_id,r.field_id,r.id)=(s.org_id,s.field_id,s.run_id)
    ${regionSeasonJoin}
    where s.org_id=$1 and s.field_id=$2 and s.id=$3 and s.geometry=$4 and s.state='ready'
      and r.manifest->>'archival' is distinct from 'true' and r.result->>'synthetic'='false'
      and region_season.crop is not null
      and not exists (select 1 from field_learning.spatial_measurements m
        where m.org_id=s.org_id and m.field_id=s.field_id and m.job_id=s.id and m.metric='vegetation_cover')`,
  [org, source.field, source.job, source.geometry])).rows;
  if (!record || !isFootprint(record.footprint) || localDay(record.day) !== record.day || typeof record.day !== "string") return;
  // Serialize audit issuance against activation and against a second worker on an adjacent scene.
  await tx.query("select id from organizations where id=$1 for update", [org]);
  const [decision] = (await tx.query(`select d.id,d.model_id as "modelId",m.manifest from field_learning.region_model_decisions d
      left join field_learning.region_models m on (m.org_id,m.id)=(d.org_id,d.model_id)
    where d.org_id=$1 and d.created_at<$2::timestamptz
    order by d.revision desc limit 1`, [org, record.issuedAt])).rows;
  const model = decision?.manifest as RegionalModel | null | undefined;
  if (model?.method !== regionStudyMethod || record.day <= model.lastHoldoutDay ||
      !independentRegionSite(source.field, record.footprint, model)) return;
  const firstVisit = day(dayNumber(String(record.issuedAt).slice(0, 10)) + 1);
  const lastVisit = day(dayNumber(record.day) + 14);
  if (firstVisit > lastVisit || firstVisit <= record.day) return;
  const [previous] = (await tx.query(`select id from field_learning.region_predictions
    where org_id=$1 and field_id=$2 and last_visit>=$3::date limit 1`, [org, source.field, firstVisit])).rows;
  if (previous) return;

  const cohort = String(record.cohort);
  const protocols = new Map<string, Set<string>>();
  for (const row of model.training) {
    if (row.cohort !== cohort) continue;
    const fields = protocols.get(row.protocol) ?? new Set<string>();
    fields.add(row.field);
    protocols.set(row.protocol, fields);
  }
  const [protocol, fieldSupport] = [...protocols].sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))[0] ?? [];
  if (!protocol || !fieldSupport || fieldSupport.size < 5) return;
  const sampleKey = JSON.stringify([samplingMethod, source.field, source.geometry, record.day]);
  const region = sampleRegionalVisit(source.result, sampleKey);
  if (!region) return;
  const prediction = predictRegion(model.training, {
    field: source.field, footprint: record.footprint, decline: region.meanChange, share: region.commonShare,
    cohort, protocol,
  });
  const support = { ...prediction, samplingMethod, decline: region.meanChange, share: region.commonShare };
  await tx.query(`insert into field_learning.region_predictions(
      id,org_id,field_id,job_id,geometry,region_id,model_id,decision_id,scene_day,first_visit,last_visit,
      issued_at,protocol,cohort,block,footprint,sample_key,baseline,prediction,support
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18,$19,$20::jsonb)
    on conflict(org_id,field_id,geometry,scene_day) do nothing`, [
    uid(), org, source.field, source.job, source.geometry, region.id, decision!.modelId, decision!.id,
    record.day, firstVisit, lastVisit, record.issuedAt, protocol, cohort, geographicBlock(record.footprint),
    JSON.stringify(record.footprint), sampleKey, regionBaseline(region.meanChange), prediction.prediction,
    JSON.stringify(support),
  ]);
}

export async function currentRegionalVisit(tx: SqlClient, org: string, field: string, geometry: string) {
  const [visit] = (await tx.query(`select p.id,p.job_id as "jobId",p.region_id as "regionId",p.protocol,
      p.first_visit::text as "firstVisit",p.last_visit::text as "lastVisit",z.zone->'point' as point,
      z.zone #> '{comparison,point}' as comparison,
      exists(select 1 from field_learning.spatial_measurements m
        where (m.org_id,m.field_id,m.job_id,m.region_id)=(p.org_id,p.field_id,p.job_id,p.region_id)
          and m.metric='vegetation_cover' and lower(trim(m.payload->>'method'))=p.protocol
          and m.measured_on between p.first_visit::text and p.last_visit::text and m.created_at>p.issued_at
          and m.created_at < ((p.last_visit+4)::timestamp at time zone 'UTC')) as received
    from field_learning.region_predictions p
    join field_learning.spatial_jobs j on (j.org_id,j.field_id,j.id)=(p.org_id,p.field_id,p.job_id)
    cross join lateral jsonb_array_elements(j.result->'regions') z(zone)
    where p.org_id=$1 and p.field_id=$2 and p.geometry=$3 and z.zone->>'id'=p.region_id
      and p.last_visit >= (clock_timestamp() at time zone 'UTC')::date-3
    order by p.issued_at desc,p.id desc limit 1`, [org, field, geometry])).rows;
  return visit ?? null;
}
