import assert from "node:assert/strict";
import test from "node:test";
import {createStore} from "../db/store";
import {errorResponse} from "../core/errors";
import {user} from "../db/schema";
import {createOrganization,resolveContext,uid} from "../organizations/service";
import {geometryHash} from "../../server/analysis-jobs.js";
import {scoped} from "../terra-brain/service";
import {balanceInput} from "../simulation/water-balance";
import {fingerprint} from "../terra-brain/kernel";
import {growth,planSchema,prepareGrowth} from "./growth";
import {soilPlan,soilTwin} from "./soil";
import {agronomyRoutes} from "./api";

const plan=planSchema.parse({crop:"wheat",profiles:["early","balanced","late"],sowing:"2024-10-15",duration:300,initialN:100,referenceIrrigation:20});
const territory=soilPlan.parse({years:10,firstYear:2025,management:{n:125,p:20,k:41,irrigation:320,waterEc:2.4,drainage:60,lime:.2,residue:1.7}});
const shape={type:"Polygon",coordinates:[[[27.2,41],[27.204,41],[27.204,41.003],[27.2,41.003],[27.2,41]]]} as const;
const geometry=geometryHash(shape);

test("identical forcing replays GDD stages, daily FAO root-zone closure and three climate envelopes",()=>{
  const input=prepareGrowth(plan,null,undefined);
  const a=growth(input);
  assert.deepEqual(growth(prepareGrowth(plan,null,undefined)),a);
  assert.equal(a.curves.length,9);
  assert.ok(a.comparison.every(row=>row.completed===3&&row.range!.every(Number.isFinite)));
  const normals=a.curves.filter(row=>row.climate==="normal");
  assert.ok(normals[0]!.summary.duration!<normals[2]!.summary.duration!);
  for(const result of a.curves){
    assert.ok(result.summary.maxWaterResidualMm<1e-6);
    assert.ok(result.summary.stageDates.every(entry=>entry.date!==null));
    assert.ok(result.days.every((row,i)=>i===0||row.gdd>=result.days[i-1]!.gdd));
    const first= result.days[0]!;
    assert.ok(Math.abs(plan.initialN+first.nitrogen.incoming-first.nitrogen.uptake-first.nitrogen.leached-first.nitrogen.remaining)<1e-9);
  }
});
test("a flowering heat shock persists after temperatures recover and reduces the harvested yield",()=>{
  const input=prepareGrowth(plan,null,undefined);
  const healthy=growth(input).curves.find(row=>row.profile==="balanced"&&row.climate==="normal")!;
  const start=healthy.days.findIndex(row=>row.stage==="flowering");
  const days=input.days.map((day,i)=>i>=start&&i<start+3?{...day,meanTempC:44}:day);
  const shocked=growth({...input,days}).curves.find(row=>row.profile==="balanced"&&row.climate==="normal")!;
  assert.ok(shocked.days[start+4]!.heat===0);
  assert.ok(shocked.days[start+4]!.criticalMemory>healthy.days[start+4]!.criticalMemory);
  assert.ok(shocked.summary.yieldKgHa!<healthy.summary.yieldKgHa!);
  const incomplete=growth({...input,days:input.days.slice(0,35)});
  assert.ok(incomplete.comparison.every(row=>row.normal.yieldKgHa===null&&row.range===null));
});
test("NPK, carbon and salt close every year, soil risks and missing lab sources remain explicit",()=>{
  const a=soilTwin(territory,null);
  assert.deepEqual(soilTwin(territory,null),a);
  assert.equal(a.missing.length,7);
  for(const row of a.strategies){
    assert.equal(row.years.length,10);
    for(const [i,year] of row.years.entries()){
      for(const [key,entry] of Object.entries(year.budget)){
        assert.ok(Math.abs(entry.residual)<1e-6);
        if(i>0)assert.equal(row.years[i-1]!.budget[key as keyof typeof year.budget].closing,entry.opening);
        assert.ok(entry.closing>=0);
      }
    }
  }
  assert.ok(a.strategies[2]!.carbonDelta>a.strategies[0]!.carbonDelta);
  assert.ok(a.strategies[0]!.years.some(row=>row.risks.includes("salinity")));
  const lab={date:"2024-10-01",reference:"Soil core fixture",method:"Laboratory series",depthCm:30,density:1.4,coarse:.05,ec:2,ph:7.3};
  const carbon={day:"2024-10-01",source:"MRV lab fixture",labMethod:"Combustion",depthCm:30,bulkDensity:1.4,coarsePercent:5,concentrationPercent:1.5};
  const match=soilTwin({...territory,lab},carbon),mismatch=soilTwin({...territory,lab},{...carbon,depthCm:60});
  assert.deepEqual(match.measured,["soc","ec","ph"]);
  assert.equal(match.baseline.carbon,59.85);
  assert.equal(mismatch.sampleIncompatible,true);
  assert.ok(mismatch.missing.includes("soc"));
});
test("agronomy migration, signed yield discrepancy, geometry archive, role scope and tenant RLS",async()=>{
  const connection=process.env.AGROMAX_TEST_AGRONOMY_POSTGRES;
  if(connection){
    const url=new URL(connection);assert.equal(url.hostname,"127.0.0.1");
    assert.match(url.pathname,/^\/agromax_agronomy_test_[a-f0-9]+$/);
  }
  const store=await createStore({url:connection,migrate:true});
  try{
    async function parcel(label:string){
      const actor={id:uid(),name:label,email:label+"@example.invalid",emailVerified:true,guest:false};
      await store.db.insert(user).values(actor);
      const org=(await createOrganization(store.db,actor,{name:label})).id,field=uid();
      await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",[field,org,JSON.stringify({name:label,geometry:shape})]);
      return {actor,org,field};
    }
    const owner=await parcel("agronomy-farm"),other=await parcel("outside-farm");
    async function ask(who:typeof owner,tail:string,body?:Record<string,unknown>){
      const context=await resolveContext(store.db,who.actor,who.org);
      const url=new URL("http://localhost/api/v1/fields/"+owner.field+"/agronomy"+tail),method=body?"POST":"GET";
      try{
        const response=(await agronomyRoutes({db:store.db,context,body:body??{},options:{store,baseURL:url.origin,secret:"local-test"},
          path:url.pathname,url,method,request:new Request(url,{method})}))!;
        return {status:response.status,data:await response.json()};
      }catch(error){const response=errorResponse(error);return {status:response.status,data:await response.json()};}
    }
    const run=await ask(owner,"/growth",{geometry,plan});
    assert.equal(run.status,201,JSON.stringify(run.data.error));
    const id=run.data.record.id;
    const prior=await ask(owner,"/growth/"+id);
    assert.deepEqual(prior.data.result,run.data.result);
    assert.equal((await ask(owner,"/growth",{geometry,plan})).status,200);
    const normal=run.data.result.comparison[0].normal;
    const harvest={geometry,measurement:{profile:"early",date:normal.maturity,source:"Labelled fixture",kgHa:normal.yieldKgHa+240}};
    const shot=await ask(owner,"/growth/"+id+"/harvest",harvest);
    assert.equal(shot.status,201,JSON.stringify(shot.data.error));
    assert.ok(Math.abs(shot.data.measurement.signedErrorKgHa+240)<1e-8);
    assert.equal((await ask(owner,"/growth/"+id+"/harvest",harvest)).status,200);
    const base=prepareGrowth(plan,null,undefined);
    const waterId=uid(),mrv=uid(),recipe=uid();
    const water=balanceInput.parse({
      sowingDate:plan.sowing,days:base.days.slice(0,35).map(({radiation,radiationType,...day})=>day),soil:base.soil,
      scope:"trakya-winter-wheat",weatherSource:"FAO daily fixture",soilSource:"Lab fixture",systemEfficiency:.8,baseTemperatureC:4,
      waterCostMinorPerM3:3,maxVolumeM3:5000,maxCostMinor:15000,
      scenarios:[{name:"Rain-fed",irrigation:[]},{name:"Comparison",irrigation:[{date:base.days[14]!.date,grossMm:20}]}],
    });
    const archiveSource={input:water,sources:[]};
    const sample={day:"2024-10-07",concentrationPercent:1.4,depthCm:30,bulkDensity:1.4,coarsePercent:5,
      labMethod:"Combustion",source:"Test MRV lab report"};
    const impact={zone:{id:"parcel"},period:{through:"2024-10-20"},request:{kind:"mrv",carbon:[{...sample,day:"2024-10-06"},sample]}};
    await scoped(store,owner.org,async tx=>{
      await tx.query(`insert into terra_brain.jobs(id,org_id,field_id,actor_id,legacy,season,geometry_version,kind,key,request_digest,manifest,state,ended_at)
        values($1,$2,$3,$4,false,2024,$5,'water_balance','test-water',$6,$7::jsonb,'succeeded',clock_timestamp())`,
      [waterId,owner.org,owner.field,owner.actor.id,geometry,fingerprint(archiveSource),JSON.stringify(archiveSource)]);
      await tx.query(`insert into field_learning.roi_mrv_reports(org_id,field_id,id,geometry,boundary_id,kind,digest,result_digest,manifest,result,actor_id)
        values($1,$2,$3,$4,'parcel','mrv',$5,$5,$6::jsonb,'{}',$7)`,
      [owner.org,owner.field,mrv,geometry,fingerprint(impact),JSON.stringify(impact),owner.actor.id]);
      await tx.query(`insert into field_learning.application_plans(org_id,field_id,id,geometry,state,plan)
        values($1,$2,$3,$4,'approved','{"kind":"nutrition","name":"Fixture fertilizer"}')`,[owner.org,owner.field,recipe,geometry]);
    });
    const meta=await ask(owner,"");
    assert.equal(meta.data.water[0].plans[1],"Comparison");
    assert.equal(meta.data.mrv[0].id,mrv);
    assert.equal(meta.data.recipes[0].id,recipe);
    const archived=await ask(owner,"/growth",{geometry,plan,waterRun:waterId,irrigationPlan:1,
      radiation:{source:"Meter fixture",version:"2024.1",days:[{date:plan.sowing,mj:12.3}]}});
    assert.equal(archived.status,201,JSON.stringify(archived.data.error));
    assert.equal(archived.data.result.radiationDays.recorded,1);
    assert.equal(archived.data.result.radiationDays.estimated,34);
    assert.equal(archived.data.record.manifest.water.id,waterId);
    assert.equal(archived.data.result.comparison[0].normal.yieldKgHa,null);
    const linked=await ask(owner,"/soil",{geometry,...territory,mrv,recipe});
    assert.equal(linked.status,201,JSON.stringify(linked.data.error));
    assert.equal(linked.data.record.manifest.recipe.id,recipe);
    assert.equal(linked.data.record.manifest.carbon.source,"Test MRV lab report");
    assert.deepEqual(linked.data.result.measured,["soc"]);
    const simulate=()=>ask(owner,"/soil",{geometry,...territory});
    const pair=connection?await Promise.all([simulate(),simulate()]):[await simulate(),await simulate()];
    assert.deepEqual(pair.map(item=>item.status).sort(),[200,201],JSON.stringify(pair.map(item=>item.data.error)));
    assert.equal((await ask(other,"/growth/"+id)).status,404);
    if(connection){
      await store.raw.query("create role agronomy_test_reader");
      await store.raw.query("grant usage on schema field_learning to agronomy_test_reader");
      await store.raw.query("grant select on field_learning.agronomy_runs, field_learning.agronomy_harvests to agronomy_test_reader");
      const count=await scoped(store,other.org,async tx=>{
        await tx.query("set local role agronomy_test_reader");
        return (await tx.query("select id from field_learning.agronomy_runs")).rows.length;
      });
      assert.equal(count,0);
    }
    const moved={...shape,coordinates:[[[27.19,41],[27.204,41],[27.204,41.003],[27.19,41.003],[27.19,41]]]};
    await store.raw.query("update farm_records set body=$1 where id=$2",[JSON.stringify({name:"moved",geometry:moved}),owner.field]);
    assert.equal((await ask(owner,"/growth/"+id)).data.current,false);
    assert.equal((await ask(owner,"/growth",{geometry,plan})).status,409);
  }finally{await store.close();}
});

