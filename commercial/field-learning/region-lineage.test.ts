import assert from "node:assert/strict";
import test from "node:test";
import { buildRegionMemory } from "./region-memory";
import type { RegionFrame } from "./region-memory";

type Result=NonNullable<RegionFrame["result"]>;
const grid:Result["grid"]={width:8,height:8,bounds:[0,0,160,160],resolution:[20,20]};
const patch:Result["regions"][number]={id:"region-12",pixels:8,commonShare:.125,meanChange:-.22,worstChange:-.25,
  point:[27,41],comparison:{point:[27.001,41],change:0},cellRuns:[[1,0,3],[2,0,3]]};
const make=(id:string,day:string,regions=[patch],cohort="open/v1/20"):RegionFrame=>({id,day,cohort,quality:"ready",result:{
  state:"ready",method:"persistent-pixel-decline-v1",grid,regions,totalRegions:regions.length,comparableRuns:Array.from({length:8},(_,i)=>[i,0,7]),
  increasingRuns:[],center:0,limit:-.075,broadDeclineShare:.1,commonCoverage:1,commonPixels:64,parcelPixels:64,
}});
const day=(value:number)=>"2025-05-"+String(value).padStart(2,"0");
const halfA:typeof patch={...patch,id:"region-32",cellRuns:[[1,0,3]],pixels:4};
const halfB:typeof patch={...patch,id:"region-40",cellRuns:[[2,0,3]],pixels:4};

test("connects the same region across distinct scenes and keeps a separately recorded masked gap",()=>{
  const first=make("older",day(5));
  const unavailable={id:"gap",day:day(11),cohort:first.cohort,quality:"clouds",result:null};
  const current=make("latest",day(19),[{...patch,id:"region-17"}]);
  const report=buildRegionMemory(current,[first,unavailable],true).lineage!;
  assert.equal(report.tracks.length,1);
  assert.equal(report.tracks[0]?.gapCount,1);
  assert.ok(report.available.some(row=>row.id==="gap"&&!row.ready));
  assert.equal(report.links[0]?.relation,"reappeared");
  assert.equal(report.currentRegions[0]?.track,report.tracks[0]?.id);
  assert.deepEqual(buildRegionMemory(current,[unavailable,first],true).lineage,report);
});

test("keeps split and merge evidence separate and does not convert cloud gaps to recovery",()=>{
  const first=make("main",day(3));
  const split=make("two",day(9),[halfA,halfB]);
  const current=make("one",day(18));
  const report=buildRegionMemory(current,[first,split],true).lineage!;
  assert.equal(report.tracks.length,4);
  assert.equal(report.links.filter(row=>row.relation==="split").length,2);
  assert.equal(report.links.filter(row=>row.relation==="merged").length,2);
  assert.equal(report.tracks.filter(row=>row.status==="merged").length,2);
  assert.equal(report.tracks.filter(row=>row.status==="active").length,1);
  const clear=make("clear",day(13),[]);
  clear.result!.comparableRuns=[];
  const obscured=buildRegionMemory(clear,[first],true).lineage!;
  assert.equal(obscured.tracks[0]?.status,"unconfirmed");
  clear.result!.comparableRuns=first.result!.comparableRuns;
  clear.result!.increasingRuns=patch.cellRuns;
  assert.equal(buildRegionMemory(clear,[first],true).lineage?.tracks[0]?.status,"possibly_improved");
  clear.result!.totalRegions=9;
  assert.equal(buildRegionMemory(clear,[first],true).lineage?.tracks[0]?.status,"unconfirmed");
});
