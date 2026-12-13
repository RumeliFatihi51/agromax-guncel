import type { Hypothesis, HypothesisKey, Manifest, Signal } from "./contracts";
import type { collectSignals } from "./signals";
import { proposalsFor } from "./protocols";

type Analysis=ReturnType<typeof collectSignals>;
type Evaluate=(key:HypothesisKey,signals:Signal[])=>Hypothesis;
const cap=18;

export function reviewEvidenceDependence(input:Manifest,analysis:Analysis,hypotheses:Hypothesis[],evaluate:Evaluate,principal:string|null) {
  const families=new Map<string,Signal[]>();
  for(const signal of analysis.signals) {
    if(signal.side!=="supports"&&signal.side!=="weakens")continue;
    const previous=families.get(signal.family)??[];
    families.set(signal.family,[...previous,signal]);
  }
  const targets=[...families.entries()].sort((a,b)=>
    Number(b[1].some(row=>row.tier==="field"))-Number(a[1].some(row=>row.tier==="field"))||
    b[1][0]!.through.localeCompare(a[1][0]!.through)||a[0].localeCompare(b[0]));
  const shifts=targets.slice(0,cap).flatMap(([family,signals])=>{
    const retained=analysis.signals.filter(signal=>signal.family!==family);
    const alternative=hypotheses.map(row=>evaluate(row.key,retained));
    const changed=alternative.flatMap(row=>{
      const before=hypotheses.find(entry=>entry.key===row.key)!;
      return before.state===row.state?[]:[{key:row.key,before:before.state,after:row.state}];
    });
    const next=proposalsFor(input,{...analysis,signals:retained},alternative).picks[0]?.protocol??null;
    if(!changed.length&&principal===next)return [];
    return [{family,from:signals.map(row=>row.from).sort()[0]!,through:signals.map(row=>row.through).sort().at(-1)!,
      tiers:[...new Set(signals.map(row=>row.tier))].sort(),referenceIds:[...new Set(signals.flatMap(signal=>signal.referenceIds))].sort(),
      changes:changed,priorityWithout:next}];
  });
  return {tested:Math.min(targets.length,cap),total:targets.length,truncated:targets.length>cap,shifts};
}
