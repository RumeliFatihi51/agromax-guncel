import { createHash } from "node:crypto";
import type { SqlClient, Store } from "../db/store";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { geometryHash } from "../../server/analysis-jobs.js";
import { experimentMethod, fitExperiment, scoreCandidate } from "./training";
import { footprintOf, independentSite, isFootprint, supportsGeography } from "./geography";
import type { Footprint } from "./geography";
import type { ReportedOutcome } from "./training";

const maximumFeedback=6000;
export async function latestExperiment(tx: SqlClient, org: string) {
  return (await tx.query(`select id,method,status,report,created_at as "createdAt" from field_learning.experiments
    where org_id=$1 order by created_at desc,id desc limit 1`,[org])).rows[0] ?? null;
}
export async function experimentDetail(tx: SqlClient, org: string, id: string) {
  return (await tx.query(`select id,method,status,manifest,report,created_at as "createdAt" from field_learning.experiments
    where org_id=$1 and id=$2`,[org,id])).rows[0] ?? null;
}
export async function shadowAssessment(tx: SqlClient,org: string,field: string,
  result: Parameters<typeof scoreCandidate>[1], crop: string | null, footprint: Footprint|null|undefined) {
  if (!result.indices.NDVI.latest || !isFootprint(footprint) || result.synthetic || result.rating==="needs_data") return null;
  const [row]=(await tx.query(`select id,method,status,report,manifest->'geography' as geography
    from field_learning.experiments where org_id=$1 order by created_at desc,id desc limit 1`,[org])).rows;
  if (row?.status!=="review_ready" || row.method!==experimentMethod || !supportsGeography(row.geography) ||
    !independentSite(field,footprint,row.geography,false)) return null;
  const report=row.report as { weights?: number[]; lastHoldoutDay?: string; eligibleCrops?: string[] };
  if (!report.weights || !report.lastHoldoutDay || result.indices.NDVI.latest.day<=report.lastHoldoutDay ||
    !crop || !report.eligibleCrops?.includes(crop)) return null;
  const prediction=scoreCandidate(report.weights,result);
  return prediction && { ...prediction, experimentId:String(row.id), method:experimentMethod };
}
export async function workExperiment(store: Store, org: string) {
  return scoped(store,org,async tx=>{
    // Row serialization makes the cadence durable across worker replicas and restarts.
    const claim=await tx.query(`insert into field_learning.experiment_schedule(org_id,checked_at) values($1,now())
      on conflict(org_id) do update set checked_at=excluded.checked_at
      where field_learning.experiment_schedule.checked_at < now()-interval '30 minutes' returning checked_at`,[org]);
    if (!claim.rows.length) return false;
    const input=(await tx.query(`select f.id,f.field_id as field,f.run_id as run,
        to_char(r.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as issued,f.observed_on as day,
        to_char(f.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as received,f.outcome,
        jsonb_build_object('geometry',r.geometry,'seasons',r.manifest->'seasons','footprint',r.manifest->'footprint') as manifest,
        jsonb_build_object('indices',r.result->'indices','rating',r.result->'rating','synthetic',r.result->'synthetic',
          'method',r.result->'method') as result
      from field_learning.feedback f join field_learning.runs r on r.org_id=f.org_id and r.field_id=f.field_id and r.id=f.run_id
      where f.org_id=$1 and r.result->>'synthetic'='false'
      order by f.created_at desc,f.id desc limit $2`,[org,maximumFeedback+1])).rows as unknown as ReportedOutcome[];
    const truncated=input.length>maximumFeedback;
    const rows=input.slice(0,maximumFeedback);
    const missingFieldIds=[...new Set(rows.filter(row=>!isFootprint(row.manifest.footprint)).map(row=>row.field))];
    if (missingFieldIds.length) {
      const records=(await tx.query(`select id,body from farm_records
        where user_id=$1 and kind='field' and id=any($2::text[]) and body::jsonb->>'deletedAt' is null`,[org,missingFieldIds])).rows;
      const current=new Map(records.map(row=>{
        const {geometry}=JSON.parse(String(row.body));
        return [String(row.id),{hash:geometryHash(geometry),footprint:footprintOf(geometry)}] as const;
      }));
      for (const row of rows) {
        const field=current.get(row.field);
        // Only recover a footprint if it is provably the same revision used in the original decision.
        if (!isFootprint(row.manifest.footprint) && field?.hash===row.manifest.geometry) row.manifest.footprint=field.footprint;
      }
    }
    const digest=createHash("sha256").update(JSON.stringify([experimentMethod,truncated,
      rows.map(row=>[row.id,row.manifest.footprint??null])])).digest("hex");
    if ((await tx.query("select 1 from field_learning.experiments where org_id=$1 and digest=$2",[org,digest])).rows.length) return false;
    const { manifests, ...evaluated }=fitExperiment(rows);
    const status=truncated && evaluated.status==="review_ready" ? "rejected" : evaluated.status;
    const report={...evaluated,status,issues:[...evaluated.issues,...(truncated?["source_limit"]:[])],sampleLimit:maximumFeedback};
    const manifest={...manifests, sourceIds:rows.map(row=>row.id)};
    await tx.query(`insert into field_learning.experiments(id,org_id,digest,method,status,manifest,report)
      values($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,[uid(),org,digest,experimentMethod,status,JSON.stringify(manifest),JSON.stringify(report)]);
    return true;
  });
}
