import assert from "node:assert/strict";
import test from "node:test";
import { createCommercialApplication } from "../../app";
import { farmRecords } from "../../db/schema";
import { createStore } from "../../db/store";
import { encryptedBackup,restoreEncryptedBackup } from "../../operations/backup";
import { uid } from "../../organizations/service";
import { addDays } from "../water-pilot";
import { geometry } from "../water-pilot-fixture";
import { scoped } from "../../terra-brain/service";
import { fieldForLearning } from "../service";
import { fieldScope } from "../zone-twin/zones";
import { refreshZoneReasoning } from "./refresh";
import { workDecisionMemory } from "../memory-worker";

const base="http://localhost:5189";
const point=[27.5022,41.2522];
const shape={type:"Polygon",coordinates:[[
  [27.5011,41.2513],[27.5029,41.2513],[27.5029,41.2547],[27.5011,41.2547],[27.5011,41.2513],
]]};

test("reasoning, source freshness, worklist, inspection receipts and stage-three gate use actual workspace isolation",async()=>{
  const store=await createStore({migrate:true});
  const flag=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  try {
    const app=await createCommercialApplication({store,baseURL:base,secret:"zone-reason-isolated-http-test-2026",
      rateLimit:false,enforceQuota:false});
    async function call(route:string,cookie:string,input?:unknown) {
      const response=await app.handle(new Request(base+route,{
        method:input===undefined?"GET":"POST",headers:{Cookie:cookie,Origin:base,"Content-Type":"application/json"},
        ...(input!==undefined&&{body:JSON.stringify(input)}),
      }));
      return {status:response.status,body:await response.json(),cookie:response.headers.getSetCookie().map(item=>item.split(";")[0]).join("; ")};
    }
    const {cookie}=await call("/api/guest","",{});
    const stranger=(await call("/api/guest","",{})).cookie;
    async function get(route:string) {
      const reply=await call(route,cookie);
      assert.equal(reply.status,200,JSON.stringify(reply.body));
      return reply.body;
    }
    async function post(route:string,data:unknown,expected=201) {
      const reply=await call(route,cookie,data);
      assert.equal(reply.status,expected,JSON.stringify(reply.body));
      return reply.body;
    }
    const org=(await get("/api/v1/bootstrap")).organizations[0].id;
    const field=uid();
    await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",
      body:JSON.stringify({name:"Kabul testi çalışma alanı",geometry,crop:"Kışlık buğday",location:"Tekirdağ"})});
    const endpoint="/api/v1/fields/"+field+"/learning/zone-twins";
    const today=new Date().toISOString().slice(0,10);
    const first=addDays(today,-3),previous=addDays(today,-2),yesterday=addDays(today,-1);
    const {fieldRevision}=await get(endpoint);
    const {boundary}=await post(endpoint,{fieldRevision,name:"Saha kontrolü bölgesi",boundary:{type:"drawn",shape}});
    const board=endpoint+"/reasoning-board";
    const boardState=async()=> (await get(board)).board.rows[0];
    assert.equal((await boardState()).state,"setup");
    const route=endpoint+"/"+boundary.zone;
    const {season}=await post(route+"/seasons",{boundary:boundary.id,sowing:addDays(today,-5),
      settings:{efficiency:.8,thresholdFraction:.5,baseTemperature:0}});
    const scope={boundary:boundary.id,season:season.id};
    const lookup="?"+new URLSearchParams(scope);
    const reason=route+"/reasoning";
    const provenance={source:"İzole deney defteri",method:"FAO alan girdi testi",observedOn:yesterday,consent:true};
    const source=(kind:string,input:object)=>post(route+"/inputs",{...scope,...provenance,kind,...input});
    const moisture=(date:string,fraction:number)=>source("moisture",{value:{date,point,timing:"day_end",layers:[{topCm:0,bottomCm:100,fraction}]}});
    await source("soil",{value:{date:first,point,fieldCapacity:.30,wiltingPoint:.15,rootDepthCm:100}});
    await moisture(first,.214);
    await source("weather",{point,rows:[previous,yesterday].map(date=>({date,et0Mm:5,effectiveRainMm:0,cropCoefficient:1,meanTempC:16}))});
    await source("irrigation",{rows:[previous,yesterday].map(date=>({date,grossMm:0}))});
    assert.equal((await boardState()).state,"evaluate");
    const two=await Promise.all([post(reason+"/runs",scope),post(reason+"/runs",scope)]);
    const a=two[0].run;
    assert.equal(a.id,two[1].run.id);
    assert.equal(a.result.planning.mode,"inspection_only");
    assert.equal(a.result.hypotheses.find((row:{key:string})=>row.key==="root_deficit").state,"context_only");
    assert.equal((await get(reason+lookup)).active,true);
    assert.equal((await get(reason+"/runs/"+a.id+"/replay"+lookup)).replay.valid,true);
    assert.equal((await call(reason+"/runs/"+a.id+lookup,stranger)).status,404);
    assert.equal((await call(board,stranger)).status,404);
    await post(reason+"/handoffs",{...scope,run:a.id,expected:a.resultDigest,action:"compare_water_options",reason:"Yetersiz veriye izin verilmemeli."},422);
    const handoffInput={...scope,run:a.id,expected:a.resultDigest,action:"inspect",reason:"İşaretli noktada sahayı incele."};
    const firstPackage=(await post(reason+"/handoffs",handoffInput)).handoff;
    assert.equal((await post(reason+"/handoffs",handoffInput)).handoff.id,firstPackage.id);
    const inspection=(await get(reason+"/handoffs/"+firstPackage.id+lookup)).handoff;
    assert.equal(inspection.active,true);
    assert.equal(inspection.eligibleForPlanning,false);
    const requests=await Promise.all([post(reason+"/checks",{...scope,run:a.id,protocol:"standing_water"}),
      post(reason+"/checks",{...scope,run:a.id,protocol:"standing_water"})]);
    const check=requests[0].check;
    assert.equal(check.id,requests[1].check.id);
    const open=await get(reason+lookup);
    assert.equal(open.active,true);
    assert.equal(open.checks.some((row:{id:string})=>row.id===check.id),true);
    assert.equal((await boardState()).openChecks,1);
    const record={...scope,type:"standing_water",result:"not_seen",date:today,point,permission:true,note:"Denetlenmiş noktada yüzey suyu görülmedi."};
    await post(reason+"/checks/"+check.id+"/record",{...record,point:[29,42]},422);
    await post(reason+"/checks/"+check.id+"/record",{...record,date:yesterday},422);
    const b=(await post(reason+"/checks/"+check.id+"/record",record)).run;
    assert.notEqual(a.id,b.id);
    assert.equal(b.result.hypotheses.find((row:{key:string})=>row.key==="excess_water").state,"weakened");
    assert.equal((await boardState()).openChecks,0);
    assert.equal((await get(reason+"/handoffs/"+firstPackage.id+lookup)).handoff.active,false);
    const diff=(await get(reason+"/runs/"+b.id+"/compare"+lookup+"&before="+a.id)).comparison;
    assert.equal(diff.changes.some((row:{key:string})=>row.key==="excess_water"),true);
    assert.equal((await get(reason+"/runs/"+a.id+"/replay"+lookup)).replay.valid,true);
    await moisture(yesterday,.20);
    assert.equal((await get(reason+lookup)).active,false);
    assert.equal((await boardState()).state,"refresh");
    const automatic=await scoped(store,org,async tx=>{
      const parcel=await fieldForLearning(tx,org,field,true);
      const scope=fieldScope(org,field,"field-learning-worker",parcel.body);
      const pass=await refreshZoneReasoning(tx,scope);
      assert.deepEqual(await refreshZoneReasoning(tx,scope),{checked:0,refreshed:0,blocked:0});
      return pass;
    });
    assert.deepEqual(automatic,{checked:1,refreshed:1,blocked:0});
    const c=(await get(reason+lookup)).run;
    assert.equal(c.id,(await post(reason+"/runs",scope)).run.id);
    assert.equal(c.result.planning.mode,"scenario_ready",JSON.stringify(c.result.planning));
    const next=(await post(reason+"/handoffs",{...scope,run:c.id,expected:c.resultDigest,action:"compare_water_options",
      reason:"Ölçülmüş su açığıyla seçenekler karşılaştırılacak."})).handoff;
    const ready=(await get(reason+"/handoffs/"+next.id+lookup)).handoff;
    assert.equal(ready.eligibleForPlanning,true);
    assert.equal(ready.payload.scope.boundary,boundary.id);
    assert.equal(ready.payload.study.reasoningId,c.id);
    assert.equal(ready.payload.water.thresholdMm,75);
    const phase3=reason+"/handoffs/"+next.id+"/planning-input"+lookup;
    const {input}=await get(phase3);
    assert.equal(input.payload.unitBasis.volumePerMmM3,boundary.areaM2/1000);
    assert.equal(input.payload.startingState.firstPlanningDay,today);
    assert.deepEqual(input.payload.executed.map((day:{grossM3:number})=>day.grossM3),[0,0]);
    assert.equal(input.sourceProof[0].sources.length,1);
    assert.equal((await call(phase3,stranger)).status,404);
    await post(route+"/archive",{previous:boundary.id,fieldRevision,reason:"Eski geometri arşive taşındı."},200);
    assert.equal((await get(reason+"/handoffs/"+next.id+lookup)).handoff.eligibleForPlanning,false);
    assert.equal((await call(phase3,cookie)).status,409);
    assert.equal((await get(board)).board.rows.length,0);
    assert.equal((await get(reason+"/runs/"+c.id+"/replay"+lookup)).replay.valid,true);
    const regions="/api/v1/fields/"+field+"/learning/decision-memory/regions";
    for(let step=0;step<40&&await workDecisionMemory(store,org);step++) {}
    const regionPage=await get(regions+"?domain=zone&subject="+season.id);
    const regionHistory=regionPage.items;
    assert.deepEqual(regionPage.retiredBoundaries,[boundary.id]);
    const publication=regionHistory.find((row:{after?:{id:string}})=>row.after?.id===b.id);
    const events=await scoped(store,org,tx=>tx.query("select kind,source,state,payload from field_learning.platform_events where org_id=$1 and field_id=$2",[org,field]));
    assert.ok(publication,JSON.stringify(events.rows));
    assert.equal(publication.before.id,a.id);
    assert.equal(publication.after.resultDigest,b.resultDigest);
    assert.ok(publication.changes.some((row:{key:string;after:string})=>row.key==="excess_water"&&row.after==="weakened"));
    assert.ok(regionHistory.some((row:{reason:string})=>row.reason==="matched_zone_check"));
    assert.ok(regionHistory.some((row:{reason:string})=>row.reason==="zone_input_added"));
    const archivedRegion=regionHistory.find((row:{reason:string})=>row.reason==="zone_boundary_retired");
    assert.equal(archivedRegion.before.id,c.id);
    assert.equal(archivedRegion.control,null);
    assert.equal((await call(regions+"?item="+publication.id,stranger)).status,404);
    const password="isolated local zone reasoning restore example";
    const backup=await encryptedBackup(store,password);
    const restored=await createStore({migrate:true});
    try {
      await restoreEncryptedBackup(restored,backup.bytes,password);
      const saved=await scoped(restored,org,tx=>tx.query(`select (select state from field_learning.zone_reason_checks where id=$1) as check,
        (select result_digest from field_learning.zone_reason_runs where id=$2) as digest,
        (select payload #>> '{scenario,digest}' from field_learning.zone_reason_handoffs where id=$3) as scenario,
        (select reasoning_id from field_learning.zone_reason_refresh where season_id=$4) as refresh`,[check.id,c.id,next.id,season.id]));
      assert.deepEqual(saved.rows[0],{check:"observed",digest:c.resultDigest,scenario:input.payload.digest,refresh:c.id});
    } finally {await restored.close();}
  } finally {
    if(flag===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=flag;
    await store.close();
  }
});
