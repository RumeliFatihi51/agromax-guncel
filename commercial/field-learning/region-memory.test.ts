import assert from "node:assert/strict";
import test from "node:test";
import { buildRegionMemory,maskOverlap } from "./region-memory";
import type { RegionFrame } from "./region-memory";
import { explainSpatialChange } from "./attribution";

type Result=NonNullable<RegionFrame["result"]>;
const grid:Result["grid"]={width:8,height:8,bounds:[0,0,80,80],resolution:[10,10]};
const area:Result["regions"][number]={id:"region-0",pixels:6,commonShare:.12,meanChange:-.22,worstChange:-.25,
  point:[27,41],comparison:{point:[27.1,41],change:.01},cellRuns:[[1,0,2],[2,0,2]]};
const frame=(id:string,day:string,regions=[area]):RegionFrame=>({id,day,cohort:"sentinel/v3/10",quality:"ready",
  result:{state:"ready",method:"persistent-pixel-decline-v1",grid,regions,totalRegions:regions.length,
    increasingRuns:[],comparableRuns:Array.from({length:8},(_,row)=>[row,0,7]),center:0,limit:-.075,
    broadDeclineShare:.1,commonCoverage:1,commonPixels:64,parcelPixels:64}});

test("recognizes shifted footprints without using per-image region IDs",()=>{
  const a={grid,runs:area.cellRuns};
  const shifted={...grid,bounds:[5,0,85,80] as typeof grid.bounds};
  assert.equal(maskOverlap(a,{grid:shifted,runs:area.cellRuns}).left,5/6);
  const current=frame("now","2026-05-19");
  const earlier=frame("prior","2026-05-10",[{...area,id:"region-32"}]);
  earlier.result!.grid=shifted;
  const history=buildRegionMemory(current,[earlier,frame("prior2","2026-05-01"),frame("duplicate","2026-05-01"),
    frame("future","2026-05-20"),frame("too-old","2025-11-01")]);
  assert.equal(history.checkedDates,2);
  assert.equal(history.regions[0]?.counts.matched,2);
  assert.equal(history.regions[0]?.reason,"recurring");
});

test("does not turn a split, missing observation or truncated list into recovery",()=>{
  const prior=frame("old","2026-05-10");
  const current=frame("new","2026-05-19",[{...area,cellRuns:[[1,0,2]]},{...area,id:"region-8",cellRuns:[[2,0,2]]}]);
  assert.ok(buildRegionMemory(current,[prior]).regions.every(row=>row.episodes[0]?.state==="ambiguous"));
  const clean=frame("clean","2026-05-19",[]);
  clean.result!.comparableRuns=[];
  assert.equal(buildRegionMemory(clean,[prior]).former[0]?.state,"unobservable");
  clean.result!.comparableRuns=prior.result!.comparableRuns;
  assert.equal(buildRegionMemory(clean,[prior]).former[0]?.state,"not_flagged");
  clean.result!.increasingRuns=area.cellRuns;
  assert.equal(buildRegionMemory(clean,[prior]).former[0]?.state,"signal_improved");
  clean.result!.totalRegions=9;
  assert.equal(buildRegionMemory(clean,[prior]).former[0]?.state,"limited");
});

test("paired field findings change which tracked region is first for verification",()=>{
  const other={...area,id:"region-3",meanChange:-.09,cellRuns:[[1,4,6],[2,4,6]] as Result["regions"][number]["cellRuns"]};
  const current=frame("latest","2026-05-19",[area,other]);
  assert.equal(buildRegionMemory(current,[]).recommendedRegionId,area.id);
  current.attribution={id:"assessment",result:explainSpatialChange({spatialJob:current.id,anchor:current.day,geometry:"g",
    validCoverage:.92,broadShare:.1,satelliteIds:["analysis"],regions:current.result!.regions.map(row=>({...row,hasReference:true})),
    water:null,seasonal:null,truncated:false,measurements:[{id:"paired",regionId:other.id,date:current.day,
      metric:"vegetation_cover",payload:{target:29,comparison:65,depthCm:null,method:"Paired transect"}}]})};
  const result=buildRegionMemory(current,[]);
  assert.equal(result.recommendedRegionId,other.id);
  assert.deepEqual(result.regions[0]?.fieldAssessment?.measurementIds,["paired"]);
});
