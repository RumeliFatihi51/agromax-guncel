import { fingerprint } from "../../terra-brain/kernel";
import { soilAt } from "../zone-twin/coverage";
import type { Receipt } from "../zone-twin/contracts";
import { addDays } from "../water-pilot";
import type { CropConfiguration } from "./catalog";
import type { Design, SourceLink } from "./contracts";
import { authoritativeReceipts, observedSpan, qualifiedRoot, rootSignature, roundWater, uniqueLinks } from "./evidence";
import { modelDelta, verifyProjection, type Forecast } from "./projections";

type Errors = { candidate: number; physical: number; persistence: number };
type ResultCommon = { method: "crop-forward-score-v1"; forecast: string; resultDigest: string; sources: SourceLink[] };
export type ScoreEvidence = ResultCommon & (
  | { status: "needs_data" | "excluded"; code: string; date?: string }
  | { status: "matched"; code: "aligned_root_observation"; observedMm: number; spreadMm: number; siteCount: number;
      rootDepthCm: number; predictedMm: number; capacityMm: number; errors: Errors; withinEtSensitivity: boolean; observedRainMm: number;
      predictedRainMm: number; heavyRain: boolean; initialFraction: number; rootSource: string }
);
export type StoredScore = { id: string; forecast: string; version: number; evidence: ScoreEvidence; digest: string; evaluatedAt: string };

export function scoreForecast(forecast: Forecast, records: Receipt[], config: CropConfiguration, design: Design, now: string): ScoreEvidence {
  const core: ResultCommon = { method: "crop-forward-score-v1", forecast: forecast.id, resultDigest: forecast.resultDigest, sources: [] };
  const { targetDay, issuedDay, cutoff, manifest } = forecast;
  const day = now.slice(0, 10);
  if (targetDay >= day) return { ...core, status: "needs_data", code: "target_open", date: targetDay };
  if (manifest.configDigest !== fingerprint(config) || manifest.design !== fingerprint(design) || !verifyProjection(forecast))
    return { ...core, status: "excluded", code: "forecast_does_not_replay" };
  const current = authoritativeReceipts(records, now);
  const active = new Map(current.map(row => [row.id, row.digest]));
  if (manifest.sources.some(link => active.get(link.id) !== link.digest))
    return { ...core, status: "excluded", code: "input_revised" };
  const missed = (code: string) => ({
    ...core, status: "needs_data" as const, code: day > addDays(targetDay, 45) ? "measurement_window_expired" : code, date: targetDay,
  });
  const outcome = qualifiedRoot(current, design.surveyProtocol, targetDay, cutoff);
  if (outcome.status !== "matched") return missed(outcome.status);
  const outcomeRefs = uniqueLinks([outcome.reading.source, outcome.reading.soilSource]);
  const sameDepthAndMethod = outcome.reading.rootDepthCm === manifest.rootDepthCm &&
    outcome.reading.soilSignature === manifest.soilSignature && outcome.reading.samplingDigest === manifest.samplingDigest;
  if (!sameDepthAndMethod || outcome.reading.spreadMm > 0.25 * forecast.result.capacityMm)
    return { ...core, status: "excluded", code: "incompatible_root_profile", date: targetDay, sources: outcomeRefs };
  const observed = observedSpan(current, config, issuedDay, targetDay);
  if (!observed) return missed("weather_or_water_log_incomplete");
  const sources = uniqueLinks([...outcomeRefs, ...observed.weatherEvidence, ...observed.irrigationEvidence]);
  if (observed.weather.some(item => {
    const soil = soilAt(current, item.date);
    return soil.state !== "present" || rootSignature(soil.value) !== manifest.soilSignature;
  })) return { ...core, status: "excluded", code: "soil_changed", sources };
  if (observed.applications.some(item => item.grossMm !== 0))
    return { ...core, status: "excluded", code: "actual_irrigation_differs", date: targetDay, sources };
  const mm = outcome.reading.mm;
  const { candidateMm, physicalMm, persistenceMm, sensitivity } = forecast.result;
  const observedRainMm = roundWater(observed.weather.reduce((total, item) => total + item.effectiveRainMm, 0));
  const predictedRainMm = roundWater(manifest.input.weather.reduce((total, item) => total + item.effectiveRainMm, 0));
  return {
    ...core, status: "matched", code: "aligned_root_observation", observedMm: mm, sources,
    spreadMm: outcome.reading.spreadMm, siteCount: outcome.reading.sites, rootSource: outcome.reading.source.id,
    rootDepthCm: outcome.reading.rootDepthCm, capacityMm: forecast.result.capacityMm, predictedMm: candidateMm, observedRainMm, predictedRainMm, heavyRain: observedRainMm >= 15,
    initialFraction: manifest.input.initialFraction,
    errors: { candidate: modelDelta(candidateMm, mm), physical: modelDelta(physicalMm, mm), persistence: modelDelta(persistenceMm, mm) },
    withinEtSensitivity: mm >= sensitivity.boundsMm[0] && mm <= sensitivity.boundsMm[1],
  };
}
