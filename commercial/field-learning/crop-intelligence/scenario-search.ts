import { fingerprint } from "../../terra-brain/kernel";
import type { Irrigation } from "../zone-twin/contracts";
import type { z } from "zod";
import { scenarioInput } from "./contracts";
import { roundWater } from "./evidence";
import { physicsDays, type PhysicsInput } from "./physics";

export const searchPolicy = "crop-bounded-irrigation-comparison-v1";
export type ScenarioInput = z.infer<typeof scenarioInput>;
type Limits = NonNullable<ScenarioInput["search"]>;
type Rates = NonNullable<ScenarioInput["rates"]>;
const maximumSchedules = 500;

export function pricePlan(applications: Irrigation[], areaM2: number, rates: Rates | null) {
  const grossM3 = roundWater(applications.reduce((total, row) => total + row.grossMm, 0) * areaM2 / 1000);
  const visits = applications.filter(row => row.grossMm > 0).length;
  return {
    grossM3, visits,
    amountMinor: rates ? Math.round(grossM3 * rates.waterMinorPerM3) + visits * rates.setupMinor : null,
  };
}

function enumerate(days: string[], doses: number[], maxVisits: number) {
  const rows: Irrigation[][] = [[]];
  for (let index = 0; index < days.length; index++) for (const grossMm of doses) {
    const current = { date: days[index]!, grossMm };
    rows.push([current]);
    if (maxVisits === 2) for (const following of days.slice(index + 1)) {
      for (const dose of doses) rows.push([current, { date: following, grossMm: dose }]);
    }
  }
  return rows;
}

export function waterContour(input: PhysicsInput) {
  const cases = [0.9, 1, 1.1].map(factor => {
    const result = physicsDays(input, factor);
    return { et0Multiplier: factor, stressDays: result.daily.filter(row => row.stressed).length,
      maximumDeficitMm: Math.max(result.initialMm, ...result.daily.map(row => row.depletionMm)),
      finalMm: result.finalMm, drainageMm: roundWater(result.daily.reduce((sum, row) => sum + row.runoffDrainageMm, 0)) };
  });
  return {
    cases,
    stressDays: Math.max(...cases.map(row => row.stressDays)),
    finalMm: cases[1]!.finalMm,
    worstFinalMm: Math.max(...cases.map(row => row.finalMm)),
    drainageMm: Math.max(...cases.map(row => row.drainageMm)),
  };
}

type Candidate = ReturnType<typeof pricePlan> & ReturnType<typeof waterContour> & {
  id: string; schedule: Irrigation[];
};
const compare = (a: Candidate, b: Candidate) =>
  a.stressDays - b.stressDays || a.worstFinalMm - b.worstFinalMm ||
  a.drainageMm - b.drainageMm || a.grossM3 - b.grossM3 ||
  (a.amountMinor ?? 0) - (b.amountMinor ?? 0) || a.visits - b.visits || a.id.localeCompare(b.id);
function dominates(a: Candidate, b: Candidate) {
  const av = [a.stressDays, a.worstFinalMm, a.grossM3, a.drainageMm, a.amountMinor ?? 0];
  const bv = [b.stressDays, b.worstFinalMm, b.grossM3, b.drainageMm, b.amountMinor ?? 0];
  return av.every((value, index) => value <= bv[index]!) && av.some((value, index) => value < bv[index]!);
}

export function searchCropPlans(input: PhysicsInput, areaM2: number, rates: Rates | null, limits: Limits) {
  const dates = new Set(input.weather.map(row => row.date));
  const eligible = [...new Set(limits.allowedDays)].filter(date => dates.has(date)).sort();
  const depths = [...new Set(limits.depthsMm)].sort((a, b) => a - b);
  const unavailable = limits.allowedDays.filter(date => !dates.has(date));
  const base = {
    method: searchPolicy, weatherSensitivity: "ET0_plus_minus_10" as const,
    ranking: ["stress_days", "worst_final_depletion", "drainage", "water", "direct_expense", "visits"],
    limits, excludedDates: unavailable,
  };
  if (unavailable.length || (limits.maxCostMinor !== null && !rates)) return {
    ...base, status: "invalid_limits" as const,
    reason: unavailable.length ? "allowed_day_has_no_forecast" : "rates_missing_for_budget",
    evaluated: 0, feasible: 0, rejected: { water: 0, cost: 0 }, partial: false,
    recommended: null, tradeoffs: [],
  };
  const candidates: Candidate[] = [];
  const all = enumerate(eligible, depths, limits.maxVisits);
  const examined = all.slice(0, maximumSchedules);
  const rejected = { water: 0, cost: 0 };
  for (const schedule of examined) {
    const price = pricePlan(schedule, areaM2, rates);
    if (price.grossM3 > limits.maxGrossM3) { rejected.water++; continue; }
    if (limits.maxCostMinor !== null && price.amountMinor! > limits.maxCostMinor) { rejected.cost++; continue; }
    const water = waterContour({ ...input, applications: schedule });
    candidates.push({ id: fingerprint(schedule), schedule, ...price, ...water });
  }
  const sorted = candidates.sort(compare);
  const frontier = sorted.filter(candidate => !sorted.some(other => dominates(other, candidate)));
  return { ...base, status: "evaluated" as const, evaluated: examined.length, feasible: candidates.length, rejected,
    partial: examined.length < all.length,
    recommended: frontier[0] ?? null, tradeoffs: frontier.slice(0, 12), frontierSize: frontier.length };
}
