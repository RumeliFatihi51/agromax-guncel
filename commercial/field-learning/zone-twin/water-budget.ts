import type { DataReference, Irrigation, Weather } from "./contracts";
import type { DailyEvidence } from "./coverage";
import type { simulateRootZone } from "../../simulation/water-balance";

type RootDay = ReturnType<typeof simulateRootZone>[number];
type SourceDay = {date:string; weather:DailyEvidence<Weather>; irrigation:DailyEvidence<Irrigation>};
export const zoneBudgetMethod="zone-daily-conservation-v1";
export const balanceToleranceMm=0.000001;
const round=(value:number)=>Number(value.toFixed(8));
const sum=(values:number[])=>round(values.reduce((acc,value)=>acc+value,0));

export function inspectWaterBudget(input:{
  days:RootDay[]; sources:SourceDay[]; initialDepletionMm:number; capacityMm:number; areaM2:number;
  soilReference:DataReference; anchorId:string;
}) {
  const {days,sources,initialDepletionMm,capacityMm,areaM2,soilReference,anchorId}=input;
  if(!days.length)return null;
  const first=capacityMm-initialDepletionMm;
  const indexes=new Map(sources.map(item=>[item.date,item]));
  const rows=days.map((row,i)=>{
    const evidence=indexes.get(row.date);
    if(evidence?.weather.state!=="present"||evidence.irrigation.state!=="present")
      throw new Error("A published balance day requires weather and irrigation provenance.");
    const entering=i===0?first:capacityMm-days[i-1]!.depletionMm;
    const leaving=capacityMm-row.depletionMm;
    const rain=evidence.weather.value.effectiveRainMm;
    const additions=rain+row.netIrrigationMm;
    const removals=row.drainageMm+row.actualEtMm;
    const modeled=entering+additions-removals;
    const error=modeled-leaving;
    const irrigationLoss=row.grossIrrigationMm-row.netIrrigationMm;
    const { et0Mm,cropCoefficient,meanTempC }=evidence.weather.value;
    return {
      date:row.date,openingStorageMm:round(entering),closingStorageMm:round(leaving),
      openingDepletionMm:round(capacityMm-entering),closingDepletionMm:round(row.depletionMm),
      effectiveRainMm:rain,grossIrrigationMm:row.grossIrrigationMm,netIrrigationMm:round(row.netIrrigationMm),
      irrigationLossMm:round(irrigationLoss),drainageMm:round(row.drainageMm),
      appliedWaterM3:round(row.grossIrrigationMm*areaM2/1000),
      potentialEtMm:round(row.potentialEtMm),actualEtMm:round(row.actualEtMm),
      etShortfallMm:round(row.potentialEtMm-row.actualEtMm),et0Mm,cropCoefficient,meanTempC,
      differenceMm:round(error),conserved:Math.abs(error)<=balanceToleranceMm,
      recordedZero:evidence.irrigation.value.grossMm===0,
      refs:{weather:evidence.weather.sources.map(item=>item.id),irrigation:evidence.irrigation.sources.map(item=>item.id),
        soil:soilReference.id,start:anchorId},
    };
  });
  const total={
    openingStorageMm:round(first),closingStorageMm:rows.at(-1)!.closingStorageMm,
    effectiveRainMm:sum(rows.map(row=>row.effectiveRainMm)),
    grossIrrigationMm:sum(rows.map(row=>row.grossIrrigationMm)),
    netIrrigationMm:sum(rows.map(row=>row.netIrrigationMm)),
    irrigationLossMm:sum(rows.map(row=>row.irrigationLossMm)),
    appliedWaterM3:sum(rows.map(row=>row.appliedWaterM3)),
    drainageMm:sum(rows.map(row=>row.drainageMm)),
    actualEtMm:sum(rows.map(row=>row.actualEtMm)),
    potentialEtMm:sum(rows.map(row=>row.potentialEtMm)),
    etShortfallMm:sum(rows.map(row=>row.etShortfallMm)),
  };
  const expected=total.openingStorageMm+total.effectiveRainMm+total.netIrrigationMm-total.drainageMm-total.actualEtMm;
  const tolerance=balanceToleranceMm*rows.length;
  const residual=round(expected-total.closingStorageMm);
  const verified=rows.every(row=>row.conserved)&&Math.abs(residual)<=tolerance;
  return {method:zoneBudgetMethod,from:rows[0]!.date,through:rows.at(-1)!.date,
    toleranceMm:balanceToleranceMm,intervalToleranceMm:tolerance,verified,residualMm:residual,total,rows};
}
