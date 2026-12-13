import type { SqlClient } from "../db/store";
import { geometryHash } from "../../server/analysis-jobs.js";
import { compileFieldOpportunities, opportunityOrder } from "./fieldwork-engine";
import type { FieldContext } from "./fieldwork-engine";
import { isFootprint,footprintOf } from "./geography";

export async function readFieldOpportunities(tx:SqlClient,org:string,cutoff:string,input:{fields?:string[];after?:string}={}) {
  const limit=180;
  const fieldQuery=await tx.query(`select id,body from farm_records where user_id=$1 and kind='field'
    and body::jsonb->>'deletedAt' is null and body::jsonb->>'demo' is distinct from 'true'
    and ($2::text[]='{}' or id=any($2::text[])) and ($3::text is null or id>$3)
    order by id limit $4`,[org,input.fields??[],input.after??null,limit+1]);
  const fields=fieldQuery.rows.slice(0,limit).flatMap(row=>{
    const data=JSON.parse(String(row.body));
    const footprint=footprintOf(data.geometry);
    return isFootprint(footprint) ? [{
      field:String(row.id),name:String(data.name??"Parsel").slice(0,140),geometry:geometryHash(data.geometry),
      lastChange:String(data.updatedAt??data.createdAt??cutoff),demo:false,
    }] : [];
  });
  const scope=JSON.stringify(fields.map(({field,geometry})=>({field,geometry})));
  const inputRows=(await tx.query(`with current as (
    select field,geometry from jsonb_to_recordset($2::jsonb) as t(field text,geometry text)
  ) select k.field, p.summary as pilot, a.summary as audit, r.summary as learning, s.summary as survey, u.summary as followup
    from current k
    left join lateral (
      select jsonb_build_object('id',id,'at',issued_at,'status',result #>> '{recommendation,code}',
        'reason',result #>> '{recommendation,reason}','through',result #>> '{recommendation,validThrough}',
        'regionJob',result #>> '{recommendation,location,job}','regionId',result #>> '{recommendation,location,id}',
        'missing',coalesce(result->'missing','[]'::jsonb)) as summary
      from field_learning.pilot_reports where org_id=$1 and field_id=k.field and geometry=k.geometry and issued_at<=$3::timestamptz
        and not synthetic order by issued_at desc,id desc limit 1
    ) p on true
    left join lateral (
      select jsonb_build_object('id',r0.id,'at',r0.created_at,'rating',r0.result->>'rating',
        'sceneDay',r0.result #>> '{indices,NDVI,latest,day}') as summary
      from field_learning.work w join field_learning.runs r0
        on (w.org_id,w.field_id,w.latest_run)=(r0.org_id,r0.field_id,r0.id)
      where w.org_id=$1 and w.field_id=k.field and r0.geometry=k.geometry and r0.created_at<=$3::timestamptz
        and r0.result->>'synthetic'='false' limit 1
    ) r on true
    left join lateral (
      select jsonb_build_object('id',a0.id,'at',a0.issued_at,'first',a0.first_visit,'last',a0.last_visit,
        'job',a0.job_id,'region',a0.region_id,'received',exists(
          select 1 from field_learning.spatial_measurements m
          where (m.org_id,m.field_id,m.job_id,m.region_id)=(a0.org_id,a0.field_id,a0.job_id,a0.region_id)
            and m.metric='vegetation_cover' and lower(trim(m.payload->>'method'))=a0.protocol
            and m.created_at>a0.issued_at and m.created_at<=$3::timestamptz
            and m.measured_on between a0.first_visit::text and a0.last_visit::text
        )) as summary
      from field_learning.region_predictions a0 where a0.org_id=$1 and a0.field_id=k.field and a0.geometry=k.geometry
        and a0.issued_at<=$3::timestamptz and a0.last_visit>=($3::timestamptz at time zone 'UTC')::date
      order by a0.last_visit,a0.id limit 1
    ) a on true
    left join lateral (
      select jsonb_build_object('id',s0.id,'at',s0.created_at,'job',s0.job_id,'region',s0.region_id,'day',s0.measured_on) as summary
      from field_learning.paired_surveys s0
      where s0.org_id=$1 and s0.field_id=k.field and s0.geometry=k.geometry and s0.created_at<=$3::timestamptz
        and not exists(select 1 from field_learning.paired_survey_decisions d
          where (d.org_id,d.field_id,d.survey_id)=(s0.org_id,s0.field_id,s0.id) and d.decided_at<=$3::timestamptz)
      order by s0.created_at,s0.id limit 1
    ) s on true
    left join lateral (
      select jsonb_build_object('id',search.id,'at',f.cutoff,'targetDay',f.result->>'targetDay','state',f.result->>'status',
        'name',search.name) as summary
      from field_learning.irrigation_searches search join lateral (
        select id,cutoff,result from field_learning.irrigation_followups f0
        where (f0.org_id,f0.field_id,f0.search_id)=(search.org_id,search.field_id,search.id)
          and f0.cutoff<=$3::timestamptz order by f0.cutoff desc,f0.id desc limit 1
      ) f on true
      where search.org_id=$1 and search.field_id=k.field and search.geometry=k.geometry
        and f.result->>'status' in ('missing_profile','missing_irrigation')
        and (f.result->>'targetDay')::date>=($3::timestamptz at time zone 'UTC')::date-21
      order by f.cutoff desc,f.id limit 1
    ) u on true`,[org,scope,cutoff])).rows as unknown as Pick<FieldContext,"field"|"pilot"|"audit"|"learning"|"survey"|"followup">[];
  const contexts=new Map(inputRows.map(({field,...records})=>[field,records]));
  const day=cutoff.slice(0,10);
  const opportunities=fields.flatMap(field=>compileFieldOpportunities({...field,...contexts.get(field.field)},day));
  const taken=(await tx.query(`select task_key from field_learning.fieldwork_tasks where org_id=$1
    and task_key=any($2::text[]) and state in ('open','observed')`,[org,opportunities.map(row=>row.key)])).rows;
  const known=new Set(taken.map(row=>String(row.task_key)));
  return {
    day,fields:fields.map(({field,name})=>({id:field,name})),
    opportunities:opportunities.filter(row=>!known.has(row.key)).sort((a,b)=>opportunityOrder(a,b,day)),
    next:fieldQuery.rows.length>limit?String(fieldQuery.rows[limit-1]!.id):null,
  };
}
