import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../db/store";
import type { SqlClient } from "../db/store";
import { farmRecords, organizations } from "../db/schema";
import { uid } from "../organizations/service";
import { encryptedBackup, restoreEncryptedBackup } from "../operations/backup";
import { scoped } from "../terra-brain/service";
import { createRegionalVisit, currentRegionalVisit, sampleRegionalVisit } from "./region-audit";
import { freezeRegionModel, listRegionRegistry, regionRegistryInput, replayRegionModel, saveRegionDecision } from "./region-model-registry";
import { regionMonitoring } from "./region-monitoring";
import type { screenSpatialDecline } from "./spatial-engine";

const geometry = "a".repeat(64);
const shifted = "c".repeat(64);
const protocol = "50 kare fotoğraf transekti";
const cohort = "cdse/s2-l2a-v3/20";
const result: Extract<ReturnType<typeof screenSpatialDecline>, { state:"ready" }> = {
  state:"ready",method:"persistent-pixel-decline-v1",commonPixels:100,parcelPixels:110,commonCoverage:.91,
  grid:{bounds:[0,0,200,200],width:10,height:10,resolution:[20,20]},center:0,limit:-.075,
  broadDeclineShare:.16,comparableRuns:[],increasingRuns:[],totalRegions:1,
  regions:[{id:"region-12",pixels:5,commonShare:.05,meanChange:-.13,worstChange:-.19,point:[28.02,41.03],
    comparison:{point:[28.019,41.031],change:.002},cellRuns:[[1,2,5],[2,2,2]]}],
};
const day = (n:number) => new Date(Date.now()+n*86400000).toISOString().slice(0,10);
const timestamp = (value:string) => value+"T12:00:00.000Z";
const reason = "İzole saha deneyi için kaydedilmiş karar";

async function addRun(tx:SqlClient,org:string,field:string,at:string,footprint:number[],
    settings:{archival?:boolean;synthetic?:boolean;shape?:string;outcome?:typeof result}={}) {
  const {archival=false,synthetic=false,shape=geometry,outcome=result}=settings;
  const run=uid(),job=uid();
  const [provider,method,resolution]=cohort.split("/");
  const manifest={frames:[{},{},{day:at}],provider,method,resolution:Number(resolution)};
  await tx.query(`insert into field_learning.runs(id,org_id,field_id,geometry,digest,method,manifest,result,created_at)
    values($1,$2,$3,$4,$1,'parcel-observatory-v1',$5::jsonb,$6::jsonb,$7)`,
  [run,org,field,shape,JSON.stringify({footprint,archival,seasons:[{crop:"wheat",start:at.slice(0,4)+"-01-01",end:null}]}),JSON.stringify({synthetic}),timestamp(at)]);
  await tx.query(`insert into field_learning.spatial_jobs(id,org_id,field_id,run_id,geometry,fingerprint,manifest,result,state,available_at,created_at)
    values($1,$2,$3,$4,$5,$1,$6::jsonb,$7::jsonb,'ready',$8,$8)`,
  [job,org,field,run,shape,JSON.stringify(manifest),JSON.stringify(outcome),timestamp(at)]);
  return job;
}
async function addMeasurement(tx:SqlClient,org:string,field:string,job:string,at:string,received:string,difference:number,method=protocol) {
  const id=uid();
  await tx.query(`insert into field_learning.spatial_measurements
    (id,org_id,field_id,job_id,region_id,actor_id,measured_on,metric,payload,created_at)
    values($1,$2,$3,$4,'region-12',$5,$6,'vegetation_cover',$7::jsonb,$8)`,
  [id,org,field,job,uid(),at,JSON.stringify({difference,method}),timestamp(received)]);
  return id;
}
async function seedHistorical(tx:SqlClient,org:string,fields:string[], displaced=0) {
  for (let i=0;i<200;i++) {
    const site=i%20, old=i<140, positive=site%2===0;
    const x=(old?23:34)+site*.3;
    const at=old?(displaced?"2023-05-01":"2024-05-01"):"2025-05-01";
    const receive=old?(displaced?"2023-05-03":"2024-05-03"):"2025-05-03";
    const field=fields[(old?0:20)+site]!;
    const outcome={...result,regions:[{
      ...result.regions[0]!,meanChange:positive?-.13:-.30,commonShare:positive?.05:.26,
    }]};
    const job=await addRun(tx,org,field,at,[x,41,x+.01,41.01],{outcome});
    // A historical field can have multiple cases across its region/geometry episodes.
    if (i>=20 && i%20!==i) {
      const region="region-"+(100+i);
      outcome.regions[0]!.id=region;
      await tx.query("update field_learning.spatial_jobs set result=$2::jsonb where id=$1",[job,JSON.stringify(outcome)]);
      const id=await addMeasurement(tx,org,field,job,receive,receive,positive?-25:-3);
      await tx.query("update field_learning.spatial_measurements set region_id=$2 where id=$1",[id,region]);
    } else await addMeasurement(tx,org,field,job,receive,receive,positive?-25:-3);
  }
}
function action(value: unknown) {
  const parsed = regionRegistryInput.parse(value);
  if (parsed.action === "freeze") throw new Error("Expected a registry decision.");
  return parsed;
}

test("regional audit sample uses only the available paired points and the original identity",()=>{
  const second={...result.regions[0]!,id:"region-32",meanChange:-.9};
  const third={...second,id:"region-2",comparison:null};
  const snapshot={...result,regions:[second,third,result.regions[0]!]};
  const original=sampleRegionalVisit(snapshot,"same job fingerprint");
  const reordered={...snapshot,regions:snapshot.regions.slice().reverse().map(row=>({...row,meanChange:.2}))};
  assert.equal(original?.id,sampleRegionalVisit(reordered,"same job fingerprint")?.id);
  assert.notEqual(original?.id,third.id);
});

test("regional artifacts, blinded future audits and scored matches survive a restore with organization boundaries",async()=>{
  const store=await createStore({migrate:true});
  const restored=await createStore({migrate:true});
  try {
    const org=uid(),other=uid(),actor=uid(),fields=Array.from({length:47},uid);
    await store.db.insert(organizations).values([{id:org,name:"Test region workshop"},{id:other,name:"Other workspace"}]);
    await store.db.insert(farmRecords).values(fields.map(id=>({id,organizationId:org,kind:"field",body:"{}"})));
    await scoped(store,org,tx=>seedHistorical(tx,org,fields));
    const model=await scoped(store,org,tx=>freezeRegionModel(tx,org,actor));
    const replay=await scoped(store,org,tx=>replayRegionModel(tx,org,String(model.id)));
    assert.equal(replay?.digest,model.digest);
    assert.equal((await scoped(store,org,tx=>freezeRegionModel(tx,org,actor))).id,model.id);
    assert.equal(await scoped(store,other,tx=>replayRegionModel(tx,other,String(model.id))),null);
    await assert.rejects(scoped(store,other,tx=>freezeRegionModel(tx,other,actor)),{code:"REGION_STUDY_INCOMPLETE"});
    const activate=action({action:"activate",modelId:model.id,revision:0,reason});
    const decision=await scoped(store,org,tx=>saveRegionDecision(tx,org,actor,activate));
    assert.equal((await scoped(store,org,tx=>saveRegionDecision(tx,org,actor,activate))).id,decision.id);
    await assert.rejects(scoped(store,org,tx=>saveRegionDecision(tx,org,actor,action({action:"pause",revision:0,reason}))),
      {code:"STALE_REGION_REGISTRY"});

    const liveField=fields[40]!,closedField=fields[41]!,conflictedField=fields[42]!;
    const recent=day(-2),past=day(-21);
    const footprint=[29.01,40.31,29.02,40.32];
    const jobs=await scoped(store,org,async tx=>{
      // Advance the fixture clock by dating the decision and the resulting windows explicitly.
      await tx.query("update field_learning.region_model_decisions set created_at=$2 where id=$1",[decision.id,timestamp(day(-24))]);
      const found=[];
      for (const [field,at] of [[liveField,recent],[closedField,past],[conflictedField,past]] as const) {
        const job=await addRun(tx,org,field,at,footprint);
        const source={field,geometry,job,result};
        await createRegionalVisit(tx,org,source);
        await createRegionalVisit(tx,org,source);
        found.push(job);
      }
      const legacy=await addRun(tx,org,fields[43]!,recent,footprint,{archival:true});
      const synthetic=await addRun(tx,org,fields[44]!,recent,footprint,{synthetic:true});
      const trainingNeighbor=await addRun(tx,org,fields[45]!,recent,[23.001,41.001,23.009,41.009]);
      const alreadyMeasured=await addRun(tx,org,fields[46]!,recent,footprint);
      await addMeasurement(tx,org,fields[46]!,alreadyMeasured,recent,recent,-20);
      for (const [index,job] of [legacy,synthetic,trainingNeighbor,alreadyMeasured].entries())
        await createRegionalVisit(tx,org,{field:fields[43+index]!,geometry,job,result});
      assert.equal((await tx.query("select count(*)::int as count from field_learning.region_predictions")).rows[0]!.count,3);
      return found;
    });
    const live=await scoped(store,org,tx=>currentRegionalVisit(tx,org,liveField,geometry));
    assert.equal(live?.jobId,jobs[0]);
    assert.equal(live?.protocol,protocol);
    assert.equal(live?.received,false);
    for (const key of ["prediction","baseline","modelId","support"]) assert.ok(!Object.hasOwn(live!,key));
    assert.equal(await scoped(store,org,tx=>currentRegionalVisit(tx,org,liveField,shifted)),null);
    await scoped(store,org,async tx=>{
      // Mismatched protocols and late or pre-issued labels cannot change the scored outcome.
      await addMeasurement(tx,org,closedField,jobs[1]!,day(-20),day(-20),30,"başka protokol");
      await addMeasurement(tx,org,closedField,jobs[1]!,day(-21),day(-21),30);
      await addMeasurement(tx,org,closedField,jobs[1]!,day(-20),day(-20),-25);
      await addMeasurement(tx,org,closedField,jobs[1]!,day(-20),day(-1),30);
      await addMeasurement(tx,org,conflictedField,jobs[2]!,day(-20),day(-20),-25);
      await addMeasurement(tx,org,conflictedField,jobs[2]!,day(-20),day(-19),-1);
    });
    const cutoff=new Date().toISOString();
    const monitoring=await scoped(store,org,tx=>regionMonitoring(tx,org,String(model.id),cutoff));
    assert.equal(monitoring.closed.requested,2);
    assert.equal(monitoring.closed.comparable,1);
    assert.equal(monitoring.closed.conflicting,1);
    assert.equal(monitoring.closed.candidate.misses,0);
    assert.equal(monitoring.closed.baseline.misses,1);
    assert.equal(monitoring.unclosed,1);
    assert.equal(monitoring.state,"collecting");
    const early=await scoped(store,org,tx=>regionMonitoring(tx,org,String(model.id),timestamp(day(-20))));
    assert.equal(early.closed.requested,0);
    assert.equal((await scoped(store,other,tx=>regionMonitoring(tx,other,String(model.id),cutoff))).closed.requested,0);

    await scoped(store,org,tx=>saveRegionDecision(tx,org,actor,action({action:"pause",revision:1,reason})));
    const registry=await scoped(store,org,tx=>listRegionRegistry(tx,org));
    assert.equal(registry.activeModel,null);
    assert.equal(registry.monitoringModelId,model.id);
    await scoped(store,org,tx=>saveRegionDecision(tx,org,actor,action({action:"rollback",modelId:model.id,revision:2,reason})));
    const key="local-testing-only-key-with-sufficient-length";
    const backup=await encryptedBackup(store,key);
    await restoreEncryptedBackup(restored,backup.bytes,key);
    assert.equal((await scoped(restored,org,tx=>replayRegionModel(tx,org,String(model.id))))?.digest,model.digest);
    assert.deepEqual(await scoped(restored,org,tx=>regionMonitoring(tx,org,String(model.id),cutoff)),monitoring);
    assert.equal((await scoped(restored,org,tx=>listRegionRegistry(tx,org))).current?.action,"rollback");
  } finally {
    await restored.close();
    await store.close();
  }
});
