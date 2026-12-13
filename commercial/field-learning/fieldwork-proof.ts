import type { SqlClient } from "../db/store";
import type { FieldOpportunity } from "./fieldwork-engine";

type Scope = {org:string;field:string;geometry:string};
type Evidence = {id:string;kind:string;day:string};

export async function verifyFieldworkEvidence(tx:SqlClient,scope:Scope,work:FieldOpportunity,sourceId:string):Promise<Evidence|null> {
  const anchor=work.source[0];
  if (!anchor) return null;
  const {job,region,search}=work.context;
  const initial=[scope.org,scope.field,scope.geometry,sourceId];
  let candidate:Record<string,unknown>|undefined;
  if (work.kind==="regional_audit") {
    [candidate]=(await tx.query(`select m.id,'paired_measurement' as kind,m.measured_on as day
      from field_learning.spatial_measurements m join field_learning.region_predictions p
        on (p.org_id,p.field_id,p.job_id,p.region_id)=(m.org_id,m.field_id,m.job_id,m.region_id)
      where m.org_id=$1 and m.field_id=$2 and p.geometry=$3 and m.id=$4 and p.id=$5
        and m.metric='vegetation_cover' and m.measured_on between p.first_visit::text and p.last_visit::text
        and lower(trim(m.payload->>'method'))=p.protocol and m.created_at>p.issued_at
        and m.created_at<((p.last_visit+4)::timestamp at time zone 'UTC')`,[...initial,anchor.id])).rows;
  } else if (work.kind==="survey_review") {
    [candidate]=(await tx.query(`select d.id,'survey_decision' as kind,(d.decided_at at time zone 'UTC')::date::text as day
      from field_learning.paired_survey_decisions d join field_learning.paired_surveys s
        on (s.org_id,s.field_id,s.id)=(d.org_id,d.field_id,d.survey_id)
      where d.org_id=$1 and d.field_id=$2 and s.geometry=$3 and d.id=$4 and s.id=$5`,[...initial,anchor.id])).rows;
  } else if (work.kind==="inspect_region") {
    [candidate]=(await tx.query(`select m.id,'paired_measurement' as kind,m.measured_on as day
      from field_learning.spatial_measurements m join field_learning.spatial_jobs j
        on (m.org_id,m.field_id,m.job_id)=(j.org_id,j.field_id,j.id)
      where m.org_id=$1 and m.field_id=$2 and j.geometry=$3 and m.id=$4 and j.id=$5 and m.region_id=$6
        and m.measured_on between $7 and $8 and m.created_at>=$9::timestamptz`,
    [...initial,job??null,region??null,work.first,work.last,anchor.recordedAt])).rows;
  } else if (work.kind==="observe_canopy") {
    [candidate]=(await tx.query(`select f.id,'field_observation' as kind,f.observed_on as day
      from field_learning.feedback f join field_learning.runs r on (r.org_id,r.field_id,r.id)=(f.org_id,f.field_id,f.run_id)
      where f.org_id=$1 and f.field_id=$2 and r.geometry=$3 and f.id=$4 and ($5::text is null or f.run_id=$5)
        and f.observed_on between $6 and $7 and f.created_at>=$8::timestamptz`,
    [...initial,anchor.kind==="learning_run"?anchor.id:null,work.first,work.last,anchor.recordedAt])).rows;
  } else if (work.kind==="plan_followup") {
    [candidate]=(await tx.query(`select id,'irrigation_comparison' as kind,result->>'targetDay' as day
      from field_learning.irrigation_followups where org_id=$1 and field_id=$2 and geometry=$3 and id=$4 and search_id=$5
        and cutoff>=$6::timestamptz and result->>'status' in ('matched','matched_missing_weather')`,[...initial,search??null,anchor.recordedAt])).rows;
  } else {
    [candidate]=(await tx.query(`select id,kind,metadata->>'observedOn' as day from terra_brain.datasets
      where org_id=$1 and field_id=$2 and geometry_version=$3 and id=$4
        and ($5::boolean is false or kind='moisture') and created_at>=$6::timestamptz
        and metadata->>'synthetic' is distinct from 'true'
        and (kind<>'moisture' or metadata->>'origin'='measurement')
        and metadata->>'observedOn' >= $7`,[...initial,work.kind==="repeat_profile",anchor.recordedAt,work.first])).rows;
    if (!candidate && work.kind==="refresh_inputs") {
      [candidate]=(await tx.query(`select id,'satellite_observation' as kind,(coalesce(finished_at,created_at)::timestamptz at time zone 'UTC')::date::text as day
        from farm_analysis_jobs where user_id=$1 and field_id=$2 and geometry_hash=$3 and id=$4 and state='completed'
          and coalesce(finished_at,created_at)::timestamptz >= $5::timestamptz and result::jsonb->>'demo' is distinct from 'true'`,
      [...initial,anchor.recordedAt])).rows;
    }
  }
  return (candidate as Evidence|undefined)??null;
}

export async function fieldworkEvidenceChoices(tx:SqlClient,scope:Scope,work:FieldOpportunity) {
  const {kind,context,source}=work;
  const args=[scope.org,scope.field,scope.geometry];
  let keys:Record<string,unknown>[]=[];
  if (kind==="regional_audit"||kind==="inspect_region") {
    keys=(await tx.query(`select m.id from field_learning.spatial_measurements m
      join field_learning.spatial_jobs j on (j.org_id,j.field_id,j.id)=(m.org_id,m.field_id,m.job_id)
      where m.org_id=$1 and m.field_id=$2 and j.geometry=$3 and m.job_id=$4 and m.region_id=$5
      order by m.created_at desc,m.id limit 16`,[...args,context.job??null,context.region??null])).rows;
  } else if(kind==="survey_review") {
    keys=(await tx.query(`select d.id from field_learning.paired_survey_decisions d
      join field_learning.paired_surveys s on (s.org_id,s.field_id,s.id)=(d.org_id,d.field_id,d.survey_id)
      where d.org_id=$1 and d.field_id=$2 and s.geometry=$3 and d.survey_id=$4 limit 1`,[...args,source[0]?.id??null])).rows;
  } else if(kind==="observe_canopy") {
    keys=(await tx.query(`select f.id from field_learning.feedback f join field_learning.runs r
      on (r.org_id,r.field_id,r.id)=(f.org_id,f.field_id,f.run_id)
      where f.org_id=$1 and f.field_id=$2 and r.geometry=$3
      order by f.created_at desc,f.id limit 16`,args)).rows;
  } else if(kind==="plan_followup") {
    keys=(await tx.query(`select id from field_learning.irrigation_followups where org_id=$1 and field_id=$2 and geometry=$3 and search_id=$4
      order by cutoff desc,id limit 16`,[...args,context.search??null])).rows;
  } else {
    keys=(await tx.query(`select id from terra_brain.datasets where org_id=$1 and field_id=$2 and geometry_version=$3
      and created_at>=$4::timestamptz order by created_at desc,id limit 12`,[...args,source[0]?.recordedAt??null])).rows;
    if(kind==="refresh_inputs") keys.push(...(await tx.query(`select id from farm_analysis_jobs
      where user_id=$1 and field_id=$2 and geometry_hash=$3 and state='completed'
      order by coalesce(finished_at,created_at) desc,id limit 4`,args)).rows);
  }
  const list=[];
  for (const row of keys) {
    const evidence=await verifyFieldworkEvidence(tx,scope,work,String(row.id));
    if (evidence) list.push(evidence);
  }
  return list;
}
