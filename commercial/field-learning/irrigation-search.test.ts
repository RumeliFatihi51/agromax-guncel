import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../db/store";
import { farmRecords, organizations } from "../db/schema";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { irrigationSearchInput, searchPilotIrrigation } from "./irrigation-search";
import type { IrrigationSearchInput } from "./irrigation-search";
import { listIrrigationSearches, readIrrigationSearch, runIrrigationSearch } from "./irrigation-search-store";
import { fixture, revision } from "./water-pilot-fixture";
import { calculatePilot } from "./water-pilot";

const { input, issuedOn } = fixture();
const forecast = calculatePilot(input).forecast!;
const reportId = uid();
const days = ["2025-05-16","2025-05-17","2025-05-18","2025-05-19","2025-05-20","2025-05-21","2025-05-22"];
const constraints = (change: Partial<IrrigationSearchInput> = {}) => irrigationSearchInput.parse({
  reportId, horizon:7, allowedDays:days, depthOptionsMm:[10,20,30], maxApplications:2, minimumGapDays:3,
  waterLimitM3:400, costLimitMinor:80000, lowRainPercent:50, highRainPercent:125, maxWorstStressDays:0, ...change,
});

test("calendar search preserves budget, start state and the planting calendar across the same weather cases",()=>{
  const result = searchPilotIrrigation(forecast,constraints());
  assert.equal(result.source.issuedOn,issuedOn);
  assert.equal(result.baseline.volumeM3,0);
  assert.equal(result.scan.truncated,false);
  assert.ok(result.scan.prunedByBudget > 0);
  assert.ok(result.baseline.worstStressDays>0);
  assert.ok(result.plans.some(row=>row.meetsStressLimit));
  for (const row of result.plans) {
    assert.ok(row.irrigation.length<=2);
    assert.ok(row.volumeM3<=400);
    assert.equal(row.costMinor,row.volumeM3*200);
    if (row.irrigation.length===2) assert.ok(days.indexOf(row.irrigation[1]!.date)-days.indexOf(row.irrigation[0]!.date)>=3);
    for (const arm of row.conditions) {
      let previous=result.source.initialMm;
      for (const day of arm.days) {
        const expected=previous-day.effectiveRainMm-day.grossIrrigationMm*.8+day.drainageMm+day.actualEtMm;
        assert.ok(Math.abs(expected-day.finalDepletionMm)<1e-6);
        previous=day.finalDepletionMm;
      }
    }
  }
  const normalized=constraints({allowedDays:[...days,days[0]!].slice(1).reverse(),depthOptionsMm:[30,10,20,10]});
  assert.deepEqual(searchPilotIrrigation(forecast,normalized),result);
});

test("covers exact budget, days without weather, hard scan bound and zero scheduled applications",()=>{
  const noWater=searchPilotIrrigation(forecast,constraints({waterLimitM3:0,maxApplications:7}));
  assert.equal(noWater.scan.completed,1);
  assert.equal(noWater.scan.truncated,false);
  assert.equal(noWater.plans[0]?.volumeM3,0);
  assert.equal(noWater.plans[0]?.meetsStressLimit,false);
  assert.throws(()=>searchPilotIrrigation(forecast,constraints({allowedDays:["2025-06-01"]})),{code:"SEARCH_DATES"});
  const missing={...forecast,future:{...forecast.future,rows:forecast.future.rows.slice(0,3)}};
  assert.throws(()=>searchPilotIrrigation(missing,constraints()),{code:"FORECAST_GAP"});
  assert.doesNotThrow(()=>searchPilotIrrigation(missing,constraints({horizon:3,allowedDays:days.slice(0,3)})));
  const busy=constraints({depthOptionsMm:[1,2,3,4,5,6,7,8],waterLimitM3:10000,costLimitMinor:100000,maxApplications:7,minimumGapDays:1});
  const bounded=searchPilotIrrigation(forecast,busy);
  assert.equal(bounded.scan.completed,bounded.scan.limit);
  assert.equal(bounded.scan.truncated,true);
});

test("stored irrigation searches are idempotent and historical boundary snapshots replay without access across tenants",async()=>{
  const store=await createStore({migrate:true});
  const org=uid(),other=uid(),field=uid(),actor=uid();
  const scope={org,field,geometry:revision};
  const plan=constraints();
  try {
    await store.db.insert(organizations).values([{id:org,name:"Study tenant"},{id:other,name:"Different tenant"}]);
    await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",body:"{}"});
    await scoped(store,org,tx=>tx.query(`insert into field_learning.pilot_reports(id,org_id,field_id,geometry,season,digest,
      issued_at,synthetic,manifest,result) values($1,$2,$3,$4,2024,'test-digest',$5,false,'{}'::jsonb,$6::jsonb)`,
    [reportId,org,field,revision,issuedOn+"T10:00:00Z",JSON.stringify({forecast})]));
    const preview=await scoped(store,org,tx=>runIrrigationSearch(tx,scope,actor,{action:"simulate",input:plan}));
    assert.equal((await scoped(store,org,tx=>listIrrigationSearches(tx,scope,reportId))).length,0);
    const request={action:"save" as const,input:plan,name:"Saha araştırma takvimi",fingerprint:preview.fingerprint};
    await assert.rejects(scoped(store,org,tx=>runIrrigationSearch(tx,scope,actor,{...request,input:{...plan,waterLimitM3:1}})),
      {code:"SEARCH_INPUT_CHANGED"});
    const first=await scoped(store,org,tx=>runIrrigationSearch(tx,scope,actor,request));
    const retry=await scoped(store,org,tx=>runIrrigationSearch(tx,scope,actor,request));
    const id=String(first.saved?.id);
    assert.equal(retry.saved?.id,id);
    assert.equal((await scoped(store,org,tx=>listIrrigationSearches(tx,scope,reportId))).length,1);
    const history=await scoped(store,org,tx=>readIrrigationSearch(tx,{...scope,geometry:"e".repeat(64)},id,true));
    assert.equal(history.currentGeometry,false);
    assert.equal(history.replayVerified,true);
    await assert.rejects(scoped(store,other,tx=>readIrrigationSearch(tx,{...scope,org:other},id,true)),{code:"SEARCH_NOT_FOUND"});
    await scoped(store,org,tx=>tx.query("update field_learning.irrigation_searches set result='{}'::jsonb where id=$1",[id]));
    await assert.rejects(scoped(store,org,tx=>readIrrigationSearch(tx,scope,id,false)),{code:"SEARCH_INTEGRITY"});
  } finally {
    await store.close();
  }
});
