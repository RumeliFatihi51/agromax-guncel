import { z } from "zod";
import { DomainError } from "../core/errors";
import { runWaterBalance } from "../simulation/water-balance";
import { forecastWeatherDays } from "./pilot-scenarios";
import type { PilotForecast } from "./water-pilot";

export const forecastInvestigationMethod="root-zone-evidence-sensitivity-grid-v1";
const horizon=z.union([z.literal(1),z.literal(3),z.literal(7)]);
const pair = (lo:number,hi:number) => z.tuple([z.number().min(lo).max(hi),z.number().min(lo).max(hi)])
  .refine(([lower,upper])=>lower<=upper);
export const investigationInput=z.object({
  reportId:z.string().regex(/^[a-f0-9]{32}$/),
  horizon,
  initialOffsetMm:pair(-100,100).refine(([a,b])=>a<=0&&b>=0),
  effectiveRainPercent:pair(0,150).refine(([a,b])=>a<=100&&b>=100),
  etPercent:pair(70,130).refine(([a,b])=>a<=100&&b>=100),
  irrigationPercent:pair(0,150).refine(([a,b])=>a<=100&&b>=100),
}).strict();
export type InvestigationInput=z.infer<typeof investigationInput>;
export const factorNames=["initial","rain","evaporation","irrigation"] as const;
type Factor=(typeof factorNames)[number];
type Parameters=Record<Factor,number>;
type OneCase={id:string;inputs:Parameters;days:{day:string;mm:number;stressed:boolean}[];finalMm:number;
  totalIrrigationM3:number;stressDays:number;drainageMm:number};
const round=(value:number)=>Number(value.toFixed(4));
const levels=(edge:[number,number],middle:number)=>[...new Set([edge[0],middle,edge[1]])];
const nominalTune:Parameters={initial:0,rain:100,evaporation:100,irrigation:100};
const fix=(values:Record<Factor,number[]>,factor:Factor)=>({...values,[factor]:[nominalTune[factor]]});

function matrix(values:Record<Factor,number[]>) {
  const all:Parameters[]=[];
  for (const initial of values.initial) for (const rain of values.rain)
    for (const evaporation of values.evaporation) for (const irrigation of values.irrigation)
      all.push({initial,rain,evaporation,irrigation});
  return all;
}
const identity=(row:Parameters)=>factorNames.map(factor=>row[factor]).join("/");
function classify(low:number,high:number,threshold:number) {
  if (low>=threshold) return "above";
  if (high<threshold) return "below";
  return "crossing";
}
function envelope(cases:OneCase[],threshold:number) {
  const min=Math.min(...cases.map(row=>row.finalMm)),max=Math.max(...cases.map(row=>row.finalMm));
  return {min:round(min),max:round(max),width:round(max-min),state:classify(min,max,threshold),
    possibleStressDays:[Math.min(...cases.map(row=>row.stressDays)),Math.max(...cases.map(row=>row.stressDays))]};
}

export function investigateForecast(forecast:PilotForecast,input:InvestigationInput) {
  const nominal=forecastWeatherDays(forecast,input.horizon);
  const source=forecast.balance.input,soil=source.soil;
  const capacity=1000*(soil.fieldCapacity-soil.wiltingPoint)*soil.rootDepthM;
  const threshold=capacity*soil.depletionFraction;
  const limits={
    initial:levels(input.initialOffsetMm,0),
    rain:levels(input.effectiveRainPercent,100),
    evaporation:levels(input.etPercent,100),
    irrigation:levels(input.irrigationPercent,100),
  };
  if (limits.rain.some(scale=>nominal.some(row=>row.effectiveRainMm*scale/100>350)))
    throw new DomainError("INVESTIGATION_RAIN_RANGE","Yağış varsayımı hesap aralığını aşıyor.",422);
  if (limits.initial.some(offset=>forecast.initialMm+offset<0||forecast.initialMm+offset>capacity))
    throw new DomainError("INVESTIGATION_SOIL_RANGE","Başlangıç su açığı aralığı toprağın kapasitesine sığmalı.",422,
      {minOffset:-forecast.initialMm,maxOffset:capacity-forecast.initialMm});
  const sourcePlan=forecast.irrigation.filter(row=>nominal.some(day=>day.date===row.date));
  if(limits.irrigation.some(scale=>sourcePlan.some(row=>row.grossMm*scale/100>350)))
    throw new DomainError("INVESTIGATION_WATER_RANGE","Sulama varsayımı hesap aralığını aşıyor.",422);
  const table=new Map<string,OneCase>();
  for(const params of matrix(limits)) {
    const days=nominal.map(day=>({...day,effectiveRainMm:day.effectiveRainMm*params.rain/100}));
    const irrigation=sourcePlan.map(row=>({...row,grossMm:row.grossMm*params.irrigation/100}));
    const balance=runWaterBalance({...source,soil:{...soil,initialDepletionMm:forecast.initialMm+params.initial},
      scenarios:[{name:"evidence case",irrigation}],days},forecast.balance.areaM2,params.evaporation/100);
    const solution=balance.scenarios[0]!;
    const id=identity(params);
    table.set(id,{id,inputs:params,finalMm:solution.finalDepletionMm,totalIrrigationM3:solution.volumeM3,stressDays:solution.stressDays,
      drainageMm:solution.days.reduce((sum,row)=>sum+row.drainageMm,0),
      days:solution.days.map(row=>({day:row.date,mm:row.depletionMm,stressed:row.actualEtMm+1e-9<row.potentialEtMm}))});
  }
  const rows=[...table.values()];
  const full=envelope(rows,threshold);
  const fixed=factorNames.map(factor=>{
    const without=matrix(fix(limits,factor)).map(value=>table.get(identity(value))!);
    const outcome=envelope(without,threshold);
    const spread=Math.max(0,full.width-outcome.width);
    return {factor,spreadReductionMm:round(spread),fixed:outcome,caseCount:without.length,
      resolvesThreshold:full.state==="crossing"&&outcome.state!=="crossing"};
  }).sort((a,b)=>Number(b.resolvesThreshold)-Number(a.resolvesThreshold) || b.spreadReductionMm-a.spreadReductionMm ||
    factorNames.indexOf(a.factor)-factorNames.indexOf(b.factor));
  const choose=fixed.find(item=>item.resolvesThreshold||item.spreadReductionMm>=.5);
  const daily=nominal.map(({date},idx)=>{
    const values=rows.map(row=>row.days[idx]!.mm);
    const lo=Math.min(...values),hi=Math.max(...values);
    return {day:date,min:round(lo),max:round(hi),state:classify(lo,hi,threshold),
      nominal:round(table.get(identity(nominalTune))!.days[idx]!.mm)};
  });
  const byFinal=rows.slice().sort((a,b)=>a.finalMm-b.finalMm||a.id.localeCompare(b.id));
  return {
    method:forecastInvestigationMethod,reportId:input.reportId,input,issueDate:forecast.issuedOn,
    source:{weatherId:forecast.future.id,balanceId:forecast.baseId,forecastDigest:forecast.future.digest,
      initialMm:round(forecast.initialMm),capacityMm:round(capacity),thresholdMm:round(threshold)},
    summary:full,caseCount:rows.length,recommendedEvidence:choose?.factor??null,factors:fixed,daily,
    examples:{minimum:byFinal[0]!,maximum:byFinal.at(-1)!,nominal:table.get(identity(nominalTune))!},
  };
}
