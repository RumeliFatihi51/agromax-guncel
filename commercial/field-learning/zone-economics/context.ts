import type { SqlClient } from "../../db/store";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import { planningInput } from "../zone-reason/planning-input";
import type { ReasonScope } from "../zone-reason/context";
import { dayList, buildCoverage, latestSettings, soilAt } from "../zone-twin/coverage";
import { readAssessment } from "../zone-twin/assessments";
import type { DataReference, Weather } from "../zone-twin/contracts";
import type { CompareRequest, TariffSnapshot, Window } from "./contracts";
import { economicsMethod } from "./contracts";
import { economyError } from "./errors";
import { operatingProfile } from "./profiles";
import { activeTariff } from "./tariffs";
import { fieldClock } from "./clock";

export type Reservation={id:string;plan:string;zone:string;date:string;resource:string;startMinute:number;endMinute:number};
export type ForecastDay=Weather&{sources:DataReference[]};
type DayBlock={date:string;code:"forecast_missing"|"forecast_conflicting"|"season_limit";sources:DataReference[]};
type PlanningInput=Awaited<ReturnType<typeof planningInput>>;

export async function dayReservations(tx:SqlClient,key:ReasonScope,from:string,through:string,resource?:string) {
  const rows=await tx.query(`select id,plan_id as plan,zone_id as zone,work_on::text as date,resource,
    start_minute as "startMinute",end_minute as "endMinute"
    from field_learning.zone_economy_slots
    where org_id=$1 and (field_id=$2 or resource=$5) and work_on between $3::date and $4::date
      and state in ('pending','performed')
    order by work_on,start_minute,resource,id limit 201`,[key.scope.org,key.scope.field,from,through,resource??null]);
  if(rows.rows.length>200)throw economyError("RESOURCE_LIMIT","Bu tarih aralığında takvim denetimi kayıt sınırını aştı.",409);
  return rows.rows as unknown as Reservation[];
}

export async function loadInputs(tx:SqlClient,key:ReasonScope,handoff:string,now:string) {
  const transfer=await planningInput(tx,key,handoff,now);
  const profile=operatingProfile(key.season.profile);
  const assessment=await readAssessment(tx,key,transfer.study.assessmentId);
  if(!assessment||assessment.method!==profile.waterMethod)
    throw economyError("ASSESSMENT","Bölge su hesabının sürümü bu ürünle eşleşmiyor.",409);
  const start=transfer.payload.startingState;
  const {asOf,manifest}=assessment;
  const settings=latestSettings(manifest.receipts);
  const soil=soilAt(manifest.receipts,start.from);
  if(!settings||settings.id!==transfer.payload.source.settings||soil.state!=="present"||soil.source.id!==transfer.payload.source.soil)
    throw economyError("BALANCE_SOURCES","Doğrulanmış toprak ve sulama ayarları gerekli.",409);
  const capacity=1000*(soil.value.fieldCapacity-soil.value.wiltingPoint)*soil.value.rootDepthCm/100;
  if(soil.value.rootDepthCm!==start.rootDepthCm||Math.abs(capacity-start.capacityMm)>1e-6||
    Math.abs(capacity*settings.input.thresholdFraction-start.stressThresholdMm)>1e-6||start.firstPlanningDay!==asOf)
    throw economyError("BALANCE_MISMATCH","Plan başlangıcı doğrulanmış su hesabıyla uyuşmadı.",409);
  const coverage=buildCoverage(manifest.receipts,asOf);
  const dates=dayList(asOf,addDays(asOf,profile.calendar.maxPlanningDays-1),profile.calendar.maxPlanningDays);
  const seasonThrough=addDays(key.season.sowing,profile.calendar.maxSeasonDays-1);
  const checks=dates.map(date=>{
    const item=coverage.forecast(date);
    if(date>seasonThrough)return {date,code:"season_limit",sources:[]} satisfies DayBlock;
    if(item.state!=="present")return {date,code:item.state==="conflict"?"forecast_conflicting":"forecast_missing",sources:item.sources} satisfies DayBlock;
    return {...item.value,sources:item.sources.sort((a,b)=>a.id.localeCompare(b.id))} satisfies ForecastDay;
  });
  const firstGap=checks.findIndex(item=>"code" in item);
  const available=(firstGap<0?checks:checks.slice(0,firstGap)) as ForecastDay[];
  return {profile,transfer,
    soil:{fieldCapacity:soil.value.fieldCapacity,wiltingPoint:soil.value.wiltingPoint,rootDepthM:soil.value.rootDepthCm/100,
      initialDepletionMm:start.depletionMm,depletionFraction:settings.input.thresholdFraction},
    systemEfficiency:settings.input.efficiency,baseTemperatureC:settings.input.baseTemperature,checks,available};
}

export type EconomyManifest={
  method:typeof economicsMethod;
  profile:ReturnType<typeof operatingProfile>;
  planning:PlanningInput;
  terms:TariffSnapshot;
  conditions:Omit<CompareRequest,"request"|"boundary"|"season"|"handoff"|"tariff">;
  dates:string[];
  weather:ForecastDay[];
  soil:{fieldCapacity:number;wiltingPoint:number;rootDepthM:number;initialDepletionMm:number;depletionFraction:number};
  systemEfficiency:number;
  baseTemperatureC:number;
  reservations:Reservation[];
  clock?:ReturnType<typeof fieldClock>;
};

const byWindow=(a:Window,b:Window)=>a.date.localeCompare(b.date)||a.startMinute-b.startMinute||a.endMinute-b.endMinute;
function canonicalCompare(request:CompareRequest) {
  const {request:_,boundary,season,handoff,tariff,...conditions}=request;
  const ordered=(scenario:CompareRequest["baseline"])=>({...scenario,applications:[...scenario.applications].sort((a,b)=>a.date.localeCompare(b.date))});
  return {...conditions,baseline:ordered(conditions.baseline),alternative:conditions.alternative?ordered(conditions.alternative):null,
    depthOptionsMm:[...new Set(conditions.depthOptionsMm)].sort((a,b)=>a-b),
    limits:{...conditions.limits,windows:[...conditions.limits.windows].sort(byWindow)}};
}

export function validateCalendar(conditions:EconomyManifest["conditions"],dates:string[]) {
  const known=new Set(dates);
  for(const scenario of [conditions.baseline,conditions.alternative]) {
    if(scenario?.applications.some(item=>!known.has(item.date)))
      throw economyError("APPLICATION_DATES","Plan satırlarının tamamı seçili değerlendirme aralığında olmalı.");
  }
  const windows=conditions.limits.windows;
  for(const [index,slot] of windows.entries()) {
    const previous=windows[index-1];
    if(!known.has(slot.date))throw economyError("WINDOW_DAY","Çalışma saatinin günü seçili aralığın dışında.");
    if(previous?.date===slot.date&&previous.endMinute>slot.startMinute)
      throw economyError("WINDOW_OVERLAP","Bir günün çalışma saatleri üst üste binmemeli.");
  }
}

export async function freezeInputs(tx:SqlClient,key:ReasonScope,input:CompareRequest,now:string) {
  const {profile,transfer,available,checks,soil,systemEfficiency,baseTemperatureC}=await loadInputs(tx,key,input.handoff,now);
  const weather=available.slice(0,input.horizon);
  if(input.horizon>weather.length)
    throw economyError("FORECAST","Seçilen süre için boşluksuz bir hava tahmini gerekli.",422,
      {availableDays:available.length,days:checks.slice(0,input.horizon).filter(row=>"code" in row)});
  const dates=weather.map(row=>row.date);
  const terms=await activeTariff(tx,key,input.tariff,dates[0]!,dates.at(-1)!);
  const conditions=canonicalCompare(input);
  validateCalendar(conditions,dates);
  const reservations=await dayReservations(tx,key,dates[0]!,dates.at(-1)!,conditions.limits.resource);
  return {method:economicsMethod,profile,planning:transfer,terms,conditions,dates,weather,soil,systemEfficiency,baseTemperatureC,reservations,clock:fieldClock(now)} satisfies EconomyManifest;
}

export async function launchContext(tx:SqlClient,key:ReasonScope,handoff:string,now:string) {
  const {transfer,profile,available,checks,systemEfficiency}=await loadInputs(tx,key,handoff,now);
  const starting=transfer.payload.startingState;
  const from=starting.firstPlanningDay;
  const reservations=await dayReservations(tx,key,from,addDays(from,profile.calendar.maxPlanningDays-1));
  return {profile,transfer,starting,systemEfficiency,days:checks,supportedDays:available.length,reservations};
}

export const manifestDigest=(manifest:EconomyManifest)=>fingerprint(manifest);
