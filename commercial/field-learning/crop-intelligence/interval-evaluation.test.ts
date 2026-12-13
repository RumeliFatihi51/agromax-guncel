import assert from "node:assert/strict";
import test from "node:test";
import { evaluateRange, type RangeCase } from "./interval-evaluation";

const caseAt = (id: string, group: string, season: number, errorMm = 3): RangeCase => ({
  id, group, season, horizon: 3, errorMm, observedMm: 25, predictedMm: 25 + errorMm, capacityMm: 80,
});
const early = (count = 9) => Array.from({ length: count }, (_, i) => caseAt("early" + i, "block-" + i, 2024, i + 1));
const separate = (errorMm: number) => Array.from({ length: 10 }, (_, i) => Array.from({ length: 4 }, (_v, j) =>
  caseAt("later" + i + "/" + j, "later-block-" + i, 2025, errorMm))).flat();

test("interval audit never fills evidence gaps with ET perturbations", () => {
  const first = evaluateRange(early(), 3, "study");
  assert.equal(first.state, "awaiting_independent_evidence");
  assert.equal(first.radiusMm, null);
  assert.equal(first.coverage, null);
  assert.equal(first.livePublication, false);
  assert.ok(first.problems.includes("interval_forward_blocks"));
  const sparse = evaluateRange([...early(4), ...separate(1)], 3, "study");
  assert.equal(sparse.state, "awaiting_independent_evidence");
  assert.ok(sparse.problems.includes("interval_calibration_blocks"));
  const unrelatedHorizon = evaluateRange([...early(), ...separate(3)], 1, "study");
  assert.equal(unrelatedHorizon.counts.calibrationSamples, 0);
});

test("bounded interval audit uses distinct blocks and forward seasons", () => {
  const cases = [...early(), ...separate(3)];
  const result = evaluateRange(cases, 3, "study");
  assert.equal(result.state, "measured_in_audit");
  assert.equal(result.radiusMm, 8);
  assert.equal(result.coverage, 1);
  assert.equal(result.fullBlockCoverage, 1);
  assert.equal(result.averageWidthMm, 16);
  assert.equal(result.counts.evaluationSamples, 40);
  assert.equal(result.counts.calibrationBlocks, 9);
  assert.deepEqual(result.partition.laterSeasons, [2025]);
  assert.equal(result.livePublication, false);
});

test("a changed weather regime stays visible as low coverage instead of getting a newly fitted band", () => {
  const result = evaluateRange([...early(), ...separate(12)], 3, "study");
  assert.equal(result.radiusMm, 8);
  assert.equal(result.state, "low_coverage");
  assert.equal(result.coverage, 0);
  assert.equal(result.state, "low_coverage");
  const repeated = evaluateRange([...early(), ...separate(3).map(item => ({ ...item, group: "block-0" }))], 3, "study");
  assert.equal(repeated.state, "awaiting_independent_evidence");
  assert.ok(repeated.counts.evaluationBlocks <= 1);
  const physical = evaluateRange([...early(), ...separate(3).map(item => ({ ...item, predictedMm: 1, observedMm: 0 }))], 3, "study");
  assert.equal(physical.averageWidthMm, 9);
});
