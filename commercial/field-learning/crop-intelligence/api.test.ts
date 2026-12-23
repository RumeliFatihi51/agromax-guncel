import assert from "node:assert/strict";
import test from "node:test";
import { createCommercialApplication } from "../../app";
import { farmRecords } from "../../db/schema";
import { createStore } from "../../db/store";
import { uid } from "../../organizations/service";
import { encryptedBackup, restoreEncryptedBackup } from "../../operations/backup";
import { scoped } from "../../terra-brain/service";
import { addDays } from "../water-pilot";
import { geometry } from "../water-pilot-fixture";
import { cropCatalog } from "./catalog";
import { surveyProtocol, weather } from "./test-fixture";
import { workDailyCropDecisions } from "../crop-decisions/worker";
import { businessDay } from "../../operations/farm-planner";

const host = "http://localhost:5189";
const key = "grain-maize-fao56-v1";
const cropPath = "/api/v1/field-learning/crop-intelligence";
const day = new Date().toISOString().slice(0, 10);
const past = (days: number) => addDays(day, -days);
const next = (days: number) => addDays(day, days);
const boundaryShape = { type: "Polygon", coordinates: [[
  [27.5011, 41.2515], [27.5026, 41.2515], [27.5026, 41.2534], [27.5011, 41.2534], [27.5011, 41.2515],
]] };
const context = { source: "İzole kabul ölçüm defteri", method: "Yazılım kabul test girdisi", consent: true };
const point = [27.502, 41.252];
const stage = { development: past(1), mid: next(8), late: next(24), end: next(34),
  source: "İzole saha takvimi", cultivar: "Dane deneme örneği", permission: true };
const narrow = past(5);
const settings = { thresholdFraction: .55, efficiency: .80, baseTemperature: 10 };

test("crop profile flows from the zone model to shared cards, scenario replay sources and Filiz facts", async () => {
  const previous = process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  const driver=process.env.AGROMAX_POSTGRES_DRIVER;
  const connection=process.env.AGROMAX_TEST_CROP_CHAIN_POSTGRES;
  if(connection){
    const url=new URL(connection);
    assert.ok(["127.0.0.1","localhost","[::1]"].includes(url.hostname)&&/^\/agromax_crop_chain_test(?:_[a-z0-9]+)?$/.test(url.pathname),
      "Use disposable local PostgreSQL for crop decision tests.");
    process.env.AGROMAX_POSTGRES_DRIVER="pg";
  }
  process.env.AGROMAX_FIELD_LEARNING_ENABLED = "true";
  const store = await createStore({ url:connection,migrate: true });
  try {
    const app = await createCommercialApplication({ store, baseURL: host, secret: "crop-scoped-api-test-not-a-production-secret",
      rateLimit: false, enforceQuota: false });
    async function raw(path: string, cookie = "", payload?: unknown) {
      const res = await app.handle(new Request(host + path, {
        method: payload === undefined ? "GET" : "POST",
        headers: { Cookie: cookie, Origin: host, "Content-Type": "application/json" },
        ...(payload !== undefined && { body: JSON.stringify(payload) }),
      }));
      const json = res.headers.get("content-type")?.includes("json");
      return { code: res.status, value: json ? await res.json() : await res.text(),
        cookie: res.headers.getSetCookie().map(value => value.split(";")[0]).join("; ") };
    }
    const owner = (await raw("/api/guest", "", {})).cookie;
    const outsider = (await raw("/api/guest", "", {})).cookie;
    async function route(path: string, payload?: unknown, expected = 200, cookie = owner) {
      const response = await raw(path, cookie, payload);
      assert.equal(response.code, expected, JSON.stringify(response.value));
      return response.value;
    }
    const org = (await route("/api/v1/bootstrap")).organizations[0].id;
    const field = uid();
    await store.db.insert(farmRecords).values({
      id: field, kind: "field", organizationId: org,
      body: JSON.stringify({ name: "Dane mısır test parseli", geometry, crop: "Dane mısır", location: "Tekirdağ" }),
    });
    const fieldPath = "/api/v1/fields/" + field + "/learning/crop-intelligence";
    const twins = "/api/v1/fields/" + field + "/learning/zone-twins";
    const before = await route(fieldPath);
    assert.equal(before.overview.profileAvailable, cropCatalog[key].label);
    assert.equal(before.overview.regions.length, 0);

    const { fieldRevision } = await route(twins);
    const { boundary } = await route(twins, { name: "Dane mısır bölgesi", fieldRevision, boundary: { type: "drawn", shape: boundaryShape } }, 201);
    const zonePath = twins + "/" + boundary.zone;
    const entry = { boundary: boundary.id, sowing: past(6), settings, research: { profile: key, stages: stage } };
    const bad = await route(zonePath + "/seasons", { ...entry, research: { ...entry.research, profile: "sunflower-fao56-v1" } }, 422);
    assert.equal(bad.code, "ZONE_CROP_CALENDAR");
    const opened = await route(zonePath + "/seasons", entry, 201);
    assert.equal(opened.season.cropConfiguration.kc.mid, 1.2);
    const season = opened.season.id;
    const scope = { boundary: boundary.id, season };
    const root = fieldPath + "/" + boundary.zone;
    const params = "?" + new URLSearchParams(scope);
    const write = (data: object) => route(zonePath + "/inputs", { ...scope, ...context, observedOn: past(1), ...data }, 201);
    await write({ kind: "soil", value: { date: narrow, point, rootDepthCm: 100, fieldCapacity: .30, wiltingPoint: .15 } });
    await write({ kind: "moisture", value: { date: narrow, point, timing: "day_end", layers: [{ topCm: 0, bottomCm: 100, fraction: .22 }] } });
    const days = [-4, -3, -2, -1].map(next);
    await write({ kind: "weather", point, rows: days.map(date => weather(date, 5, 0)) });
    await write({ kind: "irrigation", rows: days.map(date => ({ date, grossMm: 0 })) });
    await write({ kind: "forecast", observedOn: day, rows: [day, next(1), next(2)].map(date => weather(date, 5, 0)) });

    const today = (await route(fieldPath)).overview;
    assert.equal(today.priority.name, "Dane mısır bölgesi");
    assert.ok(Math.abs(today.priority.depletionMm - 85.944691) < 1e-6);
    assert.equal(today.priority.action, "check_soil_moisture");
    assert.equal(today.verifiedForOperations, false);
    const view = (await route(root + params)).view;
    assert.equal(view.state, "available");
    assert.equal(view.stage.key, "development");
    assert.equal(view.root.mm, today.priority.depletionMm);
    const facts = await route("/api/v1/assistant/facts?locale=tr&fieldId=" + field);
    const fact = facts.facts.find((row: { id: string }) => row.id === "crop-zone-" + boundary.zone);
    assert.equal(fact.source, "zone-assessment:" + today.priority.assessment);
    assert.match(fact.text, /85\.944691 mm/);

    const plans = { ...scope, horizon: 3, a: [], b: [{ date: next(1), grossMm: 18 }],
      rates: { waterMinorPerM3: 330, setupMinor: 1600 } };
    const first = (await route(root + "/scenarios", plans)).options;
    assert.ok(first.b.finalMm < first.a.finalMm);
    assert.ok(first.b.amountMinor > 0);
    assert.equal(first.a.maxResidualMm, 0);
    assert.equal(first.operatingPermissions, "research_only");
    assert.equal(view.evidence.exactZeroDays, 4);
    assert.equal(view.evidence.forecasts[2].ready, false);
    assert.equal(view.evidence.forecasts[0].ready, true);
    const optimized = (await route(root + "/scenarios", { ...plans, search: {
      maxCostMinor: 30000, maxGrossM3: 20, maxVisits: 2, allowedDays: [day, next(1)], depthsMm: [5, 15, 45],
    } })).options;
    assert.equal(optimized.search.status, "evaluated");
    assert.ok(optimized.search.rejected.water > 0);
    assert.ok(optimized.search.recommended.grossM3 <= 20);
    assert.equal(optimized.search.recommended.cases.length, 3);
    const savedScenario = (await route(root + "/save-scenario", { ...plans, expected: first.digest }, 201)).saved;
    assert.equal((await route(root + "/save-scenario", { ...plans, expected: first.digest }, 201)).saved.id, savedScenario.id);
    assert.equal((await route(root + "/scenarios" + params)).items[0].id, savedScenario.id);
    assert.equal((await route(root + "/scenarios/" + savedScenario.id + params)).saved.result.digest, first.digest);
    assert.equal((await route(root + "/save-scenario", { ...plans, expected: "f".repeat(64) }, 409)).code, "CROP_SCENARIO_STALE");
    const check = { ...scope, assessment: today.priority.assessment, date: day };
    const task = (await route(root + "/check-task", check, 201)).task;
    assert.equal(task.source.zone, boundary.zone);
    assert.equal((await route(root + "/check-task", check, 201)).task.id, task.id);
    assert.equal((await route(root + "/check-task", { ...check, date: next(15) }, 422)).code, "CROP_CHECK_DATE");
    await route(root + "/check-task", check, 404, outsider);
    assert.equal((await route(root + "/scenarios", plans)).options.digest, first.digest);
    assert.equal((await route(root + "/scenarios", { ...plans, horizon: 7 }, 422)).code, "CROP_SCENARIO_WEATHER");
    assert.equal((await route(root + "/scenarios", { ...plans, b: [...plans.b, ...plans.b] }, 422)).code, "CROP_SCENARIO_DATES");
    await route(fieldPath, undefined, 404, outsider);
    await route(root + params, undefined, 404, outsider);

    const catalog = await route(cropPath);
    assert.equal(catalog.profiles.length, 3);
    const [year] = day.split("-");
    const oldYear = Number(year) - 1;
    const studyInput = { profile: key, title: "Dane ürünü bağımsız saha sınaması", assessor: "Saha test sorumlusu",
      scope: "Kök bölgesi örnekleme sahaları ve şu yöntem", surveyProtocol,
      calibrationThrough: oldYear + "-12-31", validationFrom: next(1), validationThrough: next(200), evidenceUsePermission: true,
      acceptance: { maximumMaeMm: 8, maximumAbsoluteBiasMm: 4, minimumImprovementFraction: .1, maxGroupRegressionMm: 2 } };
    const { protocol } = await route(cropPath, studyInput, 201);
    assert.equal((await route(cropPath, studyInput, 201)).protocol.id, protocol.id);
    const enrollmentInput = { ...scope, protocol: protocol.id, expected: protocol.digest, arm: "validation" };
    // End-of-year execution keeps this case deterministic by distinguishing the sowing season from the forward year.
    if (day.slice(0, 4) === studyInput.validationFrom.slice(0, 4) && narrow.slice(0, 4) === day.slice(0, 4)) {
      const { enrollment } = await route(root + "/enroll", enrollmentInput, 201);
      const repeat = await route(root + "/enroll", enrollmentInput, 201);
      assert.equal(repeat.enrollment.id, enrollment.id);
      const refresh = await route(root + "/refresh", { ...scope, enrollment: enrollment.id, expected: enrollment.digest });
      assert.equal(refresh.daily.status, "waiting_calibration");
    }
    const protocolPath = cropPath + "/" + protocol.id;
    const fit = await route(protocolPath + "/fit", { expected: protocol.digest });
    assert.equal(fit.fit.status, "needs_calibration_data");
    assert.equal((await route(protocolPath+"/fit",{expected:protocol.digest})).attempt,fit.attempt);
    const history=(await route(protocolPath)).attempts;
    assert.equal(history.length,1);
    assert.equal(history[0].payload.status,"needs_calibration_data");
    const review = (await route(protocolPath + "/reports")).review;
    assert.equal(review.summary.status, "needs_review_or_evidence");
    const { saved } = await route(protocolPath + "/reports", { expected: protocol.digest }, 201);
    assert.equal((await route(protocolPath + "/fit-evidence")).evidence.locked, false);
    assert.equal((await route(protocolPath + "/reports/" + saved.id + "/evidence")).evidence.total, 0);
    const reportCsv = await route(protocolPath + "/reports/" + saved.id + "/csv");
    assert.match(reportCsv, /independent_blocks/);
    const decision = { report: saved.id, expected: saved.digest, previous: null, action: "endorse_research",
      reason: "Test alanında bilimsel kabul kapısını sınama." };
    assert.equal((await route(protocolPath + "/decisions", decision, 422)).code, "CROP_REVIEW_GATE");
    const paused = await route(protocolPath + "/decisions", { ...decision, action: "pause" }, 201);
    assert.equal(paused.decision.action, "pause");
    await route(protocolPath, undefined, 404, outsider);

    const chain="/api/v1/fields/"+field+"/learning/decision-chain";
    const pending=(await route(chain)).priority;
    assert.equal(pending.action,"check_soil_moisture");
    assert.equal(pending.id,(await route(fieldPath)).sharedDecision.id);
    const decisionUrl=chain+"/"+pending.id;
    const shared=await route(decisionUrl);
    assert.equal(shared.validity.state,"current");
    assert.equal(shared.decision.snapshot.season.stage,"development");
    assert.equal(shared.decision.snapshot.root.depletionMm,today.priority.depletionMm);
    assert.equal(shared.scenarios[0].id,savedScenario.id);
    assert.equal(shared.scenarios[0].costB,first.b.amountMinor);
    await route(decisionUrl,undefined,404,outsider);
    const brief=await route("/api/v1/assistant/brief?screen=twin&fieldId="+field+"&cropDecision="+pending.id);
    const sharedFact=brief.findings.find((item:{code:string})=>item.code==="crop-decision-chain");
    assert.equal(sharedFact.fact.source,"crop-decision:"+pending.id);

    const fieldDay=businessDay();
    const jobInput={expected:shared.decision.digest,day:fieldDay,start:480,minutes:30,team:"İzole Saha ekibi"};
    const created=(await route(decisionUrl+"/check",jobInput,201)).job;
    assert.equal((await route(decisionUrl+"/check",jobInput,201)).job,created);
    await route(decisionUrl+"/check",{...jobInput,expected:"f".repeat(64)},409);
    const operation="/api/v1/farm-operations";
    const approved=await route(operation,{action:"schedule",id:created,mutation:uid(),revision:1,
      slot:{day:fieldDay,start:480},limits:{water:null,cost:null}});
    assert.equal(approved.row.state,"approved");
    const completed=await route(operation,{action:"observe",id:created,mutation:uid(),revision:approved.row.revision,
      outcome:{observedOn:fieldDay,minutes:24,water:null,cost:75,observation:"Kök profili yerinde kontrol edildi.",finding:"inconclusive",
        moisture:28,depthCm:100,checklist:{site:true,measurement:true},photo:null}});
    assert.equal(completed.row.state,"completed");
    assert.equal((await route(decisionUrl)).jobs[0].outcome.moisture,28);
    const scopedNotices=() => scoped(store,org,async tx=>(await tx.query(`
      select job_id as id from farm_notifications where user_id=$1 and field_id=$2 and type='crop_chain'
    `,[org,field])).rows);
    const notices=await scopedNotices();
    assert.equal(notices.length,1);
    await write({kind:"moisture",value:{date:past(1),point,timing:"day_end",layers:[{topCm:0,bottomCm:100,fraction:.28}]}});
    const newer=(await route(chain)).priority;
    assert.notEqual(newer.id,pending.id);
    assert.equal(newer.action,"inspect_water_disagreement");
    assert.equal(newer.root.depletionMm,today.priority.depletionMm);
    assert.ok(Math.abs(newer.root.measured.minimumMm-20)<1e-6);
    assert.equal((await route(chain+"/"+newer.id)).decision.previous,pending.id);
    const updated=await route(chain+"/"+newer.id);
    assert.equal(updated.latestOutcome.decision,pending.id);
    assert.equal(updated.sourceChanges.before,"check_soil_moisture");
    assert.equal(updated.sourceChanges.added.length,1);
    assert.equal((await route(decisionUrl)).validity.head,newer.id);
    assert.equal((await route(decisionUrl)).jobs[0].state,"completed");
    await route(decisionUrl+"/check",jobInput,409);
    assert.equal((await scopedNotices()).length,notices.length+1);
    await route(zonePath+"/assessments",scope,201);
    assert.equal((await scopedNotices()).length,notices.length+1);
    assert.equal(await workDailyCropDecisions(store,org,async()=>next(1)+"T10:00:00.000000Z"),true);
    assert.equal(await workDailyCropDecisions(store,org,async()=>next(1)+"T11:00:00.000000Z"),false);

    // A known boundary stays archived while current cross-app cards stop quoting its values.
    await route(zonePath + "/archive", { previous: boundary.id, fieldRevision, reason: "Bölge eski sürüm olarak tutuluyor." });
    assert.equal((await route(fieldPath)).overview.priority, null);
    assert.equal((await route(chain)).priority,null);
    assert.equal((await route(decisionUrl)).validity.state,"outside_current_scope");
    assert.equal((await route(root + params)).view.state, "historical");
    assert.equal((await route(root + "/scenarios/" + savedScenario.id + params)).saved.result.digest, first.digest);

    const secret = "backup-key-used-only-in-crop-validation-tests";
    const backup = await encryptedBackup(store, secret);
    const target = await createStore({ migrate: true });
    try {
      await restoreEncryptedBackup(target, backup.bytes, secret);
      const restored = await scoped(target, org, tx =>
        tx.query("select report->'digest' as digest from field_learning.crop_reports where org_id=$1 and id=$2", [org, saved.id]));
      assert.equal(restored.rows[0]?.digest, saved.digest);
      const chainCopies=await scoped(target,org,tx=>tx.query(`
        select digest from field_learning.crop_decision_chains where org_id=$1 and field_id=$2 and id=$3
      `,[org,field,pending.id]));
      assert.equal(chainCopies.rows[0]?.digest,shared.decision.digest);
    } finally { await target.close(); }
    await store.transaction(async tx=>{
      await tx.query("create role agromax_crop_chain_reader");
      await tx.query("grant usage on schema field_learning to agromax_crop_chain_reader");
      await tx.query("grant select on field_learning.crop_decision_chains,field_learning.crop_decision_scenarios to agromax_crop_chain_reader");
      await tx.query("set local role agromax_crop_chain_reader");
      await tx.query("select set_config('agromax.terra_org',$1,true)",[org]);
      const accepted=(await tx.query("select count(*)::int as n from field_learning.crop_decision_chains")).rows[0]?.n;
      assert.ok(Number(accepted)>1);
      await tx.query("select set_config('agromax.terra_org',$1,true)",[uid()]);
      assert.equal((await tx.query("select count(*)::int as n from field_learning.crop_decision_chains")).rows[0]?.n,0);
      assert.equal((await tx.query("select count(*)::int as n from field_learning.crop_decision_scenarios")).rows[0]?.n,0);
      await tx.query("reset role");
      await tx.query("drop owned by agromax_crop_chain_reader");
      await tx.query("drop role agromax_crop_chain_reader");
    });
  } finally {
    if (previous === undefined) delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED = previous;
    if(driver===undefined)delete process.env.AGROMAX_POSTGRES_DRIVER;
    else process.env.AGROMAX_POSTGRES_DRIVER=driver;
    await store.close();
  }
});
