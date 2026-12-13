import { z } from "zod";
import type { PlatformEvent, TrackKind } from "./memory-events";
import { frozenSource, gradeSource } from "./memory-source-evidence";

export const impactPolicyVersion = "decision-impact-v2";
type PolicyVersion = typeof impactPolicyVersion | "decision-impact-v1";
export const impactActions = ["recalculate", "request_review", "verify_outcome", "record_context", "archive", "skip"] as const;
export type ImpactAction = typeof impactActions[number];
export type SourceMatch = {
  type: string;
  id: string;
  role: "input" | "context";
  revision: string | null;
  viaWater?: boolean;
};
export type DecisionEvidence = {
  geometry: string;
  latestGeometry: string | null;
  anchor: string;
  run: string;
  kind: TrackKind;
  dates: { start: string; through: string } | null;
  sample: boolean | null;
  hasProvenance: boolean;
  links: SourceMatch[];
};
type Interest = "none" | "linked" | "parcel" | "requires_confirmation";
type WindowRelation = "inside" | "outside" | "mixed" | "unknown";
type PolicyEvent = Pick<PlatformEvent, "id" | "geometry" | "kind" | "source" | "createdAt" | "payload">;
export type ImpactDecision = {
  policy: PolicyVersion;
  action: ImpactAction;
  reason: string;
  interest: Interest;
  priority: "record" | "routine" | "attention";
  links: SourceMatch[];
  window: WindowRelation;
  dates: string[];
  basisComplete: boolean;
  sourceQuality?: ReturnType<typeof gradeSource>;
};

const calendarDate = z.iso.date();
const immutableModels = new Set(["pilot_outcome", "water_outcome", "harvest"]);
const seasonRecords = new Set(["season", "irrigation", "nutrition", "soil", "cost", "evaluation", "protection"]);
const rootZoneDatasets = new Set(["soil", "weather", "moisture", "irrigation", "forecast_weather"]);

function eventDay(value: unknown) {
  const date = typeof value === "string" ? value.slice(0, 10) : "";
  return calendarDate.safeParse(date).success ? date : null;
}

export function eventDates(event: Pick<PlatformEvent, "payload">) {
  const { payload } = event;
  const supplied = Array.isArray(payload.days) ? payload.days : [];
  const dates = [payload.day, payload.previousDay, ...supplied.slice(0, 400)].flatMap(value => {
    const day = eventDay(value);
    return day ? [day] : [];
  });
  return [...new Set(dates)].sort();
}

export function decisionEventInput(event: PolicyEvent): PolicyEvent {
  const tokens = ["category", "origin", "action", "seasonRun", "run", "before"] as const;
  const payload: Record<string, unknown> = { days: eventDates(event) };
  for (const token of tokens) {
    const value = event.payload[token];
    if (typeof value === "string" && value.length <= 140) payload[token] = value;
  }
  for (const flag of ["sample", "synthetic", "removed"] as const) {
    if (event.payload[flag] === true) payload[flag] = true;
  }
  if (event.payload.actual) payload.actual = true;
  const source = frozenSource(event.payload.sourceEvidence);
  if (source) payload.sourceEvidence = source;
  return { id: event.id, geometry: event.geometry, kind: event.kind, source: event.source, createdAt: event.createdAt, payload };
}

function relation(days: string[], window: DecisionEvidence["dates"]): WindowRelation {
  if (!window || !days.length) return "unknown";
  const inside = days.filter(day => day >= window.start && day <= window.through).length;
  return inside === 0 ? "outside" : inside === days.length ? "inside" : "mixed";
}

export function sourceCoordinates(event: Pick<PlatformEvent, "kind" | "source" | "payload">) {
  const keys: { type: string; id: string }[] = [];
  const add = (type: string, value: unknown) => {
    if (typeof value === "string" && value.length > 0 && value.length <= 140 &&
      !keys.some(key => key.type === type && key.id === value)) keys.push({ type, id: value });
  };
  switch (event.kind) {
    case "field":
    case "record":
    case "analysis":
    case "dataset":
    case "pilot":
      add(event.kind, event.source);
      break;
    case "correction":
      add("dataset", event.payload.before);
      add("dataset", event.payload.after);
      break;
    case "discovery":
      add("discovery", event.payload.study);
      if (event.payload.category === "assessment") add("discovery_review", event.source);
      break;
    case "operation":
      add("discovery", event.payload.study);
      break;
    case "task":
      add("pilot", event.payload.decision);
      break;
    case "pilot_outcome":
      add("pilot", event.payload.run);
      break;
  }
  return keys;
}

function linkedExecution(event: PolicyEvent, context: DecisionEvidence) {
  const link = event.kind === "operation" ? event.payload.seasonRun : event.payload.run;
  return link === context.anchor || link === context.run;
}

/**
 * This policy selects admissible next actions. It does not interpret a field observation as
 * a diagnosis or replace an approved schedule. Model replay still verifies its own inputs.
 */
export function decideImpact(event: PolicyEvent, context: DecisionEvidence, policy: PolicyVersion = impactPolicyVersion): ImpactDecision {
  const dates = eventDates(event);
  const window = relation(dates, context.dates);
  const direct = context.links.some(link => link.role === "input");
  const linked = context.links.length > 0 || linkedExecution(event, context);
  const category = String(event.payload.category ?? "");
  const snapshot = frozenSource(event.payload.sourceEvidence);
  const sourceQuality = snapshot ? gradeSource(event.kind, snapshot, context.geometry, event.createdAt) : null;
  function outcome(action: ImpactAction, reason: string, interest: Interest, priority: ImpactDecision["priority"]): ImpactDecision {
    return {
      policy, action, reason, interest, priority, window, dates,
      links: context.links, basisComplete: context.hasProvenance,
      ...(sourceQuality && { sourceQuality }),
    };
  }
  const skip = (reason: string) => outcome("skip", reason, "none", "record");
  const replay = (reason: string) => outcome("recalculate", reason, linked ? "linked" : "parcel", "routine");
  const retain = (reason: string) => outcome("record_context", reason, linked ? "linked" : "parcel", "record");
  const review = (reason: string) => outcome("request_review", reason, linked ? "linked" : "requires_confirmation", "attention");
  const validate = (reason: string) => outcome("verify_outcome", reason, "linked", "routine");

  if (!context.latestGeometry || context.latestGeometry !== context.geometry)
    return outcome("archive", "boundary_changed", "linked", "attention");
  if (sourceQuality?.grade === "scope_mismatch" || sourceQuality?.grade === "time_mismatch")
    return skip("publication_evidence_mismatch");
  if (event.geometry && event.geometry !== context.geometry) return skip("event_boundary_mismatch");
  if ((snapshot?.sample === true || event.payload.synthetic === true || event.payload.sample === true || event.payload.origin === "synthetic") &&
    context.sample === false) return skip("sample_cannot_change_field_decision");

  if (immutableModels.has(event.kind)) return linked ? validate("matched_outcome_preserves_original") : skip("outcome_without_run_link");
  if (event.kind === "operation") {
    if (!linked) return skip("operation_without_plan_link");
    if (event.payload.actual && (event.payload.action === "observe" || event.payload.action === "resolve"))
      return validate("linked_fieldwork_outcome");
    return retain("linked_operation_status");
  }
  if (event.kind === "task") return linked ? retain("linked_task_status") : skip("task_without_decision_link");
  if (event.kind === "field") return replay("field_profile_changed");
  if (event.kind === "review") return replay("manual_reassessment_requested");
  if (event.kind === "pilot") return replay("assessment_version_published");

  if (event.kind === "discovery") {
    if (category === "assessment" && context.kind === "season") return replay("discovery_assessment_published");
    if (linked && category === "check") return retain("field_check_waits_for_review");
    return linked ? retain("discovery_record_changed") : skip("discovery_waits_for_assessment");
  }
  if (event.kind === "analysis") {
    if (sourceQuality?.grade === "limited") return retain("imagery_coverage_limited");
    if (sourceQuality?.grade === "unknown") return retain("imagery_coverage_unknown");
    return context.kind === "season" ? replay("new_analysis_context") : retain("optical_analysis_is_context");
  }
  if (event.kind === "weather") return retain("weather_requires_verified_assessment");
  if (event.kind === "observation") {
    if (category === "soilMoisture") return retain("measurement_waits_for_verified_assessment");
    return linked ? retain("related_field_observation") : skip("unlinked_field_observation");
  }
  if (event.kind === "record") {
    if (context.kind === "water")
      return category === "irrigation" || category === "season" ? retain("record_waits_for_verified_assessment") : skip("record_outside_water_model");
    if (!seasonRecords.has(category) && !direct) return skip("record_outside_season_inputs");
    if (window === "outside" && !direct && category !== "soil" && category !== "season") return skip("record_outside_decision_window");
    if (direct && event.payload.removed === true) return review("linked_input_removed");
    if (policy === "decision-impact-v2" && category === "cost" && !direct && context.hasProvenance)
      return retain("expense_context_only");
    return replay(direct ? "linked_input_updated" : "season_record_changed");
  }
  if (event.kind === "dataset" || event.kind === "correction") {
    if (!rootZoneDatasets.has(category) && !linked) return skip("dataset_outside_model");
    if (context.kind === "water") {
      if (event.kind === "correction" && direct && context.links.some(link => link.role === "input" && link.id === event.payload.before))
        return review("linked_dataset_replaced");
      return retain("data_waits_for_verified_assessment");
    }
    if (event.kind === "correction" && context.links.some(link =>
      link.role === "input" && link.id === event.payload.before && link.viaWater))
      return review("linked_water_dataset_replaced");
    if (window === "outside" && !linked && category !== "soil" && category !== "weather")
      return skip("dataset_outside_decision_window");
    return replay(linked ? "linked_dataset_changed" : "season_dataset_changed");
  }
  return skip("event_outside_decision_policy");
}
