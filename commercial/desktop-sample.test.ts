import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "./db/store";
import { createOrganization, resolveContext } from "./organizations/service";
import { user } from "./db/schema";
import { prepareDesktopSample } from "./desktop-sample";
import { costSummary } from "./records/service";
import { guestEmail } from "../shared/guest.js";

test("the desktop example installs once with a year of linked records and a usable expense total", async () => {
  const flags = ["AGROMAX_DESKTOP_SAMPLE", "AGROMAX_WATER_PILOT_ENABLED", "AGROMAX_WATER_PILOT_ORGS"] as const;
  const old = Object.fromEntries(flags.map(key => [key, process.env[key]]));
  process.env.AGROMAX_DESKTOP_SAMPLE = "true";
  process.env.AGROMAX_WATER_PILOT_ENABLED = "true";
  const store = await createStore({ migrate: true });
  try {
    const id = "145834735c6d45d0b35bdd8d534efd64";
    const guest = { id, name: "Örnek kullanıcı", email: guestEmail(id), emailVerified: false, guest: true };
    await store.db.insert(user).values({ id, name: guest.name, email: guest.email, emailVerified: false });
    const organization = await createOrganization(store.db, guest, { name: "Yerel örnek işletme" });
    const origin = "http://127.0.0.1:5173";
    await Promise.all([prepareDesktopSample(store, organization.id, id, origin), prepareDesktopSample(store, organization.id, id, origin)]);
    const field = (await store.raw.query(`select id from farm_records where user_id=$1 and kind='field'
      and body::jsonb->>'location'='Tekirdağ'`, [organization.id])).rows[0];
    assert.ok(field);
    const fieldId = String(field.id);
    const ctx = await resolveContext(store.db, guest, organization.id);
    const costs = await costSummary(store.db, ctx, fieldId);
    assert.equal(costs.count, 19);
    assert.ok(costs.totals[0]!.amountMinor > 8_000_000);
    const history = await store.raw.query("select count(*)::int n from farm_analysis_jobs where user_id=$1 and field_id=$2", [organization.id, fieldId]);
    assert.equal(history.rows[0]?.n, 6);
    const platform = await store.raw.query(`select kind,count(*)::int n from farm_platform_records where user_id=$1 and field_id=$2 group by kind`,
      [organization.id, fieldId]);
    assert.equal(platform.rows.find(record => record.kind === "observation")?.n, 17);
    assert.ok(platform.rows.some(record => record.kind === "prescription"));
    assert.ok(platform.rows.some(record => record.kind === "flight_plan"));
    const reports = await store.raw.query("select snapshot from reports where organization_id=$1 and field_id=$2", [organization.id, fieldId]);
    const [report] = reports.rows;
    const snapshot = report?.snapshot as { field?: { id?: string }; analysisId?: string };
    assert.equal(snapshot.field?.id, fieldId);
    assert.equal((await store.raw.query("select field_id from farm_analysis_jobs where id=$1", [snapshot.analysisId])).rows[0]?.field_id, fieldId);
  } finally {
    for (const key of flags) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
    await store.close();
  }
});
