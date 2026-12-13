import { groupRows } from "./evaluation-support";
import { checkRootFeatures, rootFeatureOrder, rootResidualFeaturesVersion } from "./root-residual-features";
import type { RootFeatures } from "./root-residual-features";

export const adaptiveRootMethod="bounded-root-zone-residual-v1";
const clipping=15;
const maxWeight=12;
const maxCorrectionMm=25;
const floor=.025;
const epochs=85;
type Observation={id:string;group:string;features:RootFeatures;baselineMm:number;actualMm:number};
export type AdaptiveArtifact={
  method:typeof adaptiveRootMethod;
  features:typeof rootResidualFeaturesVersion;
  regularization:number;
  centers:number[];
  scales:number[];
  lower:number[];
  upper:number[];
  active:boolean[];
  weights:number[];
  correctionCapMm:number;
  groupCount:number;
};
const sum=(values:number[])=>values.reduce((total,value)=>total+value,0);
const average=(values:number[])=>sum(values)/values.length;
const clip=(value:number,lower:number,upper:number)=>Math.min(upper,Math.max(lower,value));

export function fitRootResidual(rows:Observation[],regularization:number):AdaptiveArtifact|null {
  const valid=rows.filter(row=>checkRootFeatures(row.features)&&[row.baselineMm,row.actualMm].every(Number.isFinite))
    .sort((a,b)=>a.group.localeCompare(b.group)||a.id.localeCompare(b.id));
  const groups=groupRows(valid,row=>row.group);
  if(groups.size<4||valid.length<24||regularization<.01||regularization>2) return null;
  const relative=valid.map(row=>1/(groups.size*groups.get(row.group)!.length));
  const shape=rootFeatureOrder.map((_,column)=>{
    const series=valid.map(row=>row.features.values[column]!);
    const center=sum(series.map((value,index)=>value*relative[index]!));
    const scale=Math.sqrt(sum(series.map((value,index)=>(value-center)**2*relative[index]!)));
    return {center,scale:Math.max(floor,scale),min:Math.min(...series),max:Math.max(...series),active:scale>=floor};
  });
  if(shape.filter(item=>item.active).length<2) return null;
  const matrix=valid.map(row=>[1,...shape.map((item,index)=>item.active?clip((row.features.values[index]!-item.center)/item.scale,-2.5,2.5):0)]);
  const target=valid.map(row=>clip(row.actualMm-row.baselineMm,-maxCorrectionMm,maxCorrectionMm));
  const weights=new Array<number>(rootFeatureOrder.length+1).fill(0);
  // Each geographic group contributes equally. Huber loss limits isolated boundary readings.
  for(let epoch=0;epoch<epochs;epoch++) {
    const gradient=weights.map((weight,index)=>index===0?0:weight*regularization);
    for(const [index,features] of matrix.entries()) {
      const error=clip(sum(features.map((value,column)=>value*weights[column]!))-target[index]!,-clipping,clipping);
      for(const [column,feature] of features.entries()) gradient[column]!+=error*feature*relative[index]!;
    }
    for(let column=0;column<weights.length;column++) weights[column]=clip(weights[column]!-.12*gradient[column]!,-maxWeight,maxWeight);
  }
  return {
    method:adaptiveRootMethod,features:rootResidualFeaturesVersion,regularization,centers:shape.map(item=>item.center),
    scales:shape.map(item=>item.scale),active:shape.map(item=>item.active),lower:shape.map(item=>item.min),upper:shape.map(item=>item.max),
    weights,correctionCapMm:maxCorrectionMm,groupCount:groups.size,
  };
}

export function applyRootResidual(artifact:AdaptiveArtifact,features:RootFeatures,physicalMm:number) {
  if(artifact.method!==adaptiveRootMethod||artifact.features!==rootResidualFeaturesVersion||
    !checkRootFeatures(features)||!Number.isFinite(physicalMm)||physicalMm<0||physicalMm>features.capacityMm+1e-6)return null;
  const width=rootFeatureOrder.length;
  if(artifact.weights.length!==width+1||artifact.centers.length!==width||artifact.scales.length!==width||
    artifact.lower.length!==width||artifact.upper.length!==width||artifact.active.length!==width||
    ![...artifact.weights,...artifact.centers,...artifact.scales,...artifact.lower,...artifact.upper,artifact.correctionCapMm].every(Number.isFinite)||
    artifact.correctionCapMm<=0||artifact.correctionCapMm>maxCorrectionMm||artifact.scales.some(value=>value<floor))return null;
  const valid=features.values.every((value,index)=>{
    const margin=Math.max(.025,.12*(artifact.upper[index]!-artifact.lower[index]!));
    return value>=artifact.lower[index]!-margin&&value<=artifact.upper[index]!+margin;
  });
  if(!valid)return null;
  const variation=sum(features.values.map((item,index)=>artifact.active[index]?
    clip((item-artifact.centers[index]!)/artifact.scales[index]!,-2.5,2.5)*artifact.weights[index+1]!:0));
  const correction=clip(artifact.weights[0]!+variation,-artifact.correctionCapMm,artifact.correctionCapMm);
  return clip(physicalMm+correction,0,features.capacityMm);
}

export function meanAbsoluteError(values:{observed:number;predicted:number}[]) {
  return values.length?average(values.map(row=>Math.abs(row.observed-row.predicted))):null;
}
