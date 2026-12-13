import { z } from "zod";
import { discoveryPolicy } from "./discovery-engine";
import { eventDates, sourceCoordinates } from "./memory-impact-policy";
import { frozenSource, gradeSource } from "./memory-source-evidence";
import type { PlatformEvent } from "./memory-events";

export const regionImpactMethod = "agromax-region-decision-impact-v1";
export const regionDomains = ["discovery", "zone"] as const;
export const regionStates = ["context", "review", "published", "archived", "unverified"] as const;
export type RegionDomain = typeof regionDomains[number];
export type RegionState = typeof regionStates[number];
export type RegionLink = {
  type: "case" | "analysis" | "dataset" | "record" | "weather" | "check" | "measurement" | "spatial" | "input";
  id: string;
  revision: string | null;
};
export type RegionControl = {
  code: string;
  title: readonly [string, string];
  instruction: readonly [string, string] | null;
  target: [number, number] | null;
  reference: [number, number] | null;
};
export type RegionVersion = {
  id: string;
  title: string;
  geometry: string;
  day: string;
  cutoff: string;
  digest: string;
  resultDigest: string;
  verified: boolean;
  synthetic: boolean;
  summary: string;
  cohort: string | null;
  patch: { job: string; region: string } | null;
  zone: { id: string; boundary: string; season: string; sowing: string; active: boolean } | null;
  links: RegionLink[];
  hypotheses: { key: string; state: string; title: readonly [string, string] | null }[];
  control: RegionControl | null;
};
export type RegionSubject = {
  domain: RegionDomain;
  subject: string;
  before: RegionVersion | null;
  after: RegionVersion | null;
};
const day = z.iso.date();
const supportedKinds = new Set([
  "field", "analysis", "weather", "observation", "record", "correction", "discovery",
  "region_measurement", "zone_boundary", "zone_input", "zone_check", "zone_reason_publication",
]);
const recordKinds = new Set(["soil", "season", "irrigation"]);
const isDay = (value: string) => day.safeParse(value).success;

export function regionEventSupported(event: PlatformEvent) {
  if (!supportedKinds.has(event.kind)) return false;
  if (event.kind === "record") return recordKinds.has(String(event.payload.category));
  if (event.kind === "observation") return event.payload.category === "soilMoisture";
  return event.kind !== "discovery" || ["check", "assessment"].includes(String(event.payload.category));
}

function hypothesisChanges(before: RegionVersion | null, after: RegionVersion) {
  const previous = new Map(before?.hypotheses.map(item => [item.key, item.state]) ?? []);
  return after.hypotheses.flatMap(item => previous.get(item.key) === item.state ? [] : [
    { key: item.key, title: item.title, before: previous.get(item.key) ?? null, after: item.state },
  ]);
}

function observedPeriod(event: PlatformEvent, version: RegionVersion, domain: RegionDomain) {
  const dates = eventDates(event);
  if (!dates.length) return null;
  if (domain === "zone") return dates.some(day => day >= version.zone!.sowing);
  if (!isDay(version.day)) return null;
  const center = Date.parse(version.day);
  return dates.some(day => {
    const difference = Date.parse(day) - center;
    return difference >= 0 && difference <= discoveryPolicy.followUpDays * 86_400_000;
  });
}

function satelliteStatus(event: PlatformEvent, version: RegionVersion, domain: RegionDomain) {
  const source = frozenSource(event.payload.sourceEvidence);
  if (!source) return { state: "context", reason: "imagery_unverified" } as const;
  if (source.sample !== undefined && source.sample !== version.synthetic) return null;
  const quality = gradeSource(event.kind, source, version.geometry, event.createdAt);
  if (quality.grade === "scope_mismatch" || quality.grade === "time_mismatch") return null;
  if (quality.grade !== "adequate") return { state: "context", reason: "imagery_limited" } as const;
  if (domain === "zone") return { state: "context", reason: "parcel_image_needs_region_match" } as const;
  if (version.links.some(link => link.type === "analysis" && link.id === event.source))
    return { state: "context", reason: "already_in_version" } as const;
  const cohort = [source.provider, source.method, source.metres ?? null].join("/");
  if (!version.cohort || version.cohort !== cohort) return { state: "context", reason: "imagery_method_changed" } as const;
  const start = Date.parse(version.day);
  const through = start + discoveryPolicy.followUpDays * 86_400_000;
  const followUps = source.observations?.filter(row => {
    if (!row.day || row.day > event.createdAt.slice(0,10)) return false;
    return Date.parse(row.day) > start && Date.parse(row.day) <= through;
  }) ?? [];
  if (!followUps.length) return null;
  return followUps.some(row => row.ndviMean !== undefined && (row.ndvi ?? -1) >= discoveryPolicy.imageryCoverage)
    ? { state: "review", reason: "comparable_follow_up" } as const
    : { state: "context", reason: "imagery_limited" } as const;
}

export function regionImpact(event: PlatformEvent, subject: RegionSubject, geometry: string | null, now: string) {
  const version = subject.after ?? subject.before;
  if (!version) return null;
  const keys = sourceCoordinates(event);
  const beforeSource = typeof event.payload.before === "string" ? event.payload.before : null;
  const exact = version.links.filter(link => keys.some(key => key.id === link.id &&
      (key.type === link.type || key.type === "discovery" && link.type === "case")) ||
    (["zone_input", "zone_check", "region_measurement"].includes(event.kind) &&
      [event.source, beforeSource].includes(link.id)));
  const dates = eventDates(event);
  const imagery = event.kind === "analysis" ? frozenSource(event.payload.sourceEvidence) : null;
  const sourceQuality = imagery ? gradeSource(event.kind, imagery, version.geometry, event.createdAt) : null;
  const { control: previousControl, geometry: versionGeometry, title } = version;
  function receipt(state: RegionState, reason: string, control = previousControl) {
    return {
      method: regionImpactMethod, event: event.id, origin: event.source, eventKind: event.kind,
      eventAt: event.createdAt, evaluatedAt: now, dates,
      domain: subject.domain, subject: subject.subject, geometry: versionGeometry, title,
      before: subject.before, after: subject.after, state, reason, exact, sourceQuality,
      changes: subject.after && state === "published" ? hypothesisChanges(subject.before, subject.after) : [],
      control,
    };
  }
  const zone = version.zone;
  if (event.kind === "field" && (event.payload.boundary === true || event.payload.removed === true) && version.geometry !== geometry)
    return receipt("archived", "field_boundary_changed", null);
  if (event.kind === "zone_boundary" && zone?.boundary === event.payload.boundary)
    return receipt("archived", event.payload.nextState === "active" ? "zone_boundary_replaced" : "zone_boundary_retired", null);
  if (event.kind === "zone_reason_publication" || event.kind === "discovery" && event.payload.category === "assessment") {
    if (subject.after?.id !== event.source) return null;
    if (!version.verified || subject.before && !subject.before.verified) return receipt("unverified", "publication_integrity", null);
    return receipt("published", "new_region_version", version.geometry === geometry && (zone?.active ?? true) ? version.control : null);
  }
  if (!geometry || version.geometry !== geometry || event.geometry && event.geometry !== version.geometry) return null;
  if (zone && !zone.active) return null;
  if (!zone && (!isDay(version.day) || Date.parse(event.createdAt.slice(0,10)) - Date.parse(version.day) >
    discoveryPolicy.followUpDays * 86_400_000)) return null;
  if (!version.verified) return receipt("unverified", "publication_integrity", null);
  if (event.kind === "analysis") {
    const status = satelliteStatus(event, version, subject.domain);
    return status ? receipt(status.state, status.reason) : null;
  }
  if (event.kind === "region_measurement") {
    const patch = version.patch;
    if (!patch || patch.job !== event.payload.job || patch.region !== event.payload.region || observedPeriod(event, version, subject.domain) !== true)
      return null;
    return receipt("review", "matched_region_measurement");
  }
  if (event.kind === "zone_input" || event.kind === "zone_check") {
    if (!zone || zone.boundary !== event.payload.boundary || zone.season !== event.payload.season) return null;
    if (exact.some(link => link.id === event.source)) return receipt("context", "already_in_version");
    return receipt("review", event.kind === "zone_check" ? "matched_zone_check" : beforeSource ? "zone_input_revised" : "zone_input_added");
  }
  if (event.kind === "discovery") {
    if (subject.domain !== "discovery" || event.payload.study !== subject.subject) return null;
    return receipt("review", "matched_discovery_check");
  }
  if (event.kind === "correction") {
    if (!exact.some(link => link.id === beforeSource)) return null;
    const frozen = frozenSource(event.payload.sourceEvidence);
    if (frozen?.sample === true && !version.synthetic) return null;
    return receipt("review", "referenced_source_replaced");
  }
  if (event.kind === "field") return receipt("context", "field_profile_changed");
  if (exact.length) return receipt("review", "referenced_evidence_changed");
  if (observedPeriod(event, version, subject.domain) === false) return null;
  if (event.kind === "weather") return receipt("context", "regional_weather_context");
  if (event.kind === "observation") return receipt("context", "parcel_measurement_needs_match");
  if (event.kind === "record" && !zone) return receipt("context", "parcel_record_context");
  return null;
}

export type RegionImpact = NonNullable<ReturnType<typeof regionImpact>>;
