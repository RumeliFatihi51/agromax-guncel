import assert from "node:assert/strict";
import test from "node:test";
import { classifyRegionTrajectory } from "./region-trajectory";
import type { TrajectorySource } from "./region-trajectory";
import { calculatePilot } from "./water-pilot";
import { fixture } from "./water-pilot-fixture";

const current={day:"2025-05-24",acquisitions:["base-a","base-b","c"]};
const evidence={fieldConflict:false,pairedSupports:false,hasComparison:true,change:-.21,share:.15};
const source=(jobId:string,day:string,state:TrajectorySource["state"],scene=jobId):TrajectorySource=>
  ({jobId,day,state,acquisitions:["base-b","base-a",scene]});

test("identifies recurring or persistent evidence, distinguishes coverage gaps and deduplicates scene reuse",()=>{
  const observations=[
    source("future","2025-05-25","matched"),
    source("tooClose","2025-05-22","matched"),
    source("sameLatest","2025-05-18","matched","c"),
    source("a","2025-05-17","matched"),
    source("b","2025-05-10","matched"),
    source("far","2025-04-01","matched"),
  ];
  const report=classifyRegionTrajectory(current,observations,evidence);
  assert.equal(report.state,"persistent");
  assert.equal(report.trigger,"persistent");
  assert.equal(report.streak,2);
  assert.equal(report.sharedReferences,3);
  assert.deepEqual(report.evidenceJobs,["a","b"]);
  const gap=classifyRegionTrajectory(current,[...observations,source("gap","2025-05-20","ambiguous")],evidence);
  assert.equal(gap.state,"recurring");
  assert.equal(gap.trigger,null);
  assert.equal(gap.hasGap,true);
  assert.ok(gap.evidenceJobs.includes("gap"));
  const small=classifyRegionTrajectory(current,observations,{...evidence,share:.01});
  assert.equal(small.state,"persistent");
  assert.equal(small.trigger,null);
  assert.equal(classifyRegionTrajectory(current,observations,{...evidence,fieldConflict:true,pairedSupports:true}).trigger,"recheck");
  assert.equal(classifyRegionTrajectory(current,[source("a","2025-05-17","not_flagged"),source("b","2025-05-10","not_flagged")],evidence).state,"new_signal");
});

test("preserves the region and source versions when parcel average alone would not flag a supported area",()=>{
  const { input }=fixture();
  const base={...input,region:{job:"now",id:"region-1",reason:"Saha örtü farkı destekliyor."}};
  const report=calculatePilot({...base,region:{...base.region,trigger:"paired",measurementIds:["sample"],historyJobIds:["previous"]}});
  assert.equal(report.recommendation.code,"vegetation");
  assert.equal(report.recommendation.location?.id,"region-1");
  assert.equal(report.recommendation.reason,base.region.reason);
  assert.deepEqual(report.recommendation.sourceIds.slice(0,3),["sample","now","previous"]);
  const without=calculatePilot(base);
  assert.notEqual(without.recommendation.code,"vegetation");
});
