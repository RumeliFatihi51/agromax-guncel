import test from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { assistantRoutes } from "./api";
import type { ModelAdapter } from "./model";
import { createStore } from "../db/store";
import { domainRecords, farmAnalyses, farmJobs, farmNotifications, farmRecords, reports, user } from "../db/schema";
import { createOrganization, resolveContext, uid } from "../organizations/service";
import { DomainError } from "../core/errors";
import { publishFilizCoverSignal, satelliteCheck } from "../field-learning/filiz-signals";
import { evaluateParcel, type Manifest } from "../field-learning/engine";
import { geometryHash } from "../../server/analysis-jobs.js";
import { workTriggeredAssessments } from "../field-learning/reassessment-queue";
import { assess } from "../field-learning/service";

const geometry = { type: "Polygon", coordinates: [[[27, 38], [28, 38], [28, 39], [27, 38]]] };
const revision = geometryHash(geometry);
const data = { name: "Explicit test parcel", area: 120, crop: "Buğday", geometry };
const range = { to: "2026-11-25" };
const day = "2026-11-28";

test("Filiz validates screen sources, preserves account scope, and binds the conversation to the source selection", async () => {
  const store = await createStore({ migrate: true });
  try {
    const actor = { id: uid(), name: "Fixture user", email: "filiz-fixture@example.invalid", emailVerified: true };
    await store.db.insert(user).values(actor);
    const a = await createOrganization(store.db, actor, { name: "Explicit Filiz A" });
    const b = await createOrganization(store.db, actor, { name: "Explicit Filiz B" });
    const context = await resolveContext(store.db, actor, a.id);
    const other = await resolveContext(store.db, actor, b.id);
    const field = uid(), foreignField = uid(), selected = uid(), newest = uid(), foreign = uid();
    await store.db.insert(farmRecords).values([
      { id: field, organizationId: a.id, kind: "field", body: JSON.stringify(data) },
      { id: foreignField, organizationId: b.id, kind: "field", body: JSON.stringify(data) },
    ]);
    const image = (mean: number) => ({
      provider: "explicit-fixture", method: "explicit-method", range,
      comparison: { NDVI: { current: { mean } }, NDMI: { current: null } },
    });
    await store.db.insert(farmJobs).values([
      { id: selected, organizationId: a.id, fieldId: field, result: JSON.stringify(image(.29)),
        createdAt: "2026-11-23T00:00:00.000Z", geometryHash: revision, snapshot: "{}", state: "completed" },
      { id: newest, organizationId: a.id, fieldId: field, result: JSON.stringify(image(.67)),
        createdAt: "2026-11-25T00:00:00.000Z", geometryHash: revision, snapshot: "{}", state: "completed" },
      { id: foreign, organizationId: b.id, fieldId: foreignField, result: JSON.stringify(image(.93)),
        createdAt: "2026-11-25T00:00:00.000Z", geometryHash: revision, snapshot: "{}", state: "completed" },
    ]);
    await store.db.insert(farmAnalyses).values({ fieldId: field, geometryHash: revision, body: JSON.stringify(image(.67)) });
    const received: Parameters<ModelAdapter>[0][] = [];
    const assistantModel: ModelAdapter = async input => {
      received.push(input);
      return { model: "explicit-test-adapter", selection: { topic: "satellite", factIds: ["screen-analysis-0"], suggestedAction: "report" } };
    };
    const options = { store, baseURL: "http://localhost", secret: "explicit-test", enforceQuota: false, assistantModel };
    const key = uid();
    const call = async (path: string, scope = context, body: Record<string, unknown> = {}) => {
      const url = new URL(path, options.baseURL);
      const method = Object.keys(body).length ? "POST" : "GET";
      const response = await assistantRoutes({ db: store.db, context: scope, url, path: url.pathname, options, body, method,
        request: new Request(url, { method, headers: { "Idempotency-Key": key } }) });
      assert.ok(response);
      return { status: response.status, data: await response.json() };
    };
    const briefPath = "/api/v1/assistant/brief?locale=en&screen=field-insights&fieldId=" + field;
    const brief = await call(briefPath + "&analysis=" + selected, { ...context, role: "viewer" });
    assert.equal(brief.data.findings[0].fact.source, "analysis:" + selected);
    assert.match(brief.data.findings[0].detail, /NDVI 0.290/);
    assert.match((await call(briefPath)).data.findings[0].detail, /NDVI 0.670/);
    await assert.rejects(call(briefPath, other), (error: DomainError) => error.status === 404);
    await assert.rejects(call(briefPath + "&analysis=" + foreign), (error: DomainError) => error.code === "CONTEXT_ANALYSIS_NOT_FOUND");
    await assert.rejects(call(briefPath + "&zone=" + uid()), error => (error as Error).name === "ZodError");

    const question = { question: "Explain this analysis", fieldId: field, consent: true, locale: "en",
      screenContext: { screen: "field-insights", analysis: selected } };
    const answer = await call("/api/v1/assistant/ask", context, question);
    assert.equal(answer.data.facts[0].source, "analysis:" + selected);
    assert.deepEqual(answer.data.action, { kind: "report", analysisId: selected });
    assert.equal(received[0]!.question, question.question);
    assert.equal(received[0]!.facts[0]!.source, "analysis:" + selected);
    await call("/api/v1/assistant/ask", context, question);
    assert.equal(received.length, 1);
    await assert.rejects(call("/api/v1/assistant/ask", context, {
      ...question, screenContext: { ...question.screenContext, analysis: newest },
    }), (error: DomainError) => error.code === "IDEMPOTENCY_CONFLICT");

    const localReply=await assistantRoutes({db:store.db,context,url:new URL("/api/v1/assistant/ask",options.baseURL),path:"/api/v1/assistant/ask",options:{...options,assistantModel:undefined},body:question,method:"POST",request:new Request(options.baseURL+"/api/v1/assistant/ask",{method:"POST",headers:{"Idempotency-Key":uid()}})});
    assert.equal(localReply?.status,200);
    const local=await localReply!.json();assert.ok(local.facts.some((fact:{source:string})=>fact.source==="analysis:"+selected));assert.equal(local.action,null);
    const task = { kind: "task", payload: { name: "Check the crop cover", fieldId: field, date: day, analysisId: selected } };
    await assert.rejects(call("/api/v1/assistant/proposals", { ...context, role: "viewer" }, task),
      (error: DomainError) => error.status === 403);
    const draft = await call("/api/v1/assistant/proposals", context, task);
    assert.equal(draft.status, 201);
    const desk = "/api/v1/assistant/work-desk?fieldId=" + field;
    assert.equal((await call(desk)).data.proposals[0].id, draft.data.id);
    assert.equal((await call(desk, { ...context, actor: { ...actor, id: uid() } })).data.proposals.length, 0);
    await assert.rejects(call(desk, other), (error: DomainError) => error.status === 404);
    assert.deepEqual(await store.db.select().from(farmRecords).where(eq(farmRecords.kind, "task")), []);
    const command = "/api/v1/assistant/proposals/" + draft.data.id + "/confirm";
    assert.equal((await call(command, context, { approval: true })).data.state, "confirmed");
    assert.equal((await call(command, context, { approval: true })).data.state, "confirmed");
    const tasks = await store.db.select().from(farmRecords).where(eq(farmRecords.kind, "task"));
    assert.equal(tasks.length, 1);
    assert.equal(JSON.parse(tasks[0]!.body).source.analysis, selected);
    assert.equal((await call(desk)).data.proposals[0].progress, "pending_task");
    await store.db.update(farmRecords).set({ body: JSON.stringify({ ...JSON.parse(tasks[0]!.body), done: true }) })
      .where(eq(farmRecords.id, tasks[0]!.id));
    assert.equal((await call(desk)).data.proposals[0].progress, "completed");

    await store.db.insert(domainRecords).values({ id: uid(), organizationId: a.id, fieldId: field, kind: "water_balance", createdBy: actor.id,
      data: { geometryVersion: revision, result: { currency: "TRY", scenarios: [
        { name: "A", volumeM3: 100, costMinor: 70000, stressDays: 4 }, { name: "B", volumeM3: 70, costMinor: 49000, stressDays: 6 },
      ] } } });
    const scenarios = await call("/api/v1/assistant/brief?locale=en&screen=scenarios&fieldId=" + field);
    assert.match(scenarios.data.findings[0].detail, /-30 m³.*\+2 stress days.*210/);
    const reportId = uid();
    await store.db.insert(reports).values({ id: reportId, fieldId: field, organizationId: a.id,
      state: "completed", snapshot: { analysisId: selected, geometryVersion: "older-boundary" },
      createdBy: actor.id, requestKey: uid() });
    const reportBrief = "/api/v1/assistant/brief?locale=en&screen=reports&fieldId=" + field + "&reportId=" + reportId;
    const [reportFact] = (await call(reportBrief)).data.findings;
    assert.equal(reportFact.fact.source, "report:" + reportId);
    assert.match(reportFact.detail, /Archived field boundary/);
    assert.ok(reportFact.detail.includes(selected));
    await assert.rejects(call(reportBrief, other), (error: DomainError) => error.status === 404);

    const stale = (await call("/api/v1/assistant/proposals", context, task)).data;
    await store.db.update(farmRecords).set({ body: JSON.stringify({ ...data, geometry: null }) }).where(eq(farmRecords.id, field));
    assert.ok((await call(desk)).data.proposals.find((item: {id: string}) => item.id === stale.id).staleBoundary);
    await assert.rejects(call(`/api/v1/assistant/proposals/${stale.id}/confirm`, context, { approval: true }),
      (error: DomainError) => error.code === "GEOMETRY_CHANGED");
    await assert.rejects(call(briefPath + "&analysis=" + selected), (error: DomainError) => error.status === 404);
    const changed = await call("/api/v1/assistant/brief?locale=en&screen=scenarios&fieldId=" + field);
    assert.equal(changed.data.findings[0].code, "scenario-input");
  } finally { await store.close(); }
});

test("Filiz confirmation queues one assessment and the learning worker publishes its result", async () => {
  const store = await createStore({ migrate: true });
  const prior = process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED = "true";
  try {
    const actor = { id: uid(), name: "Queue fixture", email: "filiz-queue@example.invalid", emailVerified: true };
    await store.db.insert(user).values(actor);
    const org = await createOrganization(store.db, actor, { name: "Filiz queue fixture" });
    const context = await resolveContext(store.db, actor, org.id);
    const fieldId = uid();
    await store.db.insert(farmRecords).values({ id: fieldId, organizationId: org.id, kind: "field", body: JSON.stringify(data) });
    const call = async (route: string, body?: Record<string, unknown>, scope = context) => {
      const url = new URL("/api/v1/assistant/" + route, "http://localhost");
      const method = body ? "POST" : "GET";
      const response = await assistantRoutes({ db: store.db, context: scope, url, path: url.pathname,
        options: { store, baseURL: url.origin, secret: "test" }, body: body ?? {}, method, request: new Request(url, { method }) });
      return response!.json();
    };
    const route = "work-desk?fieldId=" + fieldId;
    const payload = { kind: "assess", payload: { fieldId } };
    const drafts = [await call("proposals", payload), await call("proposals", payload)];
    assert.equal((await call(route)).learning.queued, 0);
    assert.ok(!(await call(route, undefined, { ...context, role: "viewer" })).available.includes("assess"));
    const confirm = (draft: {id: string}) => call("proposals/" + draft.id + "/confirm", {});
    const first = await confirm(drafts[0]);
    assert.equal((await confirm(drafts[0])).resultId, first.resultId);
    assert.equal((await confirm(drafts[1])).resultId, first.resultId);
    assert.equal((await call(route)).learning.queued, 1);
    assert.equal(await workTriggeredAssessments(store, org.id, assess), true);
    assert.equal(await workTriggeredAssessments(store, org.id, assess), false);
    const desk = await call(route);
    assert.equal(desk.learning.queued, 0);
    assert.ok(desk.learning.checkedAt);
    assert.deepEqual(desk.proposals.map((item: { progress: string }) => item.progress), ["applied", "applied"]);
  } finally {
    if (prior === undefined) delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED = prior;
    await store.close();
  }
});

test("Filiz persists only sufficiently recent and comparable vegetation signals, with one event per observation", async () => {
  const store = await createStore({ migrate: true });
  try {
    const actor = { id: uid(), name: "Fixture user", email: "filiz-signal@example.invalid", emailVerified: true };
    await store.db.insert(user).values(actor);
    const org = await createOrganization(store.db, actor, { name: "Filiz signal fixture" });
    const ids = Array.from({ length: 4 }, uid);
    const field = uid();
    const manifest: Manifest = {
      geometry: revision, synthetic: false, day, crop: null, seasons: [], fieldEvidence: [], feedback: [],
      series: { NDVI: [8, 13, 18, 24].map((date, i) => ({
        id: ids[i]!, day: "2026-11-" + String(date).padStart(2, "0"), mean: .8 - .14 * i, coverage: .9, cohort: "fixture",
      })), NDMI: [] },
    };
    const result = evaluateParcel(manifest);
    assert.equal(result.rating, "inspect");
    assert.equal(satelliteCheck(result, day)?.id, ids[3]);
    assert.equal(satelliteCheck(result, "2026-12-09"), null);
    assert.equal(satelliteCheck(result, "2026-11-20"), null);
    assert.equal(satelliteCheck(evaluateParcel({ ...manifest, synthetic: true }), day), null);
    const now = new Date(day + "T10:00:00Z");
    assert.equal(await publishFilizCoverSignal(store.raw, org.id, field, manifest, result, now), true);
    assert.equal(await publishFilizCoverSignal(store.raw, org.id, field, manifest, result, now), false);
    const notices = await store.db.select().from(farmNotifications);
    assert.equal(notices.length, 1);
    assert.equal(notices[0]!.organizationId, org.id);
    assert.equal(notices[0]!.fieldId, field);
    assert.equal(notices[0]!.jobId, ids[3]);
  } finally { await store.close(); }
});

