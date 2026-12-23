import { evaluateCropStage, daySpan, type CropStageFactors } from "../../../shared/crop-curve";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import { stageAt, type CropConfiguration } from "../crop-intelligence/catalog";
import { authoritativeReceipts, nextWeather, observedSpan, qualifiedRoot, rootSignature, roundWater, uniqueLinks, waterCapacity } from "../crop-intelligence/evidence";
import { physicsDays, type PhysicsInput } from "../crop-intelligence/physics";
import type { BoundaryVersion, Receipt, Season } from "./contracts";
import { latestSettings, soilAt } from "./coverage";

export const hybridVersion = "zone-hybrid-fao56-v1";
export type HybridContext = {
  method: typeof hybridVersion;
  satellite: readonly { id: string; digest: string; day: string; coverage: number; state: string; resolutionM: [number, number] }[];
  harvest: readonly { run: string; id: string; digest: string; date: string; saleableKg: number }[];
};
type Input = {
  asOf: string; cutoff: string; season: Season; receipts: Receipt[];
  boundary: Pick<BoundaryVersion, "id" | "fieldRevision">; hybrid: HybridContext;
};
type Roots = Extract<ReturnType<typeof qualifiedRoot>, { status: "matched" }>["reading"] & { protocol: string };
type Pair = {
  from: string; through: string; observedMm: number; input: PhysicsInput;
  sources: ReturnType<typeof uniqueLinks>;
};
const anchors = ["initial", "mid", "final"] as const;
const grid = [0.85, 0.90, 0.95, 1, 1.05, 1.10, 1.15];
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
function score(rows: Pair[], evaluate: (pair: Pair) => number) {
  if (!rows.length) return null;
  const errors = rows.map(pair => evaluate(pair) - pair.observedMm);
  return { maeMm: roundWater(mean(errors.map(Math.abs))), biasMm: roundWater(mean(errors)), count: rows.length };
}
function predict(input: PhysicsInput, config: CropConfiguration, factors: CropStageFactors) {
  const result = physicsDays({ ...input, weather: input.weather.map(day => ({
    ...day, cropCoefficient: evaluateCropStage(config.calendar, factors, day.date)!.coefficient,
  })) });
  return result.finalMm;
}

function collectSurveys(records: Receipt[], since: string, through: string) {
  const surveys = records.flatMap(row => row.input.survey && row.input.moisture &&
    row.evidence?.dataKind === "measured" && row.input.moisture.date >= since &&
    row.input.moisture.date <= through && !row.evidence.inheritedFrom ? [row] : []);
  const byDay = new Map<string, Receipt[]>();
  for (const row of surveys) {
    const date = row.input.moisture!.date;
    const items = byDay.get(date) ?? [];
    items.push(row);
    byDay.set(date, items);
  }
  const usable = new Map<string, Roots>();
  for (const [date, rows] of [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-100)) {
    if (rows.length !== 1) continue;
    const root = qualifiedRoot(records, rows[0]!.input.survey!.protocol, date);
    if (root.status === "matched") usable.set(date, { ...root.reading, protocol: rows[0]!.input.survey!.protocol });
  }
  return { usable, ambiguous: [...byDay.values()].filter(rows => rows.length > 1).length };
}

function collectPairs(records: Receipt[], config: CropConfiguration, roots: Roots[]) {
  const settings = latestSettings(records);
  if (!settings) return [];
  const pairs: Pair[] = [];
  let lastUsed = "";
  for (let index = 1; index < roots.length; index++) {
    const start = roots[index - 1]!, end = roots[index]!;
    if (start.date <= lastUsed || end.date > addDays(start.date, 7) ||
      start.samplingDigest !== end.samplingDigest || start.soilSignature !== end.soilSignature ||
      start.protocol !== end.protocol || start.source.method !== end.source.method) continue;
    const soil = soilAt(records, start.date);
    if (soil.state !== "present") continue;
    const capacity = waterCapacity(soil.value);
    if (start.spreadMm > capacity * .25 || end.spreadMm > capacity * .25) continue;
    const observed = observedSpan(records, config, addDays(start.date, 1), end.date);
    if (!observed || observed.weather.some(row => {
      const current = soilAt(records, row.date);
      return current.state !== "present" || rootSignature(current.value) !== start.soilSignature;
    })) continue;
    const input: PhysicsInput = { soil: soil.value, settings: settings.input, initialFraction: start.mm / capacity,
      weather: observed.weather, applications: observed.applications };
    if (input.initialFraction < 0 || input.initialFraction > 1.00000001) continue;
    input.initialFraction = Math.min(1, input.initialFraction);
    pairs.push({ from: start.date, through: end.date, observedMm: end.mm, input,
      sources: uniqueLinks([start.source, end.source, start.soilSource, end.soilSource, settings,
        ...observed.weatherEvidence, ...observed.irrigationEvidence]) });
    lastUsed = end.date;
  }
  return pairs;
}

function calibrateCurve(pairs: Pair[], config: CropConfiguration) {
  const split = Math.floor(pairs.length * .7);
  const training = pairs.slice(0, split), holdout = pairs.slice(split);
  const base = { train: training.length, validation: holdout.length, validationFrom: holdout[0]?.from ?? null };
  const relevant = (rows: Pair[], anchor: keyof CropStageFactors) => rows.filter(pair => pair.input.weather.some(day => {
    const weight = evaluateCropStage(config.calendar, { initial: 0, mid: 0, final: 0, [anchor]: 1 }, day.date);
    return (weight?.coefficient ?? 0) >= .5 && day.et0Mm > 0;
  }));
  const support = anchors.map(anchor => ({ anchor, train: relevant(training, anchor).length, validation: relevant(holdout, anchor).length }));
  const baseline = score(holdout, pair => predict(pair.input, config, config.kc));
  const persistence = score(holdout, pair => pair.input.initialFraction * waterCapacity(pair.input.soil));
  const eligible = support.filter(row => row.train >= 4 && row.validation >= 2).map(row => row.anchor);
  let factors = { ...config.kc };
  if (training.length < 6 || holdout.length < 3 || !eligible.length) return {
    state: "needs_data", ...base, support, baseline, persistence, candidate: null, curve: null, sources: uniqueLinks(pairs.flatMap(pair => pair.sources)),
  } as const;
  for (let pass = 0; pass < 2; pass++) {
    for (const anchor of eligible) {
      const trials = grid.map(multiplier => {
        const candidate = { ...factors, [anchor]: roundWater(config.kc[anchor] * multiplier) };
        const mae = score(training, pair => predict(pair.input, config, candidate))!.maeMm;
        return { candidate, mae, distance: Math.abs(multiplier - 1) };
      });
      trials.sort((a, b) => a.mae - b.mae || a.distance - b.distance);
      factors = trials[0]!.candidate;
    }
  }
  const candidate = score(holdout, pair => predict(pair.input, config, factors))!;
  const improves = candidate.maeMm + .05 <= .95 * Math.min(baseline!.maeMm, persistence!.maeMm) &&
    Math.abs(candidate.biasMm) <= Math.abs(baseline!.biasMm) + .05 &&
    eligible.every(anchor => {
      const subset = relevant(holdout, anchor);
      return score(subset, pair => predict(pair.input, config, factors))!.maeMm <=
        score(subset, pair => predict(pair.input, config, config.kc))!.maeMm + .05;
    });
  return { state: improves ? "shadow_ready" : "no_gain", ...base, support, baseline, persistence, candidate,
    curve: improves ? factors : null, sources: uniqueLinks(pairs.flatMap(pair => pair.sources)) } as const;
}

function calibrateSoil(records: Receipt[], through: string, since: string) {
  const cohorts = new Map<string, Receipt[]>();
  for (const row of records) {
    const soil = row.input.soil;
    if (row.kind !== "soil" || !soil || soil.date < since || soil.date > through ||
      row.evidence?.dataKind !== "measured" || row.evidence.inheritedFrom) continue;
    const key = fingerprint([soil.point, row.evidence.method]);
    const group = cohorts.get(key) ?? [];
    group.push(row);
    cohorts.set(key, group);
  }
  const canonical = [...cohorts.values()].map(group => {
    const dates = new Map<string, Receipt[]>();
    for (const row of group) {
      const day = row.input.soil!.date;
      dates.set(day, [...dates.get(day) ?? [], row]);
    }
    return [...dates.values()].filter(rows => rows.length === 1).map(rows => rows[0]!)
      .sort((a, b) => a.input.soil!.date.localeCompare(b.input.soil!.date));
  });
  const ordered = canonical.sort((a, b) => b.length - a.length);
  const cohort = ordered[0] ?? [];
  const sources = uniqueLinks(cohort);
  if (cohort.length < 5 || ordered[1]?.length === cohort.length) return {
    state: "needs_data", samples: cohort.length, capacity: null, root: null, estimatedAvailableMm: null, sources,
  } as const;
  const soils = cohort.map(row => row.input.soil!);
  const split = Math.floor(soils.length * .7);
  const train = soils.slice(0, split), validation = soils.slice(split);
  const start = train[0]!, last = soils.at(-1)!;
  const vol = (soil: typeof start) => (soil.fieldCapacity - soil.wiltingPoint) * 1000;
  const typical = median(train.map(vol));
  const capMae = mean(validation.map(row => Math.abs(typical - vol(row))));
  const capReferenceMae = mean(validation.map(row => Math.abs(vol(start) - vol(row))));
  const capacity = typical > 0 && capMae <= typical * .10 && capMae <= capReferenceMae + 1e-6 ? {
    mmPerM: roundWater(typical), maeMmPerM: roundWater(capMae), baselineMaeMmPerM: roundWater(capReferenceMae),
  } : null;
  const slopes = train.flatMap((row, index) => train.slice(index + 1).map(later =>
    (later.rootDepthCm - row.rootDepthCm) / daySpan(row.date, later.date)));
  const slope = median(slopes);
  const depth = (row: typeof start) => daySpan(start.date, row.date);
  const intercept = median(train.map(row => row.rootDepthCm - slope * depth(row)));
  const mae = mean(validation.map(row => Math.abs(intercept + slope * depth(row) - row.rootDepthCm)));
  const referenceMae = mean(validation.map(row => Math.abs(train.at(-1)!.rootDepthCm - row.rootDepthCm)));
  const near = daySpan(last.date, through) <= 7;
  const depthCm = clamp(intercept + slope * daySpan(start.date, through), 10, 300);
  const root = slope >= 0 && slope <= 3 && daySpan(start.date, train.at(-1)!.date) >= 7 &&
    mae <= 10 && mae + .25 <= referenceMae ? {
    growthCmPerDay: roundWater(slope), lastObservedCm: last.rootDepthCm, lastObservedOn: last.date,
    depthCm: near ? roundWater(depthCm) : null, maeCm: roundWater(mae), baselineMaeCm: roundWater(referenceMae),
  } : null;
  return { state: capacity && root ? "shadow_ready" : capacity || root ? "partial" : "no_gain", samples: soils.length,
    capacity, root, estimatedAvailableMm: capacity && root?.depthCm ? roundWater(capacity.mmPerM * root.depthCm / 100) : null, sources } as const;
}

export function assessHybrid(input: Input) {
  const config = input.season.cropConfiguration!;
  const preceding = addDays(input.asOf, -1);
  const through = preceding < config.calendar.end ? preceding : config.calendar.end;
  const records = authoritativeReceipts(input.receipts, input.cutoff);
  const surveys = collectSurveys(records, config.calendar.sowing, through);
  const pairs = collectPairs(records, config, [...surveys.usable.values()]);
  const kc = calibrateCurve(pairs, config);
  const soil = calibrateSoil(records, through, config.calendar.sowing);
  const anchor = surveys.usable.get(preceding);
  const measuredSoil = soilAt(records, preceding);
  const settings = latestSettings(records);
  const outlook = [1, 3, 7].map(days => {
    const through = addDays(input.asOf, days - 1);
    if (!kc.curve || !anchor || !settings || measuredSoil.state !== "present" ||
      anchor.spreadMm > .25 * waterCapacity(measuredSoil.value))
      return { days, through, state: kc.curve ? "fresh_profile_required" : "calibration_required" } as const;
    const weather = nextWeather(records, config, input.asOf, days);
    if (weather.status !== "ready") return { days, through, state: weather.status } as const;
    // Validation compared the same measured support. A growing-root budget would need subsoil moisture.
    const inputs = { weather: weather.rows, applications: [], soil: measuredSoil.value,
      settings: settings.input, initialFraction: Math.min(1, anchor.mm / waterCapacity(measuredSoil.value)) };
    return { days, through, state: "research_only", physicalMm: predict(inputs, config, config.kc),
      candidateMm: predict(inputs, config, kc.curve), capacityMm: roundWater(waterCapacity(measuredSoil.value)),
      sources: uniqueLinks([...weather.sources, anchor.source, anchor.soilSource, settings]) } as const;
  });
  const receipt = { method: hybridVersion, boundary: input.boundary.id, geometry: input.boundary.fieldRevision,
    season: input.season.id, day: input.asOf, kc, soil, outlook, surveys: { available: surveys.usable.size, ambiguous: surveys.ambiguous },
    reference: config.kc, context: input.hybrid, use: "research_shadow", validation: "same_zone_chronological",
    stageToday: stageAt(config, input.asOf)?.key ?? null } as const;
  return { ...receipt, digest: fingerprint(receipt) };
}
