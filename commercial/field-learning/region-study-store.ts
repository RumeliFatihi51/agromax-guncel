import type { SqlClient } from "../db/store";
import { evaluateRegionStudy } from "./region-study";
import type { RegionCase } from "./region-study";
import { regionCohortSql, regionSeasonJoin } from "./region-season";

export async function regionStudySnapshot(tx:SqlClient,org:string,cutoff:string) {
  const {rows}=await tx.query(`select s.field_id as field,s.geometry,r.manifest->'footprint' as footprint,
      s.id as job,m.region_id as region,s.manifest #>> '{frames,2,day}' as day,
      to_char(s.available_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "issuedAt",
      m.measured_on as "observedOn",to_char(m.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "receivedAt",
      m.id as measurement,survey.id as "reviewedSurvey",(m.payload->>'difference')::float8 as difference,
      (zone.value->>'meanChange')::float8 as decline,(zone.value->>'commonShare')::float8 as share,
      ${regionCohortSql} as cohort,
      lower(trim(m.payload->>'method')) as protocol
    from field_learning.spatial_measurements m
    join field_learning.spatial_jobs s on (s.org_id,s.field_id,s.id)=(m.org_id,m.field_id,m.job_id)
    join field_learning.runs r on (r.org_id,r.field_id,r.id)=(s.org_id,s.field_id,s.run_id)
    left join field_learning.paired_survey_decisions review on (review.org_id,review.field_id,review.measurement_id)=(m.org_id,m.field_id,m.id)
    left join field_learning.paired_surveys survey on (survey.org_id,survey.field_id,survey.id)=(review.org_id,review.field_id,review.survey_id)
    ${regionSeasonJoin}
    cross join lateral jsonb_array_elements(s.result->'regions') zone(value)
    where m.org_id=$1 and m.metric='vegetation_cover' and s.state='ready'
      and zone.value->>'id'=m.region_id and r.manifest->>'archival' is distinct from 'true'
      and r.result->>'synthetic'='false' and s.available_at<m.created_at and m.created_at<=$2::timestamptz
      and region_season.crop is not null and zone.value #> '{comparison,point}' is not null
      and (review.id is null or review.decided_at<=$2::timestamptz and survey.snapshot #>> '{variation,stableLabel}'='true')
    order by m.created_at desc,m.id desc limit 2001`,[org,cutoff]);
  return evaluateRegionStudy(rows.slice(0,2000) as unknown as RegionCase[],rows.length>2000);
}

export async function readRegionStudy(tx:SqlClient,org:string,cutoff:string) {
  return (await regionStudySnapshot(tx,org,cutoff)).report;
}
