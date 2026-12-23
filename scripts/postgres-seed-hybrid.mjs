import {fingerprint} from "../commercial/terra-brain/kernel.ts";
import {makeCropConfiguration} from "../commercial/field-learning/crop-intelligence/catalog.ts";
import {freezeZoneAssessment,zoneWaterMethod} from "../commercial/field-learning/zone-twin/model.ts";
import {hybridVersion} from "../commercial/field-learning/zone-twin/hybrid-calibration.ts";
import {addDays} from "../commercial/field-learning/water-pilot.ts";
import {day,farmPoint,farms,id,tag,time} from "./postgres-seed-core.mjs";

export function addHybrid(w){
  const farm=farms[0],keys={org_id:farm.org,field_id:farm.field};
  const point=farmPoint(farm,.5,.5);
  const base=day(-28),end=addDays(base,27),asOf=addDays(end,1),sowing=addDays(base,-61);
  const cfg=makeCropConfiguration(sowing,{profile:"grain-maize-fao56-v1",stages:{
    development:addDays(base,-47),mid:addDays(base,-28),late:addDays(base,45),end:addDays(base,95),
    source:tag,cultivar:"DEMO · Dane mısır",permission:true}});
  const zone=id("hybrid-zone"),boundary=id("hybrid-boundary"),season=id("hybrid-season");
  w.insert("field_learning.zone_twins",{...keys,id:zone,created_by:farm.actor,created_at:time(-70)});
  w.insert("field_learning.zone_boundaries",{...keys,id:boundary,zone_id:zone,version:1,field_revision:farm.geometry,
    shape_digest:farm.geometry,name:"DEMO · Mısır rotasyon alanı",boundary:farm.shape,
    origin:{type:"drawn"},area_m2:111000,state:"active",reason:tag,created_by:farm.actor,created_at:time(-70)});
  w.insert("field_learning.zone_seasons",{...keys,id:season,zone_id:zone,boundary_id:boundary,sowing_day:sowing,crop_profile:cfg.id,profile_config:cfg});
  const entries=[];
  function add(kind,input,on){
    const sequence=entries.length+1,key=id("hybrid-input"+sequence),digest=fingerprint({kind,input,on});
    const evidence={id:key,digest,observedOn:on,name:tag,method:"DEMO · Derinlik profili ve kronolojik karşılaştırma",
      importedAt:asOf+"T08:00:00Z",scope:"zone",dataKind:kind==="forecast"?"provider":"measured"};
    entries.push({id:key,sequence,kind,digest,replaces:null,createdAt:evidence.importedAt,input,evidence});
    w.insert("field_learning.zone_inputs",{...keys,id:key,zone_id:zone,boundary_id:boundary,season_id:season,sequence,kind,
      replaces_id:null,original_digest:digest,payload:{input,evidence},created_by:farm.actor,created_at:evidence.importedAt});
    return key;
  }
  add("settings",{settings:{efficiency:.85,thresholdFraction:.5,baseTemperature:10}},base);
  const soilId=add("soil",{soil:{date:base,fieldCapacity:.32,wiltingPoint:.15,rootDepthCm:100,point}},base);
  const met=date=>({date,et0Mm:5,effectiveRainMm:0,cropCoefficient:.75,meanTempC:20});
  const days=Array.from({length:27},(_,i)=>addDays(base,i+1));
  add("weather",{weather:days.map(met)},end);
  add("irrigation",{irrigation:days.map(date=>({date,grossMm:0}))},end);
  for(const head of [0,3,6,9,12,15,18,21,26]){
    for(const [offset,deficit] of [[0,25],[1,31.6]]){
      const date=addDays(base,head+offset),layers=[{topCm:0,bottomCm:100,fraction:.32-deficit/1000}];
      const sites=[0,1,2].map(i=>({code:"site"+i,point:[point[0]+i*.0001,point[1]],layers,depletionMm:deficit}));
      add("moisture",{moisture:{date,point,timing:"day_end",layers},survey:{soilId,protocol:"DEMO · Eşleşmiş kök profili",
        sites,fromMm:deficit,throughMm:deficit}},date);
    }
  }
  add("forecast",{weather:Array.from({length:7},(_,i)=>met(addDays(asOf,i)))},asOf);
  const manifest={method:zoneWaterMethod,asOf,cutoff:asOf+"T12:00:00Z",receipts:entries,
    season:{id:season,zone,boundary,profile:cfg.id,sowing:cfg.calendar.sowing,cropConfiguration:cfg},
    boundary:{id:boundary,fieldRevision:farm.geometry,version:1,shapeDigest:farm.geometry,areaM2:111000},
    hybrid:{method:hybridVersion,satellite:[],harvest:[]}};
  const frozen=freezeZoneAssessment(manifest);
  w.insert("field_learning.zone_assessments",{...keys,id:id("hybrid-assessment"),zone_id:zone,boundary_id:boundary,season_id:season,
    as_of_day:asOf,cutoff_at:manifest.cutoff,method:zoneWaterMethod,digest:frozen.digest,result_digest:frozen.resultDigest,
    kind:"current",manifest:frozen.manifest??manifest,result:frozen.result,created_by:farm.actor,created_at:time()});
}
