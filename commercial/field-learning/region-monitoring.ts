import type { SqlClient } from "../db/store";
import { coverLabel, regionalCoverGap, regionalMetrics } from "./region-study";
import type { RegionalVote } from "./region-study";
import { groupRows } from "./evaluation-support";
import { compareRegionalPeriods } from "./region-validation";

type Result = {
  id: string;
  field: string;
  block: string;
  cohort: string;
  protocol: string;
  firstVisit: string;
  lastVisit: string;
  baseline: RegionalVote;
  prediction: RegionalVote | null;
  labels: number[];
};

function compareRegionAudits(input: Result[]) {
  const eligible = input.filter(row => row.labels.length > 0);
  const resolved = eligible.filter(row => row.labels.length === 1);
  const comparable = resolved.filter((row): row is Result & { prediction: RegionalVote } => row.prediction !== null);
  const baseline = regionalMetrics(comparable.map(row => ({ expected: coverLabel(row.labels[0]!), prediction: row.baseline })));
  const candidate = regionalMetrics(comparable.map(row => ({ expected: coverLabel(row.labels[0]!), prediction: row.prediction })));
  const fields = new Set(comparable.map(row => row.field)).size;
  const blocks = new Set(comparable.map(row => row.block)).size;
  return {
    requested: input.length,
    received: eligible.length,
    resolved: resolved.length,
    conflicting: eligible.length - resolved.length,
    comparable: comparable.length,
    abstained: resolved.length - comparable.length,
    candidateCoverage: resolved.length ? comparable.length / resolved.length : null,
    visitsCoverage: input.length ? eligible.length / input.length : null,
    fields, blocks, baseline, candidate,
  };
}

export async function regionMonitoring(tx: SqlClient, org: string, model: string, cutoff: string) {
  // Report only closed visit windows. A short entry window lets the operator upload offline measurements.
  // Point comparisons use exactly the same audits for the current rule and the shadow candidate.
  const rows = (await tx.query(`select p.id,p.field_id as field,p.block,p.cohort,p.protocol,p.baseline,p.prediction,
      p.first_visit::text as "firstVisit",p.last_visit::text as "lastVisit",
      array(select distinct case when (m.payload->>'difference')::float8 <= $4 then $4::float8 else 0::float8 end
        from field_learning.spatial_measurements m
        left join field_learning.paired_survey_decisions review on (review.org_id,review.field_id,review.measurement_id)=(m.org_id,m.field_id,m.id)
        left join field_learning.paired_surveys survey on (survey.org_id,survey.field_id,survey.id)=(review.org_id,review.field_id,review.survey_id)
        where (m.org_id,m.field_id,m.job_id,m.region_id)=(p.org_id,p.field_id,p.job_id,p.region_id)
          and m.metric='vegetation_cover' and lower(trim(m.payload->>'method'))=p.protocol
          and m.measured_on between p.first_visit::text and p.last_visit::text
          and m.created_at>=m.measured_on::date::timestamp at time zone 'UTC' and m.created_at>p.issued_at
          and m.created_at<((p.last_visit+4)::timestamp at time zone 'UTC')
          and m.created_at<=$3::timestamptz and jsonb_typeof(m.payload->'difference')='number'
          and (m.payload->>'difference')::float8 between -100 and 100
          and (review.id is null or review.decided_at<=$3::timestamptz and survey.snapshot #>> '{variation,stableLabel}'='true')
        order by 1) as labels
    from field_learning.region_predictions p where p.org_id=$1 and p.model_id=$2
      and p.issued_at<=$3::timestamptz and p.last_visit >= ($3::timestamptz at time zone 'UTC')::date-120
    order by p.issued_at desc,p.id limit 2001`, [org, model, cutoff, regionalCoverGap])).rows as unknown as Result[];
  const date = cutoff.slice(0, 10);
  const recentStart = new Date(Date.parse(date) - 31 * 86400000).toISOString().slice(0, 10);
  const closedThrough = new Date(Date.parse(date) - 4 * 86400000).toISOString().slice(0, 10);
  const limited = rows.slice(0, 2000);
  const closed = limited.filter(row => row.lastVisit <= closedThrough);
  const recent = compareRegionAudits(closed.filter(row => row.lastVisit > recentStart));
  const prior = compareRegionAudits(closed.filter(row => row.lastVisit <= recentStart));
  const cohortKey=(row:Result)=>JSON.stringify([row.cohort,row.protocol]);
  const groups=groupRows(closed,cohortKey);
  const perPeriod=(rows:Result[])=>[...groupRows(rows,cohortKey).values()].map(group=>({
    cohort:group[0]!.cohort,protocol:group[0]!.protocol,metrics:compareRegionAudits(group),
  }));
  const composition=compareRegionalPeriods(perPeriod(closed.filter(row=>row.lastVisit>recentStart)),
    perPeriod(closed.filter(row=>row.lastVisit<=recentStart)));
  const comparable = compareRegionAudits(closed);
  const truncated = rows.length > 2000;
  const supported = !truncated && [recent, prior].every(report =>
    report.comparable >= 24 && report.fields >= 6 && report.blocks >= 3 &&
    report.candidate.positives >= 8 && report.candidate.negatives >= 8 &&
    (report.candidateCoverage ?? 0) >= .7 && (report.visitsCoverage ?? 0) >= .6);
  const drift=supported && composition.reviewCohorts>0;
  return {
    model, cutoff, truncated, unclosed: limited.length - closed.length, closed: comparable, recent, prior,
    state: !supported || !composition.comparableCohorts ? "collecting" : drift ? "review" : "watching",
    composition,
    cohorts: [...groups.values()].map(group => ({
      cohort: group[0]!.cohort, protocol: group[0]!.protocol, ...compareRegionAudits(group),
    })).sort((a, b) => b.requested - a.requested || a.cohort.localeCompare(b.cohort) || a.protocol.localeCompare(b.protocol)),
  };
}
