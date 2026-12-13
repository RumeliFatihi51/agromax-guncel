import assert from "node:assert/strict";
import test from "node:test";
import { applyRootResidual,fitRootResidual } from "./adaptive-fitter";
import { studyRootResidual } from "./adaptive-study";
import { rootFeatures,rootResidualFeaturesVersion } from "./root-residual-features";
import type { RootFeatures } from "./root-residual-features";
import type { BacktestRow } from "./water-backtest";
import { calculatePilot } from "./water-pilot";
import { fixture } from "./water-pilot-fixture";

function features(index:number):RootFeatures {
  return {method:rootResidualFeaturesVersion,capacityMm:150,values:[.24+(index%7)*.06,.2+(index%5)*.055,
    .05+(index%3)*.05,0,.2+(index%4)*.1,0]};
}
function rows(phase:string,years:number[],x:number) {
  const rows:BacktestRow[]=[];
  for (const season of years) for(let field=0;field<14;field++) for(let count=0;count<5;count++) {
    const issuedOn=(season+1)+"-05-"+String(count+1).padStart(2,"0");
    const targetDay=(season+1)+"-05-"+String(count+2).padStart(2,"0");
    const vector=features(field*6+count);
    const observedMm=55+30*vector.values[0]!-12*vector.values[2]!+15*vector.values[1]!;
    const longitude=x+field*.35;
    rows.push({field:phase+field,reportId:phase+season+"/"+field+"/"+count,geometry:"fixture",
      footprint:[longitude,41,longitude+.01,41.01],season,issueDay:issuedOn,targetDay,
      availableAt:targetDay+"T16:00:00Z",horizon:1,observedMm,physicalMm:54,persistenceMm:50,candidates:[55],
      measurementId:phase+field+"/"+count,irrigationId:phase+"irrigation",features:vector});
  }
  return rows;
}
const reviewLimits={minimumGainMm:1,maximumAbsBiasMm:12,minimumCoverage:.7,maximumIntervalWidthMm:90};
const design={train:rows("training",[2019],5),calibration:rows("calibration",[2020],13),
  interval:rows("range",[2021],20),holdout:rows("held",[2023,2024],30),modelIndex:0,
  limits:reviewLimits,identity:"tested deterministic candidate",truncated:false};

test("uses only forecast-time features and refuses extrapolation outside the observed envelope",()=>{
  const core=fixture();
  const original=calculatePilot(core.input).forecast!;
  assert.equal(rootFeatures(original,7)?.values.length,6);
  assert.equal(rootFeatures({...original,initialMm:999},3),null);
  assert.equal(rootFeatures({...original,future:{...original.future,rows:original.future.rows.slice(1)}},7),null);
  const fit=fitRootResidual(design.train.map(row=>({id:row.reportId,group:row.field,features:row.features!,
    baselineMm:55,actualMm:row.observedMm})),.12);
  assert.ok(fit);
  const current=applyRootResidual(fit,features(2),55);
  assert.ok(current!==null&&current>55&&current<=80);
  assert.equal(applyRootResidual(fit,{...features(2),values:[.95,.15,.15,0,.4,0]},55),null);
});

test("learns a conditional correction from independent phases and does not train from the final labels",()=>{
  const training=studyRootResidual(design);
  assert.equal(training.status,"review_ready");
  assert.ok(training.artifact);
  assert.ok(training.modelError!<training.etError!);
  assert.equal(training.heldOut,140);
  assert.ok(training.variation.point!>1);
  const inverted=studyRootResidual({...design,holdout:design.holdout.map(row=>({...row,observedMm:160-row.observedMm}))});
  assert.notEqual(inverted.status,"review_ready");
  assert.deepEqual(inverted.grid,training.grid);
  assert.deepEqual(inverted.evidence.training,training.evidence.training);
  assert.equal(studyRootResidual({...design,truncated:true}).status,"needs_data");
  const lowSupport=studyRootResidual({...design,holdout:design.holdout.map((row,index)=>index<60?row:{...row,features:null})});
  assert.equal(lowSupport.status,"needs_data");
});
