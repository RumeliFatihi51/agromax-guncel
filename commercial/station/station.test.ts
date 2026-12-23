import assert from "node:assert/strict";
import {test} from "node:test";
import {createStore} from "../db/store";
import {user} from "../db/schema";
import {errorResponse} from "../core/errors";
import {createOrganization,resolveContext,uid} from "../organizations/service";
import {geometryHash} from "../../server/analysis-jobs.js";
import {scoped} from "../terra-brain/service";
import {fingerprint} from "../terra-brain/kernel";
import {compileFleet,fleetMethod,type Manifest} from "../operations/fleet-compiler";
import {stationRoutes} from "./api";
import {network,rehearse,type Config} from "./model";
import {followingSlot,workStations} from "./service";

const shape={type:"Polygon",coordinates:[[[27.2,41],[27.204,41],[27.204,41.003],[27.2,41.003],[27.2,41]]]};
const geometry=geometryHash(shape);
const node=(id:string,kind:Config["nodes"][number]["kind"])=>({id,name:id,kind,point:[27.201,41.001] as [number,number],battery:80,online:true});
const link=(from:string,to:string,latencyMs:number)=>({from,to,latencyMs,rssi:-90,snr:8,loss:.04});
const example:Config={name:"Tekirdag fixture",position:[27.201,41.001],assets:[],lid:"closed",wind:2,windLimit:8,
  rainLock:false,temperature:20,humidity:65,battery:90,reserve:30,capacityWh:2800,solarW:90,idleW:15,chargerW:550,
  maintenance:false,backhaul:true,network:"mesh",nodes:[node("dock","station"),node("r1","relay"),node("r2","relay"),
    node("g1","gateway"),node("g2","gateway"),node("s1","sensor")],
  links:[link("dock","r1",30),link("r1","g1",30),link("dock","r2",70),link("r2","g2",40),link("s1","r1",60),link("s1","r2",38)]};
const at=(time:number,changes:Parameters<typeof rehearse>[1]["events"][number]["change"])=>({minute:time,change:changes});
test("mesh replay uses disjoint backup, packet probabilities, and actual loss of control",()=>{
  const topology=network(example);
  assert.deepEqual(topology[0]?.primary?.nodes,["dock","r1","g1"]);
  assert.deepEqual(topology[0]?.backup?.nodes,["dock","r2","g2"]);
  assert.ok(Math.abs(topology[0]!.primary!.loss-(1-.96*.96))<1e-10);
  assert.equal(topology[0]?.independentGateway,true);
  const input={minutes:18,events:[at(5,{kind:"node",node:"r1",online:false})]};
  const run=rehearse(example,input);
  assert.deepEqual(run,rehearse(example,input));
  assert.deepEqual(run.frames[5]?.routes[0]?.primary?.nodes,["dock","r2","g2"]);
  assert.equal(run.phase,"completed");
  assert.deepEqual(run.actions[0],{minute:5,code:"route_changed",detail:"dock/r2/g2"});
  const outage=rehearse(example,{...input,events:[...input.events,at(6,{kind:"node",node:"r2",online:false})]});
  assert.equal(outage.endedWithAbort,true);
  assert.equal(outage.landingMinute,8);
  assert.equal(outage.actions.filter(action=>action.code==="operator_alert").length,1);
  const bridge={...example,nodes:example.nodes.map(row=>row.id==="g1"?{...row,online:false}:row),
    links:[link("dock","r1",30),link("r1","r2",30),link("r2","g2",30)]};
  assert.ok(network(bridge)[0]?.primary);
  assert.equal(network({...bridge,network:"lorawan"})[0]?.primary,null);
});
test("wind and battery lock preflight, correct in-flight return, and backhaul loss preserves the local mission",()=>{
  for(const change of [{kind:"wind",value:15},{kind:"battery",value:12}] as const){
    const before=rehearse(example,{minutes:18,events:[at(0,change)]});
    assert.equal(before.dispatchMinute,null);
    assert.equal(before.timeline[0]?.phase,"deferred");
    assert.equal(before.phase,"cancelled");
    const airborne=rehearse(example,{minutes:18,events:[at(5,change)]});
    assert.equal(airborne.dispatchMinute,0);
    assert.equal(airborne.landingMinute,7);
    assert.equal(airborne.endedWithAbort,true);
  }
  const offline=rehearse(example,{minutes:18,events:[at(0,{kind:"backhaul",online:false})]});
  assert.equal(offline.dispatchMinute,0);
  assert.equal(offline.queuedOffline,true);
  const recovered=rehearse(example,{minutes:18,events:[at(0,{kind:"backhaul",online:false}),at(75,{kind:"backhaul",online:true})]});
  assert.equal(recovered.queuedOffline,false);
  assert.equal(recovered.actions.filter(row=>row.code==="sync_ack").length,1);
  const servicing=rehearse({...example,service:[{id:"a".repeat(32),task:"Battery inspection",state:"queued"}]},{minutes:18,events:[]});
  assert.equal(servicing.dispatchMinute,null);
  assert.equal(servicing.timeline[0]?.code,"maintenance_lock");
  assert.equal(followingSlot(Date.parse("2026-12-20T23:25:00Z"),"05:30"),"2026-12-21T02:30:00.000Z");
});
test("migration, replay and archived scout handoff share the correct tenant; repeat workers publish one run",async()=>{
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
      const url=new URL("http://localhost/api/v1/fields/"+field+"/station-mesh"+tail),method=body?"POST":"GET";
      try{
        const reply=(await stationRoutes({db:store.db,context,body:body??{},options:{store,baseURL:url.origin,secret:"isolated-station-test"},
          path:url.pathname,url,method,request:new Request(url,{method})}))!;
        return {status:reply.status,data:await reply.json()};
      }catch(e){const reply=errorResponse(e);return {status:reply.status,data:await reply.json()};}
    }
    const asset=uid();
    await scoped(store,owner.org,tx=>tx.query("insert into field_learning.fleet_assets(org_id,id,data) values($1,$2,$3)",
      [owner.org,asset,JSON.stringify({name:"Fixture scout",kind:"survey_drone",waterTank:0,liquidTank:0,waterFlow:0,liquidFlow:0,
        energyUnit:"kWh",energyCapacity:2,reserve:.3,drainPerHour:.5,areaPerHour:8,transit:3,service:12,maxWind:9,maxRain:0,enabled:true,fields:[owner.field]})]));
    const meta=await ask(owner,"");
    assert.equal(meta.status,200,JSON.stringify(meta.data));
    assert.equal(meta.data.assets[0].id,asset);
    const fleet=uid();
    await scoped(store,owner.org,async tx=>{
      const [assetRow]=(await tx.query("select data from field_learning.fleet_assets where org_id=$1 and id=$2",[owner.org,asset])).rows;
      const plan:Manifest={method:fleetMethod,assets:[{...assetRow!.data as Omit<Manifest["assets"][number],"id"|"version">,id:asset,version:1}],
        intent:{title:"Scheduled proof",start:"2026-12-21T02:30:00.000Z",minutes:40,waterM3:0,liquidL:0,weather:[{from:0,to:40,wind:2,rain:0}],targets:[]},
        targets:[{id:"source",field:owner.field,geometry,name:"Scout block",shape,bounds:[27.2,41,27.204,41.003],point:null,
          areaHa:.4,waterM3:0,liquidL:0,operation:"inspect",priority:4,source:"field",revision:"1"}]};
      const results=compileFleet(plan);
      assert.equal(results.state,"scheduled");
      await tx.query(`insert into field_learning.fleet_plans(org_id,id,digest,result_digest,manifest,result,actor_id)
        values($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)`,[owner.org,fleet,fingerprint(plan),fingerprint(results),JSON.stringify(plan),JSON.stringify(results),owner.actor.id]);
    });
    const config={...example,assets:[asset],daily:{time:"05:30",minutes:18,asset,fleet}};
    const create=await ask(owner,"",{geometry,config});
    assert.equal(create.status,201,JSON.stringify(create.data));
    const id=create.data.id,simulate={geometry,version:1,minutes:18,events:[at(4,{kind:"wind",value:19})]};
    const first=await ask(owner,"/"+id+"/rehearse",simulate);
    assert.equal(first.status,201,JSON.stringify(first.data));
    assert.equal((await ask(owner,"/"+id+"/rehearse",simulate)).status,200);
    assert.deepEqual((await ask(owner,"/"+id+"/runs/"+first.data.record.id)).data.result,first.data.result);
    assert.equal((await ask(other,"/"+id)).status,404);
    assert.equal((await ask(other,"/"+id,undefined,other.field)).status,404);
    assert.equal((await ask(owner,"/"+id,{geometry,expected:99,config})).status,409);
    const due=new Date("2026-12-21T02:30:00.000Z");
    await scoped(store,owner.org,tx=>tx.query("update field_learning.field_stations set next_at=$1 where org_id=$2 and id=$3",[due,owner.org,id]));
    const time=new Date(due.valueOf()+45000);
    const work=()=>workStations(store,owner.org,time);
    const cycles=url?await Promise.all([work(),work()]):[await work(),await work()];
    assert.equal(cycles.reduce((a,b)=>a+b,0),1);
    const archived=await ask(owner,"/"+id);
    const calendar=archived.data.runs.filter((row:{mode:string})=>row.mode==="calendar");
    assert.equal(calendar.length,1);
    assert.equal(calendar[0].summary.phase,"completed");
    assert.ok(calendar[0].scoutId);
    await scoped(store,owner.org,async tx=>{
      const {rows}=await tx.query("select mode,state from field_learning.live_scout_sessions where org_id=$1 and id=$2",[owner.org,calendar[0].scoutId]);
      assert.deepEqual(rows,[{mode:"rehearsal",state:"closed"}]);
      assert.equal((await tx.query("select id from field_learning.scout_entries where org_id=$1",[owner.org])).rows.length,0);
    });
    if(url){
      await store.raw.query("create role station_test_reader");
      await store.raw.query("grant usage on schema field_learning to station_test_reader");
      await store.raw.query("grant select on field_learning.field_stations,field_learning.station_rehearsals to station_test_reader");
      await scoped(store,other.org,async tx=>{
        await tx.query("set local role station_test_reader");
        assert.equal((await tx.query("select id from field_learning.field_stations")).rows.length,0);
        assert.equal((await tx.query("select id from field_learning.station_rehearsals")).rows.length,0);
      });
    }
  }finally{await store.close();}
});
