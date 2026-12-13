import { addDays } from "../water-pilot";
import { readAssessment } from "../zone-twin/assessments";
import { receiptsAt, latestInputSequence } from "../zone-twin/receipts";
import { filterCropSources, revokedParcelSources } from "./source-lineage";
import { latestSettings, soilAt } from "../zone-twin/coverage";
import type { SqlClient } from "../../db/store";
import type { Irrigation } from "../zone-twin/contracts";
import { stageAt } from "./catalog";
import { cropError, type Key, type scenarioInput } from "./contracts";
import { nextWeather, rootSignature } from "./evidence";
import { reproduceCropScenario, sealCropScenario } from "./scenario-state";
import { isCurrentSite, utcDay } from "./repository";
import type { z } from "zod";

export async function fieldWaterContext(tx: SqlClient, key: Key, now: string) {
  const day = utcDay(now);
  const config = key.season.cropConfiguration;
  if (!config)
    return { state: "legacy", day } as const;
  const current = await isCurrentSite(tx, key);
  const stage = stageAt(config, day);
  if (!current || !stage) return { state: !current ? "historical" : "outside_season", day, stage } as const;
  const previous = addDays(day, -1);
  const assessment = await readAssessment(tx, key);
  if (!assessment || assessment.asOf !== day || assessment.sequence !== await latestInputSequence(tx, key))
    return { state: "needs_refresh", day, stage, assessment: assessment?.id ?? null } as const;
  if ((await revokedParcelSources(tx,key,[...assessment.result.sources],now)).size)
    return {state:"needs_refresh",day,stage,assessment:assessment.id,nextCheck:"external_source_revised"} as const;
  const { computed, bounds, status, nextCheck } = assessment.result;
  if (!computed || computed.date !== previous || status !== "calculated" || !bounds?.capacityMm) {
    return { state: "needs_data", day, stage, nextCheck: nextCheck?.code ?? "initial_profile_missing",
      assessment: assessment.id } as const;
  }
  const {receipts:records}=await filterCropSources(tx,key,await receiptsAt(tx,key,now),now);
  const soil = soilAt(records, previous);
  const settings = latestSettings(records);
  if (soil.state !== "present" || !settings)
    return { state: "needs_data", day, stage, nextCheck: "soil_missing", assessment: assessment.id } as const;
  const observationDay = assessment.result.anchor?.date ?? null;
  const daysSinceObservation = observationDay ? (Date.parse(previous) - Date.parse(observationDay)) / 86400000 : null;
  return {
    state: "available", day, stage, records, soil: soil.value, settings: settings.input,
    assessment: assessment.id, assessmentDigest: assessment.resultDigest,
    root: { mm: computed.mm, capacity: bounds.capacityMm, threshold: bounds.thresholdMm, depthCm: bounds.rootDepthCm,
      measuredOn: observationDay, daysSinceObservation, soilSignature: rootSignature(soil.value) },
  } as const;
}

export function plainCropAction(context: Awaited<ReturnType<typeof fieldWaterContext>>) {
  if (context.state !== "available") {
    return context.state === "needs_refresh" ? "refresh_assessment" :
      context.state === "needs_data" ? "complete_evidence" : "view_season";
  }
  const { root } = context;
  if (root.daysSinceObservation === null || root.daysSinceObservation >= 7) return "renew_root_measurement";
  if (root.threshold !== null && root.mm >= root.threshold) return "check_soil_moisture";
  return "continue_observation";
}

export async function prepareCropScenarios(tx: SqlClient, key: Key, now: string, action: z.infer<typeof scenarioInput>) {
  const evidence = await fieldWaterContext(tx, key, now);
  if (evidence.state !== "available" || !key.season.cropConfiguration)
    throw cropError("SCENARIO_START", "Senaryo için son günün kesintisiz su hesabını tamamla.", 422);
  const config = key.season.cropConfiguration;
  const forecast = nextWeather(evidence.records, config, evidence.day, action.horizon);
  if (forecast.status !== "ready") throw cropError("SCENARIO_WEATHER", "Seçili süre için uygun hava tahmini eksik: " + forecast.gap, 422);
  const dates = new Set(forecast.rows.map(row => row.date));
  const valid = (rows: Irrigation[]) => new Set(rows.map(row => row.date)).size === rows.length && rows.every(row => dates.has(row.date));
  if (!valid(action.a) || !valid(action.b))
    throw cropError("SCENARIO_DATES", "Sulama tarihleri tekrarsız ve seçili tahmin aralığında olmalı.", 422);
  const { day, assessment, assessmentDigest, soil, settings, root } = evidence;
  return sealCropScenario(key, { day, assessment, assessmentDigest, soil, settings, root },
    { rows: forecast.rows, sources: forecast.sources, context: forecast.context }, action);
}

export async function compareCropScenarios(tx: SqlClient, key: Key, now: string, action: z.infer<typeof scenarioInput>) {
  return reproduceCropScenario(await prepareCropScenarios(tx, key, now, action));
}
