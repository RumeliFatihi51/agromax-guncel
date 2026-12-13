import { fingerprint } from "../../terra-brain/kernel";
import type { SqlClient } from "../../db/store";
import { addDays } from "../water-pilot";
import { buildCoverage, dayList, latestSettings, soilAt } from "../zone-twin/coverage";
import { receiptsAt } from "../zone-twin/receipts";
import type { DataReference, Receipt } from "../zone-twin/contracts";
import { researchWeather, stageAt, type CropConfiguration } from "./catalog";
import { forecastHorizons, type Key } from "./contracts";
import { filterCropSources } from "./source-lineage";
import { nextWeather, qualifiedRoot } from "./evidence";
import { enrollmentById, protocolById, utcDay } from "./repository";

const method = "crop-evidence-readiness-v1";
type DayState = "recorded" | "missing" | "conflict" | "contextual";
const stateOf = (data: { state: "present" | "missing" | "conflict"; sources: DataReference[] }): DayState =>
  data.state !== "present" ? data.state : data.sources.every(item => item.scope === "regional") ? "contextual" : "recorded";

function observationSummary(records: Receipt[], dates: string[], config:CropConfiguration) {
  const lookup = buildCoverage(records, "", row=>researchWeather(config,row));
  const measurements = new Map<string, Receipt[]>();
  for (const row of records) {
    if (row.kind !== "moisture" || !row.input.moisture) continue;
    const day = row.input.moisture.date;
    const existing = measurements.get(day) ?? [];
    existing.push(row);
    measurements.set(day, existing);
  }
  return dates.map(day => {
    const entry = lookup.day(day);
    const soil = soilAt(records, day);
    const moisture = measurements.get(day) ?? [];
    const irrigatedMm = entry.irrigation.state === "present" ? entry.irrigation.value.grossMm : null;
    const soilState: DayState = soil.state === "present" ? "recorded" : soil.state;
    return {
      day, soil: soilState, weather: stateOf(entry.weather), irrigation: stateOf(entry.irrigation),
      measuredMoisture: moisture.length, survey: moisture.some(row => row.input.survey),
      irrigatedMm, exactZero: irrigatedMm === 0,
      sources: {
        soil: soil.state === "present" ? [soil.source.id] : soil.sources.map(item => item.id),
        weather: entry.weather.sources.map(item => item.id), irrigation: entry.irrigation.sources.map(item => item.id),
        moisture: moisture.map(item => item.id),
      },
    };
  });
}

function consolidate(rows: ReturnType<typeof observationSummary>) {
  const output = [];
  for (const kind of ["soil", "weather", "irrigation"] as const) {
    const missing = rows.filter(row => row[kind] === "missing");
    const conflicts = rows.filter(row => row[kind] === "conflict");
    const contextual = rows.filter(row => row[kind] === "contextual").length;
    output.push({
      kind,
      knownDays: rows.length - missing.length - conflicts.length,
      contextual,
      missing: missing.length, conflicts: conflicts.length,
      lastMissing: missing.at(-1)?.day ?? null, lastConflict: conflicts.at(-1)?.day ?? null,
    });
  }
  return output;
}

function classifyStageCoverage(rows: ReturnType<typeof observationSummary>, config: CropConfiguration) {
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const stage = stageAt(config, row.day)?.key;
    if (!stage) continue;
    const held = groups.get(stage) ?? [];
    held.push(row);
    groups.set(stage, held);
  }
  return [...groups.entries()].map(([stage, subset]) => ({
    stage, days: subset.length, from: subset[0]!.day, through: subset.at(-1)!.day, coverage: consolidate(subset),
    zeroWaterDays: subset.filter(day => day.exactZero).length,
    daysWithMoisture: subset.filter(day => day.measuredMoisture > 0).length,
    daysWithSurvey: subset.filter(day => day.survey).length,
  }));
}

function nextCheck(rows: ReturnType<typeof observationSummary>, anchors: Receipt[], priorDay: string, readyForecasts: number) {
  const problems = consolidate(rows);
  // First protect present-day inference, then request the fastest practical validation observation.
  const latest = rows.at(-1);
  const result: { kind: string; day: string; reason: string }[] = [];
  for (const key of ["soil", "irrigation", "weather"] as const) {
    if (latest?.[key] === "missing" || latest?.[key] === "conflict")
      result.push({ kind: key, day: latest.day, reason: key + "_" + latest[key] });
  }
  if (!anchors.length || !anchors.some(item => item.input.moisture?.date === priorDay))
    result.push({ kind: "moisture", day: priorDay, reason: "survey_missing" });
  if (!readyForecasts) result.push({ kind: "forecast", day: addDays(priorDay, 1), reason: "forecast_missing" });
  for (const row of problems) {
    const day = row.lastConflict ?? row.lastMissing;
    if (day && !result.some(item => item.kind === row.kind))
      result.push({ kind: row.kind, day, reason: row.kind + (row.lastConflict ? "_conflict" : "_missing") });
  }
  return result.slice(0, 5);
}

export async function cropReadiness(tx: SqlClient, key: Key, now: string, enrollment: string | null) {
  const config = key.season.cropConfiguration;
  if (!config) return null;
  const today = utcDay(now);
  const priorDay = addDays(today, -1);
  const end = priorDay <= config.calendar.end ? priorDay : config.calendar.end;
  const from = config.calendar.sowing;
  const dates = dayList(from, end, 366);
  const {receipts,withheld}=await filterCropSources(tx,key,await receiptsAt(tx,key,now),now);
  const rows = observationSummary(receipts, dates,config);
  const forecasts = forecastHorizons.map(horizon => {
    const value = nextWeather(receipts, config, today, horizon);
    return { horizon, ready: value.status === "ready", status: value.status,
      ...(value.status !== "ready" && { gap: value.gap }), ...(value.status === "ready" && { region: value.context }) };
  });
  const anchors = receipts.filter(row => row.kind === "moisture" && row.input.survey);
  let evidence = null;
  if (enrollment) {
    const venue = await enrollmentById(tx, key.scope.org, enrollment);
    if (venue.manifest.season === key.season.id) {
      const protocol = await protocolById(tx, key.scope.org, venue.protocol);
      const ref = qualifiedRoot(receipts, protocol.design.surveyProtocol, priorDay);
      evidence = { protocol: protocol.design.surveyProtocol, status: ref.status,
        reading: ref.status === "matched" ? { siteCount: ref.reading.sites, rootDepthCm: ref.reading.rootDepthCm, source: ref.reading.source.id } : null };
    }
  }
  const settings = latestSettings(receipts);
  const data = {
    method, range: { from, through: end, days: dates.length },
    categories: consolidate(rows), stageCoverage: classifyStageCoverage(rows, config),
    recent: rows.slice(-14),
    forecasts,
    check: nextCheck(rows, anchors, priorDay, forecasts.filter(item => item.ready).length),
    matchingSurvey: evidence,
    settingsPresent: Boolean(settings), withheld,
    exactZeroDays: rows.filter(item => item.exactZero).length,
  };
  return { ...data, digest: fingerprint(data) };
}
