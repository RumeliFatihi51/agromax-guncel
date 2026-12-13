import assert from "node:assert/strict";
import test from "node:test";
import { allocateWater, checksWaterOutput, evaluateForwardPlans, reviewDecision } from "./decision-review";
import { fixture } from "./water-pilot-fixture";

test("the verifier passes correct output and repairs a corrupted calculation using the frozen inputs", () => {
  const { input, balance } = fixture();
  const checked = reviewDecision(input);
  assert.deepEqual(checked.review.trace, [{ run: balance.id, state: "verified" }]);
  const damaged = structuredClone(input);
  damaged.balances[0]!.output.result.scenarios[0]!.days[0]!.depletionMm += 1;
  assert.equal(checksWaterOutput(balance.manifest, damaged.balances[0]!.output.result), false);
  const result = reviewDecision(damaged);
  assert.equal(result.review.trace[0]?.state, "recomputed");
  assert.equal(result.review.trace[0]?.reason, "OUTPUT_MISMATCH");
  assert.equal(result.result.outlook[0]?.physicalMm, 63);
  assert.deepEqual(result.result, checked.result);
  damaged.balances[0]!.manifest.input.soil.initialDepletionMm = 9000;
  const blocked = reviewDecision(damaged);
  assert.equal(blocked.review.trace[0]?.state, "withheld");
  assert.equal(blocked.result.water, null);
});

test("recorded irrigation disagreement requests verification and later data cannot affect an earlier decision", () => {
  const { input, source, issuedOn } = fixture();
  const conflict = source("irrigation", "date,gross_mm\n" + issuedOn + ",10");
  const result = reviewDecision({ ...input, sources: [...input.sources, conflict] });
  assert.equal(result.review.status, "needs_review");
  assert.equal(result.review.measurement?.kind, "irrigation");
  assert.ok(result.review.recommendation.sourceIds.includes(conflict.id));
  assert.notEqual(reviewDecision({ ...input, sources: [...input.sources, { ...conflict,
    availableAt: issuedOn + "T05:00:00Z" }] }).review.status, "needs_review");
});

test("irrigation alternatives share a seven-day starting state and portfolio selection respects both limits", () => {
  const { input } = fixture();
  const checked = reviewDecision(input);
  const forward = evaluateForwardPlans(checked.result, 10);
  assert.ok(forward);
  const [baseline, first] = forward.options;
  assert.equal(baseline?.volumeM3, 0);
  assert.equal(first?.volumeM3, 100);
  assert.equal(first?.costMinor, 20_000);
  assert.ok(first!.stressDays < baseline!.stressDays);
  const fields = [{ field: "left", options: forward.options }, { field: "right", options: forward.options }];
  const limited = allocateWater(fields, 100, 20_000);
  assert.equal(limited.best!.volumeM3, 100);
  assert.equal(limited.best!.costMinor, 20_000);
  assert.equal(limited.best!.plans.filter(plan => plan.option.date).length, 1);
  assert.equal(allocateWater(fields, 100, 19999).best!.volumeM3, 0);
  assert.equal(allocateWater(fields, 100, 20_000, 1).truncated, true);
  const forecast = checked.result.forecast!;
  assert.equal(evaluateForwardPlans({ ...checked.result, forecast: { ...forecast,
    future: { ...forecast.future, rows: forecast.future.rows.slice(0, 5) } } }, 10), null);
});
