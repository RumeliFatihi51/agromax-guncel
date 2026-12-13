import assert from "node:assert/strict";
import test from "node:test";
import { unproject } from "../../shared/spatial.js";
import { openSentinelMethod, openSentinelProvider } from "../../shared/open-sentinel.js";
import { geometryHash } from "../../server/analysis-jobs.js";
import { createStore } from "../db/store";
import { queueRegionArchive } from "./region-archive";
import { readRegionMemory } from "./region-memory-store";
import { domainRecords, farmJobs, farmRecords, organizations, user } from "../db/schema";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { assess } from "./service";
import { spatialStatus, workSpatial } from "./spatial-service";
import { screenSpatialDecline } from "./spatial-engine";
import type { Raster } from "./spatial-engine";
import { measurementInput, saveSpatialMeasurement } from "./spatial-measurements";
import { readAttributions } from "./attribution-store";
import type { AttributionResult } from "./attribution";
import { computeBalance, methodVersion, parseImport, prepareBalance } from "../terra-brain/kernel";

const bounds: Raster["bounds"]=[3000000,5000000,3000200,5000200];
const [west,south,east,north]=bounds;
const geometry={type:"Polygon" as const,coordinates:[[[west,south],[east,south],[east,north],[west,north],[west,south]].map(([x,y])=>unproject([x,y]))]};
const revision=geometryHash(geometry);
const raster = (variation: (i: number)=>number|null): Raster=>({
  metric:"NDVI",unit:"birimsiz",crs:"EPSG:3857",provider:openSentinelProvider,method:openSentinelMethod,
  geometryHash:revision,width:8,height:8,bounds:[...bounds],resolution:[20,20],
  values:Array.from({length:64},(_,i)=>variation(i)),
});
const footprint=new Set([9,10,17,18]);
const old=raster(()=>.63);
const middle=raster(()=>.59);
const newFrame=raster(i=>footprint.has(i) ? .34 : i===49 ? .40 : .58);

test("selects contiguous persistent decline and a comparable control with shared raster support",()=>{
  const result=screenSpatialDecline(geometry,[old,middle,newFrame]);
  assert.equal(result.state,"ready");
  if (result.state!=="ready") return;
  assert.equal(result.commonPixels,64);
  assert.equal(result.totalRegions,1);
  const [region]=result.regions;
  assert.equal(region?.pixels,4);
  assert.deepEqual(region?.cellRuns,[[1,1,2],[2,1,2]]);
  assert.equal(region?.meanChange,-.27);
  assert.ok(region?.comparison);
  assert.notDeepEqual(region?.comparison.point,region?.point);
  assert.equal(region?.comparison.change,-.03);
});
test("abstains with shifted grids, sparse cloud-free pixels, and isolated or transient changes",()=>{
  assert.equal(screenSpatialDecline(geometry,[old,middle,{...newFrame,resolution:[20,21]}]).state,"incompatible_grid");
  assert.equal(screenSpatialDecline(geometry,[old,middle,raster(i=>i<20?.4:null)]).state,"insufficient_coverage");
  const transient=screenSpatialDecline(geometry,[old,raster(i=>footprint.has(i)?.37:.59),newFrame]);
  assert.equal(transient.state,"ready");
  if (transient.state==="ready") assert.equal(transient.totalRegions,0);
  const broad=screenSpatialDecline(geometry,[old,middle,raster(()=>.32)]);
  if (broad.state==="ready") {
    assert.equal(broad.totalRegions,0);
    assert.equal(broad.broadDeclineShare,1);
  } else assert.fail("Broad changes require their own reported support.");
});

const day=(offset: number)=>new Date(Date.now()+offset*86400000).toISOString().slice(0,10);
async function addRecordedBalance(store: Awaited<ReturnType<typeof createStore>>, org: string, field: string) {
  const sowingDate=day(-28), anchor=day(0);
  const season=Number(sowingDate.slice(0,4))-(sowingDate.slice(5,10)<"07-01" ? 1 : 0);
  const actor=uid();
  await store.db.insert(user).values({id:actor,name:"Fixture operator",email:actor+"@example.invalid"});
  await store.db.insert(domainRecords).values({id:uid(),organizationId:org,fieldId:field,kind:"season",
    data:{name:"Fixture season",sowingDate,crop:"wheat"},createdBy:actor});
  const common={geometryVersion:revision,season,schemaVersion:1,source:"Isolated trial",measurementMethod:"Metered fixture",
    permissionConfirmed:true,observedOn:anchor,origin:"measurement"};
  const days=Array.from({length:7},(_,i)=>day(i-6));
  const sources=[
    parseImport({...common,kind:"soil",csv:"field_capacity,wilting_point,root_depth_m,initial_depletion_mm,unit\n30,15,1,95,%"}),
    parseImport({...common,kind:"weather",csv:"date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c\n"+days.map(date=>date+",5,0,1,18").join("\n")}),
    parseImport({...common,kind:"irrigation",csv:"date,gross_mm\n"+days.map(date=>date+",0").join("\n")}),
  ].map(entry=>({...entry,id:uid()}));
  const manifest=prepareBalance({kind:"water_balance",geometryVersion:revision,season,soilId:sources[0]!.id,weatherId:sources[1]!.id,irrigationId:sources[2]!.id,
    parameters:{sowingDate,systemEfficiency:.8,depletionFraction:.5,baseTemperatureC:0,waterCostMinorPerM3:1,maxVolumeM3:100000,maxCostMinor:100000},
    baseline:{name:"Observed schedule",irrigation:[]},alternative:{name:"Fixture alternative",irrigation:[]}},sources,10000,anchor+"T23:59:00Z");
  assert.equal(manifest.methodVersion,methodVersion);
  const id=uid();
  await scoped(store,org,tx=>tx.query(`insert into terra_brain.jobs(id,org_id,field_id,actor_id,legacy,season,geometry_version,kind,key,request_digest,manifest,state,output,ended_at)
    values($1,$2,$3,$4,false,$5,$6,'water_balance',$1,$1,$7::jsonb,'succeeded',$8::jsonb,now())`,
    [id,org,field,actor,season,revision,JSON.stringify(manifest),JSON.stringify(computeBalance(manifest))]));
  return id;
}
async function addSeries(store: Awaited<ReturnType<typeof createStore>>,org: string,id: string,days: string[]) {
  const result={
    provider:openSentinelProvider,method:openSentinelMethod,resolution:20,source:"Isolated raster fixture",
    observations:days.map((date,i)=>({from:date+"T00:00:00Z",to:date+"T23:59:59Z",
      stats:{NDVI:{mean:.70-i*.04,coverage:.91}}})),
    scenes:days.map((date,i)=>({id:"fixture-scene-"+i,properties:{datetime:date+"T10:00:00Z"}})),
  };
  return store.db.insert(farmJobs).values({id:uid(),organizationId:org,fieldId:id,geometryHash:revision,snapshot:"{}",
    state:"completed",createdAt:new Date().toISOString(),result:JSON.stringify(result)});
}
test("scans date-bounded archived scenes without replacing the live assessment or duplicating jobs",async()=>{
  const store=await createStore({migrate:true});
  try {
    const org=uid(), id=uid(),field={id,body:JSON.stringify({name:"Historical fixture parcel",geometry})};
    await store.db.insert(organizations).values({id:org,name:"Archive fixture"});
    await store.db.insert(farmRecords).values({id,organizationId:org,kind:"field",body:field.body});
    await addSeries(store,org,id,[-20,-16,-12,-8,-4,0].map(day));
    const current=await scoped(store,org,tx=>assess(tx,org,field));
    const provider:NonNullable<Parameters<typeof workSpatial>[2]>=async (_shape,recipe,frame)=>
      frame.day===recipe.frames[2].day ? newFrame : frame.day===recipe.frames[1].day ? middle : old;
    assert.equal(await workSpatial(store,org,provider),true);
    const audit=await scoped(store,org,tx=>queueRegionArchive(tx,org,field,revision,6,new Date()));
    assert.deepEqual(audit.queued.map(row=>row.day),[-4,-8,-12].map(day));
    assert.equal((await scoped(store,org,tx=>queueRegionArchive(tx,org,field,revision,6,new Date()))).queued.length,0);
    for (const job of audit.queued) assert.equal(await workSpatial(store,org,provider),true,job.day);
    await scoped(store,org,async tx=>{
      const latest=await spatialStatus(tx,org,id,revision,current.result.indices.NDVI.latest);
      const memory=await readRegionMemory(tx,org,id,revision,latest!.id,new Date());
      assert.equal(memory?.regions[0]?.counts.matched,3);
      const [row]=(await tx.query("select latest_run from field_learning.work where org_id=$1 and field_id=$2",[org,id])).rows;
      assert.equal(row?.latest_run,current.id);
    });
  } finally {await store.close();}
});

test("owns, deduplicates, retries and publishes spatial jobs without accepting a changed boundary",async()=>{
  const store=await createStore({migrate:true});
  try {
    const org=uid(),foreign=uid(),id=uid(),field={id,body:JSON.stringify({name:"Fixture field",geometry})};
    await store.db.insert(organizations).values([{id:org,name:"Fixture organization"},{id:foreign,name:"Other organization"}]);
    await store.db.insert(farmRecords).values({id,organizationId:org,kind:"field",body:field.body});
    const days=[day(-8),day(-4),day(0)];
    await addSeries(store,org,id,days);
    const current=await scoped(store,org,tx=>assess(tx,org,field));
    await scoped(store,org,tx=>assess(tx,org,field));
    const index=current.result.indices.NDVI.latest;
    const get=(owner: string)=>scoped(store,owner,tx=>spatialStatus(tx,owner,id,revision,index));
    const pending=await get(org);
    assert.equal(pending?.state,"queued");
    assert.equal(await get(foreign),null);
    assert.equal(await workSpatial(store,foreign,async()=>{throw new Error("Unexpected access")}),false);
    assert.equal(await workSpatial(store,org,async()=>{
      throw Object.assign(new Error("Explicit upstream quota fixture"),{status:429});
    }),true);
    assert.equal((await get(org))?.state,"queued");
    assert.equal((await get(org))?.attempts,1);
    assert.equal(await workSpatial(store,org,async()=>old),false);
    await scoped(store,org,tx=>tx.query("update field_learning.spatial_jobs set available_at=now() where id=$1",[pending!.id]));
    const reads: string[]=[];
    assert.equal(await workSpatial(store,org,async (_geometry,_recipe,frame)=>{
      reads.push(frame.day);
      return frame.day===days[0] ? old : frame.day===days[1] ? middle : newFrame;
    }),true);
    assert.deepEqual(reads,days);
    const ready=await get(org);
    assert.equal(ready?.state,"ready");
    assert.equal((ready?.result as {totalRegions: number}).totalRegions,1);
    assert.ok(ready?.attribution && "latest" in ready.attribution);
    assert.equal(ready.attribution.latest?.version,1);
    const input=measurementInput.parse({jobId:pending?.id,regionId:"region-9",day:days[2],metric:"soil_moisture",
      target:21,comparison:28,depthCm:25,method:"Isolated fixture moisture meter"});
    const owner={org,field:id,geometry:revision,actor:"fixture"};
    const save=(data=input)=>scoped(store,org,tx=>saveSpatialMeasurement(tx,owner,data));
    const reading=await save();
    assert.deepEqual(await save(),reading);
    await assert.rejects(save({...input,target:19}),{code:"MEASUREMENT_EXISTS"});
    await assert.rejects(scoped(store,foreign,tx=>saveSpatialMeasurement(tx,{...owner,org:foreign},input)),{code:"NOT_FOUND"});
    const observations=(await get(org))?.measurements as {payload:{difference:number;depthCm:number}}[];
    assert.equal(observations.length,1);
    assert.equal(observations[0]?.payload.difference,-7);
    assert.equal(observations[0]?.payload.depthCm,25);
    const revised=(await get(org))?.attribution;
    assert.ok(revised && "latest" in revised);
    assert.equal(revised.latest?.version,2);
    const latest=revised.latest?.result as AttributionResult;
    assert.equal(latest.regions[0]?.hypotheses[0]?.state,"supported");
    const historical=await scoped(store,org,tx=>readAttributions(tx,org,id,pending!.id,1));
    assert.ok(historical && "result" in historical);
    assert.equal((historical.result as AttributionResult).regions[0]?.hypotheses[0]?.state,"unresolved");
    assert.equal(await scoped(store,foreign,tx=>readAttributions(tx,foreign,id,pending!.id,1)),null);
    const balance=await addRecordedBalance(store,org,id);
    await scoped(store,org,tx=>assess(tx,org,field));
    const enriched=(await get(org))?.attribution?.latest;
    assert.equal(enriched?.version,3);
    assert.equal(enriched?.result.waterContext?.id,balance);
    assert.equal(enriched?.result.waterContext?.stressDays,7);
    assert.ok(enriched?.changes.some(change=>change.code==="local_water_disparity" && change.contextChanged));
    const count=await scoped(store,org,tx=>tx.query("select count(*) as n from field_learning.spatial_jobs where org_id=$1",[org]));
    assert.equal(Number(count.rows[0]?.n),1);
    // Make the same work available again only inside this fixture to simulate a concurrent geometry edit.
    await scoped(store,org,tx=>tx.query("update field_learning.spatial_jobs set state='queued',available_at=now() where id=$1",[pending!.id]));
    assert.equal(await workSpatial(store,org,async()=>{
      await store.raw.query("update farm_records set body=$1 where id=$2",[JSON.stringify({name:"Changed field",
        geometry:{...geometry,coordinates:[[[west+5,south],[east,south],[east,north],[west+5,north],[west+5,south]].map(([x,y])=>unproject([x,y]))]}}),id]);
      return old;
    }),true);
    assert.equal((await get(org))?.state,"superseded");
    assert.equal((await get(org))?.result,null);
  } finally { await store.close(); }
});
