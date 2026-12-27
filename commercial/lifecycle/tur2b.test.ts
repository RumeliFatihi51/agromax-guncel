import assert from "node:assert/strict";
import test from "node:test";
import {createStore} from "../db/store";
import {user} from "../db/schema";
import {uid,createOrganization,resolveContext} from "../organizations/service";
import {geometryHash} from "../../server/analysis-jobs.js";
import {scoped} from "../terra-brain/service";
import {inspectContext} from "../assistant/context";
import {lifecycleRoutes} from "./api";
import {orgModules} from "./scope";
import {syncCapacity,frostScout} from "../operations/automation";
import {rate} from "../operations/active-risk";
import {queueOcr,biddingEvidence} from "../operations/moderation-v2";
import {fingerprint} from "../terra-brain/kernel";

test("Obfuscated trade content enters review but ordinary agricultural descriptions remain clean",()=>{
 for(const body of ["r.u.h.s.a.t.s.ı.z ürün", "s4hte organ1k", "k\u200borsan ürün", "k a p o r a g ö n d e r", "s4hte t3klif"])assert.ok(rate(body).score>=50,body);
 assert.ok(rate("120 ton sertifikalı ekmeklik buğday, laboratuvar raporu mevcut.").score<50);
 assert.ok(rate("Ruhsatsız değil, her ürün belgeli.").score<50);
});

test("Eight extended lifecycle modules have independent organization and field scopes, digest feedback and isolation",async()=>{
 const store=await createStore({url:process.env.TUR2_TEST_DB_URL,migrate:true});
 try{
  const actor={id:uid(),name:"Lifecycle tester",email:"tur2b-"+uid()+"@example.invalid",emailVerified:true};
  await store.db.insert(user).values(actor);
  const org=(await createOrganization(store.db,actor,{name:"Tur 2B test"})).id,other=(await createOrganization(store.db,actor,{name:"Foreign"})).id;
  const ctx=await resolveContext(store.db,{...actor,guest:false},org),foreign=await resolveContext(store.db,{...actor,guest:false},other);
  const field=uid(),geometry={type:"Polygon",coordinates:[[[27,41],[27.001,41],[27.001,41.001],[27,41.001],[27,41]]]},revision=geometryHash(geometry);
  await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",[field,org,JSON.stringify({name:"Test",geometry,crop:"Buğday"})]);
  const options={store,secret:"test-secret",baseURL:"http://localhost"};
  const vehicle=uid();
  await scoped(store,org,tx=>tx.query("insert into field_learning.fleet_assets(org_id,id,data) values($1,$2,$3::jsonb)",[org,vehicle,JSON.stringify({enabled:true,name:"PRIVATE VEHICLE NAME"})]));
  const modules=["fleet","station-mesh","clearing","solar","health-watch","trade","origins","macro"] as const;
  async function call(module:typeof modules[number],path:string,body?:Record<string,unknown>,context=ctx){
   const root=orgModules.has(module)?"":"/fields/"+field;
   const url=new URL("/api/v1"+root+"/"+path,options.baseURL),method=body?"POST":"GET";
   const reply=await lifecycleRoutes({context,options,db:store.db,body:body??{},path:url.pathname,url,method,request:new Request(url,{method})});
   assert.ok(reply);return reply.json();
  }
  for(const module of modules){
   for(const phase of ["pre","live","post"]){
    const status=await call(module,"ml-status?module="+module+"&phase="+phase);
    const params={module,phase,sourceDigest:status.sourceDigest,state:{}};
    const result=await call(module,"lifecycle-insight",params);
    assert.equal(result.reasoningChain.length,4,module);assert.equal(result.forwardImpacts.length,3);assert.equal(result.scenarios.length,3);
    assert.equal(result.mode,"local_ml");assert.equal(result.digest,(await call(module,"lifecycle-insight",params)).digest);
    assert.ok(!JSON.stringify(result).includes("PRIVATE VEHICLE NAME"));
    if(module==="fleet")assert.equal(result.prediction.value,1);
    if(phase==="post"){const saved=await call(module,"ml-feedback",{module,suggestionDigest:result.digest,decision:"accepted"});assert.ok(saved.digest);}
   }
  }
  const brief=await inspectContext(store.db,ctx,field,{screen:"fleet"},"tr",store);
  for(const module of modules)assert.ok(brief.findings.some(f=>f.code==="lifecycle-"+module),module);
  assert.ok(!JSON.stringify(brief.findings.filter(f=>f.code.startsWith("lifecycle-"))).includes("PRIVATE VEHICLE NAME"));
  await assert.rejects(call("solar","ml-status?module=solar",undefined,foreign));
  await scoped(store,org,async tx=>{
   await syncCapacity(tx,org,vehicle,2,false);await syncCapacity(tx,org,vehicle,2,false);
   assert.equal((await tx.query("select count(*)::int n from field_learning.automation_actions where org_id=$1",[org])).rows[0].n,1);
   assert.deepEqual(await frostScout(tx,[org,field,revision],actor.id,true),[]);
   const lot={id:uid(),org_id:org,actor:actor.id,mode:"auction"} as any;
   assert.ok((await biddingEvidence(tx,lot,org,actor.id,100)).some(r=>r.code==="actor_correlation"));
   // Actual validated image digest metadata only, no generated OCR text.
   const admission=uid();await tx.query("insert into trade.admissions(org_id,id,actor,kind,commodity,price,currency,images,state,flags) values($1,$2,$3,'listing','wheat',100,'TRY','[]','review','[]')",[org,admission,actor.id]);
   await queueOcr(tx,org,{admission,digest:fingerprint("test artifact"),media:"image/png",bytes:100});
   assert.equal((await tx.query("select state from trade.ocr_reviews where org_id=$1",[org])).rows[0].state,"ocr_pending");
  });
  await store.raw.query("create role tur2b_reader");
  await store.raw.query("grant usage on schema field_learning,trade to tur2b_reader");
  await store.raw.query("grant select on field_learning.module_ai_cache,field_learning.ml_feedback_events,field_learning.automation_actions,trade.ocr_reviews,trade.moderation_appeals to tur2b_reader");
  for(const table of ["field_learning.module_ai_cache","field_learning.ml_feedback_events","field_learning.automation_actions","trade.ocr_reviews","trade.moderation_appeals"]){
   const rows=await scoped(store,other,async tx=>{await tx.query("set local role tur2b_reader");return tx.query("select org_id from "+table+" where org_id=$1",[org]);});
   assert.equal(rows.rows.length,0,table);
  }
 }finally{await store.close();}
});
