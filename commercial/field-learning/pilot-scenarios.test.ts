import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./water-pilot-fixture";
import { addDays,calculatePilot } from "./water-pilot";
import { comparePilotScenarios,scenarioRequest } from "./pilot-scenarios";

test("separate rainfall and irrigation assumptions use the same initial water and preserve daily mass balance",()=>{
  const {input}=fixture();
  const picked=calculatePilot(input).forecast!;
  const forecast={...picked,future:{...picked.future,rows:picked.future.rows.map(row=>({...row,effective_rain_mm:4}))}};
  const first=addDays(forecast.issuedOn,1);
  const request=scenarioRequest.parse({reportId:"a".repeat(32),horizon:3,rainPercent:0,
    irrigation:[{date:first,grossMm:20}]});
  const result=comparePilotScenarios(forecast,request);
  assert.equal(result.initialMm,58);
  assert.equal(result.baseline.depletionMm,61);
  assert.equal(result.alternative.depletionMm,57);
  assert.equal(result.difference.depletionMm,-4);
  assert.equal(result.difference.waterM3,200);
  assert.equal(result.difference.costMinor,40000);
  assert.deepEqual(result.alternative.days.map(day=>day.rainMm),[0,0,0]);
  assert.deepEqual(result.baseline.days.map(day=>day.rainMm),[4,4,4]);
  for (const plan of [result.baseline,result.alternative]) {
    let stored:number=result.capacityMm-result.initialMm;
    for (const day of plan.days) {
      stored+=day.rainMm+day.irrigationMm*.8-day.drainageMm-day.actualEtMm;
      assert.ok(Math.abs(stored-(result.capacityMm-day.depletionMm))<1e-6);
    }
  }
});

test("rejects repeated or out-of-window applications and missing weather days",()=>{
  const forecast=calculatePilot(fixture().input).forecast!;
  const request=scenarioRequest.parse({reportId:"a".repeat(32),horizon:3,rainPercent:100,irrigation:[]});
  const day=addDays(forecast.issuedOn,1);
  const repeated=[{date:day,grossMm:10},{date:day,grossMm:2}];
  assert.throws(()=>comparePilotScenarios(forecast,{...request,irrigation:repeated}),{code:"PLAN_DATES"});
  const missing={...forecast,future:{...forecast.future,rows:forecast.future.rows.slice(1)}};
  assert.throws(()=>comparePilotScenarios(missing,request),{code:"FORECAST_GAP"});
});
