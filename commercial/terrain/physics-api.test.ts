import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { createStore } from "../db/store";
import { user } from "../db/schema";
import { createOrganization,resolveContext,uid } from "../organizations/service";
import type { WorkspaceRequest } from "../core/api";
import { fingerprint } from "../terra-brain/kernel";
import { scoped } from "../terra-brain/service";
import { contentHash } from "../files/private-store";
import { geometryHash } from "../../server/analysis-jobs.js";
import { metricFrame } from "../../shared/spatial.js";
import { terrainRoot } from "./jobs";
import { terrainStorage } from "./storage";
import { physicsRoutes } from "./physics-api";

test("a ready private DTM and observed layer profiles bind to a reproducible, isolated 4D run",async()=>{
  const base=await mkdtemp(join(tmpdir(),"agromax-physics-"));
  const path=process.env.AGROMAX_LOCAL_OBJECT_DIR;
  process.env.AGROMAX_LOCAL_OBJECT_DIR=base;
  const url=process.env.AGROMAX_TEST_PHYSICS_POSTGRES;
  if(url){
    const target=new URL(url);
    assert.ok(target.hostname==="127.0.0.1"&&/^\/agromax_physics_test_[a-f0-9]+$/.test(target.pathname));
    assert.equal(process.env.AGROMAX_POSTGRES_DRIVER,"pg");
  }
  const store=await createStore({migrate:true,url});
  try{
    const geometry={type:"Polygon",coordinates:[[[27.5,41.25],[27.501,41.25],[27.501,41.251],[27.5,41.251],[27.5,41.25]]]};
    const geometryVersion=geometryHash(geometry);
    async function farm(name:string){
      const actor={id:uid(),name,email:name+"@example.invalid",emailVerified:true};
      await store.db.insert(user).values(actor);
      const org=await createOrganization(store.db,actor,{name}),field=uid();
      await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",[field,org.id,JSON.stringify({name,geometry})]);
      return {field,org:org.id,actor:actor.id,context:await resolveContext(store.db,actor,org.id)};
    }
    const owner=await farm("physics-owner"), foreign=await farm("physics-foreign");
    const dtm=uid(), attempt=uid(), layer=new PNG({width:60,height:60});
    const bounds=metricFrame(geometry).bounds.map((v,i)=>v+(i<2?-200:200));
    for(let y=0;y<60;y++)for(let x=0;x<60;x++){
      const value=1210000+(x-30)**2*10+(y-30)**2*8;
      layer.data.set([value>>16,(value>>8)&255,value&255,255],(y*60+x)*4);
    }
    const bytes=PNG.sync.write(layer);
    const sha256=contentHash(bytes);
    await terrainStorage()!.derived.put(terrainRoot(owner.org,owner.field,dtm)+"/"+attempt+"/dtm.png",bytes,"image/png");
    const data={state:"ready",geometryVersion,source:"Isolated survey fixture",capturedOn:"2025-04-01",attempt,
      layers:{dtm:{bounds,width:60,height:60,nativeResolutionM:.75,displayResolutionM:8,sha256,offsetM:12000}}};
    await store.raw.query(`insert into domain_records (id,organization_id,field_id,kind,data,created_by) values($1,$2,$3,'terrain_dataset',$4::jsonb,$5)`,
      [dtm,owner.org,owner.field,JSON.stringify(data),owner.actor]);
    const date="2025-04-13", id=uid(),initial=uid();
    const addRecord=async(key:string,observedOn:string,theta:number,source="Isolated moisture fixture")=>{
      const metadata={source,measurementMethod:"Gravimetric with bulk density",observedOn,origin:"measurement",permissionConfirmed:true};
      const rows=[{date:observedOn,top_cm:0,bottom_cm:20,unit:"m3/m3",moisture:theta},
        {date:observedOn,top_cm:20,bottom_cm:60,unit:"m3/m3",moisture:theta+.03}];
      await scoped(store,owner.org,tx=>tx.query(`insert into terra_brain.datasets (org_id,field_id,id,season,geometry_version,kind,digest,metadata,rows)
        values($1,$2,$3,2024,$4,'moisture',$5,$6::jsonb,$7::jsonb)`,
        [owner.org,owner.field,key,geometryVersion,fingerprint({kind:"moisture",metadata,rows}),JSON.stringify(metadata),JSON.stringify(rows)]));
    };
    await addRecord(initial,"2025-04-12",.25);
    await addRecord(id,date,.28);
    await addRecord(uid(),date,.31,"QA saha kaydı");
    const route="/api/v1/fields/"+owner.field+"/physics-twin";
    const call=async(path:string,body?:Record<string,unknown>,context=owner.context)=>{
      const url=new URL("http://127.0.0.1:5173"+path),method=body?"POST":"GET";
      const request:WorkspaceRequest={db:store.db,context,options:{baseURL:url.origin,secret:"test",store,enforceQuota:false},body:body??{},url,path:url.pathname,method,request:new Request(url,{method})};
      return (await physicsRoutes(request))!;
    };
    const plan={geometry:geometryVersion,terrain:dtm,start:date,hours:24,rootCm:60,layers:[
      {depthCm:20,wilting:.11,capacity:.31,saturation:.47,conductivity:7,initial:.20},
      {depthCm:40,wilting:.12,capacity:.33,saturation:.45,conductivity:5,initial:.25}],
      initialMeasurement:initial,etMmDay:4,rain:{hour:0,duration:4,mm:25},
      plans:[{hour:8,duration:2,mm:0},{hour:8,duration:2,mm:15}]};
    const response=await call(route,plan);
    assert.equal(response.status,201);
    const dataRun=await response.json();
    assert.equal(dataRun.record.manifest.surface.source.nativeM,.75);
    assert.equal(dataRun.record.manifest.surface.dx,8);
    assert.deepEqual(dataRun.record.manifest.input.layers.map((l:{initial:number})=>l.initial),[.25,.28]);
    assert.equal(dataRun.result.runs[0].validation.length,1);
    assert.equal(dataRun.result.runs[0].validation[0].id,id);
    assert.equal(dataRun.result.runs[0].validation[0].observed,14);
    const replay=await (await call(route+"/"+dataRun.record.id)).json();
    assert.deepEqual(replay.result,dataRun.result);
    assert.equal((await call(route,plan)).status,200);
    await assert.rejects(call(route+"/"+dataRun.record.id,undefined,foreign.context),/Parsel bulunamadı/);
    await assert.rejects(call("/api/v1/fields/"+foreign.field+"/physics-twin",plan,foreign.context),/drone DTM bulunamadı/);
  }finally{
    await store.close();
    if(path===undefined)delete process.env.AGROMAX_LOCAL_OBJECT_DIR;else process.env.AGROMAX_LOCAL_OBJECT_DIR=path;
    await rm(base,{recursive:true,force:true});
  }
});
