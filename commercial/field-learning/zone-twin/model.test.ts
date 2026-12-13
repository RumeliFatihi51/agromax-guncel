import assert from "node:assert/strict";
import test from "node:test";
import { assessZone,freezeZoneAssessment } from "./model";
import type { ModelManifest } from "./model";
import type { BoundaryVersion,Receipt,Season,Weather } from "./contracts";
import { addDays } from "../water-pilot";
import { auditForecasts } from "./forecast-audit";
import type { SavedAssessment } from "./assessments";
import { compareAssessments } from "./changes";
import { zoneEvidencePacket } from "./evidence";

const stamp="2025-05-06T08:00:00Z";
const shape={type:"Polygon" as const,coordinates:[[[27.50,41.25],[27.51,41.25],[27.51,41.26],[27.50,41.26],[27.50,41.25]] as [number,number][]]};
const point:[number,number]=[27.505,41.255];
const boundary:BoundaryVersion={id:"x",zone:"x",version:1,fieldRevision:"r",shapeDigest:"g",areaM2:10000,
  shape,origin:{type:"drawn"},name:"Synthetic zone",state:"active",createdAt:"2025-05-01T01:30:00Z",reason:"Isolated proof"};
const season:Season={id:"s",zone:boundary.zone,boundary:boundary.id,sowing:"2025-05-01",profile:"trakya-winter-wheat-zone-v1"};
const anchorDay="2025-05-03";
const currentDay="2025-05-06";
let sequence=0;
function receipt(kind:Receipt["kind"],input:Receipt["input"],createdAt=stamp,observedOn=currentDay):Receipt{
  const id=kind+"-"+(++sequence);
  const scope=kind==="parcel_weather"?"regional":kind==="weather"||kind==="moisture"||kind==="soil"?"point":"zone";
  return {id,kind,input,createdAt,sequence,digest:id,replaces:null,evidence:{id,digest:id,name:kind,method:"isolated fixture",
    scope,dataKind:"measured",observedOn,importedAt:createdAt}};
}
const soil=receipt("soil",{soil:{date:anchorDay,fieldCapacity:.30,wiltingPoint:.15,rootDepthCm:100,point}});
const settings=receipt("settings",{settings:{efficiency:.8,thresholdFraction:.5,baseTemperature:0}});
const observed=(date:string,fraction:number)=>({date,point,timing:"day_end" as const,layers:[{topCm:0,bottomCm:100,fraction}]});
const initial=receipt("moisture",{moisture:observed(anchorDay,.25)});
const days=["2025-05-04","2025-05-05"];
const day=(date:string,rain=0,et0=5):Weather=>({date,et0Mm:et0,effectiveRainMm:rain,cropCoefficient:1,meanTempC:18});
const actual=receipt("weather",{weather:days.map(date=>day(date))});
const noWater=receipt("irrigation",{irrigation:days.map(date=>({date,grossMm:0}))});
const manifest:ModelManifest={method:"zone-root-balance-fao56-v1",asOf:currentDay,cutoff:stamp,season,boundary,
  receipts:[settings,soil,initial,actual,noWater]};
function archive(input:ModelManifest,id:string):SavedAssessment {
  const frozen=freezeZoneAssessment(input);
  return {...frozen,manifest:input,id,asOf:input.asOf,cutoff:input.cutoff,sequence:input.receipts.length,
    method:input.method,kind:"current",createdAt:input.cutoff};
}

test("independent root-zone water trace preserves recorded zero and conserves mass within 1e-6 mm",()=>{
  const result=assessZone(manifest);
  assert.equal(result.anchor?.mm,50);
  assert.deepEqual(result.waterDays.map(row=>row.depletionMm),[55,60]);
  assert.deepEqual(result.dailyAudit.filter(row=>row.evaluated).map(row=>row.recordedZero),[true,true]);
  assert.equal(result.totals.explicitZero,2);
  assert.equal(result.budget?.verified,true);
  assert.equal(result.budget?.residualMm,0);
  assert.equal(result.budget?.rows[0]?.openingStorageMm,100);
  assert.deepEqual(result.budget?.rows.map(row=>row.closingStorageMm),[95,90]);
  assert.equal(result.budget?.total.actualEtMm,10);
  assert.deepEqual(result.budget?.rows[0]?.refs.irrigation,[noWater.id]);
});

test("blank, conflicting and explicit zero irrigation states publish different snapshots",()=>{
  const west=receipt("irrigation",{irrigation:[{date:days[0]!,grossMm:0}]});
  const incomplete={...manifest,receipts:[settings,soil,initial,actual,west]};
  const before=archive(incomplete,"west");
  assert.equal(before.result.status,"partial");
  assert.equal(before.result.computed?.mm,55);
  assert.deepEqual(before.result.nextCheck?.sources,[]);
  assert.equal(before.result.nextCheck?.from,days[1]);
  const extra=receipt("irrigation",{irrigation:[{date:days[1]!,grossMm:12}]});
  const conflicting=archive({...manifest,receipts:[...manifest.receipts,extra]},"conflict");
  assert.equal(conflicting.result.status,"partial");
  assert.equal(conflicting.result.nextCheck?.code,"irrigation_conflict");
  assert.equal(conflicting.result.nextCheck?.sources.length,2);
  const after=archive({...manifest,cutoff:"2025-05-06T18:00:00Z"},"updated");
  const comparison=compareAssessments(before,after);
  assert.deepEqual(comparison.model.gained,[days[1]]);
  assert.equal(comparison.data.gapsResolved[0]?.code,"irrigation_missing");
  assert.equal(before.result.computed?.mm,55);
});

test("local station values take precedence with traceable parcel background and unavailable forecast days are isolated",()=>{
  const ctx=receipt("parcel_weather",{weather:days.map(date=>day(date,20))});
  const forecast=receipt("forecast",{weather:Array.from({length:4},(_,i)=>day(addDays(currentDay,i)))});
  const result=assessZone({...manifest,receipts:[...manifest.receipts,ctx,forecast]});
  assert.deepEqual(result.waterDays.map(row=>row.depletionMm),[55,60]);
  assert.ok(result.waterDays.every(row=>!row.sources.some(item=>item.id===ctx.id)));
  assert.deepEqual(result.outlook.map(item=>item.depletionMm),[70,80,null]);
  assert.deepEqual(result.outlook[2]?.gaps.map(row=>[row.from,row.through]),[["2025-05-10","2025-05-13"]]);
});

test("observations outside the cutoff, in-day readings and shallow layers never turn into a depth-complete initial state",()=>{
  const late=receipt("moisture",{moisture:observed(anchorDay,.19)},"2025-05-06T20:00:00Z");
  const shallow=receipt("moisture",{moisture:{...observed(anchorDay,.25),layers:[{topCm:0,bottomCm:40,fraction:.25}]}});
  const noon=receipt("moisture",{moisture:{...observed(anchorDay,.25),timing:"other"}});
  const report=assessZone({...manifest,receipts:[settings,soil,actual,noWater,late,shallow,noon]});
  assert.equal(report.anchor,null);
  assert.equal(report.moistureEvidence.length,2);
  assert.deepEqual(report.moistureEvidence.map(row=>row.state),["context_only","context_only"]);
  assert.equal(report.nextCheck?.code,"initial_profile_missing");
  assert.ok(!report.sources.some(row=>row.id===late.id));
});

test("a changed soil profile closes the old series and a chosen newer complete measurement starts a new one",()=>{
  const laterDay=days[0]!;
  const changed=receipt("soil",{soil:{...soil.input.soil!,date:laterDay,rootDepthCm:80}});
  const probe=receipt("moisture",{moisture:{...observed(laterDay,.25),layers:[{topCm:0,bottomCm:80,fraction:.25}]}});
  const before=assessZone({...manifest,receipts:[...manifest.receipts,changed,probe]});
  assert.equal(before.computed?.date,anchorDay);
  assert.equal(before.bounds?.rootDepthCm,100);
  assert.ok(before.gaps.some(row=>row.code==="soil_changed"));
  const select=receipt("settings",{settings:{...settings.input.settings!,anchorSource:probe.id}});
  const result=assessZone({...manifest,receipts:[...manifest.receipts,changed,probe,select]});
  assert.equal(result.bounds?.rootDepthCm,80);
  assert.equal(result.status,"calculated");
  assert.equal(result.computed?.mm,45);
});

test("the forecast cannot be scored until the assumed application is observed on every day",()=>{
  const forecast=receipt("forecast",{weather:Array.from({length:4},(_,i)=>day(addDays(currentDay,i)))});
  const run=archive({...manifest,receipts:[...manifest.receipts,forecast]},"frozen");
  const target=addDays(currentDay,1),later=addDays(currentDay,2),cutoff=later+"T10:00:00Z";
  const measurement=receipt("moisture",{moisture:observed(target,.227)},cutoff,later);
  const missing=auditForecasts([run], [...manifest.receipts,measurement],cutoff,later);
  assert.equal(missing.outcomes.find(row=>row.horizon===1)?.state,"irrigation_unknown");
  const zero=receipt("irrigation",{irrigation:[{date:currentDay,grossMm:0},{date:target,grossMm:0}]},cutoff,later);
  const verified=auditForecasts([run], [...manifest.receipts,measurement,zero],cutoff,later);
  const row=verified.outcomes.find(row=>row.horizon===1)!;
  assert.equal(row.state,"observed");
  assert.equal(row.measuredMm,73);
  assert.equal(row.errorMm,-3);
  const corrected={...zero,id:"different",replaces:zero.id,input:{irrigation:[{date:currentDay,grossMm:1},{date:target,grossMm:0}]}};
  const different=auditForecasts([run], [...manifest.receipts,measurement,zero,corrected],cutoff,later);
  assert.equal(different.outcomes.find(row=>row.horizon===1)?.state,"irrigation_different");
});

test("the second phase can read a deterministic evidence packet with verified, scoped sources",()=>{
  const run=archive(manifest,"frozen");
  const satellite={method:"isolated raster",zone:boundary.zone,boundary:boundary.id,from:anchorDay,through:currentDay,cutoff:stamp,
    shots:[],truncated:false};
  const first=zoneEvidencePacket(boundary,run,satellite);
  assert.ok(first.facts.length>2);
  assert.deepEqual(first.rejectedFacts,[]);
  assert.ok(first.facts.every(item=>item.sourceIds.every(id=>first.references.some(source=>source.id===id))));
  assert.equal(first.verification?.conserved,true);
  assert.equal(first.digest,zoneEvidencePacket(boundary,run,satellite).digest);
  const corrupted={...run,result:{...run.result,sources:run.result.sources.map(item=>item.id===initial.id?
    {...item,importedAt:"2025-05-07T01:00:00Z"}:item)}};
  const test=zoneEvidencePacket(boundary,corrupted,satellite);
  assert.ok(test.rejectedFacts.some(row=>row.kind==="water_state"&&row.code==="source_after_cutoff"));
  assert.ok(!test.references.some(row=>row.id===initial.id));
});
