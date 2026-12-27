
import assert from "node:assert/strict";
import test from "node:test";
import {createStore} from "../db/store";
import {memberships,user} from "../db/schema";
import {createOrganization,resolveContext,uid} from "../organizations/service";
import {geometryHash} from "../../server/analysis-jobs.js";
import {errorResponse} from "../core/errors";
import {fingerprint} from "../terra-brain/kernel";
import {scoped} from "../terra-brain/service";
import {buildSurface} from "../terrain/physics-surface";
import type {Surface} from "../terrain/physics-model";
import {assimilate,dewPoint,microclimate,type Observation,type Weather} from "./model";
import {environmentRoutes} from "./api";
import {frostScout} from "../operations/automation";
import {frostPriorities} from "./store";

const start="2026-01-04T01:00:00.000Z";
const centre={x:0,y:0,lon:27.2,lat:41,area:900,elevation:80,outside:null};
const surface:Surface={dx:30,dy:30,cols:3,rows:3,cells:Array.from({length:9},(_,i)=>i===4?centre:
  {...centre,x:(i%3-1)*30,y:(Math.floor(i/3)-1)*30,elevation:95,outside:95}),
  source:{kind:"dem",label:"fixture",nativeM:30,sampleM:30,versions:["v1"]}};
const weather:Weather[]=[0,1,2,3].map(i=>({at:new Date(Date.parse(start)+i*3600000).toISOString(),
  temp:1,humidity:90,wind:.5,cloud:5,rain:0}));

test("nighttime depression cools under calm skies, the 15-minute series uses only bracketed forecasts, and hail needs evidence",()=>{
  const input={surface,weather,station:null,start,hours:4,threshold:0,forecastElevation:95,hail:null};
  const result=microclimate(input);
  assert.equal(result.frames.length,16);
  assert.ok(result.frames[0]!.values[4]!.inversion<-.5);
  assert.ok(result.frames[0]!.values[4]!.temp<result.frames[0]!.values[0]!.temp);
  assert.ok(result.frost?.cells.includes(4));
  assert.equal(result.frames[15]!.values[4],null);
  assert.equal(result.firstHail,null);
  assert.equal(result.resolution.nativeM,30);
  assert.ok(Math.abs(dewPoint(8,100)!-8)<1e-9);
  assert.equal(dewPoint(8,0),null);
  assert.equal(microclimate({...input,weather:weather.map(row=>({...row,wind:8}))}).frames[0]!.values[4]!.inversion,0);
  assert.deepEqual(result,microclimate(input));
  assert.equal(microclimate({...input,hail:{from:start,until:weather[1]!.at,source:"explicit fixture warning"}}).firstHail,start);
});

function observation(part:Partial<Observation>):Observation{
  return {id:"optical",group:"optical",channel:"soilVwc",source:"optical",value:.41,
    at:"2026-01-04T04:00:00.000Z",availableAt:"2026-01-04T06:00:00.000Z",resolutionM:20,quality:.8,coverage:.85,
    variance:.001,cell:null,support:"parcel",synthetic:false,version:"v1",...part};
}
test("cloud masking shifts effective precision to radar and sensors without filling unsupported cells",()=>{
  const optical=observation({coverage:.03});
  const sar=observation({source:"sar",id:"sar",group:"sar",value:.27,resolutionM:30});
  const sensor=observation({source:"sensor",id:"station",group:"station",value:.31,resolutionM:null,support:"point",variance:.0015});
  const sources=["optical","sar","sensor"] as const;
  const cutoff="2026-01-05T05:00:00.000Z";
  const output=assimilate([sensor,sar,optical],cutoff,3,30,sources);
  const soil=output.layers.find(row=>row.channel==="soilVwc")!.daily;
  assert.equal(soil[0]!.value,null);
  assert.ok(soil[1]!.value!>.27&&soil[1]!.value!<.31);
  assert.deepEqual(soil[1]!.sources.map(row=>row.source).sort(),["sar","sensor"]);
  assert.equal(soil[2]!.status,"carried");
  assert.ok(soil[2]!.sigma!>soil[1]!.sigma!);
  assert.deepEqual(output,assimilate([optical,sar,sensor],cutoff,3,30,sources));
  assert.equal(output.layers.some(row=>row.cell!==null),false);
  const missing=assimilate([optical],cutoff,3,30,sources);
  assert.ok(missing.layers.every(row=>row.daily.every(day=>day.value===null)));
  const late=observation({source:"sar",availableAt:"2026-01-06T00:00:00.000Z"});
  assert.equal(assimilate([late],cutoff,1,30,sources).layers.find(row=>row.channel==="soilVwc")!.daily[0]!.value,null);
});

test("geometry-scoped HTTP runs are replayable, reject other tenants, and keep forecasts separate from dry runs",async()=>{
  const connection=process.env.AGROMAX_TEST_ENV_POSTGRES;
  if(connection){const u=new URL(connection);assert.equal(u.hostname,"127.0.0.1");assert.match(u.pathname,/^\/agromax_environment_test_[a-f0-9]+$/);}
  const store=await createStore({url:connection,migrate:true});
  try{
    const shape={type:"Polygon",coordinates:[[[27.2,41],[27.203,41],[27.203,41.003],[27.2,41.003],[27.2,41]]]} as const;
    const geometry=geometryHash(shape);
    async function parcel(label:string){
      const actor={id:uid(),name:label,email:label+"@example.invalid",emailVerified:true,guest:false};
      await store.db.insert(user).values(actor);
      const org=(await createOrganization(store.db,actor,{name:label})).id;
      const field=uid();
      await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",[field,org,JSON.stringify({name:label,geometry:shape})]);
      return {actor,org,field};
    }
    const owner=await parcel("environment-farm"),other=await parcel("other-environment-farm");
    const elevation=buildSurface(shape as unknown as Parameters<typeof buildSurface>[0],{resolution:30,metadata:surface.source,at:(x,y)=>82+(x*x+y*y)/18000});
    const manifest={surface:elevation};
    await scoped(store,owner.org,async tx=>{
      await tx.query(`insert into field_learning.physics_twin_runs(org_id,field_id,id,geometry,digest,result_digest,manifest,actor_id)
        values($1,$2,$3,$4,$5,$5,$6::jsonb,$7)`,[owner.org,owner.field,uid(),geometry,fingerprint(manifest),JSON.stringify(manifest),owner.actor.id]);
      const device=uid();
      await tx.query("insert into sensor_devices(id,organization_id,field_id,name,key_hash,geometry_version) values($1,$2,$3,'weather instrument',$4,$5)",
        [device,owner.org,owner.field,"a".repeat(64),geometry]);
      await tx.query(`insert into sensor_readings(device_id,event_id,organization_id,field_id,measured_at,received_at,values,checksum)
        values($1,'first',$2,$3,clock_timestamp()-interval '2 hours',clock_timestamp()-interval '1 hour','{"soilMoistureVwc":0.29,"airTemperatureC":0.4}',$4)`,
        [device,owner.org,owner.field,"b".repeat(64)]);
    });
    async function ask(who:typeof owner,path:string,body?:Record<string,unknown>){
      const context=await resolveContext(store.db,who.actor,who.org);
      const url=new URL("http://localhost/api/v1/fields/"+owner.field+"/environment/"+path),method=body?"POST":"GET";
      const now=Math.floor(Date.now()/3600_000)*3600_000;
      const options={store,baseURL:url.origin,secret:"isolated-environment-test-secret",parcelForecast:async()=>({
        source:"Explicit test weather",updatedAt:new Date(now).toISOString(),method:"test",
        modelElevationM:82,points:Array.from({length:8},(_,i)=>({time:new Date(now+(i-2)*3600_000).toISOString(),
          values:{air_temperature:-2,relative_humidity:84,wind_speed:2,cloud_area_fraction:22},
          periods:[{hours:1,values:{precipitation_amount:0}}]}))})};
      try{
        const response=(await environmentRoutes({db:store.db,context,body:body??{},options,path:url.pathname,url,method,request:new Request(url,{method})}))!;
        return {status:response.status,data:await response.json()};
      }catch(e){const response=errorResponse(e);return {status:response.status,data:await response.json()};}
    }
    const imported={geometry,observedAt:new Date(Date.now()-3600_000).toISOString(),source:"sar",channel:"soilVwc",product:"Sentinel-1 field fixture",version:"scene-01",
      value:.28,resolutionM:20,sigma:.03,coverage:1,quality:.9,calibration:"VWC against fixture root probe"};
    assert.equal((await ask(owner,"observation",{...imported,calibration:undefined})).status,400);
    assert.equal((await ask(owner,"observation",{...imported,point:[1,1]})).status,422);
    assert.equal((await ask(owner,"observation",imported)).status,201);
    assert.equal((await ask(owner,"observation",imported)).status,200);
    const point=await ask(owner,"observation",{...imported,point:[27.2015,41.0015]});
    assert.equal(point.status,201,JSON.stringify(point.data));
    await new Promise(resolve=>setTimeout(resolve,35));
    const snapshot=new Date().toISOString();
    const cube=await ask(owner,"cube",{geometry,cutoff:snapshot});
    assert.equal(cube.status,201,JSON.stringify(cube.data));
    assert.ok(cube.data.result.layers.some((row:{cell:number|null})=>row.cell!==null),JSON.stringify({surface:!!cube.data.record.manifest.surface,observations:cube.data.record.manifest.observations}));
    assert.deepEqual((await ask(owner,"cube/"+cube.data.record.id)).data.result,cube.data.result);
    assert.equal((await ask(owner,"cube",{geometry,cutoff:snapshot})).data.replayed,true);
    assert.equal((await ask(other,"cube/"+cube.data.record.id)).status,404);
    const rehearsal=await ask(owner,"climate",{geometry,hours:3,rehearsal:"hail"});
    assert.equal(rehearsal.status,201,JSON.stringify(rehearsal.data));
    assert.equal(rehearsal.data.record.summary.synthetic,true);
    const live=await ask(owner,"climate",{geometry,hours:3});
    assert.equal(live.status,201,JSON.stringify(live.data));
    assert.equal(live.data.record.summary.synthetic,false);
    assert.ok(live.data.result.frost.cells.length>0);
    assert.equal(live.data.result.firstHail,null);
    const priorities=await store.transaction(tx=>frostPriorities(tx,[{farm:owner.org,field:owner.field,geometry}],new Date()));
    assert.equal(priorities.get(owner.field),"frost");
    await scoped(store,owner.org,async tx=>{
      const asset=uid(),station=uid(),point:[number,number]=[27.2015,41.0015];
      const vehicle={name:"Explicit fixture scout",kind:"survey_drone",waterTank:0,liquidTank:0,waterFlow:0,liquidFlow:0,energyUnit:"kWh",energyCapacity:5,reserve:1,drainPerHour:1,areaPerHour:3,transit:1,service:5,maxWind:10,maxRain:0,enabled:true,fields:[owner.field]};
      await tx.query("insert into field_learning.fleet_assets(org_id,id,data) values($1,$2,$3::jsonb)",[owner.org,asset,JSON.stringify(vehicle)]);
      const config={name:"Explicit fixture dock",position:point,assets:[asset],lid:"closed",wind:2,windLimit:10,rainLock:false,temperature:5,humidity:80,battery:80,reserve:20,capacityWh:5000,solarW:100,idleW:20,chargerW:200,maintenance:false,backhaul:true,network:"mesh",nodes:[{id:"dock",name:"Dock",point,kind:"station",battery:100,online:true},{id:"gate",name:"Gate",point,kind:"gateway",battery:100,online:true}],links:[{from:"dock",to:"gate",rssi:-70,snr:10,loss:0,latencyMs:10}]};
      await tx.query("insert into field_learning.field_stations(org_id,field_id,id,actor_id,geometry,config) values($1,$2,$3,$4,$5,$6::jsonb)",[owner.org,owner.field,station,owner.actor.id,geometry,JSON.stringify({...config,battery:10})]);
      const keys:[string,string,string]=[owner.org,owner.field,geometry];
      assert.equal((await frostScout(tx,keys,owner.actor.id,false))[0]?.state,"deferred");
      await tx.query("update field_learning.field_stations set config=$4::jsonb,version=version+1 where org_id=$1 and field_id=$2 and id=$3",[owner.org,owner.field,station,JSON.stringify(config)]);
      assert.equal((await frostScout(tx,keys,owner.actor.id,false))[0]?.state,"draft");
      assert.equal((await frostScout(tx,keys,owner.actor.id,false))[0]?.state,"draft");
      const records=(await tx.query("select state,proposal_id from field_learning.automation_actions where org_id=$1 and field_id=$2 and kind='frost_scout'",[owner.org,owner.field])).rows;
      assert.equal(records.length,1);assert.ok(records[0]?.proposal_id);
      await tx.query("update field_learning.field_stations set config=$4::jsonb,version=version+1 where org_id=$1 and field_id=$2 and id=$3",[owner.org,owner.field,station,JSON.stringify({...config,wind:20})]);
      assert.equal((await frostScout(tx,keys,owner.actor.id,false))[0]?.state,"expired");
      assert.equal((await tx.query("select state from assistant_proposals where id=$1",[records[0]!.proposal_id])).rows[0]?.state,"rejected");
    });
    await store.db.insert(memberships).values({id:uid(),organizationId:owner.org,userId:other.actor.id,role:"viewer"});
    assert.equal((await ask(other,"climate",{geometry,hours:3})).status,404);
  }finally{await store.close();}
});

