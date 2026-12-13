import assert from "node:assert/strict";
import test from "node:test";
import { project } from "../../../shared/spatial.js";
import { booleanPointInPolygon } from "@turf/turf";
import { interiorSite } from "./interior-site";
import type { SpatialResult } from "../zone-twin/geometry";
import { projectZoneObservation } from "../zone-twin/geometry";
import type { Point,ZoneGeometry } from "../zone-twin/contracts";
import { reasoningMethod } from "./contracts";
import type { Manifest,Reading } from "./contracts";
import { evaluateZoneReasoning, freezeReasoning } from "./engine";
import { reasonIdentity } from "./context";

const cutoff="2025-05-18T17:00:00.000000Z";
const from="2025-05-03", yesterday="2025-05-17", today="2025-05-18";
const target:Point=[27.5022,41.2522];
const shape:ZoneGeometry={type:"Polygon",coordinates:[[
  [27.5011,41.2513],[27.5033,41.2513],[27.5033,41.2547],[27.5011,41.2547],[27.5011,41.2513],
]]};
const bounds=[...project([27.5011,41.2513]),...project([27.5033,41.2547])] as SpatialResult["grid"]["bounds"];
const resolution:[number,number]=[(bounds[2]-bounds[0])/12,(bounds[3]-bounds[1])/12];
function raster(offset:number,limited=false,missing=false) {
  const grid={width:12,height:12,bounds,resolution};
  const comparableRuns=Array.from({length:limited?2:12},(_,y)=>[y,0,11] as [number,number,number]);
  const segment=Array.from({length:3},(_,y)=>[y+4,offset,offset+1] as [number,number,number]);
  const result={state:"ready",grid,comparableRuns,regions:[{id:"a",cellRuns:segment,meanChange:-.18}],totalRegions:missing?2:1} as unknown as SpatialResult;
  return projectZoneObservation(shape,result,true);
}
function fixture():Manifest {
  const reference={id:"model",type:"model" as const,digest:"model",recordedAt:cutoff,label:"Su modeli"};
  const soil={...reference,id:"soil",type:"measurement" as const};
  const origin={type:"drawn" as const};
  const season={id:"season",zone:"zone",boundary:"boundary",sowing:from,profile:"trakya"};
  const scope={field:"field",zone:season.zone,boundary:season.boundary,season:season.id,fieldRevision:"field-v1",areaM2:2000,cropProfile:season.profile,name:"Bölge testi"};
  const boundary={shape,areaM2:scope.areaM2,shapeDigest:"verified-shape",origin};
  const day=(date:string)=>({date,depletionMm:92,effectiveRainMm:0,grossMm:0,netMm:0,drainageMm:0,stressed:true,weatherIds:[],irrigationIds:[]});
  const packet:Manifest["packet"]={
    version:"zone-evidence-manifest-v1",zone:scope.zone,boundary:scope.boundary,shapeDigest:boundary.shapeDigest,
    fieldRevision:scope.fieldRevision,assessment:"model",season,from,through:yesterday,cutoff,verification:null,
    facts:[],gaps:[],omissions:[],rejectedFacts:[],truncated:false,references:[soil,reference],digest:"fixed",
  };
  return {method:reasoningMethod,scope,observedThrough:today,cutoff,assessment:"model",assessmentDigest:"model",
    boundary,season,packet,
    satellite:{method:"zone-satellite-cell-intersection-v1",zone:scope.zone,boundary:scope.boundary,from,through:today,cutoff,shots:[],truncated:false},
    water:{assessment:"model",asOf:today,computedDate:yesterday,depletionMm:92,thresholdMm:75,capacityMm:150,
      depthCm:100,anchorId:"initial",soilId:"soil",sampleCount:1,complete:true,anomaly:false,daily:[day("2025-05-16"),day(yesterday)]},
    readings:[],checks:[],nextPoint:target,truncated:{checks:false,satellite:false}};
}
function reading(id:string,mm:number,date=yesterday,point:Point=target):Reading {
  return {id,date,depletionMm:mm,depthCm:100,sampleCount:1,point,recordedAt:"2025-05-18T11:00:00.000000Z",digest:id,label:id};
}
function shot(id:string,day:string,scene:string,observation=raster(4)) {
  return {id,day,available:cutoff,provider:"Test Sentinel",method:"same",resolution:20,frames:[{scene,day}],digest:id,observation};
}

test("wet and dry opposing observations do not cancel or combine to a safe action",()=>{
  const input=fixture();
  input.readings=[reading("dry",101),reading("wet",18)];
  const result=evaluateZoneReasoning(input);
  const root=result.hypotheses.find(row=>row.key==="root_deficit")!;
  assert.equal(root.state,"conflicting");
  assert.equal(result.planning.mode,"inspection_only");
  assert.ok(result.planning.blocks.includes("surface_water_unresolved"));
  assert.ok(result.dependence.shifts.some(row=>row.changes.some(item=>item.key==="root_deficit")));
  assert.equal(result.ledger.paired.length,2);
  assert.equal(result.ledger.paired[0]!.deltaMm,-9);
  assert.equal(result.ledger.totals.irrigationMm,0);
  assert.equal(result.ledger.complete,false);
});

test("stable pixel pair honors zone and masks; duplicate and distant rasters are not equivalent repeats",()=>{
  const pairs=raster(4);
  assert.ok(pairs.samplePair?.control);
  assert.ok(pairs.samplePair.supportPixels>=3);
  assert.ok(pairs.samplePair.separationM!>3);
  assert.equal(raster(4,true).samplePair,null);
  assert.equal(raster(4,false,true).samplePair?.control,null);
  const input=fixture();
  input.satellite.shots=[
    shot("today",yesterday,"same-acquisition",pairs),
    shot("duplicate","2025-05-16","same-acquisition",pairs),
    shot("separate-but-away","2025-05-12","new-grid",raster(10)),
    shot("independent","2025-05-09","coincident-grid",raster(4)),
  ];
  assert.equal(evaluateZoneReasoning(input).summary.sceneCount,2);
  input.readings=[reading("off",115,yesterday,[27.50322,41.2546])];
  const result=evaluateZoneReasoning(input);
  assert.ok(result.signals.some(row=>row.key==="root_off_target"));
  assert.equal(result.planning.mode,"inspection_only");
});

test("a parcel with a centered hole still proposes an interior field visit point",()=>{
  const polygon:ZoneGeometry={type:"Polygon",coordinates:[shape.coordinates[0]!,[
    [27.5017,41.252],[27.5027,41.252],[27.5027,41.254],[27.5017,41.254],[27.5017,41.252],
  ]]};
  const point=interiorSite(polygon);
  assert.ok(point);
  assert.ok(booleanPointInPolygon(point,polygon,{ignoreBoundary:true}));
});

test("known records are frozen; cross-cutoff and bookkeeping handling are separate",()=>{
  const input=fixture();
  input.readings=[{...reading("late",110),recordedAt:"2025-05-18T18:00:00Z"}];
  const after=evaluateZoneReasoning(input);
  assert.equal(after.signals.some(row=>row.key==="measured_deficit"),false);
  assert.equal(after.sources.some(row=>row.id==="late"),false);
  assert.equal(after.ledger.paired.length,0);
  const changed={...input,cutoff:"2025-05-18T17:00:00.000010Z"};
  assert.equal(reasonIdentity(input),reasonIdentity(changed));
  assert.notEqual(freezeReasoning(input).result.manifestDigest,freezeReasoning(changed).result.manifestDigest);
  assert.deepEqual(freezeReasoning(input),freezeReasoning(JSON.parse(JSON.stringify(input))));
});
