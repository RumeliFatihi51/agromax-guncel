import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../db/store";
import { user } from "../db/schema";
import { createOrganization,resolveContext,uid } from "../organizations/service";
import type { WorkspaceRequest } from "../core/api";
import { scoped } from "../terra-brain/service";
import { fingerprint } from "../terra-brain/kernel";
import { geometryHash } from "../../server/analysis-jobs.js";
import { prepareApplication } from "./application-plan";
import { fleetRoutes } from "./fleet-api";
import { encryptedBackup,restoreEncryptedBackup } from "./backup";
import { physicsMethod,physicsInput,solvePhysics,type PhysicsManifest } from "../terrain/physics-model";

test("fleet locks approved parcel sources and prevents cross-farm access, duplication and stale reassignment",async()=>{
  const url=process.env.AGROMAX_TEST_FLEET_POSTGRES;
  if(url){
    const target=new URL(url);
    assert.ok(target.hostname==="127.0.0.1"&&/^\/agromax_fleet_test_[a-f0-9]+$/.test(target.pathname));
    assert.equal(process.env.AGROMAX_POSTGRES_DRIVER,"pg");
  }
  const store=await createStore({migrate:true,url});
  try{
    const geometry:{type:"Polygon";coordinates:[number,number][][]}={type:"Polygon",coordinates:[[[27.5,41.25],[27.501,41.25],[27.501,41.251],[27.5,41.251],[27.5,41.25]]]};
    const revision=geometryHash(geometry);
    async function farm(name:string){
      const actor={id:uid(),name,email:name+"@example.invalid",emailVerified:true};
      await store.db.insert(user).values(actor);
      const org=await createOrganization(store.db,actor,{name}),field=uid();
      await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",[field,org.id,JSON.stringify({name,geometry})]);
      return {field,org:org.id,actor:actor.id,context:await resolveContext(store.db,actor,org.id)};
    }
    const owner=await farm("fleet-owner"),foreign=await farm("fleet-foreign");
    const route="/api/v1/fleet",call=async(path:string,body?:Record<string,unknown>,context=owner.context)=>{
      const url=new URL("http://127.0.0.1:5173"+path),method=body?"POST":"GET";
      const request:WorkspaceRequest={db:store.db,context,options:{baseURL:url.origin,secret:"test",store,enforceQuota:false},body:body??{},url,path:url.pathname,method,request:new Request(url,{method})};
      return (await fleetRoutes(request))!;
    };
    const date="2027-04-13",recipe=uid(),session=uid(),batch=uid(),study=uid();
    const plan=prepareApplication({kind:"irrigation",name:"Approved water",day:date,currency:"TRY",zones:[
      {zone:"parcel",activity:"Recorded field irrigation",rate:2,costMinor:null,reference:"Soil report",evidenceDay:date}]},
      [{id:"parcel",name:"Full parcel",geometry,areaM2:9000}],geometry,date);
    const model:PhysicsManifest={method:physicsMethod,field:owner.field,initialSource:null,comparisons:[],
      input:physicsInput.parse({geometry:revision,terrain:"dem",start:date,hours:24,rootCm:80,etMmDay:0,
        layers:[{depthCm:80,wilting:.1,capacity:.3,saturation:.45,conductivity:1,initial:.31}],
        rain:{hour:0,mm:40,duration:1},plans:[{hour:0,mm:0,duration:1},{hour:0,mm:0,duration:1}]}),
      surface:{cols:1,rows:1,dx:30,dy:30,cells:[{x:0,y:0,lon:27.5005,lat:41.2505,area:900,elevation:100,outside:110}],
        source:{kind:"dem",label:"Isolated",nativeM:null,sampleM:30,versions:[]}}};
    const args=[owner.org,owner.field];
    await scoped(store,owner.org,async tx=>{
      await tx.query(`insert into field_learning.application_plans(org_id,field_id,id,geometry,state,plan)
        values($1,$2,$3,$4,'approved',$5::jsonb)`,[...args,recipe,revision,JSON.stringify(plan)]);
      await tx.query(`insert into field_learning.live_scout_sessions(org_id,field_id,id,geometry,actor_id,label,mode)
        values($1,$2,$3,$4,$5,'Scout simulation','rehearsal')`,[...args,session,revision,owner.actor]);
      await tx.query(`insert into field_learning.live_scout_events(org_id,field_id,session_id,mutation,version,actor_id,hash,payload)
        values($1,$2,$3,$4,1,$5,'test',$6::jsonb),($1,$2,$3,$7,2,$5,'test',$8::jsonb)`,
        [...args,session,batch,owner.actor,JSON.stringify({kind:"finding",batch:{findings:[{point:[27.5005,41.2505]}]}}),
          uid(),JSON.stringify({kind:"rehearsed",batchId:batch,feature:0})]);
      await tx.query(`insert into field_learning.physics_twin_runs(org_id,field_id,id,geometry,digest,result_digest,manifest,actor_id)
        values($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
        [...args,study,revision,fingerprint(model),fingerprint(solvePhysics(model)),JSON.stringify(model),owner.actor]);
    });
    const inventory={name:"First tractor",kind:"tractor",waterTank:12,liquidTank:50,waterFlow:40,liquidFlow:80,
      energyUnit:"L",energyCapacity:15,reserve:2,drainPerHour:4,areaPerHour:5,
      transit:3,service:7,maxWind:10,maxRain:1,enabled:true,fields:[]};
    const a=(await(await call(route+"/assets",{data:inventory})).json()).id;
    const b=(await(await call(route+"/assets",{data:{...inventory,name:"Second tractor"}})).json()).id;
    await assert.rejects(call(route+"/assets",{data:{...inventory,fields:[foreign.field]}}),/Parsel bulunamadı/);
    const catalog=(await(await call(route+"/fields/"+owner.field)).json()).items;
    assert.deepEqual(catalog.map((x:{source:string})=>x.source),["recipe","scout","physics"]);
    await assert.rejects(call(route+"/fields/"+owner.field,undefined,foreign.context),/Parsel bulunamadı/);
    const intent={title:"Rehearse water and inspections",start:date+"T08:00:00Z",minutes:360,waterM3:30,liquidL:0,
      weather:[{from:0,to:360,wind:2,rain:0}],targets:catalog.map((s:{source:string;reference:string;entry:string;operation:string})=>({
        field:owner.field,source:s.source,reference:s.reference,entry:s.entry,operation:s.operation,priority:3,waterM3:0,liquidL:0}))};
    const first=await call(route+"/plans",{assets:[a,b],intent});
    assert.equal(first.status,201);
    const initial=await first.json();
    assert.equal(initial.result.state,"scheduled");
    assert.equal(initial.manifest.targets[0].waterM3,18);
    assert.equal((await call(route+"/plans",{assets:[a,b],intent})).status,200);
    const slot=initial.result.segments[0];
    const retry=await call(route+"/plans/"+initial.id+"/replan",{kind:"failure",asset:slot.asset,at:slot.workFrom+1});
    const change=await retry.json();
    assert.equal(change.parent,initial.id);
    assert.equal(change.result.state,"scheduled");
    assert.ok(change.result.segments.filter((x:{state:string;asset:string})=>x.state==="scheduled").every((x:{asset:string})=>x.asset!==slot.asset));
    const exportPacket=await (await call(route+"/plans/"+change.id+"/export")).json();
    assert.equal(exportPacket.purpose,"simulation_review");
    assert.equal(exportPacket.resultDigest,fingerprint(exportPacket.result));
    await assert.rejects(call(route+"/plans/"+change.id+"/export",undefined,foreign.context),/kaydı veya kaynak bulunamadı/);
    if(!url){
      const copy=await createStore({migrate:true});
      const key="fleet-backup-fixture-key-thirty-two-characters";
      try{
        const snapshot=await encryptedBackup(store,key);
        await restoreEncryptedBackup(copy,snapshot.bytes,key);
        const [row]=(await scoped(copy,owner.org,tx=>tx.query("select parent_id,result_digest from field_learning.fleet_plans where org_id=$1 and id=$2",[owner.org,change.id]))).rows;
        assert.equal(row?.parent_id,initial.id);
        assert.equal(row?.result_digest,change.resultDigest);
      }finally{await copy.close();}
    }
    await store.raw.query("update farm_records set body=$1 where id=$2",
      [JSON.stringify({name:"Changed",geometry:{...geometry,coordinates:[[[27.5,41.25],[27.502,41.25],[27.502,41.251],[27.5,41.251],[27.5,41.25]]]}}),owner.field]);
    await assert.rejects(call(route+"/plans/"+change.id+"/replan",{kind:"weather",at:80,until:90,wind:3,rain:1}),/Parsel sınırı değişti/);
  }finally{await store.close();}
});
