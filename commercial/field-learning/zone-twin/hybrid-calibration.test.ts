import test from "node:test";
import assert from "node:assert/strict";
import { fingerprint } from "../../terra-brain/kernel";
import { makeCropConfiguration } from "../crop-intelligence/catalog";
import { addDays } from "../water-pilot";
import { assessHybrid, hybridVersion } from "./hybrid-calibration";
import { freezeZoneAssessment, zoneWaterMethod } from "./model";
import type { Point, Receipt } from "./contracts";

const baseDay = "2026-07-01";
const endDay = addDays(baseDay, 27);
const asOf = addDays(endDay, 1);
const point: Point = [27.5, 41.1];
const config = makeCropConfiguration("2026-05-01", { profile: "grain-maize-fao56-v1", stages: {
  development: "2026-05-15", mid: "2026-06-03", late: "2026-08-15", end: "2026-10-02",
  source: "Isolated calendar test", cultivar: "Test", permission: true,
} })!;
function caseData() {
  const entries: Receipt[] = [];
  function insert(kind: Receipt["kind"], input: Receipt["input"], day: string, createdAt = asOf + "T08:00:00Z") {
    const id = String(entries.length + 1).padStart(32, "0");
    const sequence = entries.length + 1;
    const digest = fingerprint({ kind, input, day });
    const evidence = { id, digest, observedOn: day, name: "Isolated calibration test", method: "Matched measurement protocol",
      importedAt: createdAt, scope: "zone" as const, dataKind: kind === "forecast" ? "provider" as const : "measured" as const };
    const row = { id, sequence, kind, digest, replaces: null, createdAt, input, evidence } as Receipt;
    entries.push(row);
    return row;
  }
  insert("settings", { settings: { efficiency: .85, thresholdFraction: .5, baseTemperature: 10 } }, baseDay);
  const soil = insert("soil", { soil: { date: baseDay, fieldCapacity: .32, wiltingPoint: .15, rootDepthCm: 100, point } }, baseDay);
  const weather = (date: string) => ({ date, et0Mm: 5, effectiveRainMm: 0, cropCoefficient: .75, meanTempC: 20 });
  const recordDays = Array.from({ length: 27 }, (_, i) => addDays(baseDay, i + 1));
  insert("weather", { weather: recordDays.map(weather) }, endDay);
  insert("irrigation", { irrigation: recordDays.map(date => ({ date, grossMm: 0 })) }, endDay);
  const heads = [0, 3, 6, 9, 12, 15, 18, 21, 26];
  for (const head of heads) {
    for (const [offset, deficit] of [[0, 25], [1, 31.6]] as const) {
      const date = addDays(baseDay, head + offset);
      const layers = [{ topCm: 0, bottomCm: 100, fraction: .32 - deficit / 1000 }];
      const sites = [0, 1, 2].map(i => ({ code: "site" + i, point: [point[0] + i * .0001, point[1]] as Point, layers, depletionMm: deficit }));
      insert("moisture", { moisture: { date, point, timing: "day_end", layers },
        survey: { soilId: soil.id, protocol: "Matched measurement protocol", sites, fromMm: deficit, throughMm: deficit } }, date);
    }
  }
  insert("forecast", { weather: [asOf, addDays(asOf, 1), addDays(asOf, 2)].map(weather) }, asOf);
  const input = { method: zoneWaterMethod, asOf, cutoff: asOf + "T12:00:00Z", receipts: entries,
    season: { id: "s-1", zone: "z-1", boundary: "b-1", profile: config.id, sowing: config.calendar.sowing, cropConfiguration: config },
    boundary: { id: "b-1", fieldRevision: "field-v1", version: 1, shapeDigest: "version", areaM2: 300 },
    hybrid: { method: hybridVersion, satellite: [], harvest: [] } } as const;
  return { input, insert };
}

test("recovers a local Kc on held-out moisture against two references and withholds unknown forecast days", () => {
  const { input, insert } = caseData();
  const result = assessHybrid(input);
  assert.equal(result.kc.state, "shadow_ready");
  assert.equal(result.kc.curve?.mid, 1.32);
  assert.equal(result.kc.curve?.initial, config.kc.initial);
  assert.equal(result.kc.train, 6);
  assert.equal(result.kc.validation, 3);
  assert.equal(result.kc.candidate?.maeMm, 0);
  assert.equal(result.kc.baseline?.maeMm, .6);
  assert.equal(result.kc.persistence?.maeMm, 6.6);
  assert.deepEqual(result.outlook.map(row => row.state), ["research_only", "research_only", "forecast_missing"]);
  const last = input.receipts.findLast(row => row.kind === "moisture")!;
  insert("withdrawal", {}, endDay, asOf + "T13:00:00Z").replaces = last.id;
  assert.equal(assessHybrid(input).digest, result.digest);
  const revised = assessHybrid({ ...input, cutoff: asOf + "T14:00:00Z" });
  assert.notEqual(revised.digest, result.digest);
  assert.equal(revised.outlook[0]!.state, "calibration_required");
});

test("estimates storage and root growth from repeated physical measurements and retains legacy assessment replay", () => {
  const { input, insert } = caseData();
  const soil = input.receipts.find(row => row.kind === "soil")!;
  const last = soil.input.soil!;
  for (let step = 1; step <= 5; step++) {
    const date = addDays(baseDay, step * 5);
    insert("soil", { soil: { ...last, date, rootDepthCm: 100 + step * 5 } }, date);
  }
  const result = assessHybrid(input);
  assert.equal(result.soil.capacity?.mmPerM, 170);
  assert.equal(result.soil.root?.growthCmPerDay, 1);
  assert.equal(result.soil.root?.depthCm, 127);
  assert.equal(result.soil.estimatedAvailableMm, 215.9);
  assert.equal(result.kc.curve, null);
  const { hybrid: _, ...legacy } = input;
  assert.equal(freezeZoneAssessment(legacy).result.hybrid, undefined);
  assert.deepEqual(freezeZoneAssessment(input), freezeZoneAssessment(JSON.parse(JSON.stringify(input))));
});
