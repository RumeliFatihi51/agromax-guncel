import test from "node:test";
import assert from "node:assert/strict";
import {scan} from "./watch";
import {createStore} from "../db/store";
import {user} from "../db/schema";
import {uid,createOrganization} from "../organizations/service";
import {geometryHash} from "../../server/analysis-jobs.js";
import {scoped} from "../terra-brain/service";

test("no browser: new moisture event survives restart, replay and tenant isolation",async()=>{
 const store=await createStore({url:process.env.AGROMAX_WATCH_TEST_URL,migrate:true});
 try{
  const actor={id:uid(),name:"Operator",email:"watch"+uid()+"@example.invalid",emailVerified:true};
  await store.db.insert(user).values(actor);
  const org=(await createOrganization(store.db,actor,{name:"Watch Farm"})).id;
  const field=uid(),device=uid(),geometry={type:"Polygon",coordinates:[[[27,41],[27.001,41],[27.001,41.001],[27,41.001],[27,41]]]};
  await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",[field,org,JSON.stringify({name:"Trial",geometry,crop:"Buğday"})]);
  const run=()=>scan({store,secret:"test-only",baseURL:"http://127.0.0.1:5173"});
  const get=(tenant:string)=>scoped(store,tenant,async tx=>(await tx.query("select topics,revision from field_learning.active_watch where org_id=$1 and field_id=$2",[tenant,field])).rows[0]);
  await run();
  assert.deepEqual((await get(org)).topics,[]);
  await scoped(store,org,async tx=>{
   await tx.query("insert into sensor_devices(id,organization_id,field_id,name,key_hash,geometry_version) values($1,$2,$3,'probe',$4,$5)",[device,org,field,"a".repeat(64),geometryHash(geometry)]);
   await tx.query(`insert into sensor_readings(device_id,event_id,organization_id,field_id,measured_at,received_at,values,checksum)
    values($1,'first',$2,$3,now()-interval '2 minutes',now()-interval '1 minute','{"soilMoistureVwc":0.11}',$4)`,[device,org,field,"b".repeat(64)]);
  });
  assert.equal((await scan({store,secret:"test-only",baseURL:"http://127.0.0.1:5173"},true)).processed,1);
  assert.equal((await scan({store,secret:"test-only",baseURL:"http://127.0.0.1:5173"},true)).processed,0);
  await run();
  const r=await get(org);assert.equal(Number(r.revision),2);
  assert.deepEqual(r.topics,[["sensors",90]]);
  assert.equal(await get(uid()),undefined);
  const events=await scoped(store,org,async tx=>(await tx.query("select topic from field_learning.watch_events where org_id=$1 and field_id=$2 order by topic",[org,field])).rows);
  assert.deepEqual(events,[{topic:"sensors"}]);
  const insights=(tenant:string)=>scoped(store,tenant,async tx=>(await tx.query("select module,source_digest,updated_at from field_learning.ai_insights where org_id=$1 and field_id=$2 order by module",[org,field])).rows);
  const first=await insights(org);
  assert.ok(first.some(row=>row.module==="sensors"));
  await run();
  assert.deepEqual(await insights(org),first);
  await scoped(store,uid(),async tx=>{ await tx.query("create role ai_insight_test_reader"); await tx.query("grant usage on schema field_learning to ai_insight_test_reader"); await tx.query("grant select,insert on field_learning.ai_insights to ai_insight_test_reader"); });
  await scoped(store,uid(),async tx=>{await tx.query("set local role ai_insight_test_reader");assert.deepEqual((await tx.query("select module from field_learning.ai_insights where org_id=$1",[org])).rows,[]);});
  await assert.rejects(scoped(store,uid(),async tx=>{await tx.query("set local role ai_insight_test_reader");return tx.query("insert into field_learning.ai_insights(org_id,field_id,geometry,module,severity,summary,metrics,confidence,source_digest) values($1,$2,$3,'test',0,'test','{}','recorded',$3)",[org,field,geometryHash(geometry)]);}));
  const changed={type:"Polygon",coordinates:[[[27,41],[27.002,41],[27.002,41.002],[27,41.002],[27,41]]]};
  await store.raw.query("update farm_records set body=$3 where user_id=$1 and id=$2",[org,field,JSON.stringify({name:"Trial",geometry:changed,crop:"Buğday"})]);
  await run();
  assert.equal((await scoped(store,org,tx=>tx.query("select 1 from field_learning.ai_insights where org_id=$1 and field_id=$2 and geometry=$3",[org,field,geometryHash(geometry)]))).rows.length,0);
 }finally{await store.close();}
});




