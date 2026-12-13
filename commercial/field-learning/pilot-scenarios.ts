import {z} from "zod";
import { localDate } from "../../shared/contracts/commercial";
import { DomainError } from "../core/errors";
import { runWaterBalance } from "../simulation/water-balance";
import { weather } from "../terra-brain/kernel";
import { addDays } from "./water-pilot";
import type { PilotForecast } from "./water-pilot";

export const pilotScenarioMethod="root-zone-forecast-counterfactual-v1";
export const scenarioRequest=z.object({
  reportId:z.string().regex(/^[a-f0-9]{32}$/),
  horizon:z.union([z.literal(1),z.literal(3),z.literal(7)]),
  rainPercent:z.number().int().min(0).max(150),
  irrigation:z.array(z.object({date:localDate,grossMm:z.number().min(0).max(350)}).strict()).max(7),
}).strict();
type Request=z.infer<typeof scenarioRequest>;

function rainfallSensitivity(input:Parameters<typeof runWaterBalance>[0],areaM2:number) {
  const model=runWaterBalance(input,areaM2);
  return model.scenarios.map(scenario=>({
    name:scenario.name,waterM3:scenario.volumeM3,costMinor:scenario.costMinor,feasible:scenario.feasible,
    stressDays:scenario.stressDays,depletionMm:scenario.finalDepletionMm,
    days:scenario.days.map(day=>({day:day.date,depletionMm:day.depletionMm,irrigationMm:day.grossIrrigationMm,
      rainMm:input.days.find(sample=>sample.date===day.date)!.effectiveRainMm,drainageMm:day.drainageMm,
      actualEtMm:day.actualEtMm,potentialEtMm:day.potentialEtMm})),
  }));
}
export function forecastWeatherDays(forecast:PilotForecast, horizon:Request["horizon"]) {
  const days=Array.from({length:horizon},(_,i)=>addDays(forecast.issuedOn,i+1));
  const sourceByDay=new Map(forecast.future.rows.map(value=>{
    const record=weather.parse(value);
    return [record.date,record] as const;
  }));
  const missing=days.filter(day=>!sourceByDay.has(day));
  if (missing.length) throw new DomainError("FORECAST_GAP","Bu karşılaştırma için hava günleri eksik.",422,{missing});
  return days.map(date=>{
    const row=sourceByDay.get(date)!;
    return {date,et0Mm:row.et0_mm,effectiveRainMm:row.effective_rain_mm,
      cropCoefficient:row.crop_coefficient,meanTempC:row.temperature_c};
  });
}

export function comparePilotScenarios(forecast:PilotForecast, request:Request) {
  const measuredDays=forecastWeatherDays(forecast,request.horizon);
  const days=measuredDays.map(row=>row.date);
  const schedule=new Map(request.irrigation.map(row=>[row.date,row.grossMm]));
  if (schedule.size!==request.irrigation.length || [...schedule.keys()].some(date=>!days.includes(date)))
    throw new DomainError("PLAN_DATES","Sulama günleri seçilen tahmin ufkunda ve benzersiz olmalı.",422);
  const source=forecast.balance.input;
  const adjusted=measuredDays.map(row=>({...row,effectiveRainMm:row.effectiveRainMm*request.rainPercent/100}));
  if (adjusted.some(row=>row.effectiveRainMm>350))
    throw new DomainError("FORECAST_RANGE","Yağış varsayımı bu modelin hesap aralığını aşıyor.",422);
  const soil={...source.soil,initialDepletionMm:forecast.initialMm};
  const baseline={name:"Saklanan tahmin",irrigation:forecast.irrigation.filter(row=>days.includes(row.date))};
  const alternative={name:"Alternatif",irrigation:[...schedule].sort(([a],[b])=>a.localeCompare(b))
    .map(([date,grossMm])=>({date,grossMm}))};
  const [a]=rainfallSensitivity({...source,soil,days:measuredDays,scenarios:[baseline]},forecast.balance.areaM2);
  // Keep each plan's daily weather explicit. They share the initial state and evaporative demand.
  const [b]=rainfallSensitivity({...source,soil,days:adjusted,scenarios:[alternative]},forecast.balance.areaM2);
  const subtraction=(field:"waterM3"|"costMinor"|"stressDays"|"depletionMm")=>b![field]-a![field];
  return {method:pilotScenarioMethod,reportId:request.reportId,weatherSourceId:forecast.future.id,
    nominalForecastDay:forecast.issuedOn,initialMm:forecast.initialMm,horizon:request.horizon,rainPercent:request.rainPercent,
    capacityMm:1000*(soil.fieldCapacity-soil.wiltingPoint)*soil.rootDepthM,
    waterBudgetM3:source.maxVolumeM3,costBudgetMinor:source.maxCostMinor,currency:"TRY",
    baseline:a!,alternative:b!,difference:{waterM3:subtraction("waterM3"),costMinor:subtraction("costMinor"),
      stressDays:subtraction("stressDays"),depletionMm:subtraction("depletionMm")}};
}
