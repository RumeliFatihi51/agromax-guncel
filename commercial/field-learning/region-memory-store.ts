import type { SqlClient } from "../db/store";
import { buildRegionMemory } from "./region-memory";
import type { RegionFrame } from "./region-memory";

export async function readRegionMemory(tx:SqlClient,org:string,field:string,geometry:string,job:string,cutoff:Date,includeLineage=false) {
  const args=[org,field,geometry,job,cutoff.toISOString()];
  const [current]=(await tx.query(`select id,manifest #>> '{frames,2,day}' as day,
      concat(manifest->>'provider','/',manifest->>'method','/',manifest->>'resolution') as cohort,result,
      state as quality,array(select coalesce(frame->>'scene',frame->>'analysis') from jsonb_array_elements(manifest->'frames') frame) as acquisitions
    from field_learning.spatial_jobs
    where org_id=$1 and field_id=$2 and geometry=$3 and id=$4 and state='ready' and available_at<=$5::timestamptz`,args)).rows;
  if (!current || (current.result as {state?:string}|null)?.state!=="ready") return null;
  const [measurement]=(await tx.query(`select id,result from field_learning.attributions
    where org_id=$1 and field_id=$2 and job_id=$4 and created_at<=$5::timestamptz
      and manifest->>'geometry'=$3 order by version desc limit 1`,args)).rows;
  const prior=(await tx.query(`select distinct on (manifest #>> '{frames,2,day}') id,manifest #>> '{frames,2,day}' as day,
      concat(manifest->>'provider','/',manifest->>'method','/',manifest->>'resolution') as cohort,
      case when result->>'state'='ready' then result else null end as result,
      coalesce(result->>'state',error_code,state) as quality,
      array(select coalesce(frame->>'scene',frame->>'analysis') from jsonb_array_elements(manifest->'frames') frame) as acquisitions
    from field_learning.spatial_jobs
    where org_id=$1 and field_id=$2 and geometry=$3 and state in ('ready','unavailable','failed')
      and available_at<=$4::timestamptz
      and (manifest #>> '{frames,2,day}')::date between $5::date-90 and $5::date-3
    order by manifest #>> '{frames,2,day}' desc,
      (concat(manifest->>'provider','/',manifest->>'method','/',manifest->>'resolution')=$6) desc,
      available_at desc,id desc limit 20`,[org,field,geometry,args[4],current.day,current.cohort])).rows;
  return buildRegionMemory({...current,attribution:measurement??null} as unknown as RegionFrame,prior as unknown as RegionFrame[],includeLineage);
}
