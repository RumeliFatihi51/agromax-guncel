import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../db/store";
import { eq } from "drizzle-orm";
import { farmRecords, user } from "../db/schema";
import { createOrganization, resolveContext, uid } from "../organizations/service";
import { fingerprint } from "../terra-brain/kernel";
import { scoped } from "../terra-brain/service";
import { createProposal, decideProposal } from "../assistant/service";
import { decisionRoutes } from "./decision-api";
import { reviewDecision } from "./decision-review";
import { fixture, geometry, revision } from "./water-pilot-fixture";

test("two fields share a bounded budget snapshot and a confirmed task preserves the reviewed report identity", async () => {
  const store = await createStore({ migrate: true });
  try {
    const actor = { id: uid(), name: "Budget fixture", email: "budget@example.invalid", emailVerified: true };
    await store.db.insert(user).values(actor);
    const org = await createOrganization(store.db, actor, { name: "Budget fixture farm" });
    const other = await createOrganization(store.db, actor, { name: "Independent farm" });
    const context = await resolveContext(store.db, actor, org.id);
    const foreign = await resolveContext(store.db, actor, other.id);
    const fields = [uid(), uid()];
    const cutoff = new Date(Date.now() - 1000).toISOString();
    const study = fixture(cutoff.slice(0, 10));
    const input = { ...study.input, cutoff, sources: study.input.sources.map(source => ({ ...source, availableAt: cutoff })),
      balances: [{ ...study.balance, manifest: { ...study.balance.manifest, cutoff }, availableAt: cutoff }] };
    const reviewed = reviewDecision(input);
    assert.equal(reviewed.review.recommendation.code, "soil");
    const ids = [];
    for (const field of fields) {
      await store.db.insert(farmRecords).values({ organizationId: org.id, kind: "field", id: field,
        body: JSON.stringify({ name: "Test field", geometry }) });
      const frozen = { sources: [], field, version: 1 };
      const id = uid();
      ids.push(id);
      await scoped(store, org.id, tx => tx.query(`insert into field_learning.pilot_reports
        (id,org_id,field_id,geometry,season,digest,issued_at,synthetic,manifest,result)
        values($1,$2,$3,$4,$5,$6,$7,false,$8::jsonb,$9::jsonb)`,
      [id, org.id, field, revision, study.season, fingerprint([frozen, reviewed.result, reviewed.review]), cutoff,
        JSON.stringify({ ...frozen, recipe: reviewed.verifiedInput, review: reviewed.review }), JSON.stringify(reviewed.result)]));
    }
    const root = "http://localhost/api/v1/collaboration";
    async function budget(input: Record<string, unknown>, scope = context) {
      const url = new URL(root + "/budget");
      const response = await decisionRoutes({ db: store.db, context: scope, options: { store, baseURL: root, secret: "fixture" },
        request: new Request(url, { method: "POST" }), path: url.pathname, url, method: "POST", body: input });
      return response!.json();
    }
    const constraints = { fields, waterM3: 100, budgetMinor: 20_000, depthMm: 10 };
    const result = await budget(constraints, { ...context, role: "viewer" });
    assert.equal(result.complete, true);
    assert.deepEqual(result.fields.map((item: { record: string }) => item.record), ids);
    assert.equal(result.result.best.volumeM3, 100);
    assert.equal(result.result.best.costMinor, 20_000);
    assert.equal((await budget(constraints)).digest, result.digest);
    await assert.rejects(budget(constraints, foreign), /Parsel bulunamadı/);
    const draft = await createProposal(store.db, context, { kind: "task",
      payload: { name: "Verify root moisture", fieldId: fields[0], date: cutoff.slice(0, 10), decisionId: ids[0] } });
    assert.equal((await store.db.select().from(farmRecords).where(eq(farmRecords.kind, "task"))).length, 0);
    const confirmed = await decideProposal(store.db, context, draft.id, true, false);
    assert.equal(confirmed.state, "confirmed");
    const [task] = await store.db.select().from(farmRecords).where(eq(farmRecords.kind, "task"));
    assert.deepEqual(JSON.parse(task!.body).source, { kind: "shared_field_decision_v1", decision: ids[0], geometry: revision });
    await store.db.update(farmRecords).set({ body: JSON.stringify({ name: "Changed field", geometry: null }) }).where(eq(farmRecords.id, fields[1]!));
    const changed = await budget(constraints);
    assert.equal(changed.complete, false);
    assert.equal(changed.result, null);
    assert.equal(changed.excluded[0].reason, "CURRENT_REVIEW_REQUIRED");
  } finally { await store.close(); }
});
