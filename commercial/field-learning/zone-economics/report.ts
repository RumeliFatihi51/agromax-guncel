import { fingerprint } from "../../terra-brain/kernel";
import { economicsMethod } from "./contracts";
import type { EconomyManifest } from "./context";
import type { Candidate } from "./scenario";
import { assessScenario, weatherReferences } from "./scenario";
import { compareCandidates, findSchedules } from "./alternatives";
import { grossLiters } from "./pricing";
import { decisionComparison } from "./decisions";

export function compareToBaseline(a:Candidate,b:Candidate) {
  return {
    relativeTo:a.id,candidate:b.id,costDeltaMinor:b.bill.totalMinor-a.bill.totalMinor,waterDeltaLiters:b.bill.volumeLiters-a.bill.volumeLiters,
    centralStressDelta:b.central.stressDays-a.central.stressDays,worstStressDelta:b.risk.maxStressDays-a.risk.maxStressDays,
    etLossDeltaMm:b.risk.maxEtLossMm-a.risk.maxEtLossMm,centralDrainageDeltaMm:b.central.drainageMm-a.central.drainageMm,
    worstDrainageDeltaMm:b.risk.maxDrainageMm-a.risk.maxDrainageMm,
  };
}

export function evaluateEconomics(manifest:EconomyManifest) {
  const {conditions}=manifest;
  const baseline=assessScenario(manifest,conditions.baseline.applications,conditions.baseline.name,"baseline");
  const alternative=conditions.alternative?assessScenario(manifest,conditions.alternative.applications,conditions.alternative.name,"manual"):null;
  const reference=assessScenario(manifest,[],"Sulamasız model referansı","reference");
  const search=findSchedules(manifest);
  const rows=[baseline,...(alternative?[alternative]:[]),...search.selected];
  const eligible=rows.filter(row=>row.state==="feasible"&&row.slots.length>0).sort((a,b)=>compareCandidates(conditions.strategy,a,b));
  const primary=eligible[0]??null;
  const readyForCalendar=eligible.map(row=>row.id);
  const canWait=reference.state==="feasible"&&primary!==null&&
    reference.risk.maxStressDays<=primary.risk.maxStressDays&&reference.risk.maxEtLossMm<=primary.risk.maxEtLossMm;
  const historical=manifest.planning.payload.executed;
  return {method:economicsMethod,kind:"research_projection" as const,profile:manifest.profile.id,
    scope:manifest.planning.scope,dates:manifest.dates,starting:manifest.planning.payload.startingState,
    alternatives:rows,reference,search:{...search.dashboard,leaders:search.strategyLeaders,
      nearest:search.closest&&{constraints:search.closest.constraints,stressDays:search.closest.risk.maxStressDays}},
    verdict:{preferred:primary?.id??null,canWait,readyForCalendar,criteria:conditions.strategy,
      code:primary?"candidate_found":reference.state==="feasible"?"no_visit_required_by_constraints":"no_feasible_candidate"},
    differences:rows.slice(1).map(row=>compareToBaseline(baseline,row)),
    decisions:[...rows.slice(1),reference].map(row=>decisionComparison(manifest,baseline,row)),
    waterAndMoney:{availableLiters:conditions.limits.availableLiters,budgetMinor:conditions.limits.budgetMinor,
      meterReference:historical.map(row=>({date:row.date,liters:grossLiters(row.grossMm,manifest.planning.scope.areaM2),sourceIds:row.sourceIds}))},
    sources:{weather:weatherReferences(manifest.weather),tariff:{id:manifest.terms.id,digest:manifest.terms.digest,
      source:manifest.terms.source,labels:["water","energy","labor","setup"]},study:manifest.planning.study},
    safeguards:["weather_sensitivity_only","no_yield_or_profit_prediction","planned_rates_entered_by_user","field_confirmation_required"],
  } as const;
}
export type EconomyResult=ReturnType<typeof evaluateEconomics>;
export function computeEconomics(manifest:EconomyManifest) {
  const result=evaluateEconomics(manifest);
  return {result,resultDigest:fingerprint(result)};
}
