import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../db/store";
import { farmRecords,organizations } from "../db/schema";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { fixture,revision } from "./water-pilot-fixture";
import { calculatePilot } from "./water-pilot";
import { investigateForecast,investigationInput } from "./forecast-investigation";
import { createForecastInvestigation,listForecastInvestigations,readForecastInvestigation } from "./forecast-investigation-store";

const {input,issuedOn}=fixture();
const forecast=calculatePilot(input).forecast!;
const id=uid();
const study=investigationInput.parse({reportId:id,horizon:3,initialOffsetMm:[-8,8],effectiveRainPercent:[50,125],
  etPercent:[90,110],irrigationPercent:[70,100]});

test("propagates user-defined assumptions without borrowing unavailable future data or changing nominal physics",()=>{
  const result=investigateForecast(forecast,study);
  assert.equal(result.caseCount,54);
  assert.equal(result.examples.nominal.finalMm,73);
  assert.equal(result.summary.state,"crossing");
  assert.equal(result.recommendedEvidence,"initial");
  assert.equal(result.factors.find(row=>row.factor==="rain")?.spreadReductionMm,0);
  assert.ok(result.factors.find(row=>row.factor==="initial")!.resolvesThreshold);
  assert.ok(result.daily.every(row=>row.min<=row.nominal&&row.nominal<=row.max));
  const same=investigateForecast(forecast,{...study,initialOffsetMm:[0,0],effectiveRainPercent:[100,100],
    etPercent:[100,100],irrigationPercent:[100,100]});
  assert.equal(same.caseCount,1);
  assert.equal(same.summary.width,0);
  assert.equal(same.recommendedEvidence,null);
  assert.throws(()=>investigateForecast({...forecast,initialMm:0},study),{code:"INVESTIGATION_SOIL_RANGE"});
  const broken={...forecast,future:{...forecast.future,rows:forecast.future.rows.slice(0,2)}};
  assert.throws(()=>investigateForecast(broken,study),{code:"FORECAST_GAP"});
});

test("validates and reproduces saved investigations for authorized fields and the original report version",async()=>{
  const store=await createStore({migrate:true});
  const org=uid(),other=uid(),field=uid(),actor=uid();
  const scope={org,field,geometry:revision};
  try {
    await store.db.insert(organizations).values([{id:org,name:"Uncertainty fixture"},{id:other,name:"Foreign research"}]);
    await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",body:"{}"});
    await scoped(store,org,tx=>tx.query(`insert into field_learning.pilot_reports(id,org_id,field_id,geometry,season,digest,
      issued_at,synthetic,manifest,result) values($1,$2,$3,$4,2024,'fixture',$5,false,'{}'::jsonb,$6::jsonb)`,
    [id,org,field,revision,issuedOn+"T09:00:00Z",JSON.stringify({forecast})]));
    const preview=await scoped(store,org,tx=>createForecastInvestigation(tx,scope,actor,{action:"preview",input:study}));
    assert.equal(preview.record,null);
    const payload={action:"save" as const,input:study,title:"Saha nemi veya hava",previewDigest:preview.previewDigest};
    await assert.rejects(scoped(store,org,tx=>createForecastInvestigation(tx,scope,actor,{...payload,input:{...study,horizon:7}})),
      {code:"INVESTIGATION_CHANGED"});
    const saved=await scoped(store,org,tx=>createForecastInvestigation(tx,scope,actor,payload));
    const ref=String(saved.record?.id);
    assert.equal((await scoped(store,org,tx=>createForecastInvestigation(tx,scope,actor,payload))).record?.id,ref);
    assert.equal((await scoped(store,org,tx=>listForecastInvestigations(tx,scope,id))).length,1);
    const original=await scoped(store,org,tx=>readForecastInvestigation(tx,{...scope,geometry:"old"},ref,true));
    assert.equal(original.currentGeometry,false);
    assert.equal(original.replayVerified,true);
    await assert.rejects(scoped(store,other,tx=>readForecastInvestigation(tx,{...scope,org:other},ref,false)),
      {code:"INVESTIGATION_NOT_FOUND"});
  } finally {
    await store.close();
  }
});
