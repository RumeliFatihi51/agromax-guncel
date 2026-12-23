import type { SqlClient } from "../../db/store";
import { zoneDate } from "../zone-twin/contracts";
import { utcDay, enrollmentRecord, enrollmentColumns, isCurrentSite } from "./repository";
import { fieldWaterContext, plainCropAction } from "./outlook";
import type { Key } from "./contracts";
import { listCropProfiles } from "./catalog";
import { hasCurrentAssessmentCorrection } from "./source-lineage";
import { cropReadiness } from "./readiness";
import { latestInputSequence } from "../zone-twin/receipts";
import { fieldDecisionIndex } from "../crop-decisions/store";

export async function cropZoneView(tx: SqlClient, key: Key, now: string) {
  const [raw] = (await tx.query(`select ${enrollmentColumns} from field_learning.crop_enrollments
    where org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 and season_id=$5
    order by active desc,created_at desc limit 1`,
  [key.scope.org, key.scope.field, key.scope.zone, key.boundary.id, key.season.id])).rows;
  const enrollment = raw ? enrollmentRecord(raw) : null;
  const view = await fieldWaterContext(tx, key, now);
  const { records: _records, soil: _soil, settings: _settings, ...publicView } = view.state === "available" ? view :
    { ...view, records: null, soil: null, settings: null };
  const latest = !enrollment ? [] : (await tx.query(`select f.id,f.horizon,f.issued_day::text as "issuedDay",
      f.target_day::text as "targetDay",f.result->'candidateMm' as "candidateMm",
      f.result->'physicalMm' as "physicalMm",f.result->'persistenceMm' as "persistenceMm",
      f.result->'sensitivity' as sensitivity,s.status,s.evidence->>'code' as "scoreCode",
      s.evidence->'observedMm' as "observedMm",s.version
    from field_learning.crop_forecasts f
    left join lateral (select status,evidence,version from field_learning.crop_scores
      where org_id=f.org_id and forecast_id=f.id order by version desc limit 1) s on true
    where f.org_id=$1 and f.enrollment_id=$2 order by f.issued_day desc,f.horizon limit 24`, [key.scope.org, enrollment.id])).rows;
  const [sequence] = enrollment ? (await tx.query(`select last_scored_sequence as sequence from field_learning.crop_enrollments
    where org_id=$1 and id=$2`, [key.scope.org, enrollment.id])).rows : [];
  return { ...publicView, action: plainCropAction(view), enrollment, forecasts: latest,
    pendingRescore: enrollment ? Number(sequence?.sequence) !== await latestInputSequence(tx, key) : false,
    editable: await isCurrentSite(tx, key), profile: key.season.cropConfiguration ?? null,
    evidence: await cropReadiness(tx, key, now, enrollment?.id ?? null) };
}

type Row = {
  name: string; zone: string; boundary: string; season: string; profile: string;
  status: string | null; hybridState: string | null;
  assessment: string | null; computedDay: string | null; assessmentDay: string | null;
  depletion: number | null; threshold: number | null; depthCm: number | null;
  rootObservation: string | null; gaps: string | null;
  assessmentSequence: string | null; latestSequence: number | null; externalCorrection: boolean;
  protocol: string | null; review: string | null; enrolledArm: string | null;
};
export type FieldCropOverview = Awaited<ReturnType<typeof cropOverview>>;

/** Only today's matching source/scope can produce a decision across the application. */
export async function cropOverview(tx: SqlClient, org: string, field: string, revision: string, crop: string | null, now: string) {
  const day = utcDay(now);
  if (!crop) return { field, day, profileAvailable: null, regions: [], priority: null, sharedDecision:null,
    scope: "research_field_support", verifiedForOperations: false, sources: "archived_zone_weather_water_and_root_observations" } as const;
  const rows = (await tx.query(`select b.name,b.zone_id as zone,b.id as boundary,s.id as season,s.crop_profile as profile,
      a.id as assessment,a.as_of_day::text as "assessmentDay",a.result->>'status' as status,a.result#>>'{hybrid,kc,state}' as "hybridState",
      a.result#>>'{computed,date}' as "computedDay",a.result#>'{computed,mm}' as depletion,
      a.result#>'{bounds,thresholdMm}' as threshold,a.result#>'{bounds,rootDepthCm}' as "depthCm",
      a.result#>>'{anchor,date}' as "rootObservation",a.result#>>'{nextCheck,code}' as gaps,
      a.manifest->>'sequence' as "assessmentSequence",
      i.sequence as "latestSequence",${hasCurrentAssessmentCorrection} as "externalCorrection",e.protocol_id as protocol,e.last_code as review,e.arm as "enrolledArm"
    from (select distinct on(zone_id) * from field_learning.zone_boundaries
      where org_id=$1 and field_id=$2 order by zone_id,version desc) b
    join lateral (select * from field_learning.zone_seasons where org_id=b.org_id and boundary_id=b.id and profile_config is not null
      and sowing_day<=$4::date and profile_config#>>'{calendar,end}'>=$4::text and crop_profile=$5
      order by sowing_day desc,id limit 1) s on true
    left join lateral (select id,as_of_day,result,manifest from field_learning.zone_assessments where
      org_id=b.org_id and season_id=s.id and kind='current' order by as_of_day desc,created_at desc,id desc limit 1) a on true
    left join lateral (select max(sequence) as sequence from field_learning.zone_inputs where org_id=b.org_id and season_id=s.id) i on true
    left join field_learning.crop_enrollments e on (e.org_id,e.season_id)=(s.org_id,s.id) and e.active
    where b.field_revision=$3 and b.state='active' order by b.name,b.id limit 24`, [org, field, revision, day, crop, now])).rows;
  const profiles = new Map(listCropProfiles().map(item => [item.id as string, item.label]));
  const shared=await fieldDecisionIndex(tx,{org,field,fieldRevision:revision,researchCrop:crop},now);
  const previous = new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10);
  const regions = rows.map(raw => {
    const row = raw as Row;
    const linked=shared.decisions.find(item=>item.zone===row.zone&&item.season===row.season);
    const fresh = !row.externalCorrection && row.assessmentDay === day && row.latestSequence !== null && Number(row.assessmentSequence) === row.latestSequence;
    const ready = fresh && row.status === "calculated" && row.computedDay === previous &&
      typeof row.depletion === "number" && typeof row.threshold === "number";
    const age = row.rootObservation && zoneDate.safeParse(row.rootObservation).success ?
      (Date.parse(previous) - Date.parse(row.rootObservation)) / 86400000 : null;
    const action = !fresh ? "refresh_assessment" : !ready ? "complete_evidence" :
      age === null || age >= 7 ? "renew_root_measurement" : row.depletion! >= row.threshold! ? "check_soil_moisture" : "continue_observation";
    return {
      name: row.name, zone: row.zone, boundary: row.boundary, season: row.season,
      label: profiles.get(row.profile) ?? row.profile, asOf: day,
      recordedThrough:linked?linked.root?.through??null:ready?row.computedDay:null,
      hybridCalibration: fresh ? row.hybridState : null,
      assessment: row.assessment, decision:linked?.id??null, depletionMm: linked?linked.root?.depletionMm??null:ready?row.depletion:null,
      soilThresholdMm: linked?linked.root?.thresholdMm??null:ready?row.threshold:null,
      measuredDepthCm:linked?linked.root?.depthCm??null:ready?row.depthCm:null,
      lastRootObservationDay: row.rootObservation, evidenceGap: row.externalCorrection ? "external_source_revised" : fresh && !ready ? row.gaps : null,
      research: row.protocol ? { id: row.protocol, status: row.review, arm: row.enrolledArm } : null, action:linked?.action??action,
    };
  });
  const rank = ["inspect_water_disagreement","check_soil_moisture", "renew_root_measurement", "complete_evidence", "refresh_assessment", "continue_observation"];
  const priority = [...regions].sort((a, b) => rank.indexOf(a.action) - rank.indexOf(b.action))[0] ?? null;
  return {
    field, day, profileAvailable: crop ? profiles.get(crop) ?? null : null,
    regions, priority, sharedDecision:shared.priority, scope: "research_field_support",
    verifiedForOperations: false, sources: "archived_zone_weather_water_and_root_observations",
  } as const;
}
