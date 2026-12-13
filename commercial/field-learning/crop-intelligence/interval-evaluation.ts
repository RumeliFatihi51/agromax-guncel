import { fingerprint } from "../../terra-brain/kernel";
import { roundWater } from "./evidence";
import type { Horizon } from "./contracts";

export const rangeMethod = "crop-block-season-absolute-residual-v1";
export type RangeCase = {
  id: string;
  horizon: Horizon;
  group: string;
  season: number;
  errorMm: number;
  predictedMm: number;
  observedMm: number;
  capacityMm: number;
};
const confidence = 0.8;
const minCalibrationBlocks = 8;
const minEvaluationBlocks = 8;
const minEvaluationSamples = 30;

function byBlockSeason(rows: RangeCase[]) {
  const output = new Map<string, RangeCase[]>();
  for (const row of rows) {
    const key = row.group + "/" + row.season;
    const matched = output.get(key) ?? [];
    matched.push(row);
    output.set(key, matched);
  }
  return [...output.values()];
}
const average = (list: number[]) => list.reduce((sum, value) => sum + value, 0) / list.length;
const inPhysicalBounds = (value: number, capacity: number) => Math.min(capacity, Math.max(0, value));

/** Evaluate how an uncertainty band would transfer to new blocks and seasons.
 * The widest residual of each calibration block keeps correlated observations together.
 */
export function evaluateRange(input: RangeCase[], horizon: Horizon, study: string) {
  const rows = input.filter(row => row.horizon === horizon &&
    [row.errorMm, row.predictedMm, row.observedMm, row.capacityMm].every(Number.isFinite) &&
    row.capacityMm > 0 && row.predictedMm >= 0 && row.predictedMm <= row.capacityMm &&
    row.observedMm >= 0 && row.observedMm <= row.capacityMm);
  const seasons = [...new Set(rows.map(row => row.season))].sort((a, b) => a - b);
  const earliest = seasons[0] ?? null;
  const early = rows.filter(row => row.season === earliest);
  const forward = rows.filter(row => row.season !== earliest);
  const shared = new Set(forward.map(row => row.group));
  const earliestGroups = new Set(early.map(row => row.group));
  const calibration = early.filter(row => !shared.has(row.group) ||
    Number.parseInt(fingerprint([rangeMethod, study, row.group]).slice(0, 2), 16) < 128);
  const usedGroups = new Set(calibration.map(row => row.group));
  const evaluation = forward.filter(row => !usedGroups.has(row.group));
  const calibrationBlocks = byBlockSeason(calibration);
  const evaluationBlocks = byBlockSeason(evaluation);
  const counts = {
    calibrationBlocks: calibrationBlocks.length, calibrationSamples: calibration.length,
    evaluationBlocks: new Set(evaluation.map(row => row.group)).size,
    evaluationBlockSeasons: evaluationBlocks.length, evaluationSamples: evaluation.length,
    excludedSharedBlockRecords: forward.filter(row => earliestGroups.has(row.group) && usedGroups.has(row.group)).length,
  };
  const basis = {
    method: rangeMethod,
    horizon,
    targetCoverage: confidence,
    partition: {
      calibrationSeason: earliest,
      laterSeasons: [...new Set(evaluation.map(row => row.season))].sort((a, b) => a - b),
      calibrationEvidenceDigest: fingerprint(calibration.map(row => row.id).sort()),
      independentEvidenceDigest: fingerprint(evaluation.map(row => row.id).sort()),
    },
    counts,
    scope: "retrospective_interval_audit" as const,
    livePublication: false,
  };
  const problems = [];
  if (calibrationBlocks.length < minCalibrationBlocks) problems.push("interval_calibration_blocks");
  if (counts.evaluationBlocks < minEvaluationBlocks || counts.evaluationSamples < minEvaluationSamples)
    problems.push("interval_forward_blocks");
  if (problems.length) return { ...basis, state: "awaiting_independent_evidence", problems, radiusMm: null,
    coverage: null, fullBlockCoverage: null, averageWidthMm: null, lowestSeasonCoverage: null } as const;
  const residuals = calibrationBlocks.map(block => Math.max(...block.map(row => Math.abs(row.errorMm)))).sort((a, b) => a - b);
  const k = Math.ceil((residuals.length + 1) * confidence);
  const radiusMm = residuals[k - 1];
  if (radiusMm === undefined) throw new Error("Insufficient grouped calibration observations.");
  function band(row: RangeCase) {
    const lo = inPhysicalBounds(row.predictedMm - radiusMm!, row.capacityMm);
    const hi = inPhysicalBounds(row.predictedMm + radiusMm!, row.capacityMm);
    return { width: hi - lo, covers: row.observedMm >= lo - 1e-6 && row.observedMm <= hi + 1e-6 };
  }
  const results = evaluationBlocks.map(block => {
    const scored = block.map(band);
    return {
      coverage: average(scored.map(row => row.covers ? 1 : 0)),
      full: scored.every(row => row.covers) ? 1 : 0,
      width: average(scored.map(row => row.width)),
      season: block[0]!.season,
    };
  });
  const coverage = roundWater(average(results.map(row => row.coverage)));
  const lowestSeasonCoverage = roundWater(Math.min(...basis.partition.laterSeasons.map(year =>
    average(results.filter(row => row.season === year).map(row => row.coverage)))));
  return {
    ...basis,
    state: coverage >= confidence && lowestSeasonCoverage >= confidence ? "measured_in_audit" : "low_coverage",
    problems: coverage < confidence || lowestSeasonCoverage < confidence ? ["interval_coverage_low"] : [],
    radiusMm: roundWater(radiusMm), coverage, lowestSeasonCoverage,
    fullBlockCoverage: roundWater(average(results.map(row => row.full))),
    averageWidthMm: roundWater(average(results.map(row => row.width))),
  } as const;
}
