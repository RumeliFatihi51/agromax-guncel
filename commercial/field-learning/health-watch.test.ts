import assert from "node:assert/strict";
import {test} from "node:test";
import {createStore} from "../db/store";
import {user} from "../db/schema";
import {errorResponse} from "../core/errors";
import {createOrganization,resolveContext,uid} from "../organizations/service";
import {scoped} from "../terra-brain/service";
const shape={type:"Polygon",coordinates:[[[27.2,41],[27.204,41],[27.204,41.003],[27.2,41.003],[27.2,41]]]};
import {healthRoutes,summaries,weatherHours,checkPriorities} from "./health-watch";
import {changeRegionalConsent} from "./regional-intelligence-store";
test("privacy bands, consent withdrawal, isolation and no rehearsal writes",async()=>{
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
    const owner=await parcel("watch-owner"),other=await parcel("watch-other");
    async function ask(who:typeof owner,tail:string,body?:Record<string,unknown>,field=owner.field){
      const context=await resolveContext(store.db,who.actor,who.org);
      const url=new URL("http://localhost/api/v1/fields/"+field+"/health-watch"+tail),method=body?"POST":"GET";
      try{
        const reply=(await healthRoutes({db:store.db,context,body:body??{},options:{store,baseURL:url.origin,secret:"isolated-station-test"},
          path:url.pathname,url,method,request:new Request(url,{method})}))!;
        return {status:reply.status,data:await reply.json()};
      }catch(e){const reply=errorResponse(e);return {status:reply.status,data:await reply.json()};}
    }

    const {geometry}= (await ask(owner,"")).data;
    assert.ok(geometry);
    assert.equal((await ask(other,"")).status,404);
    const entry={category:"pest",evidence:"QA-A",attested:true,share:false,geometry};
    assert.equal((await ask(owner,"",{...entry,share:true})).status,409);
    assert.equal((await ask(owner,"",{...entry,rehearsal:true})).status,400);
    assert.equal((await ask(owner,"")).data.history.length,0);
    assert.equal((await ask(owner,"",entry)).status,200);
    assert.equal((await ask(owner,"",entry)).status,409);
    const priorities=await store.transaction(tx=>checkPriorities(tx,[{farm:owner.org,field:owner.field,geometry}],[owner.org]));
    assert.ok(priorities.has(owner.org+"/"+owner.field));
    const report=()=>scoped(store,owner.org,tx=>summaries(tx,owner.org,"test","2026-03-09"));
    for(let i=0;i<6;i++){
      const farm=i===0?other:await parcel("health"+i);
      await scoped(store,farm.org,async tx=>{
        await changeRegionalConsent(tx,farm.org,farm.actor.id,true,0);
        await tx.query(`insert into field_learning.health_checks(org_id,field_id,geometry,category,evidence,actor,consent_version,cohort,created_at)
          values($1,$2,$3,'pest','doc-1',$4,1,'test','2026-03-04'),($1,$2,$3,'pest','doc-2',$4,1,'test','2026-03-05')`,[farm.org,farm.field,geometry,farm.actor.id]);
      });
      if(i<5)assert.deepEqual(await report(),[]);
    }
    assert.deepEqual(await report(),[{week:"2026-03-02",category:"pest",range:"6–10"}]);
    await scoped(store,other.org,tx=>changeRegionalConsent(tx,other.org,other.actor.id,false,1));
    assert.deepEqual(await report(),[]);
    await scoped(store,other.org,tx=>changeRegionalConsent(tx,other.org,other.actor.id,true,2));
    assert.deepEqual(await report(),[]);
    if(url){
      await store.raw.query("create role health_reader");
      await store.raw.query("grant usage on schema field_learning to health_reader");
      await store.raw.query("grant select on field_learning.health_checks to health_reader");
      await scoped(store,owner.org,async tx=>{
        await tx.query("set local role health_reader");
        assert.equal((await tx.query("select * from field_learning.health_checks")).rows.length,1);
      });
    }
    await scoped(store,owner.org,async tx=>{
      await changeRegionalConsent(tx,owner.org,owner.actor.id,true,0);
      await tx.query("insert into field_learning.regional_cases(org_id,field_id,id,report_id,geometry,consent_version,season,cohort,profile,satellite,local_alert) values($1,$2,$3,$4,$5,1,2026,'test','{}',false,false)",[owner.org,owner.field,uid(),uid(),geometry]);
    });
    const shared=await ask(owner,"",{...entry,share:true,evidence:"QA-B"});
    assert.equal(shared.status,200);
    assert.equal(shared.data.history.find((r:{evidence:string})=>r.evidence==="QA-B").shared,true);
    await scoped(store,owner.org,tx=>changeRegionalConsent(tx,owner.org,owner.actor.id,false,1));
    const closed=await ask(owner,"");
    assert.deepEqual(closed.data.weekly,[]);
    assert.equal(closed.data.history.some((x:{shared:boolean})=>x.shared),false);
  }finally{await store.close()}
});
test("weather arrow uses reported direction and missing hours stay empty",()=>{
 const now=Date.UTC(2026,5,1);
 const hours=weatherHours([270,90].map((v,i)=>({time:new Date(now+i*3600000).toISOString(),values:{wind_from_direction:v,wind_speed:5}})),now);
 assert.equal(hours.length,73);
 assert.deepEqual(hours.slice(0,3).map(h=>h.from),[270,90,null]);
 assert.equal(hours[1]!.speed,18);
});