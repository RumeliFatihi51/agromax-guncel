import type { simulateRootZone } from "../../simulation/water-balance";
import type { Weather } from "../zone-twin/contracts";
import type { EconomyManifest } from "./context";
import type { CompareRequest } from "./contracts";
import { stressTolerance } from "./pricing";

export const waterBalanceTolerance=1e-6;
type Row=ReturnType<typeof simulateRootZone>[number];
type CaseName="dry"|"reference"|"wet";
type Conditions={rainPercent:number;etMultiplier:number};
const precise=(value:number)=>Math.round(value*1e6)/1e6;

export function waterCaseCatalog(sensitivity:CompareRequest["sensitivity"]) {
  return [
    {name:"dry" as const,conditions:{rainPercent:sensitivity.dryRainPercent,etMultiplier:1+sensitivity.etVariationPercent/100}},
    {name:"reference" as const,conditions:{rainPercent:100,etMultiplier:1}},
    {name:"wet" as const,conditions:{rainPercent:sensitivity.wetRainPercent,etMultiplier:1-sensitivity.etVariationPercent/100}},
  ];
}

export function applyWeatherCases(days:Weather[],catalog:ReturnType<typeof waterCaseCatalog>) {
  return catalog.map(({name,conditions})=>({name,conditions,days:days.map(row=>({
    date:row.date,et0Mm:row.et0Mm,cropCoefficient:row.cropCoefficient,meanTempC:row.meanTempC,
    effectiveRainMm:Math.min(350,precise(row.effectiveRainMm*conditions.rainPercent/100)),
  }))}));
}

export function summarizeWater(name:CaseName,conditions:Conditions,manifest:EconomyManifest,weather:Weather[],trace:Row[]) {
  const area=manifest.planning.scope.areaM2;
  const capacity=1000*(manifest.soil.fieldCapacity-manifest.soil.wiltingPoint)*manifest.soil.rootDepthM;
  const limit=capacity*manifest.soil.depletionFraction;
  let openingStore=capacity-manifest.soil.initialDepletionMm;
  let maxResidual=0;
  const days=trace.map((day,i)=>{
    const expected=weather[i]!.effectiveRainMm;
    const closingStore=capacity-day.depletionMm;
    const residual=openingStore+expected+day.netIrrigationMm-day.drainageMm-day.actualEtMm-closingStore;
    maxResidual=Math.max(maxResidual,Math.abs(residual));
    const stressed=day.potentialEtMm-day.actualEtMm>stressTolerance;
    const value={date:day.date,grossMm:day.grossIrrigationMm,netMm:precise(day.netIrrigationMm),effectiveRainMm:expected,
      potentialEtMm:precise(day.potentialEtMm),actualEtMm:precise(day.actualEtMm),drainageMm:precise(day.drainageMm),
      openingStoreMm:precise(openingStore),closingStoreMm:precise(closingStore),remainingDeficitMm:precise(day.depletionMm),
      stressed,thresholdExceeded:day.depletionMm>limit+stressTolerance,budgetResidualMm:residual};
    openingStore=closingStore;
    return value;
  });
  const totals=days.reduce((sum,row)=>({
    stressDays:sum.stressDays+Number(row.stressed),daysBeyondThreshold:sum.daysBeyondThreshold+Number(row.thresholdExceeded),
    etLossMm:sum.etLossMm+Math.max(0,row.potentialEtMm-row.actualEtMm),
    drainageMm:sum.drainageMm+row.drainageMm,rainMm:sum.rainMm+row.effectiveRainMm,
    actualEtMm:sum.actualEtMm+row.actualEtMm,netMm:sum.netMm+row.netMm,
  }),{stressDays:0,daysBeyondThreshold:0,etLossMm:0,drainageMm:0,rainMm:0,actualEtMm:0,netMm:0});
  const summary={...totals,drainageMm:precise(totals.drainageMm),actualEtMm:precise(totals.actualEtMm),
    etLossMm:precise(totals.etLossMm),peakDepletionMm:Math.max(...days.map(row=>row.remainingDeficitMm)),
    finalDepletionMm:days.at(-1)!.remainingDeficitMm,netVolumeM3:precise(totals.netMm*area/1000)};
  const verifiedMass=days.length===weather.length&&maxResidual<=waterBalanceTolerance&&
    days.every(row=>row.closingStoreMm>=-waterBalanceTolerance&&row.closingStoreMm<=capacity+waterBalanceTolerance&&
      Number.isFinite(row.budgetResidualMm));
  return {name,conditions,thresholdMm:precise(limit),verifiedMass,maxResidualMm:maxResidual,summary,days};
}
