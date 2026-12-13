import { clusteredBinarySupport,groupRows } from "./evaluation-support";
import type { BinaryRow } from "./evaluation-support";

export type RegionalExpected = {
  group:string;
  field:string;
  cohort:string;
  protocol:string;
  expected:0|1;
  prediction:0|1;
  baseline:0|1;
};
const difference=(bounds:{low:number;high:number}|null)=>bounds?.low??null;

export function reportRegionalRobustness(rows:RegionalExpected[],identity:string) {
  const support=clusteredBinarySupport(rows.map(row=>({
    group:row.group,expected:row.expected,candidate:row.prediction,reference:row.baseline,
  })),identity);
  const bySource=[...groupRows(rows,row=>JSON.stringify([row.cohort,row.protocol])).values()]
    .sort((a,b)=>b.length-a.length||a[0]!.cohort.localeCompare(b[0]!.cohort)||a[0]!.protocol.localeCompare(b[0]!.protocol))
    .map(group=>{
      const sample:BinaryRow[]=group.map(row=>({group:row.group,expected:row.expected,candidate:row.prediction,reference:row.baseline}));
      return {cohort:group[0]!.cohort,protocol:group[0]!.protocol,cases:group.length,fields:new Set(group.map(row=>row.field)).size,
        ...clusteredBinarySupport(sample,identity+"/"+group[0]!.cohort+"/"+group[0]!.protocol)};
    });
  return {support,bySource,stableLowerGain:difference(support.band)};
}

type Metrics={requested:number;comparable:number;fields:number;blocks:number;candidateCoverage:number|null;visitsCoverage:number|null;
  candidate:{ positives:number; negatives:number; balancedError:number|null }; baseline:{ balancedError:number|null }};
type Cohort={cohort:string;protocol:string;metrics:Metrics};

function enough(report:Metrics) {
  return report.comparable>=12 && report.fields>=4 && report.blocks>=3 &&
    report.candidate.positives>=4 && report.candidate.negatives>=4 &&
    (report.candidateCoverage??0)>=.7 && (report.visitsCoverage??0)>=.6 &&
    report.candidate.balancedError!==null && report.baseline.balancedError!==null;
}
export function compareRegionalPeriods(recent:Cohort[],prior:Cohort[]) {
  const key=(row:Cohort)=>JSON.stringify([row.cohort,row.protocol]);
  const previous=new Map(prior.map(row=>[key(row),row.metrics]));
  const stableSupport=recent.flatMap(({metrics:current,cohort,protocol})=>{
    const reference=previous.get(key({metrics:current,cohort,protocol}));
    if (!enough(current)||!reference||!enough(reference)) return [];
    const increase=current.candidate.balancedError!-reference.candidate.balancedError!;
    const vsBaseline=current.candidate.balancedError!-current.baseline.balancedError!;
    return [{cohort,protocol,old:reference.candidate.balancedError,new:current.candidate.balancedError,
      currentReference:current.baseline.balancedError,delta:increase,currentCases:current.comparable,oldCases:reference.comparable,
      review:increase>=.12 && vsBaseline>=.05}];
  });
  return {stableSupport,comparableCohorts:stableSupport.length,reviewCohorts:stableSupport.filter(row=>row.review).length};
}
