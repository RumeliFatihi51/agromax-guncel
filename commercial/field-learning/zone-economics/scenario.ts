import { simulateRootZone } from "../../simulation/water-balance";
import { fingerprint } from "../../terra-brain/kernel";
import type { Application } from "./contracts";
import type { EconomyManifest, ForecastDay } from "./context";
import type { Appointment, Violation } from "./scheduling";
import { limitingFactors, requestAppointment } from "./scheduling";
import { applyWeatherCases, summarizeWater, waterCaseCatalog } from "./water-cases";
import { applicationBill, combineBills, grossLiters, priceEnvelope } from "./pricing";

const canonicalDepth=(value:number)=>Math.round(value*1000)/1000;
const budgetTolerance=1e-6;
export const scenarioBasis="pinned-root-state-three-weather-cases-v1";
export function scenarioCalendar(value:Appointment[]) {
  return value.map(row=>({date:row.date,depthMm:row.depthMm,resource:row.resource,startMinute:row.startMinute,endMinute:row.endMinute}));
}

export function assessScenario(manifest:EconomyManifest,applications:Application[],label:string,domain:"baseline"|"manual"|"searched"|"reference") {
  const ordered=[...applications].sort((a,b)=>a.date.localeCompare(b.date)).map(row=>({...row,depthMm:canonicalDepth(row.depthMm)}));
  const positions=ordered.map(row=>requestAppointment(row,manifest));
  const slots=positions.flatMap(item=>item.slot??[]);
  const rates=manifest.terms.rates;
  const areaM2=manifest.planning.scope.areaM2;
  const bill=combineBills(ordered.flatMap(row=>{
    const litres=grossLiters(row.depthMm,areaM2);
    return litres?[applicationBill(litres,rates)]:[];
  }));
  const constraints=[...positions.flatMap(item=>item.errors),
    ...limitingFactors(ordered,manifest.conditions.limits,bill.volumeLiters,bill.totalMinor)];
  const scenarios=waterCaseCatalog(manifest.conditions.sensitivity);
  const weather=applyWeatherCases(manifest.weather,scenarios);
  const applicationsByDay=ordered.map(item=>({date:item.date,grossMm:item.depthMm}));
  const traces=weather.map(({name,conditions,days})=>{
    const data=simulateRootZone({
      soil:manifest.soil,days,systemEfficiency:manifest.systemEfficiency,baseTemperatureC:manifest.baseTemperatureC,
    },applicationsByDay,conditions.etMultiplier);
    return summarizeWater(name,conditions,manifest,days,data);
  });
  const center=traces.find(row=>row.name==="reference")!;
  const risk=riskSummary(traces);
  const gates=manifest.conditions.limits;
  if(gates.worstStressDays!==null&&risk.maxStressDays>gates.worstStressDays)
    constraints.push({code:"stress_limit",limit:gates.worstStressDays,actual:risk.maxStressDays} satisfies Violation);
  if(gates.worstDrainageMm!==null&&risk.maxDrainageMm>gates.worstDrainageMm+budgetTolerance)
    constraints.push({code:"drainage_limit",limit:gates.worstDrainageMm,actual:risk.maxDrainageMm} satisfies Violation);
  const acceptable=traces.every(row=>row.verifiedMass);
  const sign=fingerprint({scope:manifest.planning.scope,case:scenarioBasis,
    handoff:manifest.planning.digest,tariff:manifest.terms.digest,calendar:scenarioCalendar(slots),applications:ordered,label,domain});
  const price=priceEnvelope(ordered.map(row=>grossLiters(row.depthMm,areaM2)).filter(Boolean),rates,manifest.conditions.sensitivity.priceVariationPercent);
  if(gates.budgetMode==="high_price"&&price.maxMinor>gates.budgetMinor&&bill.totalMinor<=gates.budgetMinor)
    constraints.push({code:"high_price_budget",limit:gates.budgetMinor,actual:price.maxMinor});
  return {id:sign,label,domain,applications:ordered,slots,bill,traces,central:center.summary,risk,price,constraints,
    integrity:acceptable,state:acceptable&&constraints.length===0?"feasible":"restricted"} as const;
}
export type Candidate=ReturnType<typeof assessScenario>;

function riskSummary(traces:ReturnType<typeof summarizeWater>[]) {
  const rows=traces.map(item=>item.summary);
  const min=(select:(row:typeof rows[number])=>number)=>Math.min(...rows.map(select));
  const max=(select:(row:typeof rows[number])=>number)=>Math.max(...rows.map(select));
  return {
    minStressDays:min(row=>row.stressDays),maxStressDays:max(row=>row.stressDays),
    minFinalDepletionMm:min(row=>row.finalDepletionMm),maxFinalDepletionMm:max(row=>row.finalDepletionMm),
    minDrainageMm:min(row=>row.drainageMm),maxDrainageMm:max(row=>row.drainageMm),
    maxEtLossMm:max(row=>row.etLossMm),maxDaysBeyondThreshold:max(row=>row.daysBeyondThreshold),
  };
}

export function weatherReferences(days:ForecastDay[]) {
  return days.map(row=>({date:row.date,entries:row.sources.map(item=>({
    id:item.id,digest:item.digest,name:item.name,method:item.method,
    scope:item.scope,recordedAt:item.importedAt,issuedOn:item.observedOn,
  }))}));
}
