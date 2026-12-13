import { pairedErrorSupport } from "./evaluation-support";
import { geographicGroups,geographicBlock } from "./geography";
import { adaptiveRootMethod,applyRootResidual,fitRootResidual,meanAbsoluteError } from "./adaptive-fitter";
import type { AdaptiveArtifact } from "./adaptive-fitter";
import { checkRootFeatures } from "./root-residual-features";
import type { RootFeatures } from "./root-residual-features";
import type { BacktestRow,ReviewLimits } from "./water-backtest";

type FitRow=BacktestRow&{features:RootFeatures;estimate:number};
const lambdas=[.04,.12,.36,1.05];
const minimumCalibration=18;
const minimumTraining=40;
const reservedCoverage=.75;
const error=(rows:{observedMm:number;value:number}[])=>meanAbsoluteError(rows.map(row=>({observed:row.observedMm,predicted:row.value})));

function score(artifact:AdaptiveArtifact,rows:FitRow[]) {
  return rows.flatMap(row=>{
    const value=applyRootResidual(artifact,row.features,row.estimate);
    return value===null?[]:[{...row,value}];
  });
}
function select(rows:BacktestRow[],modelIndex:number) {
  return rows.flatMap((row):FitRow[]=>checkRootFeatures(row.features)&&Number.isFinite(row.candidates[modelIndex]) ?
    [{...row,features:row.features,estimate:row.candidates[modelIndex]!}]:[]);
}
function quantile(errors:number[]) {
  const sorted=errors.slice().sort((a,b)=>a-b);
  return sorted[Math.ceil((sorted.length+1)*.80)-1]??null;
}

export function studyRootResidual(input:{
  train:BacktestRow[];calibration:BacktestRow[];interval:BacktestRow[];holdout:BacktestRow[];
  modelIndex:number;limits:ReviewLimits;identity:string;truncated:boolean;
}) {
  const training=select(input.train,input.modelIndex), calibration=select(input.calibration,input.modelIndex);
  const calibrationGroups=new Set(geographicGroups(calibration).values()).size;
  const groups=geographicGroups(training);
  const trials=training.length>=minimumTraining&&calibration.length>=minimumCalibration&&calibrationGroups>=4 ?
    lambdas.flatMap(regularization=>{
      const artifact=fitRootResidual(training.map(row=>({id:row.reportId,group:groups.get(row.field)??geographicBlock(row.footprint),
        features:row.features,baselineMm:row.estimate,actualMm:row.observedMm})),regularization);
      if(!artifact)return [];
      const accepted=score(artifact,calibration);
      // Score all candidates over the same cases. Unsupported feature ranges fall back to the unchanged ET model.
      const predictions=new Map(accepted.map(row=>[row.reportId,row.value]));
      const loss=error(calibration.map(row=>({...row,value:predictions.get(row.reportId)??row.estimate})))!;
      return [{artifact,loss,supported:accepted.length}];
    }).filter(trial=>trial.supported>=calibration.length*reservedCoverage).sort((a,b)=>a.loss-b.loss||b.artifact.regularization-a.artifact.regularization) : [];
  const selected=trials[0]??null;
  const held=select(input.holdout,input.modelIndex);
  const tested=selected?score(selected.artifact,held):[];
  const intervalSet=selected?score(selected.artifact,select(input.interval,input.modelIndex)):[];
  const radiusMm=intervalSet.length>=20?quantile(intervalSet.map(row=>Math.abs(row.value-row.observedMm))):null;
  const support=input.holdout.length ? tested.length/input.holdout.length : null;
  const half=radiusMm!==null ? tested.filter(row=>Math.abs(row.value-row.observedMm)<=radiusMm).length : 0;
  const coverage=tested.length&&radiusMm!==null?half/tested.length:null;
  const blocks=geographicGroups(tested);
  const supportByGroup=new Set(blocks.values()).size;
  const fieldSeasons=new Set(tested.map(row=>row.field+"/"+row.season)).size;
  const seasons=new Set(tested.map(row=>row.season)).size;
  const modelError=error(tested);
  const etError=error(tested.map(row=>({...row,value:row.estimate})));
  const physicalError=error(tested.map(row=>({...row,value:row.physicalMm})));
  const referenceError=error(tested.map(row=>({...row,value:row.persistenceMm})));
  const bias=tested.length?tested.reduce((sum,row)=>sum+row.value-row.observedMm,0)/tested.length:null;
  const base=tested.map(row=>({id:row.reportId,group:blocks.get(row.field)??geographicBlock(row.footprint),actual:row.observedMm,
    candidate:row.value,reference:row.estimate}));
  const variation=pairedErrorSupport(base,input.identity);
  const adequate=!input.truncated&&selected!==null&&tested.length>=50&&fieldSeasons>=10&&seasons>=2&&supportByGroup>=4&&
    support!==null&&support>=reservedCoverage&&coverage!==null&&radiusMm!==null;
  const {limits}=input;
  const verified=adequate&&Math.min(etError!,physicalError!,referenceError!)-modelError!>=limits.minimumGainMm&&
    (variation.point??0)>0&&variation.groupsWorse<=variation.groupsBetter&&Math.abs(bias!)<=limits.maximumAbsBiasMm&&
    coverage!>=limits.minimumCoverage&&2*radiusMm!<=limits.maximumIntervalWidthMm;
  return {
    method:adaptiveRootMethod,status:!adequate?"needs_data":verified?"review_ready":"rejected",
    uniqueTraining:training.length,trainingGroups:new Set(groups.values()).size,calibration:calibration.length,calibrationGroups,
    interval:intervalSet.length,heldOut:input.holdout.length,scored:tested.length,support,seasons,fieldSeasons,supportByGroup,
    modelError,etError,physicalError,referenceError,bias,variation,
    uncertainty:radiusMm!==null?{radiusMm,coverage}:null,
    grid:trials.map(({artifact,loss,supported})=>({regularization:artifact.regularization,loss,supported})),
    artifact:verified?selected!.artifact:null,
    evidence:{
      training:training.map(row=>row.reportId),
      calibration:calibration.map(row=>row.reportId),
      evaluation:tested.map(row=>({report:row.reportId,measurement:row.measurementId})),
    },
  };
}
