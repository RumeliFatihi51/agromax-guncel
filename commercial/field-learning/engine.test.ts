import assert from "node:assert/strict";
import test from "node:test";
import { createCommercialApplication } from "../app";
import { farmJobs, farmRecords } from "../db/schema";
import { createStore } from "../db/store";
import { geometryHash } from "../../server/analysis-jobs.js";
import { uid } from "../organizations/service";
import { evaluateParcel } from "./engine";
import type { Manifest, Point } from "./engine";
import { workLearning } from "./service";
import { scoped } from "../terra-brain/service";

const day = (offset=0) => new Date(Date.now()+offset*86400000).toISOString().slice(0,10);
const series = (count: number, start: number, change: number): Point[] => Array.from({length:count},(_,i)=>({
  day:day((i-count+1)*3),mean:start+change*i,coverage:.9,id:String(i),cohort:"fixture/method/20",
}));
const geometry = {type:"Polygon",coordinates:[[[27,41],[27.001,41],[27.001,41.001],[27,41.001],[27,41]]]};
test("seasonal comparison, quality screening and chronological forecast gate",()=>{
  const m: Manifest={geometry:"test",synthetic:false,day:day(),crop:"wheat",seasons:[],series:{NDVI:[],NDMI:[]},fieldEvidence:[],feedback:[]};
  assert.equal(evaluateParcel(m).rating,"needs_data");
  m.series.NDVI=series(15,.8,-.016);
  m.series.NDMI=series(15,.6,-.016);
  m.series.NDVI.push({day:day(),mean:.91,coverage:.35,id:"cloud",cohort:"other"});
  const result=evaluateParcel(m);
  assert.equal(result.rating,"inspect");
  assert.notEqual(result.indices.NDVI.latest?.id,"cloud");
  assert.equal(result.hypotheses[0]?.state,"supported");
  assert.ok(result.indices.NDVI.forecast.some(entry=>entry.matched>=8 && entry.estimate!==null));
  m.series.NDMI=series(15,.5,0).map(p=>({...p,cohort:"other"}));
  assert.equal(evaluateParcel(m).hypotheses[0]?.state,"unresolved");
  m.series.NDVI=series(20,.5,0);
  assert.ok(evaluateParcel(m).indices.NDVI.forecast.every(entry=>entry.estimate===null));
  m.series.NDVI=series(5,.8,-.045).map((p,i)=>({...p,day:"2026-05-"+String(i*3+1).padStart(2,"0")}));
  const base=m.series.NDVI[3]!;
  for (const year of [2023,2024]) m.series.NDVI.unshift({...base,day:year+"-05-10",mean:.85,id:String(year)});
  m.day="2026-05-13";
  m.seasons=[2023,2024,2026].map(year=>({id:String(year),crop:"wheat",start:year+"-04-20",end:year+"-07-01"}));
  assert.equal(evaluateParcel(m).indices.NDVI.reference?.seasons.length,2);
  m.day="2026-08-01";
  assert.equal(evaluateParcel(m).indices.NDVI.status,"stale");
});

test("learning worker and HTTP feedback preserve provenance, isolation and idempotency", async()=>{
  const previous=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const store=await createStore({migrate:true});
  try {
    const base="http://localhost:5180";
    const app=await createCommercialApplication({store,baseURL:base,secret:"isolated-field-learning-fixture-123456789",rateLimit:false,enforceQuota:false});
    async function call(path: string,cookie="",body?: unknown) {
      const r=await app.handle(new Request(base+path,{method:body===undefined?"GET":"POST",headers:{Cookie:cookie,Origin:base,"Content-Type":"application/json"},
        ...(body!==undefined && {body:JSON.stringify(body)})}));
      return {status:r.status,data:await r.json(),cookie:r.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ")};
    }
    const owner=await call("/api/guest","",{});
    const stranger=await call("/api/guest","",{});
    const org=(await call("/api/v1/bootstrap",owner.cookie)).data.organizations[0].id;
    const id=uid(), revision=geometryHash(geometry);
    const body={name:"Isolated research parcel",geometry,crop:"wheat"};
    await store.db.insert(farmRecords).values({id,organizationId:org,kind:"field",body:JSON.stringify(body)});
    const path="/api/v1/fields/"+id+"/learning";
    assert.equal((await call(path,stranger.cookie)).status,404);
    assert.equal((await call(path,owner.cookie)).data.run,null);
    assert.equal(await workLearning(store,org),true);
    assert.equal(await workLearning(store,org),false);
    assert.equal((await call(path,owner.cookie)).data.run.result.rating,"needs_data");
    const observations=series(10,.8,-.026).map(p=>({from:p.day,stats:{NDVI:p,NDMI:{...p,mean:p.mean-.2}}}));
    const jobId=uid();
    await store.db.insert(farmJobs).values({id:jobId,organizationId:org,fieldId:id,geometryHash:revision,
      snapshot:"{}",state:"completed",createdAt:new Date().toISOString(),
      result:JSON.stringify({provider:"fixture",method:"fixture",observations,resolution:20})});
    await scoped(store,org,tx=>tx.query("update field_learning.work set last_checked=now()-interval '6 minutes' where field_id=$1",[id]));
    assert.equal(await workLearning(store,org),true);
    const read=await call(path,owner.cookie);
    const run=read.data.run;
    assert.equal(run.result.rating,"inspect",JSON.stringify(read.data));
    assert.equal(run.result.indices.NDVI.latest.id,jobId);
    assert.equal((await call(path+"/assess",owner.cookie,{})).data.run.id,run.id);
    const feedback={runId:run.id,day:day(),outcome:"not_observed",note:"Saha gezisinde gerileme görülmedi."};
    const saved=await call(path+"/feedback",owner.cookie,feedback);
    assert.equal(saved.status,200,JSON.stringify(saved.data));
    assert.equal(saved.data.run.result.feedback.not_observed,1);
    assert.equal((await call(path+"/feedback",owner.cookie,feedback)).data.run.id,saved.data.run.id);
    assert.equal((await call(path+"/feedback",owner.cookie,{...feedback,runId:saved.data.run.id})).status,409);
    const original=(await call(path+"/runs/"+run.id,owner.cookie)).data.run;
    assert.equal(original.result.feedback.not_observed,0);
    assert.deepEqual(evaluateParcel(original.manifest),original.result);
    assert.equal((await call(path+"/runs/"+run.id,stranger.cookie)).status,404);
    await store.raw.query("update farm_analysis_jobs set result=$1 where id=$2",["{damaged",jobId]);
    await scoped(store,org,tx=>tx.query("update field_learning.work set last_checked=now()-interval '6 minutes' where field_id=$1",[id]));
    assert.equal(await workLearning(store,org),true);
    assert.equal(await workLearning(store,org),false);
    const recovered=(await call(path,owner.cookie)).data;
    assert.equal(recovered.interrupted,true);
    assert.equal(recovered.run.id,saved.data.run.id);
    const changed={...geometry,coordinates:[[[27,41],[27.002,41],[27.002,41.001],[27,41.001],[27,41]]]};
    await store.raw.query("update farm_records set body=$1 where id=$2",[JSON.stringify({...body,geometry:changed}),id]);
    assert.equal((await call(path,owner.cookie)).data.run,null);
    assert.equal((await call(path+"/feedback",owner.cookie,feedback)).status,409);
    assert.equal((await call(path+"/assess",owner.cookie,{})).data.run.result.rating,"needs_data");
    const stable=series(7,.54,0).map(p=>({from:p.day,stats:{NDVI:p}}));
    await store.db.insert(farmJobs).values({id:uid(),organizationId:org,fieldId:id,geometryHash:geometryHash(changed),
      snapshot:"{}",state:"completed",createdAt:new Date().toISOString(),
      result:JSON.stringify({provider:"fixture",method:"fixture",observations:stable,resolution:20})});
    const monitor=(await call(path+"/assess",owner.cookie,{})).data.run;
    assert.equal(monitor.result.rating,"monitor");
    const missed=await call(path+"/feedback",owner.cookie,{...feedback,runId:monitor.id,outcome:"confirmed",
      note:"Uyarı olmadığı halde saha gezisinde gerileme görüldü."});
    assert.equal(missed.status,200,JSON.stringify(missed.data));
    assert.equal((await call(path,owner.cookie)).data.alreadyReported,true);
  } finally {
    if (previous===undefined) delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=previous;
    await store.close();
  }
});
