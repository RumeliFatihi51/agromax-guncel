import assert from "node:assert/strict";
import test from "node:test";
import { pairedErrorSupport,clusteredBinarySupport } from "./evaluation-support";
import { compareRegionalPeriods } from "./region-validation";
import { verifyWaterValidationCases } from "./water-validation";
import type { BacktestRow } from "./water-backtest";

test("geography-level uncertainty is deterministic and one dense field cannot dominate the gain",()=>{
  const active=Array.from({length:50},(_,index)=>({id:"a"+index,group:"a",actual:20,candidate:20,reference:35}));
  const minority=Array.from({length:5},(_,index)=>({id:"place"+index,group:"g"+index,actual:20,candidate:24,reference:20}));
  const value=pairedErrorSupport([...active,...minority],"water group");
  assert.equal(value.point,-.8333);
  assert.equal(value.groupsBetter,1);
  assert.equal(value.groupsWorse,5);
  assert.equal(value.acceptedReplicates,500);
  assert.ok(value.band && value.band.low<0);
  assert.deepEqual(pairedErrorSupport([...minority,...active],"water group"),value);
  const single=pairedErrorSupport(active,"single field");
  assert.equal(single.band,null);
  const binary=clusteredBinarySupport(Array.from({length:6},(_,index)=>[
    {group:"g"+index,expected:0 as const,candidate:0 as const,reference:1 as const},
    {group:"g"+index,expected:1 as const,candidate:1 as const,reference:0 as const},
  ]).flat(),"binary");
  assert.equal(binary.point,1);
  assert.equal(binary.band?.low,1);
});

test("filters duplicate dates and unresolved or impossible validation data before evaluating a model",()=>{
  const base:BacktestRow={field:"f",footprint:[27,40,27.01,40.01],geometry:"g",season:2024,reportId:"a",
    issueDay:"2025-05-15",targetDay:"2025-05-16",issuedAt:"2025-05-15T06:00:00Z",
    horizon:1,observedMm:55,physicalMm:60,persistenceMm:53,candidates:[56,57],
    measurementId:"m1",irrigationId:"i1",availableAt:"2025-05-16T17:00:00Z"};
  const row=(patch:Partial<BacktestRow>):BacktestRow=>({...base,...patch});
  const result=verifyWaterValidationCases([
    base,row({reportId:"b",issuedAt:"2025-05-15T10:00:00Z"}),row({field:"moved",geometry:"g"}),row({field:"moved",geometry:"newg"}),
    row({field:"conflicted",measurementId:"a",observedMm:22}),row({field:"conflicted",measurementId:"b",observedMm:48}),
    row({field:"future",availableAt:"2025-05-19T17:00:00Z"}),row({field:"invalid",observedMm:NaN}),row({field:"early",availableAt:"2025-05-15T17:00:00Z"}),
  ],"2025-05-18T10:00:00Z",2);
  assert.deepEqual(result.rows,[base]);
  assert.deepEqual(result.report,{input:9,invalid:3,duplicate:1,inconsistentGeometry:2,inconsistentLabels:2});
});

test("drift compares the same source and protocol across both evaluation intervals",()=>{
  const metrics={requested:24,comparable:16,fields:6,blocks:3,candidateCoverage:.9,visitsCoverage:.75,
    candidate:{positives:8,negatives:8,balancedError:.3},baseline:{balancedError:.15}};
  const recent=[{cohort:"2026/cloud",protocol:"transect",metrics}];
  const prior=[{cohort:"2025/sun",protocol:"transect",metrics}];
  assert.equal(compareRegionalPeriods(recent,prior).comparableCohorts,0);
  const comparable=[{...recent[0]!,metrics:{...metrics,candidate:{...metrics.candidate,balancedError:.12}}}];
  assert.equal(compareRegionalPeriods(recent,comparable).reviewCohorts,1);
});
