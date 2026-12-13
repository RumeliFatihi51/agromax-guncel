import assert from "node:assert/strict";
import test from "node:test";
import { explainChange, explainSpatialChange } from "./attribution";
import type { AttributionManifest, Measurement } from "./attribution";
import { recordedWaterContext } from "./attribution-store";
import { computeBalance, parseImport, prepareBalance } from "../terra-brain/kernel";

const seed: AttributionManifest={spatialJob:"spatial-fixture",anchor:"2025-05-07",geometry:"geometry-fixture",
  validCoverage:.88,broadShare:.16,satelliteIds:["job-1","job-2"],regions:[{id:"region-4",meanChange:-.18,pixels:9,hasReference:true}],
  measurements:[],water:null,seasonal:null,truncated:false};
const reading=(id:string,date:string,target:number,comparison:number,depthCm:number,method="Fixture probe"):Measurement=>({
  id,date,regionId:"region-4",metric:"soil_moisture",payload:{target,comparison,depthCm,method}});
const summary=(input:AttributionManifest)=>explainSpatialChange(input).regions[0]!;
test("local hypotheses update by matched method and depth, with date filtering and recorded counterevidence",()=>{
  const first=explainSpatialChange(seed);
  assert.equal(first.regions[0]?.action,"check_paired_cover");
  const drier={...seed,measurements:[reading("a","2025-05-07",18,29,25),reading("b","2025-05-07",19,30,25," fixture   probe "),
    reading("discarded-late","2025-05-15",31,18,25)]};
  const next=explainSpatialChange(drier);
  assert.equal(next.regions[0]?.hypotheses[0]?.state,"supported");
  assert.deepEqual(next.regions[0]?.groups.map(r=>r.visits),[1]);
  const movement=explainChange(first,next);
  assert.equal(movement[0]?.newSources.length,2);
  assert.equal(movement[0]?.from,"unresolved");
  assert.equal(movement[0]?.to,"supported");
  const disputed=summary({...drier,measurements:[...drier.measurements,reading("c","2025-05-09",32,21,40)]});
  assert.ok(disputed.groups.some(group=>group.depthCm===40));
  assert.equal(disputed.hypotheses[0]?.state,"unresolved");
  assert.equal(disputed.action,"check_depth_profile");
  const withinDay=summary({...drier,measurements:[...drier.measurements,reading("d","2025-05-07",36,24,25)]});
  assert.equal(withinDay.groups[0]?.state,"conflict");
  assert.equal(withinDay.action,"repeat_matched_measurement");
});

function experiment(origin:"measurement"|"declaration",withDailyZeros=true) {
  const geometryVersion="a".repeat(64), season=2024;
  const source={geometryVersion,season,schemaVersion:1,source:"Isolated trial",measurementMethod:"Metered fixture",
    permissionConfirmed:true,observedOn:"2025-05-07",origin};
  const days=Array.from({length:7},(_,i)=>"2025-05-0"+(i+1));
  const inputs=[
    parseImport({...source,kind:"soil",csv:"field_capacity,wilting_point,root_depth_m,initial_depletion_mm,unit\n30,15,1,95,%"}),
    parseImport({...source,kind:"weather",csv:"date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c\n"+days.map(day=>day+",5,0,1,18").join("\n")}),
    parseImport({...source,kind:"irrigation",csv:"date,gross_mm\n"+(withDailyZeros?days:days.slice(0,2)).map(day=>day+",0").join("\n")}),
  ].map((value,index)=>({...value,id:"dataset-"+index}));
  const manifest=prepareBalance({kind:"water_balance",geometryVersion,season,soilId:"a",weatherId:"b",irrigationId:"c",
    parameters:{sowingDate:"2024-10-11",systemEfficiency:.8,depletionFraction:.5,baseTemperatureC:0,waterCostMinorPerM3:1,maxVolumeM3:100000,maxCostMinor:100000},
    baseline:{name:"Observed schedule",irrigation:[]},alternative:{name:"Hypothetical alternative",irrigation:[{date:days[0]!,grossMm:120}]}},
  inputs,10000,"2025-05-07T23:59:00Z");
  return {id:"official-calculation-fixture",manifest,output:computeBalance(manifest)};
}
test("root-zone baseline contributes dated context only with recorded daily irrigation including explicit zero",()=>{
  const measured=experiment("measurement");
  const context=recordedWaterContext([measured],"2025-05-07","2024-10-11");
  assert.equal(context?.windowDays,7);
  assert.equal(context?.stressDays,7);
  assert.equal(context?.irrigationId,"dataset-2");
  assert.equal(recordedWaterContext([measured],"2025-05-08","2024-10-11"),null);
  assert.equal(recordedWaterContext([measured],"2025-05-07","2024-10-12"),null);
  assert.equal(recordedWaterContext([experiment("declaration")],"2025-05-07","2024-10-11"),null);
  assert.equal(recordedWaterContext([experiment("measurement",false)],"2025-05-07","2024-10-11"),null);
  const reported=summary({...seed,water:context,measurements:[reading("wetter","2025-05-08",32,18,25)]});
  assert.equal(reported.hypotheses[0]?.state,"weakened");
  assert.equal(reported.crossScale,"parcel_stress_local_wetter");
  assert.equal(reported.hypotheses[3]?.state,"unresolved");
  assert.equal(summary({...seed,water:context}).hypotheses[0]?.state,"unresolved");
});
