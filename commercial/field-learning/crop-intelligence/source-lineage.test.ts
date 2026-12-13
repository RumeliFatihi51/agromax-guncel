import assert from "node:assert/strict";
import test from "node:test";
import type { SqlClient } from "../../db/store";
import { filterCropSources } from "./source-lineage";
import type { Key } from "./contracts";
import { config, dates, recorded, receipt, weather } from "./test-fixture";

const key = {
  scope: { org: "owner", field: "one-field" },
  boundary: { fieldRevision: "one-boundary" },
  season: { cropConfiguration: config, sowing: config.calendar.sowing },
} as Key;
const old = receipt("parcel_weather", 34, { weather: [weather(dates.yesterday)] }, dates.yesterday);
old.evidence!.originalId = "prior-dataset";
const later = receipt("parcel_weather", 35, { weather: [weather(dates.yesterday, 7)] },
  dates.yesterday, dates.outcomeTime, old.id);
later.evidence!.originalId = "replacement-dataset";

test("source correction filtering retains local records and the scope at the requested cutoff", async () => {
  const queried: unknown[][] = [];
  const db: SqlClient = {
    async query(sql, values) {
      assert.match(sql, /superseded\.published_at/);
      queried.push(values!);
      const available = values?.[4] === dates.cutoff ? "prior-dataset" : "replacement-dataset";
      return { rows: [{ id: available, kind: "weather" }] };
    },
  };
  const earlier = await filterCropSources(db, key, [...recorded(), old, later], dates.cutoff);
  assert.deepEqual(earlier.withheld, []);
  assert.ok(earlier.receipts.some(row => row.id === old.id));
  assert.ok(!earlier.receipts.some(row => row.id === later.id));
  const current = await filterCropSources(db, key, [...recorded(), old], dates.outcomeTime);
  assert.deepEqual(current.withheld, [old.id]);
  assert.equal(current.receipts.length, recorded().length);
  const repaired = await filterCropSources(db, key, [...recorded(), old, later], dates.outcomeTime);
  assert.equal(repaired.receipts.at(-1)?.id, later.id);
  assert.deepEqual(queried[0]?.slice(0, 5), ["owner", "one-field", "one-boundary", 2024, dates.cutoff]);
});

test("a withdrawn replacement remains withdrawn and avoids ordering bugs in replay", async () => {
  const newer = receipt("withdrawal", 36, {}, dates.today, dates.outcomeTime, later.id);
  const db: SqlClient = { async query() { throw new Error("No linked dataset is active."); } };
  const selected = await filterCropSources(db, key, [...recorded(), old, later, newer], dates.outcomeTime);
  assert.equal(selected.receipts.length, 4);
  assert.deepEqual(selected.withheld, []);
});
