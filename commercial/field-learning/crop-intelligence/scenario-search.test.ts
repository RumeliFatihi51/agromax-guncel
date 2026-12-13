import assert from "node:assert/strict";
import test from "node:test";
import { cropChartPoints } from "../../../shared/crop-curve";
import { addDays } from "../water-pilot";
import { config, dates, soil, weather } from "./test-fixture";
import { pricePlan, searchCropPlans, waterContour } from "./scenario-search";

const days = [0, 1, 2].map(delta => addDays(dates.today, delta));
const rates = { waterMinorPerM3: 205, setupMinor: 1000 };
const settings = { efficiency: .8, thresholdFraction: .5, baseTemperature: 10 };
const input = {
  soil, settings, initialFraction: .58, weather: days.map(day => weather(day, 8, 0)),
  applications: [],
};
const criteria = { maxGrossM3: 44, maxCostMinor: 12_000, maxVisits: 2 as const, allowedDays: days, depthsMm: [5, 20, 40] };

test("research scenarios price only entered costs and keep recorded zero distinct", () => {
  const plan = [{ date: days[0]!, grossMm: 0 }, { date: days[1]!, grossMm: 12.5 }];
  const cost = pricePlan(plan, 3200, rates);
  assert.deepEqual(cost, { grossM3: 40, visits: 1, amountMinor: 9_200 });
  assert.equal(pricePlan(plan, 3200, null).amountMinor, null);
  assert.deepEqual(pricePlan([], 3200, rates), { grossM3: 0, visits: 0, amountMinor: 0 });
  assert.equal(waterContour(input).cases.length, 3);
});

test("search enforces water, price and feasible dates before assessing relief", () => {
  const first = searchCropPlans(input, 3200, rates, criteria);
  assert.equal(first.status, "evaluated");
  assert.ok(first.recommended);
  assert.ok(first.rejected.water > 0);
  assert.ok(first.evaluated > first.feasible);
  for (const item of first.tradeoffs) {
    assert.ok(item.grossM3 <= criteria.maxGrossM3);
    assert.ok(item.amountMinor! <= criteria.maxCostMinor);
    assert.ok(item.schedule.length <= 2);
    assert.ok(item.schedule.every(row => criteria.allowedDays.includes(row.date)));
  }
  const sorted = searchCropPlans(input, 3200, rates, { ...criteria, depthsMm: [40, 20, 5] });
  assert.equal(first.recommended?.id, sorted.recommended?.id);
  const capped = searchCropPlans(input, 3200, rates, { ...criteria, maxCostMinor: 0 });
  assert.ok(capped.rejected.cost > 0);
  assert.deepEqual(capped.recommended?.schedule, []);
  const missingRates = searchCropPlans(input, 3200, null, criteria);
  assert.equal(missingRates.status, "invalid_limits");
  assert.equal(missingRates.recommended, null);
  const outside = searchCropPlans(input, 3200, rates, { ...criteria, allowedDays: [addDays(dates.today, 5)] });
  assert.equal(outside.status, "invalid_limits");
  assert.deepEqual(outside.excludedDates, [addDays(dates.today, 5)]);
});

test("calendar plot uses the same turn points as the water engine", () => {
  const points = cropChartPoints(config.calendar, config.kc);
  assert.deepEqual(points.map(row => row.coefficient), [0.30, 0.30, 1.20, 1.20, 0.35]);
  assert.equal(points[0]!.offset, 0);
  assert.ok(points.every((row, index) => index === 0 || row.offset > points[index - 1]!.offset));
});
