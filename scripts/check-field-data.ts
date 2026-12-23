import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { and, eq } from "drizzle-orm";
import { createStore } from "../commercial/db/store";
import { auditLog, domainRecords, farmJobs, farmRecords, jobExecutions, memberships, organizations, sensorReadings, user } from "../commercial/db/schema";
import { geometryHash } from "../server/analysis-jobs.js";
import { terrainRoutes } from "../commercial/terrain/api";
import { claimTerrain, terrainRoot, workTerrain } from "../commercial/terrain/jobs";
import { workSatellite, claimSatellite } from "../commercial/field-data/satellite-worker";
import { finishAnalysis, queueAnalysis } from "../commercial/analyses/service";
import { ingestSensor, sensorRoutes } from "../commercial/field-data/sensors";
import { observationJobRoutes, workObservation } from "../commercial/field-data/observation-jobs";
import { terrainFixture } from "../e2e/terrain-fixture";
import type { Context } from "../commercial/organizations/service";
import type { WorkspaceRequest } from "../commercial/core/api";
import { errorResponse } from "../commercial/core/errors";

const dbURL = process.env.AGROMAX_FIELD_DATA_QA_DATABASE_URL;
if (dbURL) process.env.AGROMAX_POSTGRES_DRIVER = "pg";
const directory = process.argv[3] || await mkdtemp(join(tmpdir(),"agromax-field-data-"));
const database = {url:dbURL,dataDir:join(directory,"postgres")};
process.env.AGROMAX_LOCAL_OBJECT_DIR = join(directory,"objects");
const id = () => randomBytes(16).toString("hex");
const report = (name: string, details: Record<string,unknown>) => console.log(JSON.stringify({test:name,...details}));
if (process.argv[2] === "--claim-and-hold") {
  const store = await createStore(database);
  const claim = await claimTerrain(store.db,process.argv[4]);
  assert.ok(claim);
  // The parent forcibly terminates this process after the transaction commits.
  console.log("CLAIMED:" + claim.row.id);
  setInterval(() => {}, 1000);
} else await validate();

async function validate() {
  let store = await createStore({...database,migrate:true});
  const boundary = {type:"Polygon",coordinates:[[[27.5,38.5],[27.501,38.5],[27.501,38.501],[27.5,38.501],[27.5,38.5]]]};
  async function seed(name:string): Promise<{context:Context; fieldId:string}> {
    const [organization] = await store.db.insert(organizations).values({id:id(),name}).returning();
    const [actor] = await store.db.insert(user).values({id:id(),name,email:id()+"@example.test",emailVerified:true}).returning();
    await store.db.insert(memberships).values({id:id(),organizationId:organization!.id,userId:actor!.id,role:"owner"});
    const fieldId = id();
    await store.db.insert(farmRecords).values({id:fieldId,organizationId:organization!.id,kind:"field",
      body:JSON.stringify({name:"Test parseli",geometry:boundary,version:1})});
    return {context:{actor:actor!,organization:organization!,role:"owner"},fieldId};
  }
  async function route(handler: (input: WorkspaceRequest) => Promise<Response | undefined>, context: Context,
    path: string, method: string, body: Record<string,unknown> = {}, options: RequestInit = {}) {
    const url = new URL(path,"http://127.0.0.1");
    const request = new Request(url, {method,...options});
    try {
      const response = await handler({db:store.db,context,path,method,request,url,body,
        options:{store,baseURL:url.origin,secret:"isolation-test"}});
      assert.ok(response);
      return response;
    } catch (error) { return errorResponse(error); }
  }
  try {
    const a = await seed("West"), b = await seed("East");
    const terrainPath = `/api/v1/fields/${a.fieldId}/terrain-datasets`;
    const ortho = process.env.AGROMAX_FIELD_DATA_TEST_COG
      ? await readFile(resolve(process.env.AGROMAX_FIELD_DATA_TEST_COG)) : terrainFixture();
    const dtm = terrainFixture({dtm:true});
    const revision = geometryHash(boundary);
    const intake = {geometryVersion:revision,capturedOn:"2026-11-18",source:"isolated COG acceptance",
      ortho:{name:"field.tif",bytes:ortho.length},dtm:{name:"dtm.tif",bytes:dtm.length}};
    const opts = {headers:{"Idempotency-Key":"parallel-intake-01"}};
    const starts = await Promise.all(Array.from({length:20}, () => route(terrainRoutes,a.context,terrainPath,"POST",intake,opts)));
    assert.equal(starts.filter(response => response.status === 201).length,1);
    const startsJson = await Promise.all(starts.map(response=>response.json()));
    const {dataset} = startsJson[0];
    assert.equal(new Set(startsJson.map(item=>item.dataset.id)).size,1);
    assert.equal((await route(terrainRoutes,a.context,terrainPath,"POST",{...intake,source:"different"},opts)).status,409);
    const itemPath = terrainPath + "/" + dataset.id;
    assert.equal((await route(terrainRoutes,a.context,itemPath+"/finish","POST")).status,409);
    for (const [kind,raw] of [["ortho",ortho],["dtm",dtm]] as const) {
      for(let start=0;start<raw.length;start+=1024*1024) {
        const end = Math.min(raw.length,start+1024*1024);
        const response = await route(terrainRoutes,a.context,itemPath+"/upload/"+kind,"PUT",{},{
          body:new Uint8Array(raw.subarray(start,end)),headers:{"Content-Range":`bytes ${start}-${end-1}/${raw.length}`},
        });
        assert.equal(response.status,200,await response.text());
      }
    }
    const finishes = await Promise.all(Array.from({length:20}, () => route(terrainRoutes,a.context,itemPath+"/finish","POST")));
    assert.ok(finishes.every(response => response.status===202));
    assert.equal((await route(terrainRoutes,b.context,itemPath,"GET")).status,404);
    assert.equal((await route(terrainRoutes,a.context,itemPath+"/layers/ortho","GET")).status,404);
    const root = terrainRoot(a.context.organization.id,a.fieldId,dataset.id);
    assert.equal((await stat(join(directory,"objects",root,"upload","ortho"))).size,ortho.length);
    if (!dbURL) await store.close();
    const child = spawn(process.execPath,["--import","tsx","scripts/check-field-data.ts","--claim-and-hold",directory,a.context.organization.id],{
      stdio:["ignore","pipe","inherit"],windowsHide:true,
    });
    const childExit = once(child,"exit");
    try {
      let line = "";
      await Promise.race([
        (async () => { for await (const chunk of child.stdout!) { line += chunk; if (line.includes("CLAIMED:"+dataset.id)) return; } throw new Error(line); })(),
        childExit.then(() => {throw new Error("Worker exited before claiming");}),
      ]);
    } finally { child.kill("SIGKILL"); await childExit; }
    if (!dbURL) store = await createStore(database);
    const [interrupted] = await store.db.select().from(domainRecords).where(eq(domainRecords.id,dataset.id));
    assert.equal(interrupted?.data.attempts,1);
    await store.db.update(domainRecords).set({data:{...interrupted!.data,lease:Date.now()-1}}).where(eq(domainRecords.id,dataset.id));
    const recovered = await Promise.all([workTerrain(store.db,a.context.organization.id),workTerrain(store.db,a.context.organization.id)]);
    assert.deepEqual(recovered.sort(),[false,true]);
    const final = await (await route(terrainRoutes,a.context,itemPath,"GET")).json();
    assert.equal(final.dataset.state,"ready",JSON.stringify(final));
    assert.equal(final.dataset.attempts,2);
    assert.match(final.dataset.layers.ortho.sourceSha256,/^[0-9a-f]{64}$/);
    assert.equal((await route(terrainRoutes,a.context,itemPath+"/layers/ortho","GET")).headers.get("content-type"),"image/png");
    assert.equal((await route(terrainRoutes,b.context,itemPath+"/layers/ortho","GET")).status,404);
    const [readyRow] = await store.db.select().from(domainRecords).where(eq(domainRecords.id,dataset.id));
    const previewPath = join(directory,"objects",root,String(readyRow!.data.attempt),"ortho.png");
    const preview = await readFile(previewPath);
    await writeFile(previewPath,Buffer.alloc(preview.length));
    assert.equal((await route(terrainRoutes,a.context,itemPath+"/layers/ortho","GET")).status,502);
    await writeFile(previewPath,preview);
    const publications = await store.db.select().from(auditLog).where(and(eq(auditLog.resourceId,dataset.id),eq(auditLog.action,"terrain_dataset.ready")));
    assert.equal(publications.length,1);
    report("raster", {bytes:ortho.length, requests:20, finalizeRequests:20, forceKilled:true,recoveredAttempts:2, publications:1,
      corruptedPreviewRejected:true});

    const sensors = `/api/v1/fields/${a.fieldId}/sensors`;
    const device = await (await route(sensorRoutes,a.context,sensors,"POST",{name:"Toprak probu"})).json();
    const http = createServer(async (req,res) => {
      const raw = [];
      for await (const chunk of req) raw.push(chunk);
      const request = new Request("http://localhost/api/v1/sensor-readings",{method:"POST",
        headers:{authorization:req.headers.authorization ?? ""},body:Buffer.concat(raw)});
      const response = await ingestSensor(store.db,request).catch(errorResponse);
      res.statusCode = response.status;
      res.end(await response.text());
    }).listen(0,"127.0.0.1");
    await once(http,"listening");
    try {
      const address = http.address() as {port:number};
      const send = (payload: unknown) => fetch(`http://127.0.0.1:${address.port}`,{method:"POST",
        headers:{Authorization:"Bearer "+device.token},body:JSON.stringify(payload)});
      const readings = Array.from({length:100},(_,index) => ({id:`reading-${index}`, measuredAt:new Date(Date.now()-index*1000).toISOString(),
        values:{soilMoistureVwc:index/100, rainMm:0}}));
      const deliveries = await Promise.all(Array.from({length:20},()=>send({readings})));
      assert.equal(deliveries.filter(result=>result.status===201).length,1);
      assert.equal((await send({readings:[{...readings[0],values:{rainMm:2}}]})).status,409);
      assert.equal((await send({readings,organizationId:b.context.organization.id})).status,400);
      assert.equal((await route(sensorRoutes,b.context,sensors,"GET")).status,404);
      assert.deepEqual((await (await route(sensorRoutes,b.context,`/api/v1/fields/${b.fieldId}/sensors`,"GET")).json()).readings,[]);
      assert.equal((await (await route(sensorRoutes,a.context,sensors,"GET")).json()).readings.length,100);
      assert.equal((await store.db.select().from(sensorReadings).where(eq(sensorReadings.deviceId,device.id))).length,100);
      assert.ok((await route(sensorRoutes,a.context,sensors+`/${device.id}/revoke`,"POST")).ok);
      assert.equal((await send({readings})).status,401);
      report("sensor-http", {delivered:2000, retained:100, duplicates:1900, conflict:409, revoked:401, isolated:true});
    } finally { await new Promise<void>(resolveClose=>http.close(()=>resolveClose())); }

    process.env.SENTINEL_PROVIDER = "cdse";
    process.env.SENTINEL_CLIENT_ID = "isolated-test";
    process.env.SENTINEL_CLIENT_SECRET = "isolated-test";
    const jobs = await Promise.all(Array.from({length:20},()=>queueAnalysis(store.db,a.context.organization.id,a.fieldId,false,undefined,{key:"test-queue-id"})));
    assert.equal(new Set(jobs).size,1);
    assert.equal(await claimSatellite(store,b.context.organization.id),null);
    const old = await claimSatellite(store,a.context.organization.id);
    assert.ok(old);
    await store.db.update(jobExecutions).set({workerLease:new Date(Date.now()-1)}).where(eq(jobExecutions.jobId,old.id));
    await finishAnalysis(store,old.id,old.runId,null,"stale test attempt");
    assert.equal((await store.db.select().from(farmJobs).where(eq(farmJobs.id,old.id)))[0]?.state,"running");
    assert.equal(await workSatellite(store,a.context.organization.id,async () => ({source:"test-provider", method:"isolated-test", scenes:[],observations:[]})),true);
    const [satellite] = await store.db.select().from(farmJobs).where(eq(farmJobs.id,old.id));
    const [execution] = await store.db.select().from(jobExecutions).where(eq(jobExecutions.jobId,old.id));
    assert.equal(satellite?.state,"completed");
    assert.equal(execution?.workerAttempts,2);
    report("satellite-queue",{distinctJobs:1, expiredResultRejected:true, attempts:2, provider:"controlled fixture"});

    const observations = `/api/v1/fields/${a.fieldId}/observation-jobs`;
    const input = {start:"2026-04-01",end:"2026-04-30",landsat:"reflectance"};
    const scheduled = await route(observationJobRoutes,a.context,observations,"POST",input);
    const saved = await scheduled.json();
    assert.equal(scheduled.status,202);
    await store.db.update(domainRecords).set({createdAt:new Date(Date.now()-16*60_000)}).where(eq(domainRecords.id,saved.id));
    const repeats = await Promise.all(Array.from({length:20},()=>route(observationJobRoutes,a.context,observations,"POST",input)));
    assert.ok(repeats.every(response=>response.status===202));
    const repeatedIds = await Promise.all(repeats.map(async response=>(await response.json()).id));
    assert.deepEqual([...new Set(repeatedIds)],[saved.id]);
    const live = process.env.AGROMAX_FIELD_DATA_LIVE_USGS === "true";
    assert.equal(await workObservation(store.db,a.context.organization.id,live ? undefined :
      async () => ({kind:"observation_metadata",source:"isolated STAC response",scenes:[{id:"fixture-scene"}],rasterAccess:"unavailable"})),true);
    const result = await route(observationJobRoutes,a.context,observations+"/"+saved.id,"GET");
    const body = await result.json();
    assert.equal(body.state,"ready",JSON.stringify(body));
    assert.ok(body.result.scenes.length>0);
    assert.equal((await route(observationJobRoutes,b.context,observations+"/"+saved.id,"GET")).status,404);
    report("observation-artifact",{scenes:body.result.scenes.length,source:live?"live USGS catalog":"controlled fixture", isolated:true,
      dedupAfter16Minutes:true});
  } finally {
    await store.close().catch(()=>{});
  }
}
