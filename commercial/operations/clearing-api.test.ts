import assert from "node:assert/strict";
import test from "node:test";
import {createStore} from "../db/store";
import {user} from "../db/schema";
import {createOrganization,resolveContext,uid} from "../organizations/service";
import type {WorkspaceRequest} from "../core/api";
import {clearingRoutes} from "./clearing-api";
import {fleetRoutes} from "./fleet-api";

test("anonymity, consent, serial capacity, 4.2 availability and foreign approval on the exchange",async()=>{
  const url=process.env.AGROMAX_TEST_CLEARING_POSTGRES;
  if(url){
    const db=new URL(url);
    assert.ok(db.hostname==="127.0.0.1"&&/^\/agromax_clearing_test_[a-f0-9]+$/.test(db.pathname));
  }
  const store=await createStore({migrate:true,url});
  try{
    const geometry={type:"Polygon",coordinates:[[[27.1,41.1],[27.101,41.1],[27.101,41.101],[27.1,41.101],[27.1,41.1]]]};
    async function farm(name:string){
      const actor={id:uid(),name,email:name+"@example.invalid",emailVerified:true};
      await store.db.insert(user).values(actor);
      const org=await createOrganization(store.db,actor,{name}),field=uid();
      await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",[field,org.id,JSON.stringify({name,geometry})]);
      return {org:org.id,context:await resolveContext(store.db,actor,org.id),field};
    }
    const [a,b,c,d,e]=await Promise.all(["supplier","buyer-a","buyer-b","pool-x","pool-y"].map(farm));
    assert.ok(a&&b&&c&&d&&e);
    async function call(farm:typeof a,path:string,body?:Record<string,unknown>,fleet=false){
      const url=new URL("http://127.0.0.1:5173"+path),method=body?"POST":"GET";
      const req:WorkspaceRequest={db:store.db,context:farm!.context,options:{store,baseURL:url.origin,secret:"demo",enforceQuota:false},
        body:body??{},url,path:url.pathname,method,request:new Request(url,{method})};
      return (await (fleet?fleetRoutes:clearingRoutes)(req))!;
    }
    const root="/api/v1/clearing",from=new Date(Date.now()+24*3600000).toISOString(),to=new Date(Date.now()+48*3600000).toISOString();
    const item={from,to,amount:1000};
    await assert.rejects(call(a,root+"/entries",{...item,side:"offer",field:a.field,kind:"cold",resource:"cold-one"}),/rıza/);
    for(const org of [a,b,c,d,e])await call(org,root+"/consent",{allowed:true,expected:0});
    const provide=(p:typeof a,kind="cold",resource="cold-one")=>call(p,root+"/entries",{...item,side:"offer",field:p!.field,kind,resource});
    await provide(a);await provide(d);
    const zone=(p:typeof a)=>call(p,root+"/fields/"+p!.field).then(r=>r.json());
    assert.equal((await zone(b)).summary.length,0);
    await provide(e);
    const pool=await zone(b);
    assert.equal(pool.summary.length,1);
    assert.ok(!JSON.stringify(pool).includes(a.org));
    await assert.rejects(call(b,root+"/fields/"+a.field),/Parsel bulunamadı/);
    const offer=(await(await provide(a,"silo","silo-one")).json()).id;
    await assert.rejects(provide(a,"silo","silo-one"),/zaten ayrılmış/);
    const buyer=async(p:typeof b)=>(await(await call(p,root+"/entries",{...item,side:"request",kind:"silo",field:p!.field})).json()).id;
    const reqB=await buyer(b),reqC=await buyer(c);
    const selection=(await zone(b)).suggestions[0];
    assert.equal(selection.offer,offer);
    assert.equal(selection.amount,1000);
    const token=uid();
    const outcomes=await Promise.allSettled([
      call(b,root+"/reserve",{request:reqB,offer,amount:1000,token}),
      call(c,root+"/reserve",{request:reqC,offer,amount:1000,token:uid()})
    ]);
    const winner=outcomes.findIndex(row=>row.status==="fulfilled");
    assert.equal(outcomes.filter(row=>row.status==="fulfilled").length,1);
    const result=outcomes[winner] as PromiseFulfilledResult<Response>;
    const accepted=await result.value.json();
    const win=winner===0?b:c;
    await assert.rejects(call(win,root+"/booking/"+accepted.id,{action:"confirm"}),/Sağlayıcı/);
    await assert.rejects(call(d,root+"/booking/"+accepted.id,{action:"cancel"}),/bulunamadı/);
    await call(a,root+"/booking/"+accepted.id,{action:"confirm"});
    assert.equal((await(await call(win,root)).json()).bookings[0].state,"confirmed");
    await call(a,root+"/consent",{allowed:false,expected:1});
    const gone=await zone(b);
    assert.equal(gone.summary.length,0);
    assert.equal(gone.suggestions.length,0);
    await call(a,root+"/consent",{allowed:true,expected:2});
    assert.equal((await zone(b)).summary.length,0);
    const assetResult=await call(a,"/api/v1/fleet/assets",{data:{name:"Exchange tractor",kind:"tractor",waterTank:1,liquidTank:0,waterFlow:1,
      liquidFlow:0,energyUnit:"L",energyCapacity:25,reserve:3,drainPerHour:4,areaPerHour:4,transit:3,service:5,maxWind:10,maxRain:0,enabled:true,fields:[]}},true);
    const asset=(await assetResult.json()).id;
    const capacityEntry=(await(await call(a,root+"/entries",{...item,amount:120,side:"offer",kind:"tractor",field:a.field,asset})).json()).id;
    const fleetPlan={assets:[asset],intent:{title:"Same tractor",start:from,minutes:180,waterM3:0,liquidL:0,
      weather:[{from:0,to:180,wind:2,rain:0}],targets:[{field:a.field,source:"field",operation:"inspect",priority:3,waterM3:0,liquidL:0}]}};
    await assert.rejects(call(a,"/api/v1/fleet/plans",fleetPlan,true),/Takas’a ayrılmış/);
    const row=(await store.raw.query("select data from field_learning.fleet_assets where org_id=$1 and id=$2",[a.org,asset])).rows[0]!;
    const unavailable={...row.data as object,enabled:false,availability:"fault"};
    const change=await call(a,"/api/v1/fleet/assets",{id:asset,expected:1,data:unavailable},true);
    assert.equal((await change.json()).capacity.entries,1);
    assert.equal((await store.raw.query("select availability_paused from field_learning.clearing_entries where id=$1",[capacityEntry])).rows[0]!.availability_paused,true);
    await call(a,"/api/v1/fleet/assets",{id:asset,expected:2,data:{...row.data as object,enabled:true,availability:"available"}},true);
    assert.equal((await store.raw.query("select availability_paused from field_learning.clearing_entries where id=$1",[capacityEntry])).rows[0]!.availability_paused,false);
  }finally{await store.close();}
});
