import assert from "node:assert/strict";
import test from "node:test";
import {createStore} from "../db/store";
import {user} from "../db/schema";
import {uid,createOrganization,resolveContext} from "../organizations/service";
import {geometryHash} from "../../server/analysis-jobs.js";
import {scoped} from "../terra-brain/service";
import {lifecycleRoutes,invokeLifecycle} from "./api";
import {applicationRoutes} from "../operations/application-api";
import {trainCandidate,type Sample} from "./learning";
import {fingerprint} from "../terra-brain/kernel";

const geometry={type:"Polygon",coordinates:[[[27,41],[27.001,41],[27.001,41.001],[27,41.001],[27,41]]]};
const revision=geometryHash(geometry);
const day=new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"});
const mod="application-center";

test("chronological parcel holdout learns residuals, robust deviation and operator preferences",()=>{
 const rows:Sample[]=Array.from({length:30},(_,i)=>({field:"parcel-"+Math.floor(i/3),at:new Date(Date.UTC(2025,0,i+1)).toISOString(),digest:"event-"+i,
   baseline:100+i,actual:110+i,severity:i%2?90:10,missing:0,decision:i%2?1:0,unit:"TRY"}));
 const calibration=trainCandidate("calibration",rows)!;
 assert.equal(calibration.parameters.bias,10);
 assert.equal(calibration.error,0);assert.equal(calibration.baselineError,10);assert.equal(calibration.eligible,true);
 assert.equal(calibration.evidenceTier,"hybrid");
 assert.ok(trainCandidate("anomaly",rows)?.eligible);
 assert.ok(trainCandidate("priority",rows)?.eligible);
 const bad=rows.map((r,i)=>({...r,actual:r.baseline+(i>=21?-10:10)}));
 assert.equal(trainCandidate("calibration",bad)?.eligible,false);
 assert.equal(trainCandidate("calibration",rows.map(r=>({...r,field:"same"}))),null);
 assert.equal(trainCandidate("calibration",rows.slice(0,4)),null);
});

test("real lifecycle routes, SHA cache, decisions, drafts, independent models and RLS",async()=>{
 const store=await createStore({url:process.env.TUR2_TEST_DB_URL,migrate:true});
 try{
  const actor={id:uid(),name:"Test Operator",email:"lifecycle-"+uid()+"@example.invalid",emailVerified:true};
  await store.db.insert(user).values(actor);
  const org=(await createOrganization(store.db,actor,{name:"Lifecycle A"})).id;
  const other=(await createOrganization(store.db,actor,{name:"Lifecycle B"})).id;
  const context=await resolveContext(store.db,{...actor,guest:false},org),foreign=await resolveContext(store.db,{...actor,guest:false},other);
  async function parcel(sample=false){
   const id=uid();await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",[id,org,JSON.stringify({name:"Tekirdağ test",geometry,crop:"Buğday",demo:sample})]);return id;
  }
  const options={store,secret:"test-secret",baseURL:"http://localhost"};
  async function call(field:string,path:string,body?:Record<string,unknown>,ctx=context,wrap=false){
   const url=new URL("/api/v1/fields/"+field+"/"+path,options.baseURL);
   const method=body?"POST":"GET",request=new Request(url,{method,headers:{"X-Agromax-Operation":uid()}});
   const w={context:ctx,db:store.db,body:body??{},method,request,url,path:url.pathname,options};
   const r=wrap?await invokeLifecycle(w,()=>applicationRoutes(w)):await lifecycleRoutes(w);
   assert.ok(r);return r.json();
  }
  const field=await parcel();
  const status=()=>call(field,"ml-status?module="+mod);
  const insight=async(phase:string)=>{const s=await status();return call(field,"lifecycle-insight",{module:mod,phase,state:{},sourceDigest:s.sourceDigest});};
  const pre=await insight("pre");
  assert.equal(pre.mode,"local_ml");assert.equal(pre.evidenceTier,"baseline");
  assert.equal(pre.prediction,null);assert.equal(pre.reasoningChain.length,4);assert.equal(pre.forwardImpacts.length,3);
  assert.equal(pre.digest,(await insight("pre")).digest);
  await assert.rejects(call(field,"ml-status?module="+mod,undefined,foreign));
  const plan={kind:"irrigation",name:"Test sulama",day,currency:"TRY",zones:[{zone:"parcel",activity:"Test kontrollü sulama",rate:15,costMinor:10000,reference:"test-water-source",evidenceDay:day}]};
  const created=await call(field,"application-plans",{action:"create",mutation:uid(),geometry:revision,plan},context,true);
  assert.ok(created.row.id);
  const after=await status();
  assert.notEqual(after.sourceDigest,pre.sourceDigest);
  await assert.rejects(call(field,"lifecycle-insight",{module:mod,phase:"post",state:{},sourceDigest:pre.sourceDigest}),/Veri değişti/);
  const post=await insight("post");
  assert.equal(post.operation.state,"completed");assert.equal(post.prediction.value,100);
  const ops=await scoped(store,org,tx=>tx.query("select distinct phase from field_learning.module_ai_cache where org_id=$1 and scope_id=$2",[org,field]));
  assert.deepEqual(ops.rows.map(x=>x.phase).sort(),["live","post","pre"]);
  const f={module:mod,suggestionDigest:post.digest,decision:"accepted",applyDraft:true};
  const feedback=await call(field,"ml-feedback",f);
  assert.ok(feedback.draftId);assert.equal((await call(field,"ml-feedback",f)).draftId,feedback.draftId);
  await assert.rejects(call(field,"ml-feedback",{...f,decision:"rejected",applyDraft:false}),/farklı/);
  await assert.rejects(call(field,"ml-feedback",{...f,outcomeRef:"not-a-real-result"}),/eşleşmiyor/);
  const proposals=await store.raw.query("select state from assistant_proposals where id=$1",[feedback.draftId]);
  assert.equal(proposals.rows[0]?.state,"pending");
  // Explicit test fixtures: independent parcels with known recorded planned/completed costs.
  // No such data is installed in the production or desktop databases by this test.
  for(let i=0;i<20;i++){
   const plot=await parcel(),record=uid();
   const baseline=10000+i*100;
   await scoped(store,org,tx=>tx.query("insert into field_learning.application_plans(org_id,field_id,id,geometry,state,plan,outcome) values($1,$2,$3,$4,'completed',$5::jsonb,$6::jsonb)",[org,plot,record,revision,JSON.stringify({...plan,costMinor:baseline,quantity:15}),JSON.stringify({day,amount:15,costMinor:baseline+1000})]));
   const s=await call(plot,"ml-status?module="+mod);
   const r=await call(plot,"lifecycle-insight",{module:mod,phase:"post",state:{},sourceDigest:s.sourceDigest});
   assert.equal(r.outcome.value-r.outcome.baseline,10);
   const saved=await call(plot,"ml-feedback",{module:mod,suggestionDigest:r.digest,decision:"accepted",outcomeRef:r.outcome.id});
   assert.ok(saved.matchedOutcome);
  }
  const ctl={module:mod,family:"calibration"};
  const model=await call(field,"ml-models/train",ctl);
  assert.equal(model.eligible,true);assert.equal(model.error,0);
  await call(field,"ml-models/promote",{...ctl,version:model.version});
  // Second legitimate candidate can be compared and rolled back; a poor candidate is fenced.
  const badVersion=fingerprint("bad candidate");
  await scoped(store,org,tx=>tx.query(`insert into field_learning.ml_model_registry(org_id,module,family,version,evidence_tier,train_count,holdout_count,error,baseline_error,metrics,parameters,eligible,status)
   values($1,$2,'calibration',$3,'hybrid',12,5,20,10,'{}','{}',false,'candidate')`,[org,mod,badVersion]));
  await assert.rejects(call(field,"ml-models/promote",{...ctl,version:badVersion}),/eşiği/);
  for(let i=20;i<25;i++){
   const plot=await parcel(),record=uid(),baseline=10000+i*100;
   await scoped(store,org,tx=>tx.query("insert into field_learning.application_plans(org_id,field_id,id,geometry,state,plan,outcome) values($1,$2,$3,$4,'completed',$5::jsonb,$6::jsonb)",[org,plot,record,revision,JSON.stringify({...plan,costMinor:baseline,quantity:15}),JSON.stringify({day,amount:15,costMinor:baseline+1000})]));
   const s=await call(plot,"ml-status?module="+mod);
   const r=await call(plot,"lifecycle-insight",{module:mod,phase:"post",state:{},sourceDigest:s.sourceDigest});
   await call(plot,"ml-feedback",{module:mod,suggestionDigest:r.digest,decision:"accepted",outcomeRef:r.outcome.id});
  }
  const candidate2=await call(field,"ml-models/train",ctl);
  const secondVersion=candidate2.version;
  assert.notEqual(secondVersion,model.version);
  assert.equal(candidate2.eligible,true);
  await call(field,"ml-models/promote",{...ctl,version:secondVersion});
  await call(field,"ml-models/rollback",{...ctl,version:model.version});
  assert.equal((await status()).models.find((m:any)=>m.status==="active").version,model.version);
  const learned=await insight("post");assert.equal(learned.evidenceTier,"hybrid");assert.equal(learned.band.base,110);
  await store.raw.query("create role lifecycle_test_reader");
  await store.raw.query("grant usage on schema field_learning to lifecycle_test_reader");
  await store.raw.query("grant select,insert on field_learning.module_ai_cache,field_learning.ml_feedback_events,field_learning.ml_model_registry,field_learning.lifecycle_operations to lifecycle_test_reader");
  for(const table of ["module_ai_cache","ml_feedback_events","ml_model_registry","lifecycle_operations"]){
   const result=await scoped(store,other,async tx=>{await tx.query("set local role lifecycle_test_reader");return tx.query("select org_id from field_learning."+table+" where org_id=$1",[org]);});
   assert.equal(result.rows.length,0);
  }
  await assert.rejects(scoped(store,other,async tx=>{await tx.query("set local role lifecycle_test_reader");return tx.query("insert into field_learning.ml_model_registry(org_id,module,family,version,evidence_tier,train_count,holdout_count,error,baseline_error,metrics,parameters,eligible,status) values($1,$2,'priority',$3,'hybrid',12,5,0,0,'{}','{}',true,'candidate')",[org,mod,fingerprint("forbidden")]);}));
 }finally{await store.close();}
});
