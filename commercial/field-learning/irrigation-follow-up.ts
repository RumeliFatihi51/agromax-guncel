import { runWaterBalance } from "../simulation/water-balance";
import { irrigation, weather } from "../terra-brain/kernel";
import { localDay } from "./engine";
import { forecastWeatherDays } from "./pilot-scenarios";
import { addDays, measuredRootDepletion } from "./water-pilot";
import type { PilotForecast, PilotSource } from "./water-pilot";
import type { searchPilotIrrigation } from "./irrigation-search";

export const irrigationFollowUpMethod = "root-zone-plan-outcome-v1";
export type IrrigationExperiment = {
  id:string;
  forecast:PilotForecast;
  search:ReturnType<typeof searchPilotIrrigation>;
  savedAt:string;
  synthetic:boolean;
};
type DailyModel = ReturnType<typeof forecastWeatherDays>[number];
type Sources = { irrigation:string[]; weather:string[]; rootProfile:string|null };
type MatchedDay = {
  day:string;
  expectedRainMm:number;
  expectedEt0Mm:number;
  actualRainMm:number|null;
  actualEt0Mm:number|null;
  appliedMm:number|null;
  irrigationSource:string|null;
  weatherSource:string|null;
};
type FollowupStatus = "fixture"|"waiting"|"missing_irrigation"|"missing_profile"|"different_calendar"|"matched"|"matched_missing_weather";

function latestKnown(sources:PilotSource[], cutoff:string, firstTarget:string) {
  return sources.filter(source=>!source.metadata.synthetic && source.metadata.permissionConfirmed &&
    source.metadata.measurementMethod && Date.parse(source.availableAt)<=Date.parse(cutoff) &&
    source.metadata.observedOn<=cutoff.slice(0,10) && source.metadata.observedOn>=firstTarget)
    .sort((a,b)=>b.availableAt.localeCompare(a.availableAt) || b.id.localeCompare(a.id));
}

function knownDayValues(sources:PilotSource[], days:string[]) {
  const wanted=new Set(days);
  const applications=new Map<string,{grossMm:number; id:string}>();
  const actualWeather=new Map<string,{data:DailyModel; id:string}>();
  for (const source of sources) {
    if (source.kind==="irrigation" && source.metadata.origin==="measurement") {
      for (const entry of source.rows) {
        const parsed=irrigation.safeParse(entry);
        if (!parsed.success) continue;
        const {date,gross_mm}=parsed.data;
        if (wanted.has(date) && date<=source.metadata.observedOn && !applications.has(date))
          applications.set(date,{grossMm:gross_mm,id:source.id});
      }
    }
    if (source.kind==="weather" && ["measurement","provider"].includes(source.metadata.origin)) {
      for (const entry of source.rows) {
        const parsed=weather.safeParse(entry);
        if (!parsed.success) continue;
        const {date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c}=parsed.data;
        if (wanted.has(date) && date<=source.metadata.observedOn && !actualWeather.has(date))
          actualWeather.set(date,{data:{date,et0Mm:et0_mm,effectiveRainMm:effective_rain_mm,
            cropCoefficient:crop_coefficient,meanTempC:temperature_c},id:source.id});
      }
    }
  }
  return { applications, actualWeather };
}

function samePlans(a:{date:string;grossMm:number}[],b:{date:string;grossMm:number}[]) {
  const depth=new Map(b.map(row=>[row.date,row.grossMm]));
  return a.every(row=>Math.abs(row.grossMm - (depth.get(row.date)??0))<1e-6);
}

export function evaluateIrrigationFollowUp(experiment:IrrigationExperiment, rawSources:PilotSource[], cutoff:string) {
  const {forecast,search}=experiment;
  if (localDay(cutoff)===null) throw new Error("A valid cutoff is required.");
  const targetDay=addDays(forecast.issuedOn,search.input.horizon);
  const planWasTimely=experiment.savedAt.slice(0,10)<=forecast.issuedOn;
  const mode=planWasTimely ? "forward" : "retrospective";
  const nominal=forecastWeatherDays(forecast,search.input.horizon);
  const targetDates=nominal.map(day=>day.date);
  const checkDays=forecast.bridge ? [forecast.issuedOn,...targetDates] : targetDates;
  const eligible=latestKnown(rawSources,cutoff,checkDays[0]!);
  const {applications,actualWeather}=knownDayValues(eligible,checkDays);
  const observedSamples=eligible.filter(source=>source.kind==="moisture" && source.metadata.origin==="measurement" &&
    Date.parse(source.availableAt)>=Date.parse(targetDay) && source.rows.some(row=>"date" in row && row.date===targetDay));
  const observedSource=observedSamples[0]??null;
  const base=forecast.balance.input;
  const observedMm=observedSource ? measuredRootDepletion(observedSource,targetDay,base.soil,forecast.balance.sources.find(source=>source.kind==="soil")?.id) : null;
  const daily:MatchedDay[]=nominal.map(day=>{
    const irrigation=applications.get(day.date);
    const weather=actualWeather.get(day.date);
    return {
      day:day.date,expectedRainMm:day.effectiveRainMm,expectedEt0Mm:day.et0Mm,
      actualRainMm:weather?.data.effectiveRainMm??null,actualEt0Mm:weather?.data.et0Mm??null,
      appliedMm:irrigation?.grossMm??null,irrigationSource:irrigation?.id??null,weatherSource:weather?.id??null,
    };
  });
  const missingIrrigation=checkDays.filter(day=>!applications.has(day));
  const missingWeather=targetDates.filter(day=>!actualWeather.has(day));
  const bridgeDifferent=forecast.bridge && applications.has(forecast.issuedOn) &&
    Math.abs(applications.get(forecast.issuedOn)!.grossMm)>1e-6;
  const sources:Sources={
    irrigation:[...new Set([...applications.values()].map(row=>row.id))],
    weather:[...new Set([...actualWeather.values()].map(row=>row.id))],
    rootProfile:observedSource?.id??null,
  };
  const schedule=targetDates.map(date=>({date,grossMm:applications.get(date)?.grossMm??0}));
  const plans=[search.baseline,...search.plans];
  const matched=missingIrrigation.length || bridgeDifferent ? [] : plans.flatMap((plan,index)=>samePlans(schedule,plan.irrigation) ?
    [{index,objectives:"objectives" in plan ? plan.objectives as string[] : ["baseline"],plan}] : []);
  const caseMatch=matched[0]??null;
  const status:FollowupStatus=experiment.synthetic ? "fixture" : cutoff.slice(0,10)<=targetDay ? "waiting" :
    missingIrrigation.length ? "missing_irrigation" : !caseMatch ? "different_calendar" :
    observedMm===null ? "missing_profile" : missingWeather.length ? "matched_missing_weather" : "matched";
  // A provider-estimated start day can only be checked against its own archived assumptions.
  // Weather replay uses realized ET0 and effective rain on the forecast's target days.
  const mayScore=status==="matched" || status==="matched_missing_weather";
  const expected=mayScore ? caseMatch!.plan.conditions.find(arm=>arm.name==="nominal")! : null;
  const replay=mayScore && !missingWeather.length ? runWaterBalance({
    ...base, soil:{...base.soil,initialDepletionMm:forecast.initialMm},
    days:nominal.map(day=>({...day,et0Mm:actualWeather.get(day.date)!.data.et0Mm,
      effectiveRainMm:actualWeather.get(day.date)!.data.effectiveRainMm})),
    scenarios:[{ name:"applied plan", irrigation:schedule }],
  },forecast.balance.areaM2).scenarios[0]! : null;
  return {
    method:irrigationFollowUpMethod,status,mode,targetDay,issues:{missingIrrigation,missingWeather,bridgeDifferent:!!bridgeDifferent},
    sources:experiment.synthetic ? {irrigation:[],weather:[],rootProfile:null} : sources,
    daily:experiment.synthetic ? [] : daily,
    matches:experiment.synthetic ? [] : matched.map(({index,objectives})=>({index,objectives})),
    score: mayScore ? {
      expectedMm:expected!.finalDepletionMm,observedMm:observedMm!,
      forecastResidualMm:expected!.finalDepletionMm-observedMm!,
      actualWeatherMm:replay?.finalDepletionMm??null,
      weatherShiftMm:replay ? replay.finalDepletionMm-expected!.finalDepletionMm : null,
      afterWeatherResidualMm:replay ? replay.finalDepletionMm-observedMm! : null,
      sameInitialMm:forecast.initialMm,physicalMethod:forecast.balance.methodVersion,
      forecastWeatherId:forecast.future.id,
    } : null,
  };
}
