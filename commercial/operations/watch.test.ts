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
  await run();await run();
  const r=await get(org);assert.equal(Number(r.revision),2);
  assert.deepEqual(r.topics,[["sensors",90]]);
  assert.equal(await get(uid()),undefined);
  const events=await scoped(store,org,async tx=>(await tx.query("select topic from field_learning.watch_events where org_id=$1 and field_id=$2",[org,field])).rows);
  assert.deepEqual(events,[{topic:"sensors"}]);
 }finally{await store.close();}
});
