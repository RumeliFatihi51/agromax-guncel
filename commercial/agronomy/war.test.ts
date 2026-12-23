import assert from "node:assert/strict";
import {test} from "node:test";
import {createStore} from "../db/store";
import {user} from "../db/schema";
import {errorResponse} from "../core/errors";
import {createOrganization,resolveContext,uid} from "../organizations/service";
import {scoped} from "../terra-brain/service";
const shape={type:"Polygon",coordinates:[[[27.2,41],[27.204,41],[27.204,41.003],[27.2,41.003],[27.2,41]]]};
import {warRoutes} from "./war-api";
test("war room freezes every prefix, isolates archive and preserves farm records",async()=>{
  const url=process.env.AGROMAX_TEST_STATION_POSTGRES;
  if(url)assert.match(new URL(url).href,/^postgresql:\/\/[^/]+@127\.0\.0\.1:\d+\/agromax_station_test_[0-9a-f]+$/);
  const store=await createStore({url,migrate:true});
  try{
    async function parcel(label:string){
      const actor={id:uid(),name:label,email:label+"@example.invalid",emailVerified:true,guest:false};
      await store.db.insert(user).values(actor);
      const org=(await createOrganization(store.db,actor,{name:label})).id,field=uid();
      await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",
        [field,org,JSON.stringify({name:label,geometry:shape})]);
      return {actor,org,field};
    }
    const owner=await parcel("mesh-owner"),other=await parcel("mesh-other");
    async function ask(who:typeof owner,tail:string,body?:Record<string,unknown>,field=owner.field){
      const context=await resolveContext(store.db,who.actor,who.org);
      const url=new URL("http://localhost/api/v1/fields/"+field+"/war-room"+tail),method=body?"POST":"GET";
      try{
        const reply=(await warRoutes({db:store.db,context,body:body??{},options:{store,baseURL:url.origin,secret:"isolated-station-test"},
          path:url.pathname,url,method,request:new Request(url,{method})}))!;
        return {status:reply.status,data:await reply.json()};
      }catch(e){const reply=errorResponse(e);return {status:reply.status,data:await reply.json()};}
    }
    const fields=async()=>JSON.stringify((await store.raw.query("select body from farm_records where id=$1",[owner.field])).rows);
    const before=await fields();
    const read=await ask(owner,"");
    assert.equal(read.status,200,JSON.stringify(read.data).slice(0,200));
    const {source,base}=read.data;
    assert.equal(base.frames.length,300);
    const change={date:base.frames[145].date,temperature:6,rainPct:-40,irrigation:0,duration:7,frost:false};
    const one=await ask(owner,"",{source,change});
    assert.equal(one.status,200,JSON.stringify(one.data).slice(0,200));
    assert.deepEqual(one.data.branch.frames.slice(0,145),base.frames.slice(0,145));
    assert.notDeepEqual(one.data.branch.frames[145],base.frames[145]);
    const two=await ask(owner,"",{source,change});
    assert.equal(two.data.resultDigest,one.data.resultDigest);
    assert.equal(two.data.archive.length,1);
    const path="/"+one.data.archive[0].id;
    assert.equal((await ask(owner,path)).data.resultDigest,one.data.resultDigest);
    assert.equal((await ask(other,path)).status,404);
    assert.equal((await ask(other,path,undefined,other.field)).status,404);
    assert.equal((await ask(owner,"",{source:"a".repeat(64),change})).status,409);
    assert.equal((await ask(owner,"",{source,change:{...change,date:"2001-01-01"}})).status,422);
    assert.equal(await fields(),before);
    assert.deepEqual((await ask(owner,"")).data.base,base);
    if(url){
      await store.raw.query("create role war_reader");
      await store.raw.query("grant usage on schema field_learning to war_reader");
      await store.raw.query("grant select on field_learning.season_branches to war_reader");
      for(const who of [owner,other])await scoped(store,who.org,async tx=>{
        await tx.query("set local role war_reader");
        assert.equal((await tx.query("select id from field_learning.season_branches")).rows.length,who===owner?1:0);
      });
    }
  }finally{await store.close();}
});
