import assert from "node:assert/strict";
import test from "node:test";
import { assessWaterDrift } from "./water-drift";
import type { ScoredDay } from "./water-drift";
import { addDays,calculatePilot } from "./water-pilot";
import { fixture } from "./water-pilot-fixture";

const cutoff="2025-05-15T18:00:00Z";
const days=(horizon:ScoredDay["horizon"],recentError:number)=>Array.from({length:29},(_,i)=>({
  horizon,targetDay:addDays("2025-05-15",-i),measurementId:"measurement-"+i,reportId:"report-"+i,
  observedMm:50,physicalMm:50+(i<8?recentError:2),persistenceMm:54,
}));
test("detects sustained deterioration against both earlier accuracy and persistence",()=>{
  const result=assessWaterDrift(days(7,13),cutoff).horizons[2]!;
  assert.equal(result.state,"degraded");
  assert.equal(result.reference?.maeMm,2);
  assert.equal(result.recent?.maeMm,13);
  assert.equal(result.reference?.to,"2025-05-01");
  assert.equal(assessWaterDrift(days(7,6),cutoff).horizons[2]?.state,"watch");
  assert.equal(assessWaterDrift(days(7,2),cutoff).horizons[2]?.state,"stable");
});

test("a single extreme residual does not suppress a forecast warning",()=>{
  const outlier=days(7,2).map((row,index)=>index===0 ? {...row,physicalMm:130} : row);
  assert.equal(assessWaterDrift(outlier,cutoff).horizons[2]?.state,"watch");
});

test("duplicate and future target dates do not create independent evidence",()=>{
  const sample=days(3,15)[0]!;
  const rows=Array.from({length:20},(_,i)=>({...sample,measurementId:"duplicate-"+i}));
  rows.push({...sample,targetDay:"2025-05-16"});
  const result=assessWaterDrift(rows,cutoff).horizons[1]!;
  assert.equal(result.state,"needs_data");
  assert.equal(result.recent?.count,1);
  assert.equal(assessWaterDrift(days(3,15),"2025-06-07T12:00:00Z").horizons[1]?.state,"needs_data");
});

test("poor forecast performance changes the recommendation and preserves the archived numeric forecast",()=>{
  const {input}=fixture();
  const baseline=calculatePilot(input);
  assert.equal(baseline.recommendation.code,"soil");
  const monitoring=assessWaterDrift(days(7,13),cutoff);
  const next=calculatePilot({...input,monitoring});
  assert.equal(next.recommendation.code,"collect");
  assert.match(next.recommendation.reason,/son saha ölçümlerinden/);
  assert.deepEqual(next.outlook,baseline.outlook);
  assert.deepEqual(next.monitoring,monitoring);
});
