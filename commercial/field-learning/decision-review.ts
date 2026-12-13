import { balanceInput, runWaterBalance } from "../simulation/water-balance";
import { computeBalance, fingerprint, weather, type BalanceManifest, type BalanceResult } from "../terra-brain/kernel";
import { checkSourceAgreement } from "./source-agreement";
import { addDays, calculatePilot, type PilotInput } from "./water-pilot";
import { dayNumber, localDay } from "./engine";

export const decisionMethod = "agromax-water-decision-v1";
export type PlanOption = { id: string; date: string | null; depthMm: number; volumeM3: number; costMinor: number;
  stressDays: number; finalDepletionMm: number; feasible: boolean };

const close = (a: unknown, b: number) => typeof a === "number" && Number.isFinite(a) && Math.abs(a - b) <= 1e-6;

export function checksWaterOutput(manifest: BalanceManifest, output: BalanceResult) {
  const { input, areaM2 } = manifest;
  if (!balanceInput.safeParse(input).success || !Number.isFinite(areaM2) || areaM2 <= 0) return false;
  const capacity = 1000 * input.soil.rootDepthM * (input.soil.fieldCapacity - input.soil.wiltingPoint);
  const raw = capacity * input.soil.depletionFraction;
  if (output?.methodVersion !== manifest.methodVersion || output?.currency !== "TRY" ||
      !close(output?.capacityMm, capacity) || !close(output?.readilyAvailableMm, raw) ||
      output?.scenarios?.length !== input.scenarios.length) return false;
  return input.scenarios.every((plan, index) => {
    const result = output.scenarios[index];
    if (!result || result.name !== plan.name || result.days?.length !== input.days.length) return false;
    const irrigation = new Map(plan.irrigation.map(row => [row.date, row.grossMm]));
    let stored = capacity - input.soil.initialDepletionMm;
    let stress = 0;
    let volume = 0;
    for (const [i, day] of input.days.entries()) {
      const calculated = result.days[i];
      const applied = irrigation.get(day.date) ?? 0;
      const infiltrated = applied * input.systemEfficiency;
      const supply = stored + infiltrated + day.effectiveRainMm;
      const drainage = Math.max(0, supply - capacity);
      const available = Math.min(supply, capacity);
      const demand = day.et0Mm * day.cropCoefficient;
      const factor = Math.min(1, available / (capacity - raw));
      const et = Math.min(available, demand * factor);
      stored = available - et;
      volume += applied;
      if (et + 1e-9 < demand) stress++;
      if (!calculated || calculated.date !== day.date || !close(calculated.depletionMm, capacity - stored) ||
          !close(calculated.grossIrrigationMm, applied) || !close(calculated.netIrrigationMm, infiltrated) ||
          !close(calculated.drainageMm, drainage) || !close(calculated.actualEtMm, et) ||
          !close(calculated.potentialEtMm, demand) || !close(calculated.stressFactor, factor)) return false;
    }
    volume *= areaM2 / 1000;
    const cost = Math.round(volume * input.waterCostMinorPerM3);
    return close(result.volumeM3, volume) && result.costMinor === cost && result.stressDays === stress &&
      result.feasible === (volume <= input.maxVolumeM3 && cost <= input.maxCostMinor) &&
      close(result.finalDepletionMm, capacity - stored);
  });
}

export function reviewDecision(input: PilotInput) {
  const trace: { run: string; state: "verified" | "recomputed" | "withheld"; reason?: string; received?: string }[] = [];
  const balances = input.balances.flatMap(run => {
    if (run.output?.verification?.decision !== "accepted") {
      trace.push({ run: run.id, state: "withheld", reason: "SOURCE_RUN_UNAPPROVED" });
      return [];
    }
    if (run.manifest && checksWaterOutput(run.manifest, run.output.result)) {
      trace.push({ run: run.id, state: "verified" });
      return [run];
    }
    const received = fingerprint(run.output);
    try {
      const output = computeBalance(run.manifest);
      if (!checksWaterOutput(run.manifest, output.result)) throw new Error("Recomputed result failed verification");
      trace.push({ run: run.id, state: "recomputed", reason: "OUTPUT_MISMATCH", received });
      return [{ ...run, output }];
    } catch {
      trace.push({ run: run.id, state: "withheld", reason: "INVALID_FROZEN_INPUT", received });
      return [];
    }
  });
  const verifiedInput = { ...input, balances };
  const result = calculatePilot(verifiedInput);
  const run = balances.find(row => row.id === result.sourceRunId);
  const day = localDay(input.cutoff)!;
  const dates = run?.manifest.input.days.map(row => row.date) ?? [];
  const agreement = checkSourceAgreement({ sources: input.sources, dates, cutoff: input.cutoff, day, truncated: input.sources.length >= 250 });
  const representative = agreement.issues.find(issue => issue.state === "review" && run?.manifest.sources.some(source =>
    source.id === issue.low.source.id || source.id === issue.high.source.id));
  const status = representative ? "needs_review" : result.recommendation.code === "collect" ? "needs_data"
    : result.water || result.recommendation.code === "vegetation" || result.recommendation.code === "field" ? "reviewed" : "needs_data";
  const code = representative ? "confirm_source" : result.recommendation.code;
  const recommendation = representative ? { ...result.recommendation, title: "Çelişen saha kayıtlarını doğrula",
    reason: `${representative.day} tarihli ${representative.kind === "irrigation" ? "sulama" : "meteoroloji"} kayıtları aynı karşılaştırmada uyuşmuyor.`,
    sourceIds: [representative.low.source.id, representative.high.source.id] } : result.recommendation;
  const ndvi = input.vegetation?.indices.NDVI.latest;
  const water = result.water;
  const crossSignal = input.vegetation?.rating === "inspect" && ndvi && water?.observedMm != null &&
    water.measurementId && Math.abs(dayNumber(ndvi.day) - dayNumber(water.day)) <= 3
    ? { code: water.observedMm < water.thresholdMm ? "cover_decline_root_below_threshold" : "cover_decline_root_at_threshold",
      coverDate: ndvi.day, rootDate: water.day, rootDepthCm: water.rootDepthCm, rootDepletionMm: water.observedMm,
      rootThresholdMm: water.thresholdMm, sources: [ndvi.id, water.measurementId] } : null;
  const measurement = representative ? { kind: representative.kind, date: representative.day, depthCm: null, region: null }
    : code === "soil" || code === "collect" && result.water && result.water.observedMm === null
      ? { kind: "root_profile", date: day, depthCm: result.water!.rootDepthCm, region: null }
      : code === "vegetation" || code === "field" ? { kind: "scouting", date: day, depthCm: null, region: recommendation.location } : null;
  return { result, verifiedInput, review: { method: decisionMethod, status, code, recommendation, measurement, trace, crossSignal,
    agreement: { status: agreement.status, totals: agreement.totals, reference: agreement.digest, conflict: representative ?? null },
    future: result.forecast ? { id: result.forecast.future.id, digest: result.forecast.future.digest, date: result.forecast.issuedOn } : null } };
}

export type DecisionReview = ReturnType<typeof reviewDecision>["review"];
export type PilotDecisionResult = ReturnType<typeof calculatePilot>;

export function evaluateForwardPlans(result: PilotDecisionResult, grossMm: number, rainPercent = 100) {
  const forecast = result.forecast;
  if (!forecast) return null;
  const days = Array.from({ length: 7 }, (_, index) => addDays(forecast.issuedOn, index + 1));
  const byDay = new Map(forecast.future.rows.flatMap(raw => {
    const row = weather.safeParse(raw);
    return row.success ? [[row.data.date, row.data] as const] : [];
  }));
  if (days.some(day => !byDay.has(day))) return null;
  const input = forecast.balance.input;
  const schedule = new Map(forecast.irrigation.map(row => [row.date, row.grossMm]));
  const times = grossMm === 0 ? [null] : [null, days[0]!, days[2]!, days[4]!];
  const cases = times.flatMap((date, index) => {
    const applied = date ? (schedule.get(date) ?? 0) + grossMm : 0;
    if (applied > 350) return [];
    const changed = new Map(schedule);
    if (date) changed.set(date, applied);
    return [{ name: String(index), irrigation: [...changed].filter(([day]) => byDay.has(day) && days.includes(day))
      .map(([date, grossMm]) => ({ date, grossMm })) }];
  });
  const data = { ...input, soil: { ...input.soil, initialDepletionMm: forecast.initialMm },
    days: days.map(date => {
      const row = byDay.get(date)!;
      return { date, et0Mm: Number(row.et0_mm), effectiveRainMm: Number(row.effective_rain_mm) * rainPercent / 100,
        cropCoefficient: Number(row.crop_coefficient), meanTempC: Number(row.temperature_c) };
    }), scenarios: cases.length >= 2 ? cases : [...cases, { ...cases[0]!, name: "validate" }] };
  if (!balanceInput.safeParse(data).success) return null;
  const calculated = runWaterBalance(data, forecast.balance.areaM2);
  if (!checksWaterOutput({ ...forecast.balance, input: data }, calculated)) return null;
  const scenarios = calculated.scenarios;
  const options: PlanOption[] = scenarios.slice(0, cases.length).map(plan => {
    const date = times[Number(plan.name)] ?? null;
    return { id: plan.name, date, depthMm: date ? grossMm : 0, volumeM3: plan.volumeM3, costMinor: plan.costMinor,
      stressDays: plan.stressDays, finalDepletionMm: plan.finalDepletionMm, feasible: plan.feasible };
  });
  return { from: days[0]!, through: days[6]!, options, rainPercent };
}

export function allocateWater<T extends { field: string; options: PlanOption[] }>(fields: T[], volumeM3: number, costMinor: number, limit = 50_000) {
  const items = [...fields].sort((a, b) => a.field.localeCompare(b.field));
  let visited = 0;
  let truncated = false;
  type Allocation = { volumeM3: number; costMinor: number; stressDays: number; plans: { field: string; option: PlanOption }[] };
  let best: Allocation | null = null;
  function visit(index: number, current: Allocation) {
    if (visited >= limit) { truncated = true; return; }
    visited++;
    if (current.volumeM3 > volumeM3 + 1e-9 || current.costMinor > costMinor || best && current.stressDays > best.stressDays) return;
    const field = items[index];
    if (!field) {
      if (!best || current.stressDays < best.stressDays || current.stressDays === best.stressDays &&
          (current.volumeM3 < best.volumeM3 || current.volumeM3 === best.volumeM3 && current.costMinor < best.costMinor))
        best = current;
      return;
    }
    for (const option of field.options.filter(row => row.feasible).sort((a, b) =>
      a.stressDays - b.stressDays || a.volumeM3 - b.volumeM3 || a.costMinor - b.costMinor || a.id.localeCompare(b.id))) {
      visit(index + 1, { volumeM3: current.volumeM3 + option.volumeM3, costMinor: current.costMinor + option.costMinor,
        stressDays: current.stressDays + option.stressDays, plans: [...current.plans, { field: field.field, option }] });
      if (truncated) break;
    }
  }
  if (fields.length) visit(0, { volumeM3: 0, costMinor: 0, stressDays: 0, plans: [] });
  return { best: best as Allocation | null, visited, truncated };
}
