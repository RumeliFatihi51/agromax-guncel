import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { buildSeasonLedger } from "./season-ledger";
import { activeDatasetAt } from "./dataset-correction-store";
import type { LedgerDecision,LedgerFollowup,LedgerMatch,LedgerSurvey,LedgerWindow } from "./season-ledger";
import type { PilotSource } from "./water-pilot";

type Scope = {org:string;field:string};
const maxSources=400;
const maxReports=600;
const maxMeasurements=900;
const maxSurveys=300;
const maxFollowUps=300;

export async function readSeasonLedger(tx:SqlClient,scope:Scope,window:LedgerWindow) {
  const args=[scope.org,scope.field,window.geometry,window.season,window.cutoff,window.from,window.through];
  if (!window.isCurrentGeometry) {
    const [record]=(await tx.query(`select
      exists(select 1 from terra_brain.datasets where org_id=$1 and field_id=$2 and geometry_version=$3 and season=$4 and created_at<=$5)
      or exists(select 1 from field_learning.pilot_reports where org_id=$1 and field_id=$2 and geometry=$3 and season=$4 and issued_at<=$5) as known`,
    args.slice(0,5))).rows;
    if (!record?.known) throw new DomainError("LEDGER_BOUNDARY_NOT_FOUND","Bu sezon ve sınır için kayıtlı veri bulunamadı.",404);
  }
  const sources=(await tx.query(`select id,kind,digest,metadata,rows,
      to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "availableAt"
    from terra_brain.datasets d
    where org_id=$1 and field_id=$2 and geometry_version=$3 and season=$4 and created_at<=$5::timestamptz
      and ${activeDatasetAt("d","$5")}
      and kind in ('irrigation','weather','moisture') and metadata->>'observedOn'>=$6
      and exists(select 1 from jsonb_array_elements(rows) r(row) where r.row->>'date' between $6 and $7)
    order by created_at desc,id desc limit $8`,[...args,maxSources+1])).rows as unknown as PilotSource[];
  const reports=(await tx.query(`select id,(issued_at at time zone 'UTC')::date::text as day,
      to_char(issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "issuedAt",
      coalesce(result #>> '{recommendation,title}','') as title,coalesce(result #>> '{recommendation,code}','') as code,
      coalesce(result #>> '{recommendation,reason}','') as reason,(result #>> '{water,depletionMm}')::float8 as "waterMm",
      coalesce(result #> '{recommendation,sourceIds}','[]'::jsonb) as "references"
    from field_learning.pilot_reports where org_id=$1 and field_id=$2 and geometry=$3 and season=$4
      and issued_at<=$5::timestamptz and not synthetic
      and (issued_at at time zone 'UTC')::date between $6 and $7
    order by issued_at desc,id desc limit $8`,[...args,maxReports+1])).rows as unknown as LedgerDecision[];
  const matches=(await tx.query(`select m.id,m.result->>'targetDay' as day,m.horizon,m.report_id as "reportId",
      to_char(m.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "recordedAt",
      to_char(p.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "issuedAt",
      (m.result->>'physicalMm')::float8 as "predictedMm",(m.result->>'observedMm')::float8 as "observedMm",
      (m.result->>'persistenceMm')::float8 as "persistenceMm",m.measurement_id as "measurementId"
    from field_learning.pilot_matches m join field_learning.pilot_reports p
      on (p.org_id,p.field_id,p.id)=(m.org_id,m.field_id,m.report_id)
    where m.org_id=$1 and m.field_id=$2 and m.geometry=$3 and m.season=$4 and not p.synthetic
      and m.created_at<=$5::timestamptz and p.issued_at<=$5::timestamptz
      and (m.result->>'availableAt')::timestamptz<=$5::timestamptz
      and m.result->>'targetDay' between $6 and $7
    order by m.created_at desc,m.id desc limit $8`,[...args,maxMeasurements+1])).rows as unknown as LedgerMatch[];
  const surveys=(await tx.query(`select s.id,s.measured_on::text as day,
      to_char(s.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "availableAt",
      s.snapshot #>> '{metadata,source}' as source,s.job_id as "jobId",s.region_id as "regionId",d.decision,
      (s.snapshot #>> '{summary,difference}')::float8 as "measuredDifference",
      (s.snapshot #>> '{variation,stableLabel}')::boolean as stable
    from field_learning.paired_surveys s left join field_learning.paired_survey_decisions d
      on (d.org_id,d.field_id,d.survey_id)=(s.org_id,s.field_id,s.id) and d.decided_at<=$4::timestamptz
    where s.org_id=$1 and s.field_id=$2 and s.geometry=$3 and s.created_at<=$4::timestamptz
      and s.measured_on between $5 and $6 order by s.created_at desc,s.id desc limit $7`,
  [scope.org,scope.field,window.geometry,window.cutoff,window.from,window.through,maxSurveys+1])).rows as unknown as LedgerSurvey[];
  const followups=(await tx.query(`select f.id,f.result->>'targetDay' as day,
      to_char(f.cutoff at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cutoff,f.search_id as "searchId",s.name,
      f.result->>'mode' as mode,f.result->>'status' as status,
      (f.result #>> '{score,forecastResidualMm}')::float8 as "nominalErrorMm",
      (f.result #>> '{score,afterWeatherResidualMm}')::float8 as "remainingErrorMm"
    from field_learning.irrigation_followups f
      join field_learning.irrigation_searches s on (s.org_id,s.field_id,s.id)=(f.org_id,f.field_id,f.search_id)
      join field_learning.pilot_reports p on (p.org_id,p.field_id,p.id)=(s.org_id,s.field_id,s.report_id)
    where f.org_id=$1 and f.field_id=$2 and f.geometry=$3 and p.season=$4 and not p.synthetic
      and f.cutoff<=$5::timestamptz and f.result->>'targetDay' between $6 and $7
    order by f.cutoff desc,f.id desc limit $8`,[...args,maxFollowUps+1])).rows as unknown as LedgerFollowup[];
  return buildSeasonLedger({
    sources:sources.slice(0,maxSources),reports:reports.slice(0,maxReports),matches:matches.slice(0,maxMeasurements),
    surveys:surveys.slice(0,maxSurveys),followups:followups.slice(0,maxFollowUps),
    complete:{ sources:sources.length<=maxSources,reports:reports.length<=maxReports,matches:matches.length<=maxMeasurements,
      surveys:surveys.length<=maxSurveys,followups:followups.length<=maxFollowUps },
  },window);
}
