import { z } from "zod";
import type { SqlClient } from "../db/store";
import { uid } from "../organizations/service";
import { DomainError } from "../core/errors";
import { dayNumber, localDay } from "./engine";
import type { screenSpatialDecline } from "./spatial-engine";
import { refreshAttribution } from "./attribution-store";
import { notifyFieldLearning } from "./reassessment-queue";

const common = {
  jobId:z.string().regex(/^[a-f0-9]{32}$/),
  regionId:z.string().regex(/^region-\d{1,4}$/),
  day:z.string().refine(value=>localDay(value)===value),
  target:z.number().finite().min(0).max(100),
  comparison:z.number().finite().min(0).max(100),
  method:z.string().trim().min(3).max(120),
};
export const measurementInput=z.discriminatedUnion("metric",[
  z.object({...common,metric:z.literal("vegetation_cover")}).strict(),
  z.object({...common,metric:z.literal("soil_moisture"),depthCm:z.number().finite().positive().max(250)}).strict(),
]);
export async function saveSpatialMeasurement(tx: SqlClient,owner: {org: string;field: string;geometry: string;actor: string},input: z.infer<typeof measurementInput>) {
  const [job]=(await tx.query(`select id,geometry,state,result,manifest #>> '{frames,2,day}' as day
    from field_learning.spatial_jobs where org_id=$1 and field_id=$2 and id=$3 for update`,[owner.org,owner.field,input.jobId])).rows;
  if (!job) throw new DomainError("NOT_FOUND","Bölge değerlendirmesi bulunamadı.",404);
  if (job.geometry!==owner.geometry) throw new DomainError("GEOMETRY_CHANGED","Parsel sınırı değişti.",409);
  const result=job.result as ReturnType<typeof screenSpatialDecline>|null;
  const area=result?.state==="ready" ? result.regions.find(region=>region.id===input.regionId) : undefined;
  if (job.state!=="ready" || !area?.comparison)
    throw new DomainError("REFERENCE_REQUIRED","Bu bölgede kayıtlı bir karşılaştırma noktası bulunmuyor.",422);
  if (input.day<String(job.day) || input.day>new Date().toISOString().slice(0,10) || dayNumber(input.day)-dayNumber(String(job.day))>14)
    throw new DomainError("MEASUREMENT_DATE","Gözlem tarihi son uydu görüntüsünden itibaren 14 günlük aralıkta olmalıdır.",422);
  const payload={target:input.target,comparison:input.comparison,difference:Number((input.target-input.comparison).toFixed(3)),
    method:input.method,depthCm:input.metric==="soil_moisture" ? input.depthCm : null,
    points:{target:area.point,comparison:area.comparison.point}};
  const identity=[owner.org,owner.field,input.jobId,input.regionId,owner.actor,input.metric,input.day];
  const [saved]=(await tx.query(`insert into field_learning.spatial_measurements
    (id,org_id,field_id,job_id,region_id,actor_id,metric,measured_on,payload)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) on conflict do nothing returning id`,[uid(),...identity,JSON.stringify(payload)])).rows;
  if (saved) {
    await refreshAttribution(tx,owner.org,owner.field,owner.geometry,input.jobId);
    await notifyFieldLearning(tx,{org:owner.org,field:owner.field,geometry:owner.geometry,source:String(saved.id),kind:"measurement"});
    return saved;
  }
  const [existing]=(await tx.query(`select id,payload=$8::jsonb as matches
    from field_learning.spatial_measurements where org_id=$1 and field_id=$2 and job_id=$3 and region_id=$4
    and actor_id=$5 and metric=$6 and measured_on=$7`,[...identity,JSON.stringify(payload)])).rows;
  if (!existing?.matches) throw new DomainError("MEASUREMENT_EXISTS","Bu gün ve ölçüm türü için kayıt zaten var.",409);
  return { id:existing.id };
}
