import assert from "node:assert/strict";
import test from "node:test";
import { createCommercialApplication } from "../app";
import { createStore } from "../db/store";
import { farmJobs, farmRecords } from "../db/schema";
import { uid } from "../organizations/service";
import { geometryHash } from "../../server/analysis-jobs.js";
import { encryptedBackup, restoreEncryptedBackup } from "../operations/backup";
import { workDecisionMemory } from "./memory-worker";
import { scoped } from "../terra-brain/service";
import { assess } from "./service";
import { notifyFieldLearning, workTriggeredAssessments } from "./reassessment-queue";
import { discoveryDetail } from "./discovery-store";
import { discoveryDigest, evaluateDiscovery, type DiscoveryInput } from "./discovery-engine";

const day = (offset = 0) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const fieldDay = () => new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul"}).format(new Date());
const shape = { type: "Polygon", coordinates: [[[27, 41], [27.005, 41], [27.005, 41.005], [27, 41.005], [27, 41]]] };
const fixture = (): DiscoveryInput => ({
  geometry: geometryHash(shape), synthetic: false,
  signal: { analysis: "test", day: day(-1), cohort: "test", coverage: .93, change: -.086,
    region: { job: "test-job", id: "region-1", point: [27, 41], reference: [27.002, 41.002], pixels: 32, change: -.11 } },
  irrigation: [], weather: [], measurements: [], past: [], season: null,
  moistureProxy: { analysis: "test", day: day(-1), cohort: "test", coverage: .93, change: -.12 }, checks: [],
});

test("NDMI remains context and paired readings of different signs preserve disagreement", () => {
  const input = fixture();
  const first = evaluateDiscovery(input);
  assert.equal(first.hypotheses[0]?.status, "open");
  assert.equal(first.controls[0]?.key, "cover");
  const cover = { id: "cover", day: day(), received: new Date().toISOString(),
    metric: "vegetation_cover" as const, target: 38, comparison: 68, depthCm: null, method: "quadrats" };
  input.measurements.push(cover, { ...cover, id: "same-duplicate" });
  let result = evaluateDiscovery(input);
  assert.equal(result.status, "difference_observed");
  assert.equal(result.controls[0]?.key, "moisture");
  assert.equal(result.hypotheses[1]?.evidence.filter(item => item.source === cover.id || item.source === "same-duplicate").length, 1);
  input.measurements.push({ ...cover, id: "opposite", target: 84, method: "quadrats" });
  result = evaluateDiscovery(input);
  assert.equal(result.status, "conflicting");
  assert.equal(discoveryDigest(result), discoveryDigest(JSON.parse(JSON.stringify(result))));
  input.signal.region = null;
  assert.equal(evaluateDiscovery(input).status, "needs_field_check");
});

test("assessments open durable investigations, worker applies exact paired data, and archives retain frozen results", async () => {
  const old = process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED = "true";
  const store = await createStore({ migrate: true });
  try {
    const base = "http://localhost:5180";
    const app = await createCommercialApplication({store,baseURL:base,secret:"isolated-test-discovery-random-long-value",rateLimit:false,enforceQuota:false});
    async function call(path: string, cookie = "", body?: unknown) {
      const result = await app.handle(new Request(base + path, { method: body === undefined ? "GET" : "POST",
        headers: { Cookie: cookie, Origin: base, "Content-Type": "application/json" },
        ...(body !== undefined && { body: JSON.stringify(body) }) }));
      return { status: result.status, data: await result.json(), headers: result.headers,
        cookie: result.headers.getSetCookie().map(c => c.split(";")[0]).join("; ") };
    }
    const owner = (await call("/api/guest", "", {})).cookie;
    const outsider = (await call("/api/guest", "", {})).cookie;
    const org = (await call("/api/v1/bootstrap", owner)).data.organizations[0].id;
    const field = uid(), analysis = uid(), geometry = geometryHash(shape);
    const record = { id: field, body: JSON.stringify({ name:"Isolated discovery test", geometry:shape, crop:"wheat" }) };
    await store.db.insert(farmRecords).values({ ...record, organizationId:org, kind:"field" });
    const scope = { org, field, geometry };
    const path = "/api/v1/fields/" + field + "/learning";
    const discovery = path + "/discovery";
    const observed = day(-1);
    assert.deepEqual((await call(discovery, owner)).data.cases, []);
    await store.db.insert(farmJobs).values({ id:analysis, organizationId:org, fieldId:field, geometryHash:geometry,
      snapshot:"{}", state:"completed", createdAt:new Date().toISOString(),
      result:JSON.stringify({provider:"fixture",method:"isolated-discovery-test",resolution:20,
        observations:Array.from({length:7},(_,i)=>({from:day(-25+4*i), stats:{NDVI:{mean:.8-i*.046,coverage:.91}, NDMI:{mean:.55-i*.04,coverage:.91}}}))}) });
    const run = await scoped(store,org,tx=>assess(tx,org,record));
    const first = await call(discovery, owner);
    assert.equal(first.status, 200, JSON.stringify(first.data));
    assert.equal(first.data.cases.length, 1);
    const casePath = discovery + "/" + first.data.cases[0].id;
    const initial = (await call(casePath, owner)).data;
    assert.equal(initial.reproducible,true);
    assert.equal(initial.review.result.status,"needs_field_check");
    assert.equal(initial.review.manifest.signal.analysis,analysis);
    assert.equal(initial.review.manifest.signal.region,null);
    const brief = await call("/api/v1/assistant/brief?screen=intelligence&fieldId=" + field, owner);
    assert.equal(brief.status,200,JSON.stringify(brief.data));
    const filiz = brief.data.findings.find((finding:{code:string})=>finding.code==="discovery-check");
    assert.equal(filiz.fact.source,"discovery:"+initial.study.id);
    assert.deepEqual(filiz.link.query,{metric:"discovery",analysis:initial.study.id});
    assert.equal((await call(casePath,outsider)).status,404);
    assert.equal((await call(casePath + "/check",owner,{day:day(-3),finding:"inconclusive",note:"Earlier unrelated observation"})).status,422);
    const reviewContent = {day:day(),finding:"no_delivery_issue",note:"Observed a continuous distribution along the visible line"};
    const updated = await call(casePath + "/check",owner,reviewContent);
    assert.equal(updated.status,201,JSON.stringify(updated.data));
    assert.equal(updated.data.review.result.hypotheses[0].status,"weakened");
    assert.equal(updated.data.changes[0].before,"open");
    const repeated = await call(casePath + "/check",owner,reviewContent);
    assert.equal(repeated.data.review.id,updated.data.review.id);
    assert.equal(repeated.data.history.length,2);

    const spatial = uid();
    await scoped(store,org,async tx=>{
      const recipe = { frames:[{}, {}, {day:observed,analysis}] };
      const result = {state:"ready",commonCoverage:.91,grid:{bounds:[0,0,100,100],width:4,height:4,resolution:[25,25]},regions:[fixture().signal.region && {...fixture().signal.region,cellRuns:[[0,1,3]],
        point:[27,41],meanChange:-.12,comparison:{point:[27.002,41.002]}}]};
      await tx.query(`insert into field_learning.spatial_jobs(id,org_id,field_id,run_id,geometry,fingerprint,manifest,result,state)
        values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,'ready')`,
      [spatial,org,field,run.id,geometry,"test-spatial",JSON.stringify(recipe),JSON.stringify(result)]);
      await notifyFieldLearning(tx,{...scope,source:spatial,kind:"spatial_analysis"});
    });
    const work = () => workTriggeredAssessments(store,org,assess);
    assert.equal(await workTriggeredAssessments(store,org,async (tx, tenant, locked)=>{
      await assess(tx,tenant,locked);
      throw new Error("simulated interruption after computing a new review");
    }),true);
    const interrupted=(await call(casePath,owner)).data;
    assert.equal(interrupted.review.id,updated.data.review.id);
    await scoped(store,org,tx=>tx.query("update field_learning.reassessment_signals set eligible_at=clock_timestamp() where org_id=$1 and field_id=$2",[org,field]));
    assert.deepEqual((await Promise.all([work(), work()])).sort(),[false,true]);
    const zoomed = (await call(casePath,owner)).data;
    assert.equal(zoomed.review.manifest.signal.region.job,spatial);
    assert.equal(zoomed.review.result.controls[0].key,"cover");
    const architect=path+"/architect";
    const view=await call(architect,owner);
    assert.equal(view.status,200);
    assert.equal(view.data.findings[0].region.job,spatial);
    assert.deepEqual(view.data.findings[0].region.runs,[[0,1,3]]);
    assert.equal((await call(architect,outsider)).status,404);
    const linked=await call(architect+"?study="+initial.study.id,owner);
    assert.equal(linked.data.findings.length,1);
    assert.equal(linked.data.findings[0].id,initial.study.id);
    assert.equal((await call(architect+"?study=invalid",owner)).status,422);
    const sector=await call("/api/v1/assistant/brief?screen=field-studio&fieldId="+field+"&discovery="+initial.study.id,owner);
    assert.equal(sector.status,200);
    assert.equal(sector.data.findings[0].code,"architect-discovery");
    await scoped(store,org,async tx=>{
      const measured=uid();
      await tx.query(`insert into field_learning.spatial_measurements(id,org_id,field_id,job_id,region_id,actor_id,metric,measured_on,payload)
        values($1,$2,$3,$4,'region-1','fixture','vegetation_cover',$5,$6::jsonb)`,
      [measured,org,field,spatial,day(),JSON.stringify({method:"quadrats",target:44,comparison:76,depthCm:null})]);
      await notifyFieldLearning(tx,{...scope,source:measured,kind:"measurement"});
      const oldManifest=initial.review.manifest;
      const oldAgain = await discoveryDetail(tx,scope,initial.study.id,initial.review.cutoff,initial.review.id);
      assert.deepEqual(oldAgain.review.manifest,oldManifest);
    });
    assert.equal(await work(),true);
    const paired = (await call(casePath,owner)).data;
    assert.equal(paired.review.result.status,"difference_observed");
    assert.equal(paired.review.result.controls[0].key,"moisture");
    assert.equal(paired.review.manifest.measurements.length,1);
    const regions=path+"/decision-memory/regions";
    for (let step=0; step<40 && await workDecisionMemory(store,org);step++) {}
    const history=await call(regions+"?domain=discovery",owner);
    assert.equal(history.status,200,JSON.stringify(history.data));
    const measurement=history.data.items.find((row:{reason:string})=>row.reason==="matched_region_measurement");
    const events=await scoped(store,org,tx=>tx.query("select kind,source,state,payload from field_learning.platform_events where org_id=$1 and field_id=$2",[org,field]));
    assert.ok(measurement,JSON.stringify(events.rows));
    assert.equal(measurement.before.id,zoomed.review.id);
    assert.equal(measurement.after,null);
    assert.deepEqual(measurement.control.target,[27,41]);
    const publication=history.data.items.find((row:{after?:{id:string}})=>row.after?.id===paired.review.id);
    assert.equal(publication.before.id,zoomed.review.id);
    assert.equal(publication.after.resultDigest,paired.review.resultDigest);
    assert.equal(publication.after.verified,true);
    assert.equal((await call(regions+"?item="+publication.id,owner)).data.item.digest,publication.digest);
    assert.equal((await call(regions+"?event="+publication.event,owner)).data.items.length,1);
    assert.equal((await call(regions+"?item="+publication.id,outsider)).status,404);
    async function publish(coverage:number,method="isolated-discovery-test",sample=false) {
      const source=uid();
      await store.db.insert(farmJobs).values({ id:source,organizationId:org,fieldId:field,geometryHash:geometry,
        snapshot:"{}",state:"completed",createdAt:new Date().toISOString(),
        result:JSON.stringify({provider:"fixture",method,resolution:20,demo:sample,
          observations:[{from:day(),stats:{NDVI:{mean:.58,coverage}}}]}) });
      return source;
    }
    const comparable=await publish(.91);
    const lowCoverage=await publish(.42);
    const differentMethod=await publish(.91,"another-processing-chain");
    const sample=await publish(.91,"isolated-discovery-test",true);
    for(let step=0;step<40&&await workDecisionMemory(store,org);step++) {}
    const imagery=(await call(regions+"?domain=discovery",owner)).data.items;
    const receipt=(source:string)=>imagery.find((item:{origin:string})=>item.origin===source);
    assert.equal(receipt(comparable)?.reason,"comparable_follow_up");
    assert.equal(receipt(comparable).state,"review");
    assert.equal(receipt(comparable).sourceQuality.coverage,.91);
    assert.equal(receipt(comparable).after,null);
    assert.equal(receipt(lowCoverage)?.reason,"imagery_limited");
    assert.equal(receipt(lowCoverage).state,"context");
    assert.equal(receipt(differentMethod)?.reason,"imagery_method_changed");
    assert.equal(receipt(sample),undefined);
    const exported = await call(casePath + "/export?version=" + initial.review.id, owner);
    assert.ok(exported.headers.get("content-disposition")?.includes(".json"));
    assert.deepEqual(exported.data.review.manifest, initial.review.manifest);
    assert.equal(exported.data.reproducible,true);

    const operations="/api/v1/farm-operations";
    const plan={title:"Discovery kaynaklı kontrol",kind:"inspection",day:fieldDay(),start:540,minutes:45,
      team:"Ekip",equipment:"",priority:3,water:0,cost:50,maxRain:null,dependency:null,notes:""};
    const draft=await call(operations,owner,{action:"create",mutation:uid(),field,study:initial.study.id,point:"reference",plan});
    assert.equal(draft.status,201,JSON.stringify(draft.data));
    const operation=draft.data.row.id;
    assert.deepEqual(draft.data.row.plan.source.coordinates,[27.002,41.002]);
    assert.equal(draft.data.row.plan.source.analysis,analysis);
    assert.equal((await call(operations+"/"+operation,outsider)).status,404);
    assert.equal((await call(operations,owner,{action:"schedule",id:operation,revision:1,mutation:uid(),
      limits:{water:0,cost:100},slot:{day:plan.day,start:540}})).status,200);
    const completion=await call(operations,owner,{action:"observe",id:operation,revision:2,mutation:uid(),
      outcome:{observedOn:plan.day,minutes:40,water:0,cost:40,observation:"Kontrol noktasında saha ölçümü kaydedildi.",
        finding:"inconclusive",moisture:30,depthCm:20,photo:null,checklist:{site:true,measurement:true}}});
    assert.equal(completion.status,200,JSON.stringify(completion.data));
    assert.equal(completion.data.row.state,"completed");
    assert.match(completion.data.row.outcome.learning,/değerlendirmeye iletildi/);
    assert.equal(await work(),true);
    const evaluated=await call(casePath,owner);
    assert.ok(evaluated.data.review.manifest.checks.some((row:{note:string})=>row.note?.includes("saha ölçümü")));

    const passphrase="isolated-test-discovery-restore-phrase";
    const backup=await encryptedBackup(store,passphrase);
    const target=await createStore({migrate:true});
    try {
      await restoreEncryptedBackup(target,backup.bytes,passphrase);
      const restored = await scoped(target,org, tx=>discoveryDetail(tx,scope,initial.study.id,new Date(Date.now()+1000).toISOString()));
      assert.equal(restored.review.resultDigest,evaluated.data.review.resultDigest);
      assert.equal(restored.history.length,evaluated.data.history.length);
      const found=await scoped(target,org,tx=>tx.query(
        "select digest from field_learning.decision_region_impacts where (org_id,field_id,id)=($1,$2,$3)",
        [org,field,publication.id]));
      assert.equal(found.rows[0]?.digest,publication.digest);
    } finally {await target.close();}
    const changed={...shape,coordinates:[[[27,41],[27.006,41],[27.005,41.005],[27,41.005],[27,41]]]};
    await store.raw.query("update farm_records set body=$1 where id=$2",[JSON.stringify({geometry:changed}),field]);
    const archived = (await call(casePath,owner)).data;
    assert.equal(archived.current,false);
    assert.equal((await call(casePath + "/check",owner,reviewContent)).status,409);
    for (let step=0; step<40 && await workDecisionMemory(store,org);step++) {}
    const retired=(await call(regions+"?state=archived",owner)).data.items.find((row:{subject:string})=>row.subject===initial.study.id);
    assert.equal(retired?.reason,"field_boundary_changed");
    assert.equal(retired.control,null);
  } finally {
    if (old === undefined) delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED = old;
    await store.close();
  }
});
