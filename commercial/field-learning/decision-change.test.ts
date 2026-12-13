import assert from "node:assert/strict";
import test from "node:test";
import { calculatePilot } from "./water-pilot";
import { fixture,revision } from "./water-pilot-fixture";
import { compareFieldDecisions } from "./decision-change";
import { fingerprint } from "../terra-brain/kernel";
import type { SqlClient } from "../db/store";
import { readDecisionChange } from "./decision-change-store";

const original=fixture();
const result=calculatePilot(original.input);
const older={id:"a".repeat(32),geometry:revision,season:original.season,issuedAt:original.input.cutoff,
  digest:"recorded-first",result,manifest:{balance:{sources:original.balance.manifest.sources},sources:original.input.sources}};
const newer={...older,id:"b".repeat(32),digest:"recorded-second",issuedAt:original.issuedOn+"T16:00:00.000Z"};

test("only compares projections for the same date, and separates values that were unavailable",()=>{
  const initial=older.result.outlook;
  assert.ok(initial.every(row=>row.physicalMm!==null));
  const next={...newer,result:{...result,outlook:initial.map((row,index)=>{
    if(index===1)return {...row,date:"2029-06-04",physicalMm:47};
    if(index===2)return {...row,physicalMm:null};
    return {...row,physicalMm:row.physicalMm!+7};
  })}};
  const compared=compareFieldDecisions(older,next);
  assert.equal(compared.compatible,true);
  assert.deepEqual(compared.forecast.map(item=>item.changeMm),[7,null,null]);
  assert.equal(compared.forecast[1]?.previousTarget,initial[1]?.date);
  assert.equal(compared.forecast[1]?.currentTarget,"2029-06-04");
  assert.equal(compared.forecast[2]?.newValue,null);
  assert.equal(compared.previous.digest,"recorded-first");
  assert.equal(compared.current.digest,"recorded-second");
  assert.equal(compared.fingerprint,fingerprint(Object.fromEntries(
    Object.entries(compared).filter(([key])=>key!=="fingerprint"),
  )));
});

test("preserves new used dataset IDs without claiming unused closing receipts affected a decision",()=>{
  const ignored=original.source("irrigation","date,gross_mm\n"+original.issuedOn+",2");
  const weather=original.input.sources.find(row=>row.kind==="weather")!;
  const changed={...weather,id:"5".repeat(32),digest:"corrected-weather",availableAt:newer.issuedAt};
  const next={...newer,manifest:{
    balance:{sources:original.balance.manifest.sources.map(row=>row.id===weather.id?changed:row)},
    sources:[...newer.manifest.sources,ignored,changed],
  }};
  const outcome=compareFieldDecisions(older,next);
  assert.deepEqual(outcome.sources.added.map(row=>row.id),[changed.id]);
  assert.deepEqual(outcome.sources.removed.map(row=>row.id),[weather.id]);
  assert.equal(outcome.signals.find(row=>row.code==="source_versions")?.newValue,1);
  assert.equal(outcome.sources.added[0]?.availableAt,changed.availableAt);
  assert.ok(!outcome.sources.added.find(row=>row.id===ignored.id));
});

test("identifies a review threshold crossing and a newly matched depth-complete observation",()=>{
  const water=result.water!;
  const before={...older,result:{...result,water:{...water,depletionMm:70,thresholdMm:75,fresh:false}}};
  const after={...newer,result:{...result,water:{...water,depletionMm:82,thresholdMm:75,fresh:true,
    observedMm:80,measurementId:"strictly-matched-depth-profile"}}};
  const changes=compareFieldDecisions(before,after);
  const threshold=changes.signals.find(row=>row.code==="threshold_crossing");
  assert.equal(threshold?.oldValue,70);
  assert.equal(threshold?.newValue,82);
  assert.equal(changes.rootComparison?.deltaMm,12);
  assert.equal(changes.rootComparison?.depthCm,100);
  assert.ok(changes.signals.some(row=>row.code==="water_fresh"));
  assert.equal(changes.signals.find(row=>row.code==="measurement")?.to,"strictly-matched-depth-profile");
});

test("withholds depth comparison when capacity, boundaries, agronomic seasons or origin disagree",()=>{
  const root=result.water!;
  assert.ok(root);
  for(const row of [
    {...newer,geometry:"older geometry"},
    {...newer,season:2020},
    {...newer,result:{...result,synthetic:true}},
  ]){
    const compared=compareFieldDecisions(older,row);
    assert.equal(compared.compatible,false);
    assert.equal(compared.rootComparison,null);
    assert.equal(compared.forecast.every(horizon=>horizon.changeMm===null),true);
  }
  const deeper={...newer,result:{...result,water:{...root,rootDepthCm:125,capacityMm:200}}};
  const compared=compareFieldDecisions(older,deeper);
  assert.equal(compared.compatible,true);
  assert.equal(compared.rootComparison,null);
  assert.ok(compared.signals.some(row=>row.code==="water_profile_changed"));
});

function responder(rows:(Record<string,unknown>|undefined)[]) {
  let n=0;
  const queries:{body:string;args:unknown[]}[]=[];
  const mock={query:async(body:string,args:unknown[])=>{
    const row=rows[n++];
    queries.push({body,args});
    return {rows:row?[row]:[]};
  }} as unknown as SqlClient;
  return {mock,queries};
}

test("reads both decisions in the same organization and field and rejects reversed or inaccessible comparisons",async()=>{
  const scope={org:"fixture organisation",field:"fixture field"};
  const {mock,queries}=responder([newer,older]);
  const compare=await readDecisionChange(mock,scope,newer.id,older.id);
  assert.equal(compare?.current.id,newer.id);
  assert.equal(queries.length,2);
  assert.deepEqual(queries.map(query=>query.args),[[scope.org,scope.field,newer.id],[scope.org,scope.field,older.id]]);
  assert.ok(queries.every(query=>query.body.includes("org_id=$1 and field_id=$2")));
  const missing=responder([newer,undefined]);
  await assert.rejects(readDecisionChange(missing.mock,scope,newer.id,older.id),{code:"DECISION_NOT_FOUND"});
  const anonymous=responder([undefined]);
  await assert.rejects(readDecisionChange(anonymous.mock,scope,newer.id),{code:"DECISION_NOT_FOUND"});
  const future=responder([older,newer]);
  await assert.rejects(readDecisionChange(future.mock,scope,older.id,newer.id),{code:"DECISION_ORDER"});
  const same=responder([newer,newer]);
  await assert.rejects(readDecisionChange(same.mock,scope,newer.id,newer.id),{code:"DECISION_ORDER"});
});

test("automatic comparison uses cutoff, current geometry and actual versus fixture scope",async()=>{
  const scope={org:"my organisation",field:"my field"};
  const {mock,queries}=responder([newer,older]);
  const compared=await readDecisionChange(mock,scope,newer.id);
  assert.equal(compared?.previous.id,older.id);
  assert.deepEqual(queries[1]?.args.slice(0,7),[
    scope.org,scope.field,revision,newer.season,newer.issuedAt,newer.id,false,
  ]);
  assert.match(queries[1]!.body,/\(issued_at,id\)<\(\$5::timestamptz,\$6\)/);
  const first=responder([older,undefined]);
  assert.equal(await readDecisionChange(first.mock,scope,older.id),null);
});
