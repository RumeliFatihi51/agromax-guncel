import {fingerprint,parseImport,prepareBalance,computeBalance} from "../commercial/terra-brain/kernel.ts";
import {buildSurface} from "../commercial/terrain/physics-surface.ts";
import {physicsInput,physicsMethod,solvePhysics} from "../commercial/terrain/physics-model.ts";
import {runInput,seasonFinanceMethod,simulateSeason} from "../commercial/operations/season-finance-model.ts";
import {compileFleet,fleetMethod} from "../commercial/operations/fleet-compiler.ts";
import {prepareApplication} from "../commercial/operations/application-plan.ts";
import {cohortKey,heldOut,profileFor,weekFor} from "../commercial/field-learning/regional-intelligence-engine.ts";
import {addDays} from "../commercial/field-learning/water-pilot.ts";
import {addReport,day,farmBounds,farms,id,mrvRequest,roiRequest,tag,time} from "./postgres-seed-core.mjs";

const f=farms[0], keys={org_id:f.org,field_id:f.field};
export function scienceRecords(w){
  const planIds={};
  for(const [kind,name,rate,cost] of [
    ["irrigation","Kök bölgesi sulama planı",19,220000],
    ["nutrition","Toprak analizine göre azot",120,1400000],
    ["protection","Saha teşhisi ve bitki koruma hazırlığı",null,390000],
    ["scouting","Kuzeybatı nem ve çıkış kontrolü",null,105000],
  ]){
    const command={name:"DEMO · "+name,kind,day:day(4),currency:"TRY",
      zones:[{zone:"parcel",activity:name,rate,costMinor:cost,reference:tag,evidenceDay:day(-3)}]};
    const plan=prepareApplication(command,[{id:"parcel",name:"Ana parsel",geometry:f.shape,areaM2:100000}],f.shape,day());
    const planId=id("application"+kind);
    planIds[kind]=planId;
    const snapshot={...plan,approval:{reviewer:"DEMO · Ziraat mühendisi",day:day(-1),actor:f.actor}};
    w.insert("field_learning.application_plans",{...keys,id:planId,geometry:f.geometry,state:"approved",version:1,plan:snapshot,
      outcome:null,created_at:time(-3),updated_at:time(-1)});
    w.insert("field_learning.application_events",{...keys,plan_id:planId,mutation:id("application-event"+kind),actor_id:f.actor,
      version:1,action:"approve",digest:fingerprint(snapshot),snapshot,created_at:time(-1)});
  }
  const report=addReport(w,f,roiRequest);
  const dates=Array.from({length:35},(_,i)=>day(-48+i));
  const season=Number(day().slice(0,4))-(Number(day().slice(5,7))<9?1:0),sowing=season+"-09-01";
  const from=dates[0],current=dates.at(-1), at=time(-13);
  const raw=[
    ["soil","field_capacity,wilting_point,root_depth_m,initial_depletion_mm,unit\n31,16,1,75,%"],
    ["weather",["date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c",...dates.map((d,i)=>d+",4,"+(i%6===0?8:0)+",1,21")].join("\n")],
    ["irrigation",["date,gross_mm",...dates.map(d=>d+",0")].join("\n")],
  ];
  const samples=raw.map(([kind,csv])=>{
    const parsed=parseImport({schemaVersion:1,season,geometryVersion:f.geometry,kind,csv,source:tag,
      measurementMethod:"DEMO · kontrollü yazılım girdisi",permissionConfirmed:true,origin:"measurement",observedOn:current});
    return {id:id("water-data"+kind),kind,digest:parsed.digest,metadata:parsed.metadata,rows:parsed.rows,availableAt:at};
  });
  const waterId=id("balance");
  const prepared=prepareBalance({season,kind:"water_balance",geometryVersion:f.geometry,soilId:samples[0].id,weatherId:samples[1].id,
    irrigationId:samples[2].id,parameters:{sowingDate:sowing,depletionFraction:.44,systemEfficiency:.8,baseTemperatureC:4,
      waterCostMinorPerM3:68,maxVolumeM3:11000,maxCostMinor:7000000},
    baseline:{name:"DEMO · Kayıtlı düzen",irrigation:[]},alternative:{name:"DEMO · Kritik dönemde sulama",irrigation:[{date:dates[12],grossMm:28}]}},
    samples,111000,at);
  const water=computeBalance(prepared);
  const selection=runInput.parse({geometry:f.geometry,water:waterId,roi:report.report,roiOption:0,seed:3301,trials:1200,strategies:[0,1],
    critical:{from:dates[11],through:dates[20],label:"Kritik gelişim"},cutoffRainMm:16,fromDayHeatC:28,
    startQuotaM3:8000,quotaChance:.3,maxQuotaCut:.55,heatChance:.4,maxHeatC:8,heatDays:9,
    rainChance:.6,maxRainShift:6,rainChange:.4,inputChange:.25,priceChange:.3,waterSensitivity:1,heatSensitivity:.015,evidencePermission:true});
  const seasonManifest={method:seasonFinanceMethod,field:f.field,fieldName:f.location,geometry:f.geometry,areaM2:111000,selection,
    water:{id:waterId,digest:prepared.digest??fingerprint(prepared),input:prepared.input},roi:{id:report.report,digest:report.digest,currency:"TRY",request:roiRequest},
    hybrid:null,rainfall:null,matches:[],historyLimited:false};
  const simulation=simulateSeason(seasonManifest);
  w.insert("field_learning.season_finance_runs",{...keys,id:id("season-finance"),geometry:f.geometry,
    digest:fingerprint(seasonManifest),result_digest:fingerprint(simulation),manifest:seasonManifest,result:simulation,actor_id:f.actor,created_at:at});
  const metadata={kind:"dem",label:"DEMO · 30 m hesaplama yüzeyi",nativeM:null,sampleM:30,versions:[]};
  const surface=buildSurface(f.shape,{resolution:30,metadata,at:(x,y)=>85+.002*x+.003*y-.8*Math.exp(-((x-350)**2+(y-240)**2)/7500)});
  const physics={method:physicsMethod,field:f.field,initialSource:null,comparisons:[],
    input:physicsInput.parse({geometry:f.geometry,terrain:"dem",start:day(-1),hours:24,rootCm:100,etMmDay:4,
      layers:[{depthCm:100,wilting:.14,capacity:.30,saturation:.45,conductivity:12,initial:.27}],
      rain:{hour:4,duration:3,mm:25},plans:[{hour:12,duration:2,mm:0},{hour:12,duration:2,mm:12}]}),surface};
  w.insert("field_learning.physics_twin_runs",{...keys,id:id("physics"),geometry:f.geometry,
    digest:fingerprint(physics),result_digest:fingerprint(solvePhysics(physics)),manifest:physics,actor_id:f.actor,created_at:at});
  const vehicle={id:id("tractor1"),name:"DEMO · Sulama tankeri",version:1,kind:"tractor",waterTank:20,liquidTank:100,waterFlow:75,liquidFlow:100,
    energyCapacity:18,reserve:2,drainPerHour:4,energyUnit:"L",areaPerHour:4,transit:5,service:8,maxWind:12,maxRain:1,enabled:true,fields:[]};
  const assets=[vehicle,{...vehicle,id:id("tractor2"),name:"DEMO · Yedek tanker"},
    {...vehicle,id:id("scout-asset"),kind:"survey_drone",name:"DEMO · Keşif İHA",energyUnit:"kWh"},
    {...vehicle,id:id("protect-asset"),kind:"spray_drone",name:"DEMO · Bitki koruma İHA",energyUnit:"kWh"},
    {...vehicle,id:id("rover"),kind:"rover",name:"DEMO · Saha aracı",energyUnit:"kWh"}];
  for(const {id:asset,version,...data} of assets)
    w.insert("field_learning.fleet_assets",{org_id:f.org,id:asset,version,data,updated_at:time(-3)});
  const targets=[{id:id("fleet-target"),field:f.field,name:"DEMO · Trakya",geometry:f.geometry,shape:f.shape,point:null,
    bounds:farmBounds(f),areaHa:2,waterM3:30,liquidL:0,operation:"water",priority:3,source:"field",revision:f.geometry}];
  const archive={method:fleetMethod,targets,assets,prior:null,event:null,intent:{title:"DEMO · Trakya sulama lojistiği",start:time(1),minutes:360,
    waterM3:120,liquidL:100,weather:[{from:0,to:360,wind:4,rain:0}],targets:[]}};
  const first=compileFleet(archive),firstId=id("fleet-original");
  const alert={kind:"failure",asset:first.segments[0].asset,at:first.segments[0].workFrom+3};
  const replan={...archive,prior:fingerprint(archive),event:alert};
  for(const [key,parent,manifest,result] of [[firstId,null,archive,first],[id("fleet-replan"),firstId,replan,compileFleet(replan,first,alert)]])
    w.insert("field_learning.fleet_plans",{org_id:f.org,id:key,parent_id:parent,
      digest:fingerprint(manifest),result_digest:fingerprint(result),manifest,result,actor_id:f.actor,created_at:time(-.25)});
  return {planIds,water,prepared,samples,season,waterId,at};
}

export function regional(w){
  const profile=profileFor({age:65,soil:"loam",rain:6,gdd:42,irrigation:0,latitude:41.03,longitude:27.2});
  const sparse={...profile,irrigation:"light"},monday=weekFor(day());
  const donors=farms.slice(1).filter(x=>!heldOut(x.org)).slice(0,9);
  for(const farm of [f,...donors]){
    const p=donors.indexOf(farm)>=7?sparse:profile;
    const idCase=id("regional"+farm.i);
    w.insert("field_learning.regional_consent",{org_id:farm.org,allowed:true,version:1,actor:farm.actor,at:time(-105)});
    w.insert("field_learning.regional_consent_history",{org_id:farm.org,allowed:true,version:1,actor:farm.actor,at:time(-105)});
    w.insert("field_learning.regional_cases",{org_id:farm.org,field_id:farm.field,id:idCase,report_id:id("regional-source"+farm.i),
      geometry:farm.geometry,consent_version:1,season:2026,cohort:cohortKey(p),profile:p,satellite:true,local_alert:false,
      enrolled_at:addDays(monday,-7)+"T08:00:00Z",outcome:farm.i===0?null:{day:addDays(monday,-3),state:"confirmed",measurement:id("regional-measure"+farm.i)},
      reviewed_at:farm.i===0?null:addDays(monday,-2)+"T08:00:00Z"});
  }
}
