import { fingerprint } from "../../terra-brain/kernel";
import type { Irrigation, Soil, Settings, Weather } from "../zone-twin/contracts";
import { addDays } from "../water-pilot";
import { forecastVersion, type Key, type SourceLink } from "./contracts";
import { roundWater } from "./evidence";
import { physicsDays, sensitivity, type PhysicsInput } from "./physics";
import { pricePlan, searchCropPlans, waterContour, type ScenarioInput } from "./scenario-search";

export const scenarioVersion = "crop-scenario-research-v2" as const;
export type ScenarioStart = {
  day: string; assessment: string; assessmentDigest: string;
  soil: Soil; settings: Settings; root: { mm: number; capacity: number };
};
export type ReadyWeather = { rows: Weather[]; sources: SourceLink[]; context: "regional" | "parcel" };
export type ScenarioSnapshot = {
  method: typeof scenarioVersion; forecastMethod: typeof forecastVersion;
  profile: string; field: string; zone: string; boundary: string; season: string;
  fieldRevision: string; profileDigest: string; areaM2: number;
  weather: ReadyWeather;
  starting: ScenarioStart;
  parameters: Omit<ScenarioInput, "boundary" | "season">;
};
const ordered = (rows: Irrigation[]) => [...rows].sort((a, b) => a.date.localeCompare(b.date));

export function sealCropScenario(key: Key, start: ScenarioStart, forecast: ReadyWeather, action: ScenarioInput): ScenarioSnapshot {
  const { horizon, a, b, rates, search } = action;
  return {
    method: scenarioVersion, forecastMethod: forecastVersion, profile: key.season.profile,
    field: key.scope.field, zone: key.scope.zone, boundary: key.boundary.id, season: key.season.id,
    fieldRevision: key.scope.fieldRevision, areaM2: key.boundary.areaM2,
    profileDigest: fingerprint(key.season.cropConfiguration), weather: forecast, starting: start,
    parameters: { horizon, a: ordered(a), b: ordered(b),
      ...(rates && { rates }),
      ...(search && { search: { ...search, depthsMm: [...search.depthsMm].sort((x, y) => x - y), allowedDays: [...search.allowedDays].sort() } }),
    },
  };
}

export function reproduceCropScenario(sealed: ScenarioSnapshot) {
  const { starting, weather, parameters, areaM2 } = sealed;
  const { a, b, horizon, search, rates } = parameters;
  const input: PhysicsInput = {
    soil: starting.soil, settings: starting.settings, initialFraction: Math.min(1, starting.root.mm / starting.root.capacity),
    weather: weather.rows, applications: [],
  };
  function options(schedule: Irrigation[]) {
    const terms = { ...input, applications: schedule };
    const model = physicsDays(terms);
    return {
      ...model, assumptions: schedule, ...pricePlan(schedule, areaM2, rates ?? null),
      sensitivity: sensitivity(terms, 1), stressDays: model.daily.filter(day => day.stressed).length,
      robust: waterContour(terms),
    };
  }
  const aResult = options(a), bResult = options(b);
  const result = {
    method: sealed.method, field: sealed.field, zone: sealed.zone, profile: sealed.profile,
    horizon, firstDay: starting.day, lastDay: addDays(starting.day, horizon - 1),
    evidence: { assessment: starting.assessment, digest: starting.assessmentDigest, weather: weather.sources,
      context: weather.context, profile: sealed.profileDigest, rates: rates ?? null, areaM2 },
    a: aResult, b: bResult,
    difference: {
      volumeM3: roundWater(bResult.grossM3 - aResult.grossM3),
      stressDays: bResult.stressDays - aResult.stressDays,
      costMinor: aResult.amountMinor === null || bResult.amountMinor === null ? null : bResult.amountMinor - aResult.amountMinor,
    },
    search: search ? searchCropPlans(input, areaM2, rates ?? null, search) : null,
    operatingPermissions: "research_only",
  } as const;
  return { ...result, digest: fingerprint(result) };
}

export type ScenarioResult = ReturnType<typeof reproduceCropScenario>;
