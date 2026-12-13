import assert from "node:assert/strict";
import test from "node:test";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import { cropCatalog, listCropProfiles, makeCropConfiguration, profileForCrop, stageAt } from "./catalog";
import { fitCropModel } from "./calibration";
import { checkIndependence, observedSpan, qualifiedRoot, startingState } from "./evidence";
import { buildTrialReport, type TrialPoint } from "./metrics";
import { recentModelPerformance } from "./monitoring";
import { physicsDays } from "./physics";
import { generateProjection, verifyProjection } from "./projections";
import { scoreForecast, type ScoreEvidence } from "./scoring";
import { config, dates, design, frozen, receipt, recorded, site, soil, survey, surveyProtocol, weather } from "./test-fixture";

const rebase = (day: string, year: number) => year + day.slice(4);
const project = (records = recorded(), horizon: 1 | 3 | 7 = 1) => generateProjection({
  config, records, design, enrollment: site(), day: dates.today, horizon,
  cutoff: dates.cutoff, multiplier: 1.1, modelDigest: fingerprint("test-model"),
});

test("profiles resolve from recorded crop aliases and retain their own documented coefficients", () => {
  assert.equal(profileForCrop(" DANE MISIR ".toLocaleLowerCase("tr-TR")), config.id);
  assert.equal(profileForCrop("AYÇİÇEĞİ"), "sunflower-fao56-v1");
  assert.equal(profileForCrop("Silajlık mısır"), null);
  assert.equal(profileForCrop("Sweet corn"), null);
  assert.equal(stageAt(config, config.calendar.sowing)?.coefficient, .3);
  assert.equal(stageAt(config, config.calendar.end)?.coefficient, .35);
  assert.equal(stageAt(config, "2024-05-15")?.coefficient, 1.2);
  const intermediate = stageAt(config, "2024-05-02")!;
  assert.equal(intermediate.key, "development");
  assert.ok(intermediate.coefficient > .3 && intermediate.coefficient < 1.2);
  assert.equal(stageAt(config, "2024-07-16"), null);
  assert.equal(makeCropConfiguration(dates.sowing, { profile: config.id, stages: { ...config.calendar, late: "2024-04-02" } }), null);
  assert.equal(makeCropConfiguration(dates.sowing, { profile: config.id, stages: { ...config.calendar, end: "2025-04-02" } }), null);
  assert.equal(listCropProfiles().length, Object.keys(cropCatalog).length);
});

test("single-day mass balance matches independent arithmetic with zero, refill, and stress boundaries", () => {
  const settings = { thresholdFraction: .50, efficiency: .80, baseTemperature: 0 };
  const make = (initialFraction: number, effectiveRainMm: number, grossMm: number) => physicsDays({
    soil, settings, initialFraction, weather: [weather(dates.today, 5, effectiveRainMm)], applications: [{ date: dates.today, grossMm }],
  });
  assert.equal(make(.2, 1, 0).finalMm, 34);
  assert.equal(make(.2, 1, 0).maxResidualMm, 0);
  const overflow = make(.2, 30, 10);
  assert.equal(overflow.daily[0]!.runoffDrainageMm, 8);
  assert.equal(overflow.finalMm, 5);
  const stressed = make(.8, 0, 0);
  assert.equal(stressed.daily[0]!.actualEtMm, 2);
  assert.equal(stressed.finalMm, 122);
  assert.equal(stressed.daily[0]!.stressed, true);
  assert.throws(() => make(1.5, 0, 0), /water balance/);
});

test("1, 3 and 7 day projections use consecutive half-open windows and preserve their sources", () => {
  for (const horizon of [1, 3, 7] as const) {
    const result = project(recorded(), horizon);
    assert.equal(result.status, "ready");
    if (result.status !== "ready") return;
    assert.equal(result.manifest.targetDay, addDays(dates.today, horizon - 1));
    assert.equal(result.result.sequence.length, horizon);
    assert.equal(result.result.sequence[0]!.coefficient, .30);
    assert.equal(result.result.appliedWaterEachDayMm, 0);
    assert.equal(result.result.persistenceMm, 30);
    assert.ok(result.result.candidateMm > result.result.physicalMm);
    const saved = frozen(result);
    assert.equal(verifyProjection(saved), true);
    assert.equal(verifyProjection({ ...saved, result: { ...saved.result, candidateMm: 99 } }), false);
  }
});
test("weather gap stops only affected horizons and forecast corrections must be explicit", () => {
  const records = recorded();
  records[3]!.input.weather = records[3]!.input.weather!.slice(0, 1);
  assert.equal(project(records, 1).status, "ready");
  assert.equal(project(records, 3).status, "forecast_missing");
  assert.equal(project(records, 7).status, "forecast_missing");
  const conflicting = receipt("forecast", 33, { weather: [weather(dates.today, 8)] }, dates.today);
  assert.equal(project([...records, conflicting]).status, "forecast_conflict");
});
test("roots are qualified by day, protocol, sampling coverage and unique survey", () => {
  const records = recorded();
  assert.equal(startingState(records, config, [dates.today], surveyProtocol).status, "ready");
  assert.equal(qualifiedRoot(records, "Farklı örnekleme", dates.yesterday).status, "survey_missing");
  assert.equal(qualifiedRoot([...records, survey(5, dates.yesterday, 12, records[0]!.id)], surveyProtocol, dates.yesterday).status, "ambiguous_survey");
  const shallow = { ...records[2]!, input: { ...records[2]!.input, moisture: { ...records[2]!.input.moisture!,
    layers: [{ topCm: 0, bottomCm: 30, fraction: .22 }],
  } } };
  assert.equal(qualifiedRoot([records[0]!, shallow], surveyProtocol, dates.yesterday).status, "survey_missing");
});
test("a forecast is assessed against later observations and cannot reuse a revised input or different irrigation", () => {
  const records = recorded();
  const result = project(records);
  assert.equal(result.status, "ready");
  if (result.status !== "ready") return;
  const saved = frozen(result);
  const wet = receipt("weather", 5, { weather: [weather(dates.today)] }, dates.today, dates.outcomeTime);
  const dry = receipt("irrigation", 6, { irrigation: [{ date: dates.today, grossMm: 0 }] }, dates.today, dates.outcomeTime);
  const actual = survey(7, dates.today, 30.5, records[0]!.id, dates.outcomeTime);
  assert.equal(scoreForecast(saved, records, config, design, dates.cutoff).code, "target_open");
  const receiptTime = "2024-04-11T13:00:00.000000Z";
  const score = scoreForecast(saved, [...records, wet, dry, actual], config, design, receiptTime);
  assert.equal(score.status, "matched");
  if (score.status !== "matched") return;
  assert.equal(score.observedMm, 30.5);
  assert.deepEqual(score.errors, { candidate: .15, physical: 0, persistence: -.5 });
  const backfilled = survey(8, dates.today, 30.5, records[0]!.id, dates.cutoff);
  assert.equal(scoreForecast(saved, [...records, wet, dry, backfilled], config, design, receiptTime).code, "survey_missing");
  assert.equal(scoreForecast(saved, [...records, wet, actual], config, design, receiptTime).code, "weather_or_water_log_incomplete");
  const newWater = receipt("irrigation", 9, { irrigation: [{ date: dates.today, grossMm: 10 }] }, dates.today, receiptTime, dry.id);
  assert.equal(scoreForecast(saved, [...records, wet, dry, actual, newWater], config, design, receiptTime).code, "actual_irrigation_differs");
  const moved = survey(10, dates.today, 32, records[0]!.id, receiptTime, actual.id, .01);
  assert.equal(scoreForecast(saved, [...records, wet, dry, actual, moved], config, design, receiptTime).code, "incompatible_root_profile");
  const replacement = receipt("forecast", 11, { weather: [weather(dates.today, 8)] }, dates.today, receiptTime, records[3]!.id);
  assert.equal(scoreForecast(saved, [...records, wet, dry, actual, replacement], config, design, receiptTime).code, "input_revised");
  assert.equal(verifyProjection(saved), true);
});
test("span rejects carried-forward watering and preserves measured zero", () => {
  const flags = { weather: [weather(dates.today)] };
  const local = receipt("weather", 8, flags, dates.today);
  const zeros = receipt("irrigation", 9, { irrigation: [{ date: dates.today, grossMm: 0 }] }, dates.today);
  assert.equal(observedSpan([local, zeros], config, dates.today, dates.today)?.applications[0]?.grossMm, 0);
  zeros.evidence!.inheritedFrom = { boundary: "older", season: "previous", receipt: "old" };
  assert.equal(observedSpan([local, zeros], config, dates.today, dates.today), null);
});
test("a whole parcel, geographic cell and neighbor cannot cross a validation split", () => {
  const a = site("a", 27.5, 2023, "calibration");
  assert.throws(() => checkIndependence("validation", site("a", 30).manifest, [a]), /2 km/);
  assert.throws(() => checkIndependence("validation", site("b", 27.51).manifest, [a]), /2 km/);
  assert.throws(() => checkIndependence("validation", site("c", 27.59).manifest, [a]), /coğrafi blok/);
  assert.doesNotThrow(() => checkIndependence("validation", site("d", 30).manifest, [a]));
});
function historicField(index: number, badCheck = false) {
  const year = 2023;
  const stamp = "2023-05-01T12:00:00.000000Z";
  const older = (day: string) => rebase(day, year);
  const precedent = makeCropConfiguration(older(dates.sowing), { profile: config.id, stages: {
    ...config.calendar, development: older(config.calendar.development), mid: older(config.calendar.mid),
    late: older(config.calendar.late), end: older(config.calendar.end),
  } })!;
  const enrollment = site("learner-" + index, 27.9 + index * .4, year, "calibration");
  const soilReceipt = receipt("soil", 1, { soil: { ...soil, date: precedent.calendar.sowing } }, precedent.calendar.sowing, stamp);
  const settings = receipt("settings", 2, { settings: { efficiency: .8, thresholdFraction: .5, baseTemperature: 10 } }, precedent.calendar.sowing, stamp);
  const days = Array.from({ length: 12 }, (_, offset) => addDays(precedent.calendar.sowing, offset + 2));
  const water = receipt("irrigation", 3, { irrigation: days.map(date => ({ date, grossMm: 0 })) }, days.at(-1)!, stamp);
  const weatherLog = receipt("weather", 4, { weather: days.map(date => weather(date, 5, 0)) }, days.at(-1)!, stamp);
  const measured = days.map((day, i) => survey(10 + i, day, 20 + (i % 2 ? badCheck ? 1.15 : 1.65 : 0), soilReceipt.id, stamp));
  return { config: precedent, enrollment, receipts: [soilReceipt, settings, water, weatherLog, ...measured] };
}
test("calibration holds back distinct groups and recovers an ET gain from archived conditions", () => {
  const inputs = [0, 1, 2, 3].map(i => historicField(i));
  const sample=inputs[0]!;
  const day=sample.receipts[5]!.input.moisture!.date;
  assert.equal(qualifiedRoot(sample.receipts,surveyProtocol,day).status,"matched",day);
  assert.ok(observedSpan(sample.receipts,sample.config,day,day));
  const result = fitCropModel(design, inputs);
  assert.equal(result.status, "candidate_ready", JSON.stringify(result.counts));
  assert.equal(result.candidate, 1.1);
  if (!("pairs" in result)) return;
  const used = new Set(result.pairs.filter(row => row.phase === "optimizer").map(row => row.group));
  assert.ok(result.pairs.filter(row => row.phase === "calibration_check").every(row => !used.has(row.group)));
  assert.equal(result.checkMaeMm, 0);
  assert.notEqual(result.digest, fingerprint("unrelated version"));
  assert.equal(fitCropModel(design, inputs.slice(0, 1)).status, "needs_calibration_data");
  const later = structuredClone(inputs);
  for (const input of later) for (const row of input.receipts) row.createdAt = "2024-05-01T00:00:00.000000Z";
  assert.equal(fitCropModel(design, later).status, "needs_calibration_data");
});
function qualificationFixture() {
  const points: TrialPoint[] = [];
  const sites = [];
  for (let index = 0; index < 12; index++) {
    const year = index < 6 ? 2024 : 2025;
    const enrollment = site("site-" + index, 27 + .30 * index, year);
    sites.push(enrollment);
    for (const horizon of [1, 3, 7] as const) for (let j = 0; j < 5; j++) {
      const id = [index, horizon, j].join("/");
      const evidence: Extract<ScoreEvidence, { status: "matched" }> = {
        method: "crop-forward-score-v1", forecast: id, resultDigest: fingerprint(id), sources: [], status: "matched",
        code: "aligned_root_observation", observedMm: 20, spreadMm: 5, siteCount: 3, rootDepthCm: 100, predictedMm: 20.5, capacityMm: 150,
        errors: { candidate: j % 2 ? .5 : -.5, physical: 3, persistence: -4 }, withinEtSensitivity: j % 2 === 0,
        observedRainMm: j % 2 ? 15 : 0, predictedRainMm: 0, heavyRain: j % 2 === 1, initialFraction: j % 2 ? .4 : .6,
        rootSource: "observation-" + id,
      };
      points.push({ id, horizon, site: enrollment, target: addDays(year + "-05-10", j * 7), scoreDigest: fingerprint(evidence), evidence });
    }
  }
  return { points, sites };
}
test("all horizon acceptance gates require enough independent evidence and both reference comparisons", () => {
  const { points, sites } = qualificationFixture();
  const options = { through: "2025-10-01", missing: 0, excluded: {}, audit: fingerprint("sample"), samplingReady: true };
  const result = buildTrialReport(design, fingerprint("fit"), sites, points, options);
  assert.equal(result.status, "qualified_for_review");
  for (const row of result.reports) {
    assert.equal(row.samples, 60);
    assert.equal(row.seasons, 2);
    assert.equal(row.models.candidate?.maeMm, .5);
    assert.equal(row.models.physical?.maeMm, 3);
    assert.ok(row.comparisonBands.physical?.boundsMm[0]! > 0);
  }
  const repeated = buildTrialReport(design, fingerprint("fit"), sites, [...points, ...points], options);
  assert.equal(repeated.duplicateIds.length, points.length);
  assert.equal(repeated.reports[0]!.samples, 60);
  const uncertain = buildTrialReport(design, fingerprint("fit"), sites, points, { ...options, samplingReady: false });
  assert.ok(uncertain.reports.every(row => row.reasons.includes("scores_pending_refresh")));
  const worse = points.map(point => point.horizon !== 7 ? point : ({ ...point, evidence: {
    ...point.evidence, errors: { candidate: 7, persistence: 4, physical: 3 },
  } }));
  const regressed = buildTrialReport(design, fingerprint("fit"), sites, worse, options);
  assert.equal(regressed.status, "needs_review_or_evidence");
  assert.ok(regressed.reports[2]!.reasons.includes("subgroup_regression"));
  const alarm = recentModelPerformance(points.map(point => point.target.startsWith("2025") ?
    ({ ...point, evidence: { ...point.evidence, errors: { ...point.evidence.errors, candidate: 7 } } }) : point), "2025-06-10");
  assert.equal(alarm.status, "review_recent_errors");
});
