import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import type { Irrigation, Receipt } from "../zone-twin/contracts";
import { nextWeather, startingState, uniqueLinks, roundWater, waterCapacity } from "./evidence";
import { physicsDays, sensitivity, type PhysicsInput } from "./physics";
import { forecastVersion, type Design, type Enrollment, type Horizon, type SourceLink } from "./contracts";
import type { CropConfiguration } from "./catalog";

export type Projection = {
  method: typeof forecastVersion;
  profile: string;
  configDigest: string;
  modelDigest: string;
  design: string;
  enrollment: string;
  issuedDay: string;
  targetDay: string;
  horizon: Horizon;
  cutoff: string;
  samplingDigest: string;
  soilSignature: string;
  rootSpreadMm: number;
  rootDepthCm: number;
  sources: SourceLink[];
  context: "regional" | "parcel";
  multiplier: number;
  input: PhysicsInput;
};

export function generateProjection({ config, records, design, enrollment, day, horizon, cutoff, multiplier, modelDigest }:
  { config: CropConfiguration; records: Receipt[]; design: Design; enrollment: Enrollment; day: string; horizon: Horizon;
    cutoff: string; multiplier: number; modelDigest: string }) {
  const target = addDays(day, horizon - 1);
  if (day < design.validationFrom || target > design.validationThrough)
    return { status: "outside_validation" } as const;
  const start = startingState(records, config, [day], design.surveyProtocol);
  if (start.status !== "ready") return start;
  const weather = nextWeather(records, config, day, horizon);
  if (weather.status !== "ready") return weather;
  const initialFraction = Math.min(1, start.root.mm / waterCapacity(start.soil));
  const input = {
    soil: start.soil, initialFraction, settings: start.settings.input, weather: weather.rows,
    applications: weather.rows.map<Irrigation>(row => ({ date: row.date, grossMm: 0 })),
  };
  const manifest: Projection = {
    method: forecastVersion, profile: config.id, configDigest: fingerprint(config), modelDigest,
    design: fingerprint(design), enrollment: enrollment.digest, issuedDay: day, targetDay: target, horizon, cutoff,
    samplingDigest: start.root.samplingDigest, soilSignature: start.root.soilSignature,
    rootSpreadMm: start.root.spreadMm, rootDepthCm: start.root.rootDepthCm, context: weather.context,
    sources: uniqueLinks([...start.refs, ...weather.sources]), multiplier, input,
  };
  return { status: "ready", manifest, result: project(manifest) } as const;
}

export function project(manifest: Projection) {
  const learned = physicsDays(manifest.input, manifest.multiplier);
  const physical = physicsDays(manifest.input);
  return {
    method: forecastVersion, unit: "mm_root_depletion", observation: "day_end_multi_site",
    candidateMm: learned.finalMm, physicalMm: physical.finalMm, persistenceMm: learned.initialMm,
    sensitivity: sensitivity(manifest.input, manifest.multiplier),
    stressDays: learned.daily.filter(day => day.stressed).length,
    sequence: learned.daily, thresholdMm: learned.thresholdMm, capacityMm: learned.capacityMm,
    appliedWaterEachDayMm: 0, trainingStatus: "shadow",
  } as const;
}

export type ProjectionResult = ReturnType<typeof project>;
export type Forecast = {
  id: string;
  enrollment: string;
  horizon: Horizon;
  issuedDay: string;
  targetDay: string;
  cutoff: string;
  manifest: Projection;
  result: ProjectionResult;
  digest: string;
  resultDigest: string;
};

export function verifyProjection(value: Forecast) {
  return value.digest === fingerprint(value.manifest) &&
    value.resultDigest === fingerprint(value.result) &&
    value.resultDigest === fingerprint(project(value.manifest)) &&
    value.manifest.issuedDay === value.issuedDay && value.manifest.targetDay === value.targetDay &&
    value.manifest.horizon === value.horizon && value.manifest.cutoff === value.cutoff;
}

export const modelDelta = (predicted: number, observed: number) => roundWater(predicted - observed);
