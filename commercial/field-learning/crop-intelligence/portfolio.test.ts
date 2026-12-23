import assert from "node:assert/strict";
import test from "node:test";
import type { FieldCropOverview } from "./field-view";
import { summarizePortfolio } from "./portfolio";

type Region = FieldCropOverview["regions"][number];
const date = "2026-04-01";
const basic: Region = {
  name: "Kuzey", zone: "z-a", boundary: "b-a", season: "s-a", label: "Dane mısır", asOf: date,
  recordedThrough: "2026-03-31", hybridCalibration: null, assessment: "current-source", decision:"shared-version", depletionMm: 85, soilThresholdMm: 75, measuredDepthCm: 125,
  lastRootObservationDay: "2026-03-30", evidenceGap: null, research: null, action: "check_soil_moisture",
};
function field(id: string, rows: Region[], crop = "grain-maize-fao56-v1") {
  const outlook: FieldCropOverview = {
    day: date, field: id, scope: "research_field_support", sources: "archived_zone_weather_water_and_root_observations",
    verifiedForOperations: false, profileAvailable: "Dane mısır", regions: rows, priority: rows[0] ?? null,sharedDecision:null,
  };
  return { id, name: id, crop, outlook };
}

test("portfolio combines actionable current zones while retaining each source identity", () => {
  const incomplete = { ...basic, zone: "z-b", depletionMm: null, soilThresholdMm: null, measuredDepthCm: null,
    recordedThrough: null, action: "complete_evidence" };
  const watch = { ...basic, zone: "z-c", depletionMm: 45, action: "continue_observation" };
  const result = summarizePortfolio([field("watch", [watch]), field("incomplete", [incomplete]), field("risk", [basic])], date, "next", 3);
  assert.equal(result.modeled, 2);
  assert.equal(result.regions, 3);
  assert.equal(result.next, "next");
  assert.deepEqual(result.rankedChecks.map(row => [row.field, row.zone]), [["risk", "z-a"], ["incomplete", "z-b"]]);
  assert.equal(result.rankedChecks[0]!.assessment, "current-source");
  assert.equal(result.rankedChecks[0]!.decision,"shared-version");
  assert.equal(result.groups[0]!.range?.fromMm, 45);
  assert.equal(result.groups[0]!.range?.throughMm, 85);
});

test("portfolio keeps crops, days and measured depths separate", () => {
  const otherRoot = { ...basic, zone: "depth-b", measuredDepthCm: 100 };
  const differentDate = { ...basic, recordedThrough: "2026-03-30" };
  const first = summarizePortfolio([field("a", [basic, otherRoot]), field("b", [basic], "sunflower-fao56-v1")], date, null, 2);
  assert.equal(first.groups.length, 2);
  assert.equal(first.groups[0]!.range, null);
  assert.equal(first.groups[0]!.comparison, "separate_region_values");
  assert.equal(first.groups[1]!.range?.fromMm, 85);
  const second = summarizePortfolio([field("a", [basic, differentDate]), field("b", [])], date, null, 2);
  assert.equal(second.groups[0]!.range, null);
  assert.equal(second.groups[0]!.recordedWithoutSeason, 1);
});
