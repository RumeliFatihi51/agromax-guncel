import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { mkdir,mkdtemp,rm,writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { geometryHash } from "../../server/analysis-jobs.js";
import type { WorkspaceRequest } from "../core/api";
import { createStore } from "../db/store";
import { user } from "../db/schema";
import { createOrganization,resolveContext,uid } from "../organizations/service";
import { insert,kinds } from "../vision/domain";
import { liveScoutRoutes } from "./live-scout-api";
import { applicationRoutes } from "./application-api";
import { roiMrvRoutes } from "./roi-mrv/api";

const rect=(x:number,y:number,d:number)=>({type:"Polygon" as const,coordinates:[[[x,y],[x+d,y],[x+d,y+d],[x,y+d],[x,y]]]});
test("scout rehearsal blocks stale, outside and uncertain handoffs until review; observed provenance links to actual 2A and MRV",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"agromax-scout-evidence-"));
  const prior={objects:process.env.AGROMAX_LOCAL_OBJECT_DIR,vision:process.env.AGROMAX_VISION_ENABLED};
  process.env.AGROMAX_LOCAL_OBJECT_DIR=directory;
  process.env.AGROMAX_VISION_ENABLED="true";
  const url=process.env.AGROMAX_TEST_SCOUT_POSTGRES;
  if(url){
    const target=new URL(url);
    assert.ok(["localhost","127.0.0.1","[::1]"].includes(target.hostname)&&
      /^\/agromax_scout_test(?:_[a-z0-9]+)?$/.test(target.pathname),
      "Use a disposable agromax_scout_test database on loopback.");
    assert.equal(process.env.AGROMAX_POSTGRES_DRIVER,"pg");
  }
  const store=await createStore({migrate:true,url});
  try{
    async function account(name:string) {
      const actor={id:uid(),name,email:name+"@example.invalid",emailVerified:true};
      await store.db.insert(user).values(actor);
      const organization=await createOrganization(store.db,actor,{name});
      return resolveContext(store.db,actor,organization.id);
    }
    const ctx=await account("scout-owner"), foreign=await account("scout-foreign");
    const field=uid(),parcel=rect(27.5,38.5,.01),geometry=geometryHash(parcel),point=[27.505,38.505];
    const org=ctx.organization.id;
    await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",
      [field,org,JSON.stringify({name:"Kabul parseli",geometry:parcel})]);
    const root="/api/v1/fields/"+field;
    const scope=root+"/live-scout";
    async function call(handler:typeof liveScoutRoutes|typeof applicationRoutes|typeof roiMrvRoutes,path:string,body?:Record<string,unknown>,context=ctx) {
      const url=new URL(path,"http://127.0.0.1:5173");
      const method=body?"POST":"GET";
      const input:WorkspaceRequest={db:store.db,context,body:body??{},method,path:url.pathname,url,request:new Request(url,{method}),
        options:{store,baseURL:url.origin,secret:"isolated-scout-acceptance-secret",enforceQuota:false}};
      const response=await handler(input);
      assert.ok(response?.ok,await response?.clone().text()??"route did not respond");
      return response.json();
    }
    const open=(mode:string,mutation=uid())=>call(liveScoutRoutes,scope,{mode,mutation,geometry,label:"İzole keşif oturumu"});
    const testId=uid();
    const {id:practice}=await open("rehearsal",testId);
    assert.equal((await open("rehearsal",testId)).replayed,true);
    const practicePath=scope+"/"+practice;
    await assert.rejects(call(liveScoutRoutes,practicePath,undefined,foreign),/Parsel bulunamadı/);
    const step=async(path:string,action:string,extra:Record<string,unknown>={})=>{
      const {session}=await call(liveScoutRoutes,path);
      return call(liveScoutRoutes,path,{action,mutation:uid(),version:session.version,...extra});
    };
    const first=await step(practicePath,"advance");
    assert.equal(first.event.batch.findings[0].priority,"priority");
    assert.equal((await step(practicePath,"advance")).event.batch.findings[0].priority,"review");
    const second=(await call(liveScoutRoutes,practicePath)).events[0];
    assert.equal(second.payload.kind,"finding");
    const accept={batch:second.id,feature:0,confirmation:true,kind:"spot_review"};
    await step(practicePath,"advance");
    await assert.rejects(step(practicePath,"rehearse",accept),/kontrolü onayı durdurdu/);
    await step(practicePath,"advance");
    await step(practicePath,"advance");
    await assert.rejects(step(practicePath,"rehearse",accept),/kontrolü onayı durdurdu/);
    await step(practicePath,"advance");
    assert.equal((await step(practicePath,"rehearse",accept)).event.kind,"rehearsed");
    await assert.rejects(step(practicePath,"rehearse",accept),/zaten kaydedildi/);
    await assert.rejects(step(practicePath,"draft",{batch:second.id,feature:0,confirmation:true,note:"İzole saha kontrolü"}),/Yalnızca yeni saha/);
    await step(practicePath,"close");
    assert.equal((await call(liveScoutRoutes,practicePath)).links,null);

    const {id:observation}=await open("observation");
    const observed=scope+"/"+observation;
    const frame=uid(), model=uid(), job=uid(), key="vision/"+org+"/fixture/findings.geojson";
    const now=new Date().toISOString();
    const artifact=Buffer.from(JSON.stringify({type:"FeatureCollection",features:[
      {type:"Feature",geometry:rect(27.502,38.502,.001),properties:{score:.96}},
      {type:"Feature",geometry:rect(27.509,38.509,.003),properties:{score:.99}},
      {type:"Feature",geometry:rect(27.504,38.504,.001),properties:{}},
    ]}));
    await mkdir(join(directory,"vision",org,"fixture"),{recursive:true});
    await writeFile(join(directory,key),artifact);
    await insert(store.db,org,field,ctx.actor.id,kinds.image,frame,{geometryVersion:geometry,origin:"field",capturedOn:now.slice(0,10)});
    await insert(store.db,org,field,ctx.actor.id,kinds.job,job,{geometryVersion:geometry,origin:"field",kind:"infer",task:"weed",
      state:"succeeded",manifest:{imageId:frame},result:{modelId:model,validPixels:100,reviewPixels:8},
      files:{"findings.geojson":{key,sha256:createHash("sha256").update(artifact).digest("hex"),bytes:artifact.length}}});
    const pulse=(position:number[])=>step(observed,"pulse",{at:new Date().toISOString(),battery:80,online:true,point:position});
    await pulse([28,39]);
    await assert.rejects(step(observed,"pulse",{at:new Date(Date.now()-70_000).toISOString(),battery:80,online:true,point}),
      /Telemetri eski/);
    const intake=await step(observed,"evidence",{job});
    assert.equal(intake.event.batch.excluded,1);
    assert.equal(intake.event.batch.findings.length,2);
    assert.equal(intake.event.batch.findings[1].score,null);
    await assert.rejects(step(observed,"evidence",{job}),/zaten kayıtlı/);
    const capture=(await call(liveScoutRoutes,observed)).events[0].id;
    const review={batch:capture,feature:0,confirmation:true,note:"Saha kontrolü için yerinde doğrula."};
    await assert.rejects(step(observed,"draft",review),/kontrolü onayı durdurdu/);
    await pulse(point);
    const command={action:"draft",...review,mutation:uid(),version:(await call(liveScoutRoutes,observed)).session.version};
    await assert.rejects(call(liveScoutRoutes,observed,command,{...ctx,role:"worker"}),/yetkiniz yok/);
    const [one,two]=await Promise.all([call(liveScoutRoutes,observed,command),call(liveScoutRoutes,observed,command)]);
    assert.equal(one.event.id,two.event.id);
    assert.equal([one,two].filter(value=>value.replayed).length,1);
    const plan=one.event.id, app=root+"/application-plans";
    const record=(await call(applicationRoutes,app+"/"+plan)).row;
    assert.equal(record.plan.kind,"scouting");
    assert.equal(record.state,"draft");
    const day=record.plan.day;
    const mrv=root+"/roi-mrv";
    const request={geometry,zone:"parcel",period:{from:day,through:day},currency:"TRY",evidencePermission:true,
      request:{kind:"mrv",actual:{applied:null,withdrawal:null,output:null,fertilizerN:null,diesel:null,electricity:null},
        baseline:null,factors:{grid:null,diesel:null,upstreamN:null,directN:null,gwp:null},carbon:null,application:"context"}};
    assert.equal((await call(roiMrvRoutes,mrv+"/preview",request)).preview.manifest.applied.length,0);
    const approved=(await call(applicationRoutes,app,{action:"approve",id:plan,version:1,mutation:uid(),
      confirmation:true,reviewer:"İzole saha kontrolü"})).row;
    await call(applicationRoutes,app,{action:"complete",id:plan,version:approved.version,day,mutation:uid(),
      zones:[{zone:"parcel",disposition:"done",areaHa:record.plan.areaHa,amount:null,costMinor:null,note:"İzole saha kontrolü tamamlandı."}]});
    const {preview}=await call(roiMrvRoutes,mrv+"/preview",request);
    assert.equal(preview.manifest.applied[0].id,plan);
    assert.equal(preview.result.water.appliedM3,null);
    const {record:report}=await call(roiMrvRoutes,mrv,{...request,expected:preview.digest});
    assert.equal((await call(liveScoutRoutes,observed)).links.reports[0].id,report.id);
    await store.raw.query("update farm_records set body=$3 where user_id=$1 and id=$2",
      [org,field,JSON.stringify({name:"Kabul parseli",geometry:rect(27.5,38.5,.011)})]);
    assert.equal((await call(liveScoutRoutes,observed)).session.current,false);
    await assert.rejects(pulse(point),/Parsel sınırı değişti/);
  }finally{
    await store.close();
    for(const [key,value] of [["AGROMAX_LOCAL_OBJECT_DIR",prior.objects],["AGROMAX_VISION_ENABLED",prior.vision]] as const) {
      if(value===undefined)delete process.env[key!];else process.env[key!]=value;
    }
    await rm(directory,{recursive:true,force:true});
  }
});
