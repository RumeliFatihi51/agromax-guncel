import assert from "node:assert/strict";
import test from "node:test";
import { diagnosticsQuery,readCaseDiagnostics } from "./backtest-diagnostics";
import { geographicBlock,reservedBlock } from "./geography";
import type { Footprint } from "./geography";
import { rootResidualFeaturesVersion } from "./root-residual-features";
import { addDays,etScales } from "./water-pilot";
import { backtestMethod,runWaterBacktest } from "./water-backtest";
import type { BacktestManifest,BacktestRow } from "./water-backtest";

const id=(signal:number)=>signal.toString(16).padStart(32,"0");
const sites:Footprint[]=[];
for(let x=-80;x<80&&sites.length<6;x+=.27) {
  const spot:Footprint=[x,41,x+.008,41.008];
  if (reservedBlock(geographicBlock(spot)))sites.push(spot);
}
if(sites.length!==6)throw new Error("Expected independent held-out logical blocks in the test design.");

const make=(key:number,season=2024,day="2025-05-12",horizon:1|3|7=1):BacktestRow=>{
  const strength=key%4;
  const observedMm=50+strength;
  const candidate=observedMm+[1,-3,6,11][strength]!;
  return {
    reportId:id(key),field:id(key+100),geometry:"test version",
    season,footprint:sites[key%sites.length]!, horizon,
    issueDay:addDays(day,-horizon),targetDay:day,availableAt:day+"T14:30:00.000Z",
    measurementId:id(key+200),irrigationId:id(key+300),observedMm,
    physicalMm:observedMm+6,persistenceMm:observedMm+15,
    candidates:etScales.map(scale=>scale===1?candidate:candidate+3),
    features:{method:rootResidualFeaturesVersion,capacityMm:150,
      values:[.2+strength*.2,.3,.1,0,.3,0]},
  };
};
const saneCases=[
  make(1),make(2),make(3),make(4),
  make(7,2023,"2024-05-11"),make(8,2023,"2024-05-13"),make(10,2024,"2025-05-13",3),
];
const manifest:BacktestManifest={method:backtestMethod,cutoff:"2025-06-01T12:00:00.000Z",cases:saneCases,
  reason:"İzole test tasarımı",truncated:false,
  limits:{minimumGainMm:1,maximumAbsBiasMm:8,maximumIntervalWidthMm:85,minimumCoverage:.7}};
const decision={...runWaterBacktest(manifest).results[0]!,etScale:1,interval:{radiusMm:4,nominal:.8,independentCoverage:null}};
const defaults=diagnosticsQuery.parse({horizon:1,variant:"et_multiplier",filter:"all",split:"test",limit:25});

test("shows genuine held-out model, reference and observed errors and retains both records used for judgement",()=>{
  const review=readCaseDiagnostics(manifest,decision,defaults);
  assert.equal(review.summary.cases,6);
  assert.equal(review.summary.fields,6);
  assert.equal(review.summary.physics.mae,6);
  assert.equal(review.summary.physics.bias,6);
  assert.equal(review.summary.covered,.5);
  assert.deepEqual(review.seasons,[2024,2023]);
  const row=review.cases.find(item=>item.reportId===id(3))!;
  assert.equal(row.status,"worse");
  assert.equal(row.physicalError,6);
  assert.equal(row.referenceError,6);
  assert.equal(row.candidateError,11);
  assert.equal(row.gain,-5);
  assert.equal(row.covered,false);
  assert.deepEqual(row.sources,{profile:id(203),irrigation:id(303)});
  assert.deepEqual(review.histogram.map(item=>item.physical),[0,0,0,0,6,0]);
  assert.deepEqual(review.histogram.map(item=>item.candidate),[0,0,1,2,3,0]);
  assert.equal(review.summary.justified,false);
});

test("paginates stable ties without recalculating statistics from the visible page",()=>{
  const full=readCaseDiagnostics(manifest,decision,defaults);
  const first=readCaseDiagnostics(manifest,decision,{...defaults,limit:2});
  assert.deepEqual(first.cases.map(item=>item.reportId),[id(1),id(2)]);
  const second=readCaseDiagnostics(manifest,decision,{...defaults,limit:2,after:first.next!});
  assert.deepEqual(second.cases.map(item=>item.reportId),[id(3),id(4)]);
  const third=readCaseDiagnostics(manifest,decision,{...defaults,limit:2,after:second.next!});
  assert.deepEqual(third.cases.map(item=>item.reportId),[id(8),id(7)]);
  assert.equal(third.next,null);
  for (const page of [first,second,third]) {
    assert.deepEqual(page.summary,full.summary);
    assert.deepEqual(page.histogram,full.histogram);
    assert.deepEqual(page.estimate,full.estimate);
  }
  assert.notEqual(first.digest,second.digest);
});

test("isolates interval misses, losses, seasons and durations",()=>{
  const outside=readCaseDiagnostics(manifest,decision,{...defaults,filter:"outside_interval"});
  assert.deepEqual(outside.cases.map(item=>item.reportId).sort(),[id(2),id(3),id(7)]);
  const worse=readCaseDiagnostics(manifest,decision,{...defaults,filter:"worse",season:2023});
  assert.deepEqual(worse.cases.map(item=>item.reportId),[id(7)]);
  assert.equal(worse.summary.cases,2);
  assert.equal(worse.summary.matchedFilter,1);
  const three=readCaseDiagnostics(manifest,decision,{...defaults,horizon:3});
  assert.deepEqual(three.cases.map(item=>item.reportId),[id(10)]);
  const expired=readCaseDiagnostics(manifest,decision,{...defaults,season:2022});
  assert.equal(expired.summary.physics.mae,null);
  assert.equal(expired.summary.covered,null);
  assert.deepEqual(expired.cases,[]);
});

test("reports unsupported candidate envelopes without substituting a model output",()=>{
  const missing=readCaseDiagnostics(manifest,decision,{...defaults,variant:"adaptive_residual",filter:"unsupported"});
  assert.equal(missing.summary.cases,6);
  assert.equal(missing.summary.candidate.count,0);
  assert.equal(missing.summary.covered,null);
  assert.equal(missing.estimate.groups,0);
  for(const row of missing.cases){
    assert.deepEqual([row.candidate,row.radius,row.gain,row.covered],[null,null,null,null]);
    assert.equal(row.status,"unsupported");
    assert.equal(row.physicalError,6);
  }
});

test("deduplicates corrected labels by date and excludes conflicting geographies and late receipts",()=>{
  const base=saneCases[0]!;
  const revision={...base,reportId:id(79),availableAt:base.targetDay+"T20:00:00.000Z",
    observedMm:45,measurementId:id(279)};
  const duplicate={...saneCases[1]!,reportId:id(42),availableAt:"2025-06-02T09:00:00.000Z",observedMm:45};
  const mixed={...saneCases[2]!,geometry:"wrong geometry",reportId:id(43)};
  const run={...manifest,cases:[...saneCases,revision,duplicate,mixed]};
  const reviewed=readCaseDiagnostics(run,decision,defaults);
  assert.deepEqual(reviewed.cases.map(item=>item.reportId),[id(2),id(4),id(79),id(8),id(7)]);
  assert.equal(reviewed.cases.find(item=>item.reportId===id(79))?.sources.profile,id(279));
  assert.equal(reviewed.cases.find(item=>item.reportId===id(2))?.observed,52);
});

test("a training result and a truncated search cannot advertise independent readiness",()=>{
  const ready={...decision,status:"review_ready"};
  const testData=readCaseDiagnostics(manifest,ready,defaults);
  assert.equal(testData.summary.justified,true);
  const training=readCaseDiagnostics(manifest,ready,{...defaults,split:"training"});
  assert.equal(training.summary.justified,false);
  const limited=readCaseDiagnostics({...manifest,truncated:true},ready,defaults);
  assert.equal(limited.summary.justified,false);
  assert.throws(()=>diagnosticsQuery.parse({...defaults,limit:61}));
  assert.throws(()=>diagnosticsQuery.parse({...defaults,after:{day:"2025-03-01",reportId:"wrong"}}));
  assert.throws(()=>diagnosticsQuery.parse({...defaults,horizon:4}));
});
