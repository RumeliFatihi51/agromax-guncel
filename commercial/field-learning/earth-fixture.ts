import { farmRecords } from "../db/schema";
import type { Store } from "../db/store";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { computeBalance, fingerprint, prepareBalance } from "../terra-brain/kernel";
import { geometryHash } from "../../server/analysis-jobs.js";
import { footprintOf } from "./geography";
import { addDays, calculatePilot, matchObservation, pilotMethod } from "./water-pilot";
import { fixture } from "./water-pilot-fixture";

export const earthFixtureField="6a".repeat(16);
export async function seedEarthField(store:Store,org:string,field:string,issueDay:string,lon:number,lat:number,name:string,closed:boolean) {
  const shapes={type:"Polygon",coordinates:[[[lon,lat],[lon+.004,lat],[lon+.004,lat+.004],[lon,lat+.004],[lon,lat]]]};
  const geometry=geometryHash(shapes);
  await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",
    body:JSON.stringify({name,geometry:shapes,location:"Tekirdağ",crop:"Kışlık buğday"})});
  const input=fixture(issueDay);
  const window=Array.from({length:7},(_,i)=>addDays(issueDay,i-6));
  const weather=input.source("weather",["date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c",
    ...window.map((day,i)=>day+",5,"+(i===1?2:0)+",1,20")].join("\n"));
  const irrigation=input.source("irrigation",["date,gross_mm",...window.map(day=>day+",0")].join("\n"));
  const soil=input.input.sources.find(row=>row.kind==="soil")!;
  const cutoff=issueDay+"T04:00:00.000Z";
  const forecast=input.provider;
  const balance=prepareBalance({kind:"water_balance",season:input.season,geometryVersion:geometry,
    soilId:soil.id,weatherId:weather.id,irrigationId:irrigation.id,
    parameters:{sowingDate:input.sowing,depletionFraction:.5,
      systemEfficiency:.8,baseTemperatureC:0,waterCostMinorPerM3:200,maxVolumeM3:100000,maxCostMinor:100000},
    baseline:{name:"Kayıtlı", irrigation:[]},alternative:{name:"Alternatif",irrigation:[]}},
    [soil,weather,irrigation],10000,issueDay+"T02:00:00Z");
  const balances=[{id:uid(),manifest:balance,output:computeBalance(balance),availableAt:issueDay+"T03:00:00Z"}];
  const sources=[soil,weather,irrigation,forecast];
  const ndvi={latest:{id:uid(),coverage:.92,cohort:"sentinel-2/fixture/10",day:issueDay,mean:.65},recentChange:-.07,ids:[uid(),uid()]};
  const result=calculatePilot({...input.input,balances,sources});
  const manifest={method:pilotMethod,eligible:true,sowing:input.sowing,footprint:footprintOf(shapes),balance,vegetation:{indices:{NDVI:ndvi}}};
  const id=uid();
  await scoped(store,org,async tx=>{
    const validationDay=addDays(issueDay,3);
    const known=validationDay+"T15:00:00Z";
    const moisture=closed?input.source("moisture","date,top_cm,bottom_cm,moisture,unit\n"+validationDay+",0,100,0.21,m3/m3",validationDay,known):null;
    const realUse=closed?input.source("irrigation",["date,gross_mm",...Array.from({length:3},(_,i)=>addDays(issueDay,i+1)+",0")].join("\n"),validationDay,known):null;
    for(const source of [...sources,...(moisture&&realUse?[moisture,realUse]:[])]) await tx.query(`insert into terra_brain.datasets
      (id,org_id,field_id,season,geometry_version,kind,digest,metadata,rows,created_at)
      values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10)`,
    [source.id,org,field,input.season,geometry,source.kind,source.digest,JSON.stringify(source.metadata),JSON.stringify(source.rows),source.availableAt]);
    await tx.query(`insert into field_learning.pilot_reports
      (id,org_id,field_id,geometry,season,digest,issued_at,synthetic,manifest,result)
      values($1,$2,$3,$4,$5,$6,$7,false,$8::jsonb,$9::jsonb)`,
    [id,org,field,geometry,input.season,fingerprint([manifest,result]),cutoff,JSON.stringify(manifest),JSON.stringify(result)]);
    if(moisture&&realUse) {
      const match=matchObservation({id,field,geometry,season:input.season,issuedAt:cutoff,forecast:result.forecast!},3,moisture,realUse);
      if(!match)throw new Error("Earth test fixture missing validated observation");
      const {forecast:_,...record}=match;
      await tx.query(`insert into field_learning.pilot_matches(id,org_id,field_id,geometry,season,report_id,horizon,measurement_id,irrigation_id,result,created_at)
        values($1,$2,$3,$4,$5,$6,3,$7,$8,$9::jsonb,$10)`,
      [uid(),org,field,geometry,input.season,id,moisture.id,realUse.id,JSON.stringify(record),known]);
    }
  });
  return {id,geometry};
}
export async function seedEarthFixture(store:Store,org:string,today=new Date().toISOString().slice(0,10)) {
  const issue=addDays(today,-1);
  const target=await seedEarthField(store,org,earthFixtureField,issue,27.51,41.26,"İzole Tarla Ağı · Hedef",false);
  for(const [index,lon] of [26.51,26.76,27.01,27.26].entries())
    await seedEarthField(store,org,uid(),addDays(issue,-9-(index%2)),lon,41.51,"İzole karşılaştırma "+(index+1),true);
  return target;
}
