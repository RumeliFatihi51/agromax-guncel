import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../db/store";
import { user } from "../db/schema";
import { createOrganization,resolveContext,uid } from "../organizations/service";
import type { WorkspaceRequest } from "../core/api";
import { fingerprint,parseImport } from "../terra-brain/kernel";
import { scoped } from "../terra-brain/service";
import { seasonFinanceRoutes } from "./season-finance-api";
import { roiMrvRoutes } from "./roi-mrv/api";
import { simulationRoutes } from "../simulation/api";

test("season finance isolates sources and proves recorded rainfall, archived replay and tamper rejection",async()=>{
  const url=process.env.AGROMAX_TEST_FINANCE_POSTGRES;
  if(url){
    const target=new URL(url);
    assert.ok(["localhost","127.0.0.1","[::1]"].includes(target.hostname)&&
      /^\/agromax_finance_test(?:_[a-z0-9]+)?$/.test(target.pathname));
    assert.equal(process.env.AGROMAX_POSTGRES_DRIVER,"pg");
  }
  const store=await createStore({migrate:true,url});
  try{
    const geometry={type:"Polygon",coordinates:[[[27.5,41.25],[27.501,41.25],[27.501,41.251],[27.5,41.251],[27.5,41.25]]]};
    async function farm(name:string){
      const actor={id:uid(),name,email:name+"@example.invalid",emailVerified:true};
      await store.db.insert(user).values(actor);
      const org=await createOrganization(store.db,actor,{name}),field=uid();
      await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",
        [field,org.id,JSON.stringify({name,geometry})]);
      return {field,context:await resolveContext(store.db,actor,org.id)};
    }
    const owner=await farm("finance-owner"),foreign=await farm("finance-foreign");
    const base="/api/v1/fields/"+owner.field;
    const finance=base+"/season-finance", roi=base+"/roi-mrv";
    async function request(route:typeof seasonFinanceRoutes|typeof roiMrvRoutes|typeof simulationRoutes,path:string,body?:Record<string,unknown>,context=owner.context){
      const url=new URL("http://127.0.0.1:5173"+path);
      const method=body?"POST":"GET";
      const input:WorkspaceRequest={db:store.db,context,options:{baseURL:url.origin,secret:"isolated-finance-binding-test-key",store,enforceQuota:false},
        body:body??{},url,path:url.pathname,method,request:new Request(url,{method})};
      const response=await route(input);
      assert.ok(response?.ok,await response?.clone().text()??"no response");
      return response;
    }
    const days=Array.from({length:45},(_,i)=>({date:new Date(Date.UTC(2026,2,1+i)).toISOString().slice(0,10),
      et0Mm:5,effectiveRainMm:i%5===0?7:0,cropCoefficient:1,meanTempC:23}));
    const from=days[0]!.date,through=days.at(-1)!.date;
    const {run,geometryVersion}=await (await request(simulationRoutes,base+"/water-balance",{scope:"trakya-winter-wheat",days,
      weatherSource:"Isolated data",soilSource:"Isolated soil",sowingDate:from,
      soil:{fieldCapacity:.31,wiltingPoint:.16,rootDepthM:1,initialDepletionMm:45,depletionFraction:.5},
      systemEfficiency:.8,baseTemperatureC:3,scenarios:[{name:"No water",irrigation:[]},
        {name:"Critical",irrigation:[{date:days[19]!.date,grossMm:30}]}],waterCostMinorPerM3:25,maxVolumeM3:900,maxCostMinor:1000000})).json();
    const prices={geometry:geometryVersion,zone:"parcel",period:{from,through},currency:"TRY",evidencePermission:true,
      request:{kind:"roi",priceMinorKg:[600,800,900],priceSource:"Isolated price",
        rates:{waterMinorM3:25,nitrogenMinorKg:120,electricityMinorKwh:250,dieselMinorL:120,source:"Isolated tariffs"},
        limits:{appliedM3:null,nitrogenKg:null,budgetMinor:null,electricityKwh:null,minimumYieldKgHa:null},
        options:["Base","Alternate"].map(name=>({name,appliedM3Ha:20,nitrogenKgHa:12,electricityKwhHa:5,dieselLHa:6,
          otherMinorHa:50000,yieldKgHa:[2000,2800,3500],evidence:"Isolated source"}))}};
    const {preview}=await (await request(roiMrvRoutes,roi+"/preview",prices)).json();
    const {record:economy}=await (await request(roiMrvRoutes,roi,{...prices,expected:preview.digest})).json();
    const span=days.slice(18,28);
    const rain=parseImport({schemaVersion:1,season:2025,geometryVersion,kind:"weather",origin:"measurement",permissionConfirmed:true,
      csv:"date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c\n"+span.map(day=>day.date+",4,0,1,24").join("\n"),
      source:"Isolated gauge",measurementMethod:"Explicit effective rain procedure",observedOn:span.at(-1)!.date});
    const rainId=uid(),org=owner.context.organization.id;
    await scoped(store,org,tx=>tx.query(`insert into terra_brain.datasets(id,org_id,field_id,season,geometry_version,kind,digest,metadata,rows)
      values($1,$2,$3,2025,$4,'weather',$5,$6::jsonb,$7::jsonb)`,[rainId,org,owner.field,geometryVersion,rain.digest,
      JSON.stringify(rain.metadata),JSON.stringify(rain.rows)]));
    const body={geometry:geometryVersion,water:run.id,roi:economy.id,rainEvidence:rainId,roiOption:0,seed:123,trials:1000,strategies:[0,1],
      critical:{label:"Flowering sample",from:span[0]!.date,through:span.at(-1)!.date},
      cutoffRainMm:18,fromDayHeatC:27,startQuotaM3:500,quotaChance:.5,maxQuotaCut:.25,heatChance:.6,maxHeatC:8,
      heatDays:8,rainChance:.5,maxRainShift:5,rainChange:.3,inputChange:.15,priceChange:.25,waterSensitivity:.6,heatSensitivity:.01,evidencePermission:true};
    const created=await (await request(seasonFinanceRoutes,finance,body)).json();
    assert.equal(created.record.result.climate.rainIndex.observed.mm,0);
    assert.equal(created.record.result.evidence.coverageScore,60);
    const archived=finance+"/"+created.record.id;
    const packet=await (await request(seasonFinanceRoutes,archived+"/export?format=json")).json();
    const {integrity,...data}=packet;
    assert.equal(integrity.digest,fingerprint(data));
    assert.equal((await (await request(seasonFinanceRoutes,archived+"/verify")).json()).valid,true);
    await assert.rejects(request(seasonFinanceRoutes,archived,undefined,foreign.context),/Parsel bulunamadı/);
    await assert.rejects(request(seasonFinanceRoutes,"/api/v1/fields/"+foreign.field+"/season-finance",body,foreign.context),/su dengesi bulunamadı/);
    await scoped(store,org,tx=>tx.query(`update field_learning.season_finance_runs set result=result||'{"count":99}'::jsonb
      where org_id=$1 and field_id=$2 and id=$3`,[org,owner.field,created.record.id]));
    await assert.rejects(request(seasonFinanceRoutes,archived+"/export?format=json"),/özeti doğrulanamadı/);
  }finally{await store.close();}
});
