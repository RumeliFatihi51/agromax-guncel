import {computeReport,method,type Manifest} from "./roi-mrv/model";
import {businessDay,addDays} from "./farm-planner";
import {geometryHash} from "../../server/analysis-jobs.js";
import {test} from "node:test";
import assert from "node:assert/strict";
import {createStore} from "../db/store";
import {user} from "../db/schema";
import {createOrganization,resolveContext,uid} from "../organizations/service";
import {scoped} from "../terra-brain/service";
import {changeRegionalConsent} from "../field-learning/regional-intelligence-store";
import {pool,macroRoutes,briefing} from "./macro-api";
import {macroReport,scenario} from "./macro-model";
const day="2026-06-01";
const q=scenario.parse({source:"live",reserve:30000000,quota:30000000,heat:0,rain:0,dam:0});
test("macro scenario remains isolated, reproducible and responsive to drought",async()=>{
 assert.equal(macroReport([],q,day).result,null);
 const example={...q,source:"rehearsal" as const};
 const normal=macroReport([],example,day);
 const shock=macroReport([],{...example,dam:20,rain:30,heat:6},day);
 assert.deepEqual(shock,macroReport([],{...example,dam:20,rain:30,heat:6},day));
 assert.ok(normal.result!.country.p50>shock.result!.country.p50);
 assert.ok(shock.result!.gap>normal.result!.gap);
 assert.equal(shock.result!.available,24000000);
 for(const x of shock.result!.crops)assert.ok(x.p10<=x.p50&&x.p50<=x.p90);
 assert.equal((await briefing(shock)).subarray(0,4).toString(),"%PDF");
});
test("distinct owners, consent versions, sibling suppression and isolated withdrawals",async()=>{
 const url=process.env.AGROMAX_TEST_MACRO_POSTGRES;
 if(url)assert.match(url,/^postgresql:\/\/[^/]+@127\.0\.0\.1:\d+\/agromax_macro_test_[a-f0-9]+$/);
 const store=await createStore({url,migrate:true});
 try{
  const actor={id:uid(),name:"owner",email:uid()+"@example.invalid",emailVerified:true,guest:false};
  const ids:string[]=[],fields:string[]=[];
  for(let n=0;n<6;n++){
   const person=n?{...actor,id:uid(),email:uid()+"@example.invalid"}:actor;
   await store.db.insert(user).values(person);
   const org=(await createOrganization(store.db,person,{name:"Test "+n})).id;
   ids.push(org);
   await scoped(store,org,async tx=>{
    await changeRegionalConsent(tx,org,person.id,true,0);
    for(let j=0;j<(n===0?3:1);j++){
     const id=uid();fields.push(id);
     await tx.query("insert into field_learning.macro_entries(org_id,field_id,actor,consent_version,province,basin,crop,as_of,harvest,source_digest,tonnes,demand,spread,stress) values($1,$2,$3,1,$4,'Gediz','Üzüm',$5,'2026-07-15',$6,$7,$7,.2,.3)",[org,id,person.id,n===5?"İzmir":"Manisa",day,"a".repeat(64),n===0?10:30]);
    }
   });
   const cells=await scoped(store,ids[0]!,tx=>pool(tx,day));
   if(n<4)assert.deepEqual(cells,[]);
   else{
    assert.equal(cells.length,1);assert.equal(cells[0]!.tonnes,150);
    const json=JSON.stringify(macroReport(cells,q,day));
    for(const secret of [...ids,...fields,"İzmir"])assert.ok(!json.includes(secret));
   }
  }
  const context=await resolveContext(store.db,actor,ids[0]!);
  async function call(op:string,body?:Record<string,unknown>){
   const u=new URL("http://localhost/api/v1/macro"+op),method=body?"POST":"GET";
   return (await macroRoutes({db:store.db,context,body:body??{},options:{store,baseURL:u.origin,secret:"test"},path:u.pathname,url:u,method,request:new Request(u,{method})}))!.json();
  }
  await call("/withdraw",{field:fields[3]!});
  assert.equal((await call("")).mine.length,3);
  assert.equal((await scoped(store,ids[0]!,tx=>pool(tx,day))).length,1);
  assert.deepEqual(await scoped(store,ids[0]!,tx=>pool(tx,"2026-06-09")),[]);
  await scoped(store,ids[0]!,tx=>changeRegionalConsent(tx,ids[0]!,actor.id,false,1));
  assert.deepEqual(await scoped(store,ids[0]!,tx=>pool(tx,day)),[]);
  await scoped(store,ids[0]!,tx=>changeRegionalConsent(tx,ids[0]!,actor.id,true,2));
  assert.deepEqual(await scoped(store,ids[0]!,tx=>pool(tx,day)),[]);

  const seller={field:uid(),org:ids[0]!,actor};
  const today=businessDay(),through=addDays(today,45);
  const geometry={type:"Polygon",coordinates:[[[27.2,41],[27.204,41],[27.204,41.003],[27.2,41.003],[27.2,41]]]};
  const rev=geometryHash(geometry);
  await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",[seller.field,seller.org,JSON.stringify({name:"Test",geometry})]);
    const forecast:Manifest={method,field:seller.field,fieldName:"measured field",geometry:rev,
      zone:{id:"parcel",name:"Parcel",version:null,areaM2:50000,shapeDigest:rev},period:{from:today,through},
      currency:"TRY",evidencePermission:true,applied:[],inventoryTruncated:false,modelEt:null,
      request:{kind:"roi",priceMinorKg:[500,600,700],priceSource:"Test records",rates:{waterMinorM3:1,nitrogenMinorKg:1,electricityMinorKwh:1,dieselMinorL:1,source:"Test records"},
      limits:{appliedM3:null,nitrogenKg:null,electricityKwh:null,budgetMinor:null,minimumYieldKgHa:null},
      options:[{name:"Test case",evidence:"Test records",yieldKgHa:[1000,1300,1600],appliedM3Ha:100,nitrogenKgHa:0,electricityKwhHa:0,dieselLHa:0,otherMinorHa:0}]}};
  const input=forecast,field=seller.field,report=uid(),evaluated=computeReport(input);
  await scoped(store,seller.org,async tx=>{
      await tx.query(`insert into field_learning.roi_mrv_reports (org_id,field_id,id,geometry,boundary_id,kind,digest,result_digest,manifest,result,actor_id)
        values($1,$2,$3,$4,'parcel','roi',$5,$6,$7::jsonb,$8::jsonb,$9)`,
        [seller.org,field,report,rev,evaluated.digest,evaluated.resultDigest,JSON.stringify(input),JSON.stringify(evaluated.result),seller.actor.id]);
   for(const [table,kind,summary] of [["agronomy_runs","soil",{reference:false,risks:[]}],["environment_runs","climate",{forecastEnds:new Date(Date.now()+3600000).toISOString()}]] as const){
    await tx.query("insert into field_learning."+table+"(org_id,field_id,id,geometry,kind,digest,result_digest,manifest,summary,actor_id) values($1,$2,$3,$4,$5,$6,$6,$7,$8,$9)",[seller.org,field,uid(),rev,kind,"b".repeat(64),JSON.stringify({synthetic:false}),JSON.stringify(summary),actor.id]);
   }
  });
  const share={field,harvest:through,allow:true,province:"Manisa",basin:"Gediz",crop:"Üzüm",version:3};
  assert.equal((await call("/share",share)).ok,true);
  assert.equal((await call("/share",share)).ok,true);
  assert.equal((await call("")).mine.filter((r:{field_id:string})=>r.field_id===field).length,1);
  await assert.rejects(call("/share",{...share,field:fields[3]!}));
  await assert.rejects(call("/share",{...share,harvest:today}));
  await call("/withdraw",{field});
 }finally{await store.close()}
});
