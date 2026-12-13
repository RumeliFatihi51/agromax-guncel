import { fingerprint } from "../../terra-brain/kernel";
import { reportVersion, forecastHorizons, type Design, type Enrollment, type Horizon } from "./contracts";
import { roundWater, siteGroups } from "./evidence";
import { evaluateRange } from "./interval-evaluation";
import type { ScoreEvidence } from "./scoring";

type Evidence = Extract<ScoreEvidence, { status: "matched" }>;
export type TrialPoint = {
  id: string;
  target: string;
  horizon: Horizon;
  site: Enrollment;
  evidence: Evidence;
  scoreDigest: string;
};
type Marked = TrialPoint & { group: string };
type Model = keyof Evidence["errors"];
const allModels = ["candidate", "physical", "persistence"] as const;
const mean = (values: number[]) => values.reduce((sum, item) => sum + item, 0) / values.length;
const keyed = <T, K>(rows: T[], key: (value: T) => K) => {
  const cells = new Map<K, T[]>();
  for (const row of rows) {
    const id = key(row);
    const cell = cells.get(id) ?? [];
    cell.push(row);
    cells.set(id, cell);
  }
  return cells;
};
function weight(rows: Marked[], value: (row: TrialPoint) => number) {
  const cells = keyed(rows, row => row.group + "/" + row.site.manifest.seasonYear);
  return roundWater(mean([...cells.values()].map(cell =>
    mean([...keyed(cell, row => row.site.field).values()].map(field => mean(field.map(value)))))));
}
function modelStats(rows: Marked[], model: Model) {
  return rows.length ? {
    maeMm: weight(rows, row => Math.abs(row.evidence.errors[model])),
    biasMm: weight(rows, row => row.evidence.errors[model]),
    rmseMm: roundWater(Math.sqrt(weight(rows, row => row.evidence.errors[model] ** 2))),
    maxAbsoluteErrorMm: roundWater(Math.max(...rows.map(row => Math.abs(row.evidence.errors[model])))),
  } : null;
}

function intervalEstimate(values: number[]) {
  if (values.length < 5) return null;
  const sorted = [...values].sort((a, b) => a - b);
  // Binomial order statistics for the median of independent paired group improvements.
  let cdf = 0;
  let mass = 2 ** -sorted.length;
  let trim = -1;
  for (let index = 0; index < Math.floor(sorted.length / 2); index++) {
    cdf += mass;
    if (cdf > 0.10) break;
    trim = index;
    mass *= (sorted.length - index) / (index + 1);
  }
  return trim < 0 ? null : {
    boundsMm: [roundWater(sorted[trim]!), roundWater(sorted[sorted.length - 1 - trim]!)],
    method: "paired_geographic_block_exact_median_at_least_80" as const,
    independentBlocks: sorted.length,
  };
}

function comparison(rows: Marked[]) {
  const models = Object.fromEntries(allModels.map(model => [model, modelStats(rows, model)])) as Record<Model, ReturnType<typeof modelStats>>;
  const groups = [...keyed(rows, row => row.group).values()];
  const improvements = (baseline: "physical" | "persistence") => groups.map(group =>
    (modelStats(group, baseline)?.maeMm ?? 0) - (modelStats(group, "candidate")?.maeMm ?? 0));
  const acceptance = {
    samples: rows.length,
    fields: new Set(rows.map(row => row.site.field)).size,
    seasons: new Set(rows.map(row => row.site.manifest.seasonYear)).size,
    independentBlocks: groups.length,
    blockSeasons: new Set(rows.map(row => row.group + "/" + row.site.manifest.seasonYear)).size,
    fieldSeasons: new Set(rows.map(row => row.site.field + "/" + row.site.manifest.seasonYear)).size,
  };
  return {
    ...acceptance,
    models,
    comparisonBands: { physical: intervalEstimate(improvements("physical")), persistence: intervalEstimate(improvements("persistence")) },
    etSensitivityCoverage: rows.length ? weight(rows, row => row.evidence.withinEtSensitivity ? 1 : 0) : null,
    weighting: "equal_geographic_block_season_then_field" as const,
  };
}

function subgroupReport(rows: Marked[], design: Design) {
  const subgroups = [
    { key: "initial_deficit_high", rows: rows.filter(row => row.evidence.initialFraction >= 0.5) },
    { key: "initial_deficit_low", rows: rows.filter(row => row.evidence.initialFraction < 0.5) },
    { key: "above_15_mm_rain", rows: rows.filter(row => row.evidence.heavyRain) },
    { key: "below_15_mm_rain", rows: rows.filter(row => !row.evidence.heavyRain) },
  ];
  return subgroups.map(({ key, rows: points }) => {
    const measured = comparison(points);
    const { models } = measured;
    const enough = measured.samples >= 10 && measured.independentBlocks >= 3;
    const increase = enough ? roundWater(models.candidate!.maeMm - Math.min(models.physical!.maeMm, models.persistence!.maeMm)) : null;
    return { key, ...measured, regressionMm: increase, status: !enough ? "limited" :
      increase! > design.acceptance.maxGroupRegressionMm ? "regression" : "within_limit" };
  });
}

export function buildTrialReport(design: Design, fit: string | null, sites: Enrollment[], input: TrialPoint[],
  op: { through: string; missing: number; excluded: Record<string, number>; audit: string; samplingReady: boolean }) {
  const groups = siteGroups(sites);
  const seen = new Set<string>();
  const points: Marked[] = [];
  const duplicates = [];
  for (const row of [...input].sort((a, b) => a.target.localeCompare(b.target) || a.id.localeCompare(b.id))) {
    const key = [row.site.field, row.site.manifest.seasonYear, row.horizon, row.target].join("/");
    if (seen.has(key)) { duplicates.push(row.id); continue; }
    seen.add(key);
    points.push({ ...row, group: groups.get(row.site.field) ?? row.site.field });
  }
  const reports = forecastHorizons.map(horizon => {
    const rows = points.filter(item => item.horizon === horizon);
    const totals = comparison(rows);
    const subgroups = subgroupReport(rows, design);
    const needs: string[] = [];
    if (!fit) needs.push("calibration_missing");
    if (!op.samplingReady) needs.push("scores_pending_refresh");
    if (totals.samples < 50) needs.push("minimum_50_matches");
    if (totals.seasons < 2) needs.push("minimum_two_forward_seasons");
    if (totals.fieldSeasons < 10 || totals.independentBlocks < 5) needs.push("minimum_independent_parcel_seasons");
    if (totals.models.candidate) {
      const { candidate, physical, persistence } = totals.models;
      if (candidate.maeMm > design.acceptance.maximumMaeMm) needs.push("mae_limit_exceeded");
      if (Math.abs(candidate.biasMm) > design.acceptance.maximumAbsoluteBiasMm) needs.push("bias_limit_exceeded");
      if (candidate.maeMm >= Math.min(physical!.maeMm, persistence!.maeMm) * (1 - design.acceptance.minimumImprovementFraction))
        needs.push("references_not_improved");
      if ([totals.comparisonBands.physical, totals.comparisonBands.persistence].some(band => !band || band.boundsMm[0]! <= 0))
        needs.push("improvement_not_stable_across_blocks");
      if (subgroups.some(group => group.status === "regression")) needs.push("subgroup_regression");
    }
    const intervalAudit = evaluateRange(rows.map(row => ({ id: row.id, horizon, group: row.group, season: row.site.manifest.seasonYear,
      errorMm: row.evidence.errors.candidate, predictedMm: row.evidence.predictedMm, observedMm: row.evidence.observedMm,
      capacityMm: row.evidence.capacityMm })), horizon, fingerprint(design));
    return { horizon, ...totals, subgroups, intervalAudit, reasons: needs, status: needs.length ? "not_ready" : "qualified_for_review" };
  });
  const value = {
    method: reportVersion, protocolDigest: fingerprint(design), fitDigest: fit, scope: design.scope,
    acceptance: design.acceptance, through: op.through, reports,
    matches: points.map(p => ({ id: p.id, score: p.scoreDigest, site: p.site.id, horizon: p.horizon, group: p.group, date: p.target })),
    duplicateIds: duplicates, excluded: op.excluded, missing: op.missing, reviewEvidence: op.audit,
    status: reports.every(row => row.status === "qualified_for_review") ? "qualified_for_review" : "needs_review_or_evidence",
    limits: ["zero_irrigation_only", "weather_forecast_as_issued", "fixed_measured_root_depth", "no_yield_or_operational_release"],
  } as const;
  return { ...value, digest: fingerprint(value) };
}

export type TrialReport = ReturnType<typeof buildTrialReport>;
