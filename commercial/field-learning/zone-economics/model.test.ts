import assert from "node:assert/strict";
import test from "node:test";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import { economicsMethod, tariffVersion } from "./contracts";
import { operatingProfile } from "./profiles";
import type { EconomyManifest, Reservation } from "./context";
import { validateCalendar } from "./context";
import { actualBill,applicationBill,combineBills,grossLiters,priceEnvelope } from "./pricing";
import { overlaps, requestAppointment, verifyResourceSlots } from "./scheduling";
import { assessScenario } from "./scenario";
import { computeEconomics,evaluateEconomics } from "./report";
import { fieldClock } from "./clock";

const start="2025-05-20";
const dates=Array.from({length:7},(_,i)=>addDays(start,i));
const rates={
  waterMinorPerM3:200,energyMinorPerKWh:550,laborMinorPerHour:10_000,setupMinorPerApplication:2500,
  pumpWatts:2000,flowLitersPerHour:10_000,laborPeople:2,setupMinutes:6,
};
const profile=operatingProfile("trakya-winter-wheat-zone-v1");
const areaM2=1000;

function fixture(size=3):EconomyManifest {
  const days=dates.slice(0,size);
  const key="a".repeat(32),digest="f".repeat(64);
  const scope={field:key,zone:"b".repeat(32),boundary:"c".repeat(32),season:"d".repeat(32),
    fieldRevision:digest,areaM2,profile:profile.id,shapeDigest:digest};
  const startingState={from:addDays(start,-1),firstPlanningDay:start,depletionMm:86,rootDepthCm:100,stressThresholdMm:75,
    capacityMm:150,checkedMassBalance:true as const,sampleCount:1};
  const study={reasoningId:key,reasoningDigest:digest,assessmentId:key,assessmentDigest:digest,
    cutoff:start+"T00:00:00Z",asOf:start,packetDigest:digest};
  const transfer:EconomyManifest["planning"]={
    handoff:key,digest,scope,study,sourceProof:[],
    payload:{version:"zone-scenario-context-v1",unitBasis:{areaM2,volumePerMmM3:1,applicationUnit:"mm_gross"},
      startingState,executed:[],forecastCoverage:[],source:{settings:key,soil:key,startProfile:key,assessment:key,reasoning:key},
      requiredAssumptions:["available_water_m3","water_cost_per_m3","energy_cost_basis","labour_cost_basis","available_dates"],digest},
  };
  return {method:economicsMethod,profile,planning:transfer,terms:{id:key,previous:null,revision:1,digest,version:tariffVersion,
    label:"İzole tarife",source:"Örnek tarife dosyası",reason:"Bağımsız kabul",startsOn:start,endsOn:dates.at(-1)!,
    rates:{...rates},createdAt:start+"T00:00:00Z",currency:"TRY"},
    conditions:{horizon:size,strategy:"balanced",
      limits:{availableLiters:25_000,budgetMinor:150_000,resource:"ana-pompa",budgetMode:"tariff",maxDepthMm:25,
        minGapDays:1,maxApplications:3,worstStressDays:null,worstDrainageMm:null,
        windows:days.map(date=>({date,startMinute:420,endMinute:1230}))},
      sensitivity:{dryRainPercent:60,wetRainPercent:130,etVariationPercent:10,priceVariationPercent:20},
      baseline:{name:"A",applications:[{date:days[0]!,depthMm:10}]},
      alternative:{name:"B",applications:[{date:days[0]!,depthMm:20}]},
      depthOptionsMm:[5,10,15,20]},
    dates:days, weather:days.map((date,index)=>({
      date,effectiveRainMm:index===1?12:1,et0Mm:5,cropCoefficient:1,meanTempC:18,
      sources:[{id:key,digest,name:"İzole meteoroloji",method:"Sabit örnek",scope:"regional",dataKind:"provider",
        observedOn:start,importedAt:start+"T00:00:00Z"}],
    })),soil:{fieldCapacity:.30,wiltingPoint:.15,rootDepthM:1,initialDepletionMm:86,depletionFraction:.5},
    systemEfficiency:.8,baseTemperatureC:0,reservations:[],
  };
}

test("integer money, observed zeros and partial expenses use different semantics",()=>{
  const result=applicationBill(10000,rates);
  assert.equal(result.volumeLiters,10000);
  assert.equal(result.energyWh,2000);
  assert.equal(result.workMinutes,66);
  assert.equal(result.laborMinutes,132);
  assert.equal(result.waterMinor,2000);
  assert.equal(result.energyMinor,1100);
  assert.equal(result.laborMinor,22000);
  assert.equal(result.setupMinor,2500);
  assert.equal(result.totalMinor,27600);
  assert.equal(grossLiters(3.333,1234),4113);
  assert.equal(combineBills([result,result]).totalMinor,55200);
  assert.equal(combineBills([]).totalMinor,0);
  assert.deepEqual(priceEnvelope([10000],rates,20),{basis:"unit_rates_variation",variationPercent:20,
    minMinor:22580,baseMinor:27600,maxMinor:32620});
  const partial=actualBill([{category:"water",minor:0,proof:"invoice",reference:"No charge"}],"partial");
  assert.equal(partial.statedMinor,0);
  assert.equal(partial.known,true);
  assert.equal(partial.comparableMinor,null);
  assert.equal(actualBill([],"partial").known,false);
});

test("scheduling excludes overlapping pump usage and keeps adjacent slots available",()=>{
  const manifest=fixture();
  const startMinute=480,endMinute=540;
  const occupied:Reservation={id:"source",plan:"previous",zone:"other",date:start,resource:"ana-pompa",startMinute,endMinute};
  manifest.reservations=[occupied];
  const original=manifest.conditions.limits.windows[0]!;
  original.startMinute=420;
  assert.equal(requestAppointment({date:start,depthMm:10},manifest).slot?.startMinute,540);
  const exact=requestAppointment({date:start,depthMm:10,startMinute:540},manifest);
  assert.equal(exact.errors.length,0);
  const blocked=requestAppointment({date:start,depthMm:10,startMinute:510},manifest);
  assert.equal(blocked.errors[0]?.code,"resource_overlap");
  assert.equal(blocked.errors[0]?.reservation,occupied.id);
  assert.equal(overlaps({startMinute:450,endMinute:480},occupied),false);
  assert.equal(verifyResourceSlots([exact.slot!],[occupied],"other")[0]?.code,"zone_date_taken");
  assert.equal(verifyResourceSlots([exact.slot!],[occupied],"new").length,0);
  assert.equal(requestAppointment({date:start,depthMm:50},manifest).errors[0]?.code,"depth_limit");
  assert.throws(()=>validateCalendar({...manifest.conditions,limits:{...manifest.conditions.limits,
    windows:[{date:start,startMinute:420,endMinute:520},{date:start,startMinute:500,endMinute:700}]}},manifest.dates),/üst üste/);
});

test("a long operation is explained before checking competing reservations",()=>{
  const manifest=fixture();
  manifest.conditions.limits.windows=[{date:start,startMinute:475,endMinute:480}];
  const response=requestAppointment({date:start,depthMm:10},manifest);
  assert.equal(response.slot,null);
  assert.deepEqual(response.errors,[{code:"duration_not_fit",date:start,limit:5,actual:66}]);
  const feasible=requestAppointment({date:start,depthMm:1},manifest);
  assert.equal(feasible.errors[0]?.code,"duration_not_fit");
  manifest.conditions.limits.windows=[{date:start,startMinute:475,endMinute:541}];
  assert.equal(requestAppointment({date:start,depthMm:10},manifest).slot?.endMinute,541);
  const exact=rates.setupMinutes;
  assert.equal(exact,6);
  assert.equal(requestAppointment({date:start,depthMm:10,startMinute:476},manifest).errors[0]?.code,"start_outside_window");
});

test("common weather windows retain a closed water budget and reproducible business metrics",()=>{
  const manifest=fixture();
  const aggregate=evaluateEconomics(manifest);
  const baseline=aggregate.alternatives[0]!,alternative=aggregate.alternatives[1]!;
  const baseDay=baseline.traces.find(row=>row.name==="reference")!.days[0]!;
  const predictedClosing=64+1+8-(73/75*5);
  assert.ok(Math.abs(baseDay.closingStoreMm-predictedClosing)<1e-6);
  assert.equal(baseDay.stressed,true);
  assert.equal(baseline.bill.totalMinor,27600);
  assert.equal(alternative.traces[1]!.days[0]?.stressed,false);
  assert.ok(alternative.traces.every(row=>row.maxResidualMm<1e-6));
  assert.equal(aggregate.differences[0]?.waterDeltaLiters,10000);
  assert.equal(aggregate.reference.central.actualEtMm<=baseline.central.actualEtMm,true);
  const digest=computeEconomics(manifest).resultDigest;
  assert.equal(computeEconomics(JSON.parse(JSON.stringify(manifest))).resultDigest,digest);
  assert.equal(fingerprint(aggregate),digest);
});

test("infeasible proposals show every limit and can never fill confirmed positions",()=>{
  const manifest=fixture();
  manifest.conditions.limits.availableLiters=10_000;
  manifest.conditions.limits.budgetMinor=20_000;
  manifest.conditions.limits.worstStressDays=0;
  manifest.conditions.limits.maxApplications=1;
  const alternative=assessScenario(manifest,[{date:dates[0]!,depthMm:20},{date:dates[1]!,depthMm:6}],"Too much","manual");
  assert.equal(alternative.state,"restricted");
  assert.ok(alternative.constraints.some(row=>row.code==="water_budget"));
  assert.ok(alternative.constraints.some(row=>row.code==="money_budget"));
  assert.ok(alternative.constraints.some(row=>row.code==="max_applications"));
  const result=evaluateEconomics(manifest);
  assert.ok(result.search.budgetPruned>0);
  assert.equal(result.verdict.preferred,null);
  assert.equal(result.verdict.code,"no_feasible_candidate");
  assert.equal(result.verdict.readyForCalendar.length,0);
});

test("the search discloses its budget before claiming full enumeration",()=>{
  const manifest=fixture(7);
  manifest.conditions.limits.availableLiters=600_000;
  manifest.conditions.limits.budgetMinor=5_000_000;
  manifest.conditions.limits.maxApplications=7;
  manifest.conditions.depthOptionsMm=[2,4,6,8,10,15,20];
  const calculated=evaluateEconomics(manifest);
  assert.equal(calculated.search.limited,true);
  assert.equal(calculated.search.attempts,1500);
  assert.ok(calculated.search.feasible>0);
  assert.ok(calculated.alternatives.length<=14);
  assert.equal(calculated.verdict.readyForCalendar.every(id=>calculated.alternatives.some(row=>row.id===id)),true);
});

test("strict budgets protect against higher unit prices and expired hours are unavailable",()=>{
  const manifest=fixture();
  manifest.conditions.limits.budgetMinor=29000;
  manifest.conditions.limits.budgetMode="tariff";
  const choice=manifest.conditions.baseline;
  const normal=assessScenario(manifest,choice.applications,choice.name,"baseline");
  assert.equal(normal.bill.totalMinor,27600);
  assert.equal(normal.state,"feasible");
  assert.equal(normal.price.maxMinor,32620);

  manifest.conditions.limits.budgetMode="high_price";
  const stress=assessScenario(manifest,choice.applications,choice.name,"baseline");
  assert.equal(stress.state,"restricted");
  assert.deepEqual(stress.constraints.find(row=>row.code==="high_price_budget"),
    {code:"high_price_budget",limit:29000,actual:32620});
  const bounded=evaluateEconomics(manifest);
  assert.ok(bounded.search.budgetPruned>0);
  assert.ok(bounded.alternatives.filter(row=>row.domain==="searched").every(row=>row.price.maxMinor<=29000));
  assert.equal(bounded.decisions.find(row=>row.candidate===stress.id),undefined);

  manifest.clock={date:manifest.dates[0]!,minute:450,timeZone:"Europe/Istanbul"};
  const slot=requestAppointment({date:manifest.dates[0]!,depthMm:10},manifest);
  assert.equal(slot.slot?.startMinute,451);
  assert.equal(requestAppointment({date:manifest.dates[0]!,depthMm:10,startMinute:449},manifest).errors[0]?.code,"window_elapsed");
  const replay=evaluateEconomics(manifest);
  assert.ok(replay.alternatives.flatMap(row=>row.slots).filter(row=>row.date===manifest.dates[0]).every(row=>row.startMinute>450));
});

test("field time crosses midnight without assigning the UTC day to a Turkish appointment",()=>{
  assert.deepEqual(fieldClock("2025-05-20T22:30:00.000Z"),{date:"2025-05-21",minute:90,timeZone:"Europe/Istanbul"});
  assert.throws(()=>operatingProfile("unsupported"),/doğrulanmadı/);
});
