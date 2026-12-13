import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../db/store";
import { farmRecords,memberships,organizations,user } from "../db/schema";
import { uid } from "../organizations/service";
import { enqueue,loadJob,scoped } from "../terra-brain/service";
import type { JobRequest } from "../terra-brain/service";
import { workOne } from "../terra-brain/worker";
import { inspectProbeObservations,probeColumns,probeInput,probeIntakeMethod } from "./probe-observations";
import { fixture,geometry,revision } from "./water-pilot-fixture";
import { measuredRootDepletion } from "./water-pilot";

const {input,balance,season}=fixture();
const soil=input.sources.find(item=>item.kind==="soil")!;
const day="2025-05-17";
const cutoff="2025-05-18T03:00:00.000Z";
const metadata={source:"İzole prob istasyonu",measurementMethod:"Aynı konumda kalibre edilmiş VWC gözlemi",
  sitePlan:"Bağımsız iki ölçüm bölgesinin krokisi",permissionConfirmed:true};
const config={
  soilId:soil.id,geometryVersion:revision,season,
  strata:[{id:"upper",name:"Üst bölüm",areaPercent:40},{id:"lower",name:"Alt bölüm",areaPercent:60}],
  probes:[
    {id:"u",stratum:"upper",longitude:27.502,latitude:41.252,calibrationId:"CAL-U",validFrom:"2025-05-01",validThrough:"2025-06-01",accuracyPp:1},
    {id:"l",stratum:"lower",longitude:27.504,latitude:41.254,calibrationId:"CAL-L",validFrom:"2025-05-01",validThrough:"2025-06-01",accuracyPp:2},
  ],
  windowStartHourUtc:16,windowEndHourUtc:19,...metadata,
};
const lines=[probeColumns.join(","),...["u","l"].flatMap(probe=>["16:10:00Z","16:40:00Z"].flatMap(time=>[
  [probe,day+"T"+time,"0","40",probe==="u"?"20":"24","%","good"].join(","),
  [probe,day+"T"+time,"40","100",probe==="u"?"0.27":"0.25","m3/m3","good"].join(","),
]))];
const shape={...geometry,type:"Polygon" as const};
const base=probeInput.parse({mode:"check",...config,csv:lines.join("\n")});

test("normalizes calibrated multi-probe samples by area and binds the resulting measurement to the exact soil file",()=>{
  const analysis=inspectProbeObservations(base,shape,soil,cutoff);
  assert.equal(analysis.review.usableDays,1);
  assert.equal(analysis.review.readings,8);
  assert.equal(analysis.archive.days[0]?.layers[0]?.fraction,.224);
  assert.equal(analysis.archive.days[0]?.layers[1]?.fraction,.258);
  assert.ok(analysis.archive.days[0]?.boundMm!>0);
  assert.equal(analysis.dataset?.metadata.soilReference,soil.id);
  const source={id:uid(),availableAt:cutoff,...analysis.dataset!};
  assert.ok(Math.abs(measuredRootDepletion(source,day,balance.manifest.input.soil,soil.id)!-55.6)<1e-9);
  assert.equal(measuredRootDepletion(source,day,balance.manifest.input.soil,"other revision"),null);
  const identical=inspectProbeObservations({...base,mode:"save",checkedDigest:analysis.archive.digest!},shape,soil,cutoff);
  assert.equal(identical.archive.digest,analysis.archive.digest);
});

test("identifies unsupported sites, days, unit values, incomplete profiles and fast changes within the reading window",()=>{
  const wrong=inspectProbeObservations({...base,probes:config.probes.map((probe,i)=>i===0?{...probe,longitude:13}:probe)},shape,soil,cutoff);
  assert.equal(wrong.review.ready,false);
  assert.ok(wrong.review.issues.some(issue=>issue.code==="probe_outside"));
  const expired=inspectProbeObservations({...base,probes:config.probes.map((probe,i)=>i===0?{...probe,validThrough:"2025-05-16"}:probe)},shape,soil,cutoff);
  assert.equal(expired.review.ready,false);
  assert.equal(expired.review.excludedCount,4);
  const missing=inspectProbeObservations({...base,csv:lines.filter(line=>!line.includes(",40,100,")).join("\n")},shape,soil,cutoff);
  assert.equal(missing.review.days[0]?.issues[0]?.code,"partial_profile");
  const jump=inspectProbeObservations({...base,csv:lines.map((row,i)=>i===1?row.replace(",20,%",",40,%"):row).join("\n")},shape,soil,cutoff);
  assert.equal(jump.review.ready,false);
  assert.ok(jump.review.days[0]?.warnings.some(issue=>issue.code==="changing_in_window"));
  const invalid=inspectProbeObservations({...base,csv:lines.map((row,i)=>i===2?row.replace(",0.27,m3/m3",",27,m3/m3"):row).join("\n")},shape,soil,cutoff);
  assert.ok(invalid.review.issues.some(issue=>issue.code==="invalid_depth_or_unit"));
  const future=inspectProbeObservations(base,shape,soil,"2025-05-16T19:00:00Z");
  assert.equal(future.review.issueCount,8);
});

test("same probe intake publishes once through the existing leased worker and retains precise provenance",async()=>{
  const store=await createStore({migrate:true});
  const org=uid(),field=uid(),actor=uid();
  const scope={org,field,actor,legacy:false};
  try {
    await store.db.insert(user).values({id:actor,name:"Probe test reviewer",email:actor+"@example.invalid"});
    await store.db.insert(organizations).values({id:org,name:"Probe fixture"});
    await store.db.insert(memberships).values({id:uid(),organizationId:org,userId:actor,role:"owner"});
    await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",body:JSON.stringify({geometry:shape})});
    const data=inspectProbeObservations(base,shape,soil,cutoff);
    assert.ok(data.dataset);
    const key=data.archive.digest!;
    const request:JobRequest={kind:"pilot_intake",manifest:{method:probeIntakeMethod,datasets:[data.dataset],quality:data.review,digest:key,archive:data.archive}};
    const first=await scoped(store,org,tx=>enqueue(tx,scope,season,revision,key,key,request));
    const again=await scoped(store,org,tx=>enqueue(tx,scope,season,revision,key,key,request));
    assert.equal(first.id,again.id);
    assert.equal(await workOne(store,org,first.id),true);
    const job=await scoped(store,org,tx=>loadJob(tx,org,first.id));
    assert.equal(job.state,"succeeded");
    const {rows}=await scoped(store,org,tx=>tx.query("select id,metadata from terra_brain.datasets where org_id=$1 and field_id=$2",[org,field]));
    assert.equal(rows.length,1);
    const metadata=rows[0]!.metadata as {rawDigest:string;soilReference:string};
    assert.equal(metadata.rawDigest,data.review.rawDigest);
    assert.equal(metadata.soilReference,soil.id);
    assert.equal(await workOne(store,org,first.id),false);
  } finally {
    await store.close();
  }
});
