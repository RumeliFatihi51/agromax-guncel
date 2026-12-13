import type { EconomyManifest } from "./context";
import type { Candidate } from "./scenario";

type Case=Candidate["traces"][number]["name"];
type Section={
  weatherCase:Case;from:string;through:string;extraCostMinor:number;
  stressDaysAvoided:number;extraWaterLiters:number;drainageDifferenceMm:number;
  endOfWindowDeficitDifferenceMm:number;costPerAvoidedStressDayMinor:number|null;
};

export function decisionComparison(input:EconomyManifest,baseline:Candidate,other:Candidate) {
  const extraCostMinor=other.bill.totalMinor-baseline.bill.totalMinor;
  const extraWaterLiters=other.bill.volumeLiters-baseline.bill.volumeLiters;
  const sections=baseline.traces.map(reference=>{
    const matched=other.traces.find(row=>row.name===reference.name)!;
    const stressDaysAvoided=reference.summary.stressDays-matched.summary.stressDays;
    return {weatherCase:reference.name,from:input.dates[0]!,through:input.dates.at(-1)!,extraCostMinor,
      stressDaysAvoided,extraWaterLiters,drainageDifferenceMm:matched.summary.drainageMm-reference.summary.drainageMm,
      endOfWindowDeficitDifferenceMm:matched.summary.finalDepletionMm-reference.summary.finalDepletionMm,
      costPerAvoidedStressDayMinor:extraCostMinor>0&&stressDaysAvoided>0?Math.round(extraCostMinor/stressDaysAvoided):null,
    } satisfies Section;
  });
  const cap=input.conditions.limits.budgetMinor;
  const priceExposure={
    status:other.price.minMinor>cap?"above_all_prices":other.price.baseMinor>cap?"above_base_price":
      other.price.maxMinor>cap?"price_sensitive":"within_tested_prices",
    headroomMinor:cap-other.price.baseMinor,budgetMinor:cap,highCostMinor:other.price.maxMinor,
  } as const;
  const core={risk:other.risk.maxStressDays-baseline.risk.maxStressDays,cost:extraCostMinor,water:extraWaterLiters,
    drainage:other.risk.maxDrainageMm-baseline.risk.maxDrainageMm};
  const values=Object.values(core);
  const judgment=other.state!=="feasible"?"restricted":baseline.state!=="feasible"?"baseline_restricted":
    values.every(value=>value===0)?"parity":values.every(value=>value<=0)?"lower_tradeoff":
      values.every(value=>value>=0)?"higher_tradeoff":"different_tradeoffs";
  return {candidate:other.id,baseline:baseline.id,judgment,caseSections:sections,priceExposure,
    basis:"same_days_and_root_state" as const};
}
