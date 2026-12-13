import assert from "node:assert/strict";
import test from "node:test";
import { checkSourceAgreement } from "./source-agreement";
import { fixture } from "./water-pilot-fixture";
import { addDays } from "./water-pilot";

const {issuedOn,source}=fixture();
const previous=addDays(issuedOn,-1);
const cutoff=issuedOn+"T21:00:00Z";
const window={cutoff,day:issuedOn,dates:[previous,issuedOn],truncated:false};
const water=(value:number)=>source("irrigation","date,gross_mm\n"+previous+","+value);
const air=(et:number,rain:number,temp:number,kc=1)=>source("weather",
  "date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c\n"+previous+","+
  [et,rain,kc,temp].join(","));

test("checks the exact zero value and links both irrigation logs when one reports an application",()=>{
  const zero=water(0),applied=water(.8);
  const report=checkSourceAgreement({...window,sources:[applied,zero]});
  assert.equal(report.status,"needs_review");
  assert.equal(report.totals.compared,1);
  assert.equal(report.totals.review,1);
  assert.equal(report.issues[0]?.zeroDisagreement,true);
  assert.equal(report.issues[0]?.low.value,0);
  assert.equal(report.issues[0]?.high.value,.8);
  assert.deepEqual(report.next,{kind:"irrigation",day:previous,sourceIds:[zero.id,applied.id]});
  assert.deepEqual(report.gaps.irrigation,[issuedOn]);
  assert.equal(checkSourceAgreement({...window,sources:[zero,applied]}).digest,report.digest);
});

test("keeps station versus provider rainfall in context and preserves each issue's measurement method",()=>{
  const station=air(4,22,23);
  const provider=air(4,2,23);
  provider.metadata={...provider.metadata,origin:"provider",measurementMethod:"Bölgesel ızgara"};
  const report=checkSourceAgreement({...window,sources:[provider,station]});
  assert.equal(report.status,"different_contexts");
  assert.equal(report.totals.review,0);
  assert.equal(report.totals.context,1);
  assert.equal(report.next,null);
  assert.equal(report.issues[0]?.high.source.origin,"measurement");
  assert.equal(report.issues[0]?.low.source.method,"Bölgesel ızgara");
  assert.equal(report.issues[0]?.variable,"effective_rain_mm");
  const otherStation=air(4,2,23);
  const review=checkSourceAgreement({...window,sources:[provider,station,otherStation]});
  assert.equal(review.next?.kind,"weather");
  assert.equal(review.issues[0]?.low.source.id,otherStation.id);
  assert.equal(review.issues[0]?.high.source.id,station.id);
});

test("a difference between crop assumptions is context even if daily observations use the same station",()=>{
  const report=checkSourceAgreement({...window,sources:[air(4,3,20,1.1),air(4,3,20,.7)]});
  assert.equal(report.status,"different_contexts");
  assert.equal(report.issues[0]?.variable,"crop_coefficient");
  assert.equal(report.issues[0]?.units,"Kc");
  assert.equal(report.issues[0]?.low.value,.7);
  assert.equal(report.issues[0]?.high.value,1.1);
  assert.equal(report.issues[0]?.expectedTolerance,.1);
});

test("filters replays, late receipts, declarations, forecasts and synthetic inputs before checking agreement",()=>{
  const zero=water(0),later=water(18),fixture=water(23),declaration=water(21);
  later.availableAt=addDays(issuedOn,1)+"T01:00:00Z";
  fixture.metadata={...fixture.metadata,synthetic:true};
  declaration.metadata={...declaration.metadata,origin:"declaration"};
  const provider=source("forecast_weather",
    "date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c\n"+issuedOn+",5,10,1,20");
  const report=checkSourceAgreement({...window,sources:[zero,zero,later,fixture,declaration,provider]});
  assert.equal(report.status,"no_overlap");
  assert.equal(report.totals.compared,0);
  assert.equal(report.totals.review,0);
  assert.deepEqual(report.gaps,{irrigation:[issuedOn],weather:[previous,issuedOn]});
});

test("availability gaps are separate from overlapping values and bounded examinations are disclosed",()=>{
  const report=checkSourceAgreement({...window,sources:[water(7),water(8)]});
  assert.equal(report.status,"checked");
  assert.deepEqual(report.issues,[]);
  assert.equal(report.totals.gaps.irrigation,1);
  const bounded=checkSourceAgreement({...window,truncated:true,sources:[water(7),water(8)]});
  assert.equal(bounded.status,"partial");
  assert.equal(bounded.totals.compared,1);
  assert.notEqual(bounded.digest,report.digest);
});

test("keeps familiar duplicate copies from creating a conflicting pair and compares near tolerance boundaries",()=>{
  const sourceA=air(5,0,23);
  const sourceB=air(6.25,0,25.5);
  const sources=[sourceA,sourceB,{...sourceA}];
  const near=checkSourceAgreement({...window,sources});
  assert.deepEqual(near.issues,[]);
  assert.equal(near.totals.compared,4);
  const sourceC=air(6.3,0,25.6);
  const review=checkSourceAgreement({...window,sources:[...sources,sourceC]});
  assert.deepEqual(review.issues.map(row=>row.variable),["et0_mm","temperature_c"]);
  assert.ok(review.issues.every(row=>row.sourceCount===3));
});
