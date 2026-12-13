import { fingerprint } from "../../terra-brain/kernel";
import type { Rates, RecordedCost } from "./contracts";
import { economyError } from "./errors";

export type Bill={
  currency:"TRY";waterMinor:number;energyMinor:number;laborMinor:number;setupMinor:number;totalMinor:number;
  volumeLiters:number;energyWh:number;workMinutes:number;laborMinutes:number;
};

const roundHalfUp=(value:number)=>Math.floor(value+.5+1e-9);

function integerOperand(value:number) {
  if(!Number.isSafeInteger(value)||value<0)
    throw economyError("UNIT_RANGE","Fiyatlandırılan miktar güvenli tam sayı aralığının dışında.");
  return BigInt(value);
}
function safeInteger(value:bigint) {
  const numeric=Number(value);
  if(!Number.isSafeInteger(numeric))throw economyError("MONEY_RANGE","Plan gideri güvenli hesap aralığını aşıyor.");
  return numeric;
}

export function chargeFor(quantity:number,rate:number,divisor:number) {
  const unit=integerOperand(divisor);
  if(unit===0n)throw economyError("UNIT_DIVISOR","Fiyat biriminin böleni sıfır olamaz.");
  const cost=integerOperand(quantity)*integerOperand(rate);
  return safeInteger((cost*2n+unit)/(unit*2n));
}

function ceilingUnits(quantity:number,rate:number,divisor:number) {
  const unit=integerOperand(divisor);
  const cost=integerOperand(quantity)*integerOperand(rate);
  return safeInteger((cost+unit-1n)/unit);
}
export const grossLiters=(depthMm:number,areaM2:number)=>roundHalfUp(depthMm*areaM2);
export const stressTolerance=1e-9;
export const billMethod="per-visit-exact-units-v1";
export function applicationBill(volumeLiters:number,rates:Rates) {
  if(!Number.isSafeInteger(volumeLiters)||volumeLiters<=0)throw economyError("DEPTH_VOLUME","Uygulama miktarı litre hassasiyetinde pozitif olmalı.");
  const energyWh=chargeFor(volumeLiters,rates.pumpWatts,rates.flowLitersPerHour);
  const workMinutes=ceilingUnits(volumeLiters,60,rates.flowLitersPerHour)+rates.setupMinutes;
  const laborMinutes=workMinutes*rates.laborPeople;
  const waterMinor=chargeFor(volumeLiters,rates.waterMinorPerM3,1000);
  const energyMinor=chargeFor(energyWh,rates.energyMinorPerKWh,1000);
  const laborMinor=chargeFor(laborMinutes,rates.laborMinorPerHour,60);
  const setupMinor=rates.setupMinorPerApplication;
  const totalMinor=safeInteger(integerOperand(waterMinor)+integerOperand(energyMinor)+integerOperand(laborMinor)+integerOperand(setupMinor));
  return {currency:"TRY" as const,waterMinor,energyMinor,laborMinor,setupMinor,totalMinor,
    volumeLiters,energyWh,workMinutes,laborMinutes} satisfies Bill;
}

export function combineBills(values:Bill[]) {
  const total=values.reduce((sum,value)=>({
    currency:"TRY" as const,waterMinor:sum.waterMinor+value.waterMinor,energyMinor:sum.energyMinor+value.energyMinor,
    laborMinor:sum.laborMinor+value.laborMinor,setupMinor:sum.setupMinor+value.setupMinor,totalMinor:sum.totalMinor+value.totalMinor,
    volumeLiters:sum.volumeLiters+value.volumeLiters,energyWh:sum.energyWh+value.energyWh,
    workMinutes:sum.workMinutes+value.workMinutes,laborMinutes:sum.laborMinutes+value.laborMinutes,
  }),{currency:"TRY" as const,waterMinor:0,energyMinor:0,laborMinor:0,setupMinor:0,totalMinor:0,volumeLiters:0,
    energyWh:0,workMinutes:0,laborMinutes:0});
  if(Object.entries(total).some(([key,value])=>key!=="currency"&&!Number.isSafeInteger(value)))
    throw economyError("BILL_TOTAL_RANGE","Birleşik masraflar güvenli tam sayı aralığını aşıyor.");
  return total;
}

export function priceEnvelope(volumes:number[],rates:Rates,variation:number) {
  const reprice=(percent:number)=>({
    ...rates,waterMinorPerM3:chargeFor(rates.waterMinorPerM3,percent,100),
    energyMinorPerKWh:chargeFor(rates.energyMinorPerKWh,percent,100),laborMinorPerHour:chargeFor(rates.laborMinorPerHour,percent,100),
  });
  const costs=[100-variation,100,100+variation].map(factor=>combineBills(volumes.map(volume=>applicationBill(volume,reprice(factor)))).totalMinor);
  return {basis:"unit_rates_variation" as const,minMinor:costs[0]!,baseMinor:costs[1]!,maxMinor:costs[2]!,variationPercent:variation};
}

export function actualBill(costs:RecordedCost[],accounting:"complete"|"partial") {
  const indexed={water:0,energy:0,labor:0,setup:0,other:0};
  for(const cost of costs)indexed[cost.category]+=cost.minor;
  const statedMinor=Object.values(indexed).reduce((a,b)=>a+b,0);
  const proofKinds=[...new Set(costs.map(row=>row.proof))].sort();
  return {currency:"TRY" as const,known:costs.length>0,accounting,statedMinor,
    comparableMinor:accounting==="complete"?statedMinor:null,lineCount:costs.length,breakdown:indexed,proofKinds,
    fingerprint:fingerprint(costs)};
}
