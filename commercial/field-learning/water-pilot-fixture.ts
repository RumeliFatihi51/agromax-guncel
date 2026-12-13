import { geometryHash } from "../../server/analysis-jobs.js";
import { uid } from "../organizations/service";
import { parseImport,prepareBalance,computeBalance } from "../terra-brain/kernel";
import type { Dataset } from "../terra-brain/kernel";
import { addDays } from "./water-pilot";
import type { PilotSource,PilotInput } from "./water-pilot";

export const geometry={type:"Polygon",coordinates:[[[27.501,41.251],[27.505,41.251],[27.505,41.255],[27.501,41.255],[27.501,41.251]]]};
export const revision=geometryHash(geometry);
const sourceName="İzole yazılım test girdisi";
export function fixture(issuedOn="2025-05-15") {
  const previous=addDays(issuedOn,-1);
  const season=Number(issuedOn.slice(0,4))-(Number(issuedOn.slice(5,7))<9?1:0);
  const sowing=season+"-09-01";
  const source=(kind: Dataset["kind"],csv:string,observedOn=issuedOn,availableAt=issuedOn+"T01:00:00.000Z"):PilotSource=>{
    const parsed=parseImport({schemaVersion:1,season,geometryVersion:revision,kind,csv,source:sourceName,measurementMethod:"Kontrollü test",
      permissionConfirmed:true,origin:kind==="forecast_weather"?"provider":"measurement",observedOn});
    return {id:uid(),kind,digest:parsed.digest,metadata:parsed.metadata,rows:parsed.rows,availableAt};
  };
  const header="date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c";
  const soil=source("soil","field_capacity,wilting_point,root_depth_m,initial_depletion_mm,unit\n30,15,1,50,%");
  const weather=source("weather",[header,previous+",5,2,1,20",issuedOn+",5,0,1,20"].join("\n"));
  const irrigation=source("irrigation",["date,gross_mm",previous+",0",issuedOn+",0"].join("\n"));
  const provider=source("forecast_weather",[header,...Array.from({length:7},(_,i)=>addDays(issuedOn,i+1)+",5,0,1,20")].join("\n"));
  const cutoff=issuedOn+"T04:00:00.000Z";
  const manifest=prepareBalance({season,kind:"water_balance",geometryVersion:revision,
    soilId:soil.id,weatherId:weather.id,irrigationId:irrigation.id,
    parameters:{sowingDate:sowing,depletionFraction:.5,systemEfficiency:.8,baseTemperatureC:0,
      waterCostMinorPerM3:200,maxVolumeM3:100000,maxCostMinor:100000},
    baseline:{name:"Kayıtlı",irrigation:[]},alternative:{name:"Alternatif",irrigation:[{date:previous,grossMm:10}]}},
    [soil,weather,irrigation],10000,issuedOn+"T02:00:00.000Z");
  const balance={id:uid(),manifest,output:computeBalance(manifest),availableAt:issuedOn+"T03:00:00.000Z"};
  const input:PilotInput={cutoff,synthetic:false,eligible:true,sowing,balances:[balance],
    sources:[soil,weather,irrigation,provider],vegetation:null,region:null};
  return {input,balance,provider,irrigation,source,issuedOn,season,sowing};
}

