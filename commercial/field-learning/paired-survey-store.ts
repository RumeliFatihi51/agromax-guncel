import { createHash } from "node:crypto";
import { z } from "zod";
import type { ParcelGeometry } from "../../shared/spatial.js";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import { fingerprint } from "../terra-brain/kernel";
import { addDays } from "./water-pilot";
import { localDay } from "./engine";
import { inspectPairedSurvey } from "./paired-survey";
import type { SurveyInput } from "./paired-survey";
import { saveSpatialMeasurement } from "./spatial-measurements";
import type { screenSpatialDecline } from "./spatial-engine";

type Scope = { org:string; field:string; geometry:string; shape:ParcelGeometry };
type Review = z.infer<typeof surveyDecision>;
type SurveyRecord = Record<string,unknown> & {
  currentGeometry:boolean;
  geometry:string;
  submitterId:string;
  digest:string;
  csv:string;
  snapshot:ReturnType<typeof inspectPairedSurvey>["snapshot"];
};
export const surveyDecision = z.object({
  decision:z.enum(["accept","reject"]),
  reason:z.string().trim().min(12).max(500),
}).strict();
const fields = `s.id,s.job_id as "jobId",s.region_id as "regionId",s.geometry,s.actor_id as "submitterId",
  s.measured_on::text as "measuredOn",s.created_at as "createdAt",s.digest,
  d.decision,d.reason,d.measurement_id as "measurementId",d.decided_at as "decidedAt"`;
const rightJoin = `left join field_learning.paired_survey_decisions d
  on (d.org_id,d.field_id,d.survey_id)=(s.org_id,s.field_id,s.id)`;
const stamp = async (tx:SqlClient) => {
  const [row]=(await tx.query("select clock_timestamp() as time")).rows;
  return new Date(row!.time as Date).toISOString();
};

async function surveyArea(tx:SqlClient,scope:Scope,jobId:string,regionId:string) {
  const [row]=(await tx.query(`select s.result,s.geometry,s.manifest #>> '{frames,2,day}' as day,
      p.first_visit::text as "firstVisit",p.last_visit::text as "lastVisit",p.protocol
    from field_learning.spatial_jobs s
    join field_learning.runs r on (r.org_id,r.field_id,r.id)=(s.org_id,s.field_id,s.run_id)
    left join field_learning.region_predictions p
      on (p.org_id,p.field_id,p.job_id,p.region_id)=(s.org_id,s.field_id,s.id,$4)
    where s.org_id=$1 and s.field_id=$2 and s.id=$3 and s.state='ready'
      and r.result->>'synthetic'='false'`, [scope.org,scope.field,jobId,regionId])).rows;
  if (!row) throw new DomainError("SURVEY_SATELLITE_SOURCE","Sayım için geçerli bir uydu bölgesi bulunamadı.",404);
  if (row.geometry!==scope.geometry) throw new DomainError("GEOMETRY_CHANGED","Parsel sınırı değişti.",409);
  const result=row.result as ReturnType<typeof screenSpatialDecline>;
  const sceneDay=localDay(row.day);
  const region=result?.state==="ready" ? result.regions.find(item=>item.id===regionId) : null;
  if (!sceneDay || result?.state!=="ready" || !region?.comparison)
    throw new DomainError("SURVEY_REFERENCE_REQUIRED","Sayım için iki sabit kontrol noktası gerekli.",422);
  return {
    shape:scope.shape,sceneDay,lastDay:addDays(sceneDay,14),target:region.point,reference:region.comparison.point,
    resolutionM:Math.max(...result.grid.resolution),
    ...(typeof row.protocol==="string" && {audit:{firstVisit:String(row.firstVisit),lastVisit:String(row.lastVisit),protocol:row.protocol}}),
  };
}

export async function submitPairedSurvey(tx:SqlClient,scope:Scope,actor:string,input:SurveyInput) {
  if (input.geometry!==scope.geometry) throw new DomainError("GEOMETRY_CHANGED","Parsel sınırı değişti. Dosyayı yeni bölgeyle kontrol et.",409);
  const cutoff=await stamp(tx);
  const area=await surveyArea(tx,scope,input.jobId,input.regionId);
  const {snapshot,review}=inspectPairedSurvey(input,area,cutoff);
  if (input.mode==="check") return { review, survey:null };
  if (!review.ready || review.digest!==input.checkedDigest)
    throw new DomainError("SURVEY_CHANGED","Kaydetmeden önce bu dosya ve konumları kontrol et.",409,review.issues);
  const [saved]=(await tx.query(`insert into field_learning.paired_surveys(id,org_id,field_id,job_id,geometry,region_id,
    actor_id,measured_on,digest,source_csv,snapshot) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
    on conflict(org_id,field_id,digest) do nothing returning id`, [
    uid(),scope.org,scope.field,input.jobId,input.geometry,input.regionId,actor,snapshot.day,review.digest,input.csv,JSON.stringify(snapshot),
  ])).rows;
  const known=saved ?? (await tx.query(`select id from field_learning.paired_surveys
    where org_id=$1 and field_id=$2 and digest=$3`,[scope.org,scope.field,review.digest])).rows[0];
  return { review,survey:known };
}

export async function listPairedSurveys(tx:SqlClient,scope:Scope,jobId:string,regionId:string) {
  return (await tx.query(`select ${fields},s.snapshot->'summary' as summary,s.snapshot->'variation' as variation,
      s.snapshot #>> '{metadata,source}' as source
    from field_learning.paired_surveys s ${rightJoin}
    where s.org_id=$1 and s.field_id=$2 and s.geometry=$3 and s.job_id=$4 and s.region_id=$5
    order by s.created_at desc,s.id limit 30`,[scope.org,scope.field,scope.geometry,jobId,regionId])).rows;
}

export async function readPairedSurvey(tx:SqlClient,scope:Scope,id:string):Promise<SurveyRecord> {
  const [row]=(await tx.query(`select ${fields},s.snapshot,s.source_csv as csv from field_learning.paired_surveys s ${rightJoin}
    where s.org_id=$1 and s.field_id=$2 and s.id=$3`, [scope.org,scope.field,id])).rows;
  if (!row) throw new DomainError("SURVEY_NOT_FOUND","Saha sayımı bulunamadı.",404);
  const snapshot=row.snapshot as ReturnType<typeof inspectPairedSurvey>["snapshot"];
  const rawDigest=createHash("sha256").update(String(row.csv)).digest("hex");
  if (fingerprint(snapshot)!==row.digest || rawDigest!==snapshot.rawDigest)
    throw new DomainError("SURVEY_INTEGRITY","Dosyanın özeti kayıtlı değerle uyuşmuyor.",409);
  return {...row,currentGeometry:row.geometry===scope.geometry} as SurveyRecord;
}

export async function decidePairedSurvey(tx:SqlClient,scope:Scope,actor:string,id:string,input:Review) {
  const lock=await tx.query(`select id from field_learning.paired_surveys where org_id=$1 and field_id=$2 and id=$3 for update`,
    [scope.org,scope.field,id]);
  if (!lock.rows.length) throw new DomainError("SURVEY_NOT_FOUND","Saha sayımı bulunamadı.",404);
  const record=await readPairedSurvey(tx,scope,id);
  const snapshot=record.snapshot as ReturnType<typeof inspectPairedSurvey>["snapshot"];
  const [prior]=(await tx.query(`select id,decision,reason,actor_id as actor,measurement_id as "measurementId"
    from field_learning.paired_survey_decisions where org_id=$1 and field_id=$2 and survey_id=$3`,[scope.org,scope.field,id])).rows;
  if (prior) {
    if (prior.actor===actor && prior.reason===input.reason && prior.decision===input.decision) return prior;
    throw new DomainError("SURVEY_DECIDED","Bu saha kaydına daha önce karar verildi.",409);
  }
  if (record.submitterId===actor)
    throw new DomainError("SURVEY_SELF_REVIEW","Ölçümü incelemek için başka bir yetkili kullanıcı gerekli.",403);
  let measurementId:unknown=null;
  if (input.decision==="accept") {
    if (!record.currentGeometry) throw new DomainError("GEOMETRY_CHANGED","Önceki sınırın sayımı güncel ölçüm olarak yayımlanamaz.",409);
    if (!snapshot.day || !snapshot.summary) throw new DomainError("SURVEY_INTEGRITY","Sayım özeti eksik.",409);
    const area=await surveyArea(tx,scope,snapshot.jobId,snapshot.regionId);
    if (area.audit && snapshot.metadata.protocol!==area.audit.protocol)
      throw new DomainError("SURVEY_PROTOCOL_CHANGED","Saha yöntemi kayıtlı kontrolle eşleşmiyor.",409);
    const saved=await saveSpatialMeasurement(tx,{...scope,actor:String(record.submitterId)},{
      jobId:snapshot.jobId,regionId:snapshot.regionId,day:snapshot.day,metric:"vegetation_cover",
      target:snapshot.summary.target,comparison:snapshot.summary.reference,method:snapshot.metadata.protocol,
    });
    measurementId=saved.id;
  }
  const [decision]=(await tx.query(`insert into field_learning.paired_survey_decisions(
    id,org_id,field_id,survey_id,submitter_id,actor_id,decision,reason,measurement_id
  ) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id,decision,reason,measurement_id as "measurementId"`,[
    uid(),scope.org,scope.field,id,record.submitterId,actor,input.decision,input.reason,measurementId,
  ])).rows;
  return decision!;
}
