import { fingerprint } from "../../terra-brain/kernel";
import { geographicGroups, isSeparated } from "../geography";
import type { DataReference, Receipt, Soil, Weather, Irrigation } from "../zone-twin/contracts";
import { activeReceipts, buildCoverage, dayList, latestSettings, soilAt } from "../zone-twin/coverage";
import { knownAt } from "../zone-reason/context";
import { classifyMoisture } from "../zone-twin/model";
import { addDays } from "../water-pilot";
import { researchWeather, stageAt, type CropConfiguration } from "./catalog";
import { cropError, type Enrollment, type SourceLink } from "./contracts";

export const roundWater = (value: number) => Number(value.toFixed(6));
export const uniqueLinks = (sources: SourceLink[]) =>
  [...new Map(sources.map(source => [source.id, { id: source.id, digest: source.digest }])).values()].sort((a, b) => a.id.localeCompare(b.id));
export const rootSignature = (soil: Soil) =>
  fingerprint({ fieldCapacity: soil.fieldCapacity, wiltingPoint: soil.wiltingPoint, rootDepthCm: soil.rootDepthCm });
export const waterCapacity = (soil: Soil) => (soil.fieldCapacity - soil.wiltingPoint) * soil.rootDepthCm * 10;
export const atOrBefore = knownAt;
export const seasonYear = (date: string) => Number(date.slice(0, 4));

export type QualifiedRoot = {
  date: string;
  mm: number;
  spreadMm: number;
  rootDepthCm: number;
  sites: number;
  samplingDigest: string;
  soilSignature: string;
  source: DataReference;
  soilSource: DataReference;
};

/** Replicates must come from a single, reviewed, multi-site survey at end of day. */
export function qualifiedRoot(receipts: Receipt[], policy: string, day: string, after?: string) {
  const context = soilAt(receipts, day);
  if (context.state !== "present") return { status: "soil_missing" } as const;
  const candidates: QualifiedRoot[] = [];
  for (const item of receipts) {
    const survey = item.input.survey;
    if (item.kind !== "moisture" || item.input.moisture?.date !== day ||
      !survey || survey.protocol !== policy || survey.sites.length < 3 ||
      item.evidence?.dataKind !== "measured" || item.evidence.inheritedFrom ||
      context.source.inheritedFrom || (after && atOrBefore(item.createdAt, after))) continue;
    const result = classifyMoisture(item, { soil: context.value, source: context.source }, day, day);
    if (result.state !== "usable") continue;
    candidates.push({
      date: day,
      mm: result.reading.mm,
      spreadMm: roundWater(survey.throughMm - survey.fromMm),
      rootDepthCm: context.value.rootDepthCm,
      sites: survey.sites.length,
      samplingDigest: fingerprint(survey.sites.map(site => ({
        point: site.point, code: site.code, layers: site.layers.map(layer => [layer.topCm, layer.bottomCm]),
      })).sort((a, b) => a.code.localeCompare(b.code))),
      soilSignature: rootSignature(context.value),
      source: result.source,
      soilSource: context.source,
    });
  }
  if (candidates.length === 1) return { status: "matched", reading: candidates[0]! } as const;
  return { status: candidates.length ? "ambiguous_survey" : "survey_missing" } as const;
}

export type ObservedSpan = {
  weather: Weather[];
  applications: Irrigation[];
  weatherEvidence: SourceLink[];
  irrigationEvidence: SourceLink[];
};
export function observedSpan(receipts: Receipt[], config: CropConfiguration, from: string, through: string) {
  const range = dayList(from, through, 7);
  if (!range.length) return null;
  const lookup = buildCoverage(receipts, "", row => researchWeather(config, row));
  const weather: Weather[] = [];
  const applications: Irrigation[] = [];
  const weatherEvidence: SourceLink[] = [];
  const irrigationEvidence: SourceLink[] = [];
  for (const date of range) {
    const row = lookup.day(date);
    if (row.weather.state !== "present" || row.irrigation.state !== "present" || !stageAt(config, date) ||
      row.weather.sources.some(item => item.inheritedFrom) ||
      row.irrigation.sources.some(item => item.inheritedFrom || item.dataKind !== "measured")) return null;
    const amended = row.weather.value;
    if (freezeHazard(config, amended)) return null;
    weather.push(amended);
    applications.push(row.irrigation.value);
    weatherEvidence.push(...row.weather.sources);
    irrigationEvidence.push(...row.irrigation.sources);
  }
  return { weather, applications, weatherEvidence: uniqueLinks(weatherEvidence), irrigationEvidence: uniqueLinks(irrigationEvidence) };
}

export const freezeHazard = (config: CropConfiguration, weather: Weather) =>
  config.id === "winter-wheat-fao56-v1" && weather.meanTempC <= 0;

export function nextWeather(receipts: Receipt[], config: CropConfiguration, day: string, horizon: number) {
  const forecast = buildCoverage(receipts, day, row => researchWeather(config, row));
  const expected = dayList(day, addDays(day, horizon - 1), 7);
  const rows: Weather[] = [];
  const refs: DataReference[] = [];
  for (const date of expected) {
    if (!stageAt(config, date)) return { status: "outside_season", gap: date } as const;
    const weather = forecast.forecast(date);
    if (weather.state !== "present") return { status: weather.state === "missing" ? "forecast_missing" : "forecast_conflict", gap: date } as const;
    if (weather.sources.some(source => source.inheritedFrom || source.dataKind !== "provider"))
      return { status: "forecast_scope", gap: date } as const;
    const row = weather.value;
    if (freezeHazard(config, row)) return { status: "freeze_risk", gap: date } as const;
    rows.push(row);
    refs.push(...weather.sources);
  }
  return { status: "ready", rows, sources: uniqueLinks(refs), context: refs.some(source => source.scope === "regional") ? "regional" : "parcel" } as const;
}

export function authoritativeReceipts(all: Receipt[], cutoff: string) {
  return activeReceipts(all.filter(row => atOrBefore(row.createdAt, cutoff)), cutoff);
}

export function siteGroups(places: Enrollment[]) {
  return geographicGroups(places.map(row => ({ field: row.field, footprint: row.manifest.fieldFootprint })));
}

export function checkIndependence(arm: Enrollment["arm"], site: Enrollment["manifest"], existing: Enrollment[]) {
  const other = existing.filter(item => item.arm !== arm);
  if (other.some(item => item.field === site.field) ||
    !isSeparated(site.fieldFootprint, other.map(row => ({ field: row.field, footprint: row.manifest.fieldFootprint })))) {
    throw cropError("OVERLAP", "Kalibrasyon ve sınama parselleri ayrı ve aralarında en az 2 km olmalı.", 422);
  }
  const groups = siteGroups([...existing, { field: site.field, manifest: site } as Enrollment]);
  if (other.some(item => groups.get(item.field) === groups.get(site.field)))
    throw cropError("BLOCK", "Aynı coğrafi blok kalibrasyon ve sınama arasında paylaşılamaz.", 422);
}

export type StartState = ReturnType<typeof startingState>;
export function startingState(receipts: Receipt[], config: CropConfiguration, days: string[], policy: string) {
  const day = days[0];
  if (!day || !stageAt(config, day)) return { status: "outside_season" } as const;
  const previousDay = addDays(day, -1);
  if (!stageAt(config, previousDay)) return { status: "outside_season" } as const;
  const root = qualifiedRoot(receipts, policy, previousDay);
  if (root.status !== "matched") return { status: root.status, date: previousDay } as const;
  const soil = soilAt(receipts, previousDay);
  const settings = latestSettings(receipts);
  if (soil.state !== "present" || !settings) return { status: "settings_missing" } as const;
  if (waterCapacity(soil.value) <= 0 || root.reading.spreadMm > 0.25 * waterCapacity(soil.value))
    return { status: "root_not_representative", date: previousDay } as const;
  return { status: "ready", soil: soil.value, root: root.reading, settings,
    refs: uniqueLinks([root.reading.source, root.reading.soilSource, settings]) } as const;
}
