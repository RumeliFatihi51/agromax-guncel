import assert from "node:assert/strict";
import test from "node:test";
import { diagnosePilotReadiness } from "./pilot-readiness";
import { fixture,revision } from "./water-pilot-fixture";
import { addDays } from "./water-pilot";

const {input,provider,irrigation,season,source,issuedOn,sowing}=fixture();
const cutoff=issuedOn+"T10:00:00Z";
const base={field:"synthetic read-only fixture",geometry:revision,season,cutoff,sowing,truncated:false,
  latestBalanceDay:issuedOn,sources:input.sources};
test("measures missing days independently, separates an explicit zero and only enables fully supported horizons",()=>{
  const soil=base.sources.find(row=>row.kind==="soil")!;
  const profile=source("moisture","date,top_cm,bottom_cm,moisture,unit\n"+issuedOn+",0,100,23,%",issuedOn,issuedOn+"T09:00:00Z");
  const gap={...provider,rows:provider.rows.filter((_,index)=>index!==3)};
  const result=diagnosePilotReadiness({...base,sources:[soil,irrigation,gap,profile]});
  assert.equal(result.balance.completeInputs,false);
  assert.equal(result.checklist.find(row=>row.kind==="soil")?.state,"ready");
  assert.equal(result.checklist.find(row=>row.kind==="weather")?.state,"needs_data");
  assert.equal(result.checklist.find(row=>row.kind==="irrigation")?.available,1);
  assert.deepEqual(result.horizon.map(row=>row.ready),[true,true,false]);
  assert.deepEqual(result.horizon[2]?.missing,[addDays(issuedOn,4)]);
  assert.equal(result.nextSource,"weather");
  assert.ok(Math.abs(result.measurements.depletionMm!-70)<1e-6);
  const withBridge=diagnosePilotReadiness({...base,latestBalanceDay:addDays(issuedOn,-1)});
  assert.ok(withBridge.horizon.every(row=>!row.ready && row.missing.includes(issuedOn)));
});

test("ignores later receipts and does not use partial or synthetic depth measurements",()=>{
  const soil=base.sources.find(row=>row.kind==="soil")!;
  const partial=source("moisture","date,top_cm,bottom_cm,moisture,unit\n"+issuedOn+",0,60,23,%",issuedOn,issuedOn+"T09:00:00Z");
  const future={...provider,availableAt:issuedOn+"T11:00:00Z"};
  const report=diagnosePilotReadiness({...base,sources:[soil,partial,future]});
  assert.equal(report.measurements.depletionMm,null);
  assert.equal(report.checklist.find(row=>row.kind==="moisture")?.state,"partial");
  assert.equal(report.checklist.find(row=>row.kind==="forecast_weather")?.state,"needs_data");
  const fixture=diagnosePilotReadiness({...base,sources:[{...soil,metadata:{...soil.metadata,synthetic:true}}]});
  assert.equal(fixture.measurements.rootDepthCm,null);
});
