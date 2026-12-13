import { z } from "zod";
import { localDate } from "../../shared/contracts/commercial";
import { DomainError } from "../core/errors";
import { runWaterBalance } from "../simulation/water-balance";
import { forecastWeatherDays } from "./pilot-scenarios";
import type { PilotForecast } from "./water-pilot";

export const irrigationSearchMethod = "fao56-irrigation-weather-sensitivity-v1";
const evaluationBudget = 1200;
const maxRate = 100;
const depthPrecision = 1000;
const toDepthUnits = (mm: number) => Math.round(mm * depthPrecision);
const schema = z.object({
  reportId: z.string().regex(/^[a-f0-9]{32}$/),
  horizon: z.union([z.literal(1), z.literal(3), z.literal(7)]),
  allowedDays: z.array(localDate).max(7),
  depthOptionsMm: z.array(z.number().min(.001).max(maxRate)
    .refine(mm => Math.abs(mm * depthPrecision - toDepthUnits(mm)) < 1e-7)).min(1).max(8),
  maxApplications: z.number().int().min(0).max(7),
  minimumGapDays: z.number().int().min(1).max(7),
  waterLimitM3: z.number().nonnegative().max(100_000_000),
  costLimitMinor: z.number().int().nonnegative().max(1_000_000_000_000),
  lowRainPercent: z.number().int().min(0).max(100),
  highRainPercent: z.number().int().min(100).max(150),
  maxWorstStressDays: z.number().int().min(0).max(7),
}).strict();
export type IrrigationSearchInput = z.infer<typeof schema>;
export const irrigationSearchInput = schema;
type Application = { date: string; grossMm: number };
type SimulationInput = Parameters<typeof runWaterBalance>[0];
type DailyOutcome = ReturnType<typeof runWaterBalance>["scenarios"][number]["days"][number];
type Schedule = { volumeM3: number; costMinor: number; irrigation: Application[] };
type Candidate = Schedule & {
  worstStressDays: number;
  worstFinalDepletionMm: number;
  nominalStressDays: number;
  worstDrainageMm: number;
};

function uniqueOrdered<T extends { toString(): string }>(values: T[], compare: (a: T, b: T) => number) {
  return [...new Set(values)].sort(compare);
}

export function canonicalIrrigationInput(input: IrrigationSearchInput) {
  return {
    ...input,
    allowedDays: uniqueOrdered(input.allowedDays, (a, b) => a.localeCompare(b)),
    depthOptionsMm: uniqueOrdered(input.depthOptionsMm, (a, b) => a - b),
  };
}

function describe(outcome: DailyOutcome, weather: SimulationInput["days"][number]) {
  return {
    day: outcome.date, effectiveRainMm: weather.effectiveRainMm, grossIrrigationMm: outcome.grossIrrigationMm,
    stress: outcome.actualEtMm + 1e-9 < outcome.potentialEtMm, finalDepletionMm: outcome.depletionMm,
    drainageMm: outcome.drainageMm, actualEtMm: outcome.actualEtMm, potentialEtMm: outcome.potentialEtMm,
  };
}

const compareRobust = (a: Candidate, b: Candidate) =>
  a.worstStressDays - b.worstStressDays || a.volumeM3 - b.volumeM3 ||
  a.worstDrainageMm - b.worstDrainageMm || a.worstFinalDepletionMm - b.worstFinalDepletionMm ||
  a.irrigation.length - b.irrigation.length;
const compareWater = (a: Candidate, b: Candidate) =>
  a.volumeM3 - b.volumeM3 || a.worstStressDays - b.worstStressDays ||
  a.worstDrainageMm - b.worstDrainageMm || a.worstFinalDepletionMm - b.worstFinalDepletionMm ||
  a.irrigation.length - b.irrigation.length;
const compareDrainage = (a: Candidate, b: Candidate) =>
  a.worstDrainageMm - b.worstDrainageMm || a.worstStressDays - b.worstStressDays ||
  a.volumeM3 - b.volumeM3 || a.worstFinalDepletionMm - b.worstFinalDepletionMm ||
  a.irrigation.length - b.irrigation.length;
type WeatherCase = { name: "nominal" | "dry" | "wet"; rainPercent: number; etScale: number; days: SimulationInput["days"] };

function walkSchedules(dates: { day: string; index: number }[], input: IrrigationSearchInput,
  affordable: (grossMm: number) => boolean, evaluate: (plan: Application[]) => void) {
  let truncated = false;
  let prunedByBudget = 0;
  let completed = 0;
  function visit(start: number, appointments: Application[], targetSize: number, totalMm: number) {
    if (truncated) return;
    if (appointments.length === targetSize) {
      if (completed === evaluationBudget) truncated = true;
      else {
        evaluate(appointments);
        completed++;
      }
      return;
    }
    for (let i = start; i <= dates.length - (targetSize - appointments.length) && !truncated; i++) {
      const current = dates[i]!;
      let next = i + 1;
      while (dates[next] && dates[next]!.index - current.index < input.minimumGapDays) next++;
      for (const grossMm of input.depthOptionsMm) {
        const sum = totalMm + toDepthUnits(grossMm);
        const minimumTotal = sum + (targetSize - appointments.length - 1) * toDepthUnits(input.depthOptionsMm[0]!);
        if (!affordable(minimumTotal / depthPrecision)) {
          prunedByBudget++;
          break;
        }
        visit(next, [...appointments, { date: current.day, grossMm }], targetSize, sum);
        if (truncated) break;
      }
    }
  }
  // Evaluate simple schedules first. The report discloses what was left untested.
  for (let applications = 0; applications <= Math.min(input.maxApplications, dates.length) && !truncated; applications++) {
    visit(0, [], applications, 0);
  }
  return { completed, truncated, prunedByBudget, limit: evaluationBudget };
}

export function searchPilotIrrigation(forecast: PilotForecast, raw: IrrigationSearchInput) {
  const input = canonicalIrrigationInput(raw);
  const nominal = forecastWeatherDays(forecast, input.horizon);
  const dates = nominal.map(row => row.date);
  if (input.allowedDays.some(day => !dates.includes(day)))
    throw new DomainError("SEARCH_DATES", "Sulamaya uygun günler seçilen tahmin aralığında olmalı.", 422);
  if (input.maxWorstStressDays > input.horizon)
    throw new DomainError("SEARCH_STRESS_LIMIT", "Stres günü sınırı karşılaştırma süresinden uzun olamaz.", 422);
  const base = forecast.balance.input;
  const area = forecast.balance.areaM2;
  const source = { ...base, soil: { ...base.soil, initialDepletionMm: forecast.initialMm } };
  const limits = {
    waterM3: Math.min(input.waterLimitM3, base.maxVolumeM3),
    costMinor: Math.min(input.costLimitMinor, base.maxCostMinor),
  };
  const weatherSettings = [
    { name: "nominal", rainPercent: 100, etScale: 1 },
    { name: "dry", rainPercent: input.lowRainPercent, etScale: 1.1 },
    { name: "wet", rainPercent: input.highRainPercent, etScale: .9 },
  ] as const;
  const cases: WeatherCase[] = weatherSettings.map(row => ({
    ...row, days: nominal.map(day => ({ ...day, effectiveRainMm: day.effectiveRainMm * row.rainPercent / 100 })),
  }));
  if (cases.some(row => row.days.some(day => day.effectiveRainMm > 350)))
    throw new DomainError("SEARCH_WEATHER_RANGE", "Yağış varsayımı su modelinin hesap aralığını aşıyor.", 422);

  function totals(plan: Application[]) {
    const volumeM3 = area / 1000 * plan.reduce((sum, entry) => sum + entry.grossMm, 0);
    const costMinor = Math.round(volumeM3 * base.waterCostMinorPerM3);
    return { irrigation: plan, volumeM3, costMinor };
  }
  function calculate(schedule: Schedule) {
    return cases.map(weather => {
      const water = runWaterBalance({ ...source, days: weather.days,
        scenarios: [{ name: "test schedule", irrigation: schedule.irrigation }] }, area, weather.etScale);
      const result = water.scenarios[0]!;
      return {
        name: weather.name, stressDays: result.stressDays, finalDepletionMm: result.finalDepletionMm,
        drainageMm: result.days.reduce((sum, row) => sum + row.drainageMm, 0),
        days: result.days.map((row, index) => describe(row, weather.days[index]!)),
      };
    });
  }
  function summarize(schedule: Schedule, outcomes: ReturnType<typeof calculate>) {
    return {
      ...schedule,
      worstStressDays: Math.max(...outcomes.map(row => row.stressDays)),
      worstFinalDepletionMm: Math.max(...outcomes.map(row => row.finalDepletionMm)),
      nominalStressDays: outcomes[0]!.stressDays,
      worstDrainageMm: Math.max(...outcomes.map(row => row.drainageMm)),
    };
  }
  const best: { robust?: Candidate; water?: Candidate; drainage?: Candidate } = {};
  const affordable = (grossMm: number) => {
    const volumeM3 = area / 1000 * grossMm;
    return volumeM3 <= limits.waterM3 && Math.round(volumeM3 * base.waterCostMinorPerM3) <= limits.costMinor;
  };
  const scheduleDates = dates.flatMap((day, index) => input.allowedDays.includes(day) ? [{ day, index }] : []);
  const scan = walkSchedules(scheduleDates, input, affordable, irrigation => {
    const schedule = totals(irrigation);
    const candidate = summarize(schedule, calculate(schedule));
    if (!best.robust || compareRobust(candidate, best.robust) < 0) best.robust = candidate;
    if (candidate.worstStressDays <= input.maxWorstStressDays) {
      if (!best.water || compareWater(candidate, best.water) < 0) best.water = candidate;
      if (!best.drainage || compareDrainage(candidate, best.drainage) < 0) best.drainage = candidate;
    }
  });
  const unique = new Map<string, { candidate: Candidate; objectives: string[] }>();
  for (const [objective, candidate] of Object.entries(best)) {
    const key = JSON.stringify(candidate.irrigation);
    const existing = unique.get(key);
    if (existing) existing.objectives.push(objective);
    else unique.set(key, { candidate, objectives: [objective] });
  }
  const baseline = totals(forecast.irrigation.filter(row => dates.includes(row.date)));
  const baselineWeather = calculate(baseline);
  return {
    method: irrigationSearchMethod, reportId: input.reportId, input, scan, limits,
    source: { balanceId: forecast.baseId, weatherId: forecast.future.id, weatherDigest: forecast.future.digest,
      issuedOn: forecast.issuedOn, initialMm: forecast.initialMm, areaM2: area },
    weather: weatherSettings,
    baseline: { ...summarize(baseline, baselineWeather), conditions: baselineWeather },
    plans: [...unique.values()].map(({ candidate, objectives }) => ({
      ...candidate, objectives, meetsStressLimit: candidate.worstStressDays <= input.maxWorstStressDays,
      conditions: calculate(candidate),
    })),
  };
}
