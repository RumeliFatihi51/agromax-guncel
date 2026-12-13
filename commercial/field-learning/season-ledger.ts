import { z } from "zod";
import { fingerprint, seasonInput, irrigation, moisture, weather } from "../terra-brain/kernel";
import { localDate } from "../../shared/contracts/commercial";
import { DomainError } from "../core/errors";
import { dayNumber,localDay } from "./engine";
import { addDays } from "./water-pilot";
import type { PilotSource } from "./water-pilot";

export const seasonLedgerMethod = "field-learning-season-evidence-v1";
export const ledgerQuery = z.object({
  season:seasonInput,
  from:localDate,
  through:localDate,
  asOf:localDate.optional(),
  geometry:z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();
export type LedgerQuery = z.infer<typeof ledgerQuery>;
type LedgerRowData = {
  sources:PilotSource[];
  reports:LedgerDecision[];
  matches:LedgerMatch[];
  surveys:LedgerSurvey[];
  followups:LedgerFollowup[];
  complete:Record<"sources"|"reports"|"matches"|"surveys"|"followups",boolean>;
};
export type LedgerWindow = Required<Omit<LedgerQuery,"geometry">> & {geometry:string; cutoff:string; field:string; isCurrentGeometry:boolean};
type Origin = "measurement"|"provider"|"declaration";
type LinkedSource = { sourceId:string; source:string; origin:Origin; method:string; availableAt:string; observedOn:string };
type Values = { irrigationMm:number; effectiveRainMm:number; et0Mm:number; meanTemperatureC:number;
  coveredDepthCm:number; measuredLayers:number; meanVolumetric:number|null };
type LinkedValue<T> = LinkedSource & {value:T; conflictingIds:string[]};
type Daily = {
  day:string;
  irrigation:LinkedValue<Pick<Values,"irrigationMm">>|null;
  weather:LinkedValue<Pick<Values,"effectiveRainMm"|"et0Mm"|"meanTemperatureC">>|null;
  profile:LinkedValue<Pick<Values,"coveredDepthCm"|"measuredLayers"|"meanVolumetric">>|null;
  decisions:LedgerDecision[];
  forecasts:LedgerMatch[];
  surveys:LedgerSurvey[];
  followups:LedgerFollowup[];
};
export type LedgerDecision = {
  id:string; day:string; issuedAt:string; title:string; code:string; reason:string;
  waterMm:number|null; references:string[];
};
export type LedgerMatch = {
  id:string; day:string; recordedAt:string; issuedAt:string; horizon:1|3|7; reportId:string;
  predictedMm:number; observedMm:number; persistenceMm:number; measurementId:string;
};
export type LedgerSurvey = {
  id:string; day:string; availableAt:string; source:string; jobId:string; regionId:string;
  decision:"accept"|"reject"|null; measuredDifference:number; stable:boolean;
};
export type LedgerFollowup = {
  id:string; day:string; cutoff:string; searchId:string; name:string; mode:string;
  status:string; nominalErrorMm:number|null; remainingErrorMm:number|null;
};

export function prepareLedgerWindow(field:string, geometry:string, query:LedgerQuery, now:string) {
  const today=localDay(now)!;
  const asOf=query.asOf??today;
  const firstSeasonDay=query.season+"-07-01";
  const lastSeasonDay=(query.season+1)+"-08-31";
  const length=dayNumber(query.through)-dayNumber(query.from)+1;
  if (length<1 || length>366 || query.from<firstSeasonDay || query.through>lastSeasonDay)
    throw new DomainError("LEDGER_DATE_RANGE","Sezon içinde en fazla 366 günlük bir aralık seç.",422);
  if (query.through>asOf || asOf>today)
    throw new DomainError("LEDGER_CUTOFF","Aralık, seçilen veri kesim gününden ileri gidemez.",422);
  const cutoff=asOf===today ? now : asOf+"T23:59:59.999Z";
  return {
    ...query,geometry:query.geometry??geometry,field,asOf,cutoff,
    isCurrentGeometry:!query.geometry||query.geometry===geometry,
  } satisfies LedgerWindow;
}

function sourceReference(source:PilotSource):LinkedSource {
  return { sourceId:source.id,source:source.metadata.source,origin:source.metadata.origin,
    method:source.metadata.measurementMethod,availableAt:source.availableAt,observedOn:source.metadata.observedOn };
}

function latestFor<T>(data:Map<string,LinkedValue<T>>,day:string,value:T,source:PilotSource) {
  const known=data.get(day);
  if (known) {
    if (fingerprint(known.value)!==fingerprint(value) && known.availableAt.slice(0,10)===source.availableAt.slice(0,10))
      known.conflictingIds.push(source.id);
  } else data.set(day,{...sourceReference(source),value,conflictingIds:[]});
}

function lastBy<T>(rows:T[],key:(row:T)=>string|number, time:(row:T)=>string, identity:(row:T)=>string) {
  const sorted=rows.slice().sort((a,b)=>time(b).localeCompare(time(a))||identity(a).localeCompare(identity(b)));
  const groups=new Map<string|number,T>();
  for(const row of sorted) {
    if(!groups.has(key(row))) groups.set(key(row),row);
  }
  return [...groups.values()];
}

function readProfiles(rows:unknown[]) {
  const parsed=rows.flatMap(row=>{
    const candidate=moisture.safeParse(row);
    return candidate.success?[candidate.data]:[];
  });
  const byDate=new Map<string,typeof parsed>();
  for(const item of parsed) {
    const known=byDate.get(item.date)??[];
    known.push(item);
    byDate.set(item.date,known);
  }
  return [...byDate.entries()].map(([day,profile])=>{
    let coveredDepthCm=0,weighted=0;
    for (const layer of profile.sort((a,b)=>a.top_cm-b.top_cm)) {
      if (Math.abs(layer.top_cm-coveredDepthCm)>1e-6 || layer.bottom_cm<=layer.top_cm) break;
      weighted+=layer.moisture*(layer.bottom_cm-layer.top_cm);
      coveredDepthCm=layer.bottom_cm;
    }
    return {day,coveredDepthCm,measuredLayers:profile.length,meanVolumetric:coveredDepthCm?weighted/coveredDepthCm:null};
  });
}

export function buildSeasonLedger(input:LedgerRowData,window:LedgerWindow) {
  const {cutoff,from,through}=window;
  const dayRange=Array.from({length:dayNumber(through)-dayNumber(from)+1},(_,i)=>addDays(from,i));
  const days=new Map<string,Daily>(dayRange.map(day=>[day,{day,irrigation:null,weather:null,profile:null,
    decisions:[],forecasts:[],surveys:[],followups:[]}]));
  const sources=input.sources.filter(row=>!row.metadata.synthetic && row.metadata.permissionConfirmed &&
      Date.parse(row.availableAt)<=Date.parse(cutoff) && row.metadata.observedOn<=window.asOf)
    .sort((a,b)=>b.availableAt.localeCompare(a.availableAt)||b.id.localeCompare(a.id));
  const water=new Map<string,NonNullable<Daily["irrigation"]>>();
  const met=new Map<string,NonNullable<Daily["weather"]>>();
  const soil=new Map<string,NonNullable<Daily["profile"]>>();
  for (const source of sources) {
    if (source.kind==="moisture" && source.metadata.origin==="measurement") {
      for (const row of readProfiles(source.rows))
        if (days.has(row.day) && row.day<=source.metadata.observedOn)
          latestFor(soil,row.day,{coveredDepthCm:row.coveredDepthCm,measuredLayers:row.measuredLayers,meanVolumetric:row.meanVolumetric},source);
    } else if (source.kind==="irrigation" && source.metadata.origin==="measurement") {
      for (const raw of source.rows) {
        const row=irrigation.safeParse(raw);
        if (!row.success || !days.has(row.data.date) || row.data.date>source.metadata.observedOn) continue;
        latestFor(water,row.data.date,{irrigationMm:row.data.gross_mm},source);
      }
    } else if (source.kind==="weather" && source.metadata.origin!=="declaration") {
      for (const raw of source.rows) {
        const row=weather.safeParse(raw);
        if (!row.success || !days.has(row.data.date) || row.data.date>source.metadata.observedOn) continue;
        latestFor(met,row.data.date,{effectiveRainMm:row.data.effective_rain_mm,et0Mm:row.data.et0_mm,
          meanTemperatureC:row.data.temperature_c},source);
      }
    }
  }
  const cutoffAt=Date.parse(cutoff);
  for (const day of days.values()) {
    day.irrigation=water.get(day.day)??null;
    day.weather=met.get(day.day)??null;
    day.profile=soil.get(day.day)??null;
  }
  for (const row of input.reports) if (Date.parse(row.issuedAt)<=cutoffAt) days.get(row.day)?.decisions.push(row);
  for (const row of input.matches) if (Date.parse(row.recordedAt)<=cutoffAt) days.get(row.day)?.forecasts.push(row);
  for (const row of input.surveys) if (Date.parse(row.availableAt)<=cutoffAt) days.get(row.day)?.surveys.push(row);
  for (const row of input.followups) if (Date.parse(row.cutoff)<=cutoffAt) days.get(row.day)?.followups.push(row);

  const records=[...days.values()];
  for (const row of records) {
    row.decisions.sort((a,b)=>b.issuedAt.localeCompare(a.issuedAt)||a.id.localeCompare(b.id));
    row.forecasts=lastBy(row.forecasts,item=>item.horizon,item=>item.recordedAt,item=>item.id);
    row.surveys.sort((a,b)=>a.availableAt.localeCompare(b.availableAt)||a.id.localeCompare(b.id));
    row.followups=lastBy(row.followups,item=>item.searchId,item=>item.cutoff,item=>item.id);
  }
  const conflictDays=records.filter(item=>item.irrigation?.conflictingIds.length||item.weather?.conflictingIds.length||item.profile?.conflictingIds.length).map(item=>item.day);
  const coverage={
    length:records.length,irrigationDays:water.size,weatherDays:met.size,profileDays:soil.size,
    verifiedDryDays:records.filter(row=>row.irrigation?.value.irrigationMm===0 && !row.irrigation.conflictingIds.length).length,
    missingIrrigationDays:records.filter(row=>row.irrigation===null).map(row=>row.day),
    missingWeatherDays:records.filter(row=>row.weather===null).map(row=>row.day),
    conflictDays,
  };
  const budget={
    appliedMm:water.size ? records.reduce((sum,row)=>sum+(row.irrigation?.value.irrigationMm??0),0) : null,
    effectiveRainMm:met.size ? records.reduce((sum,row)=>sum+(row.weather?.value.effectiveRainMm??0),0) : null,
    partial:!input.complete.sources||water.size<records.length||met.size<records.length||conflictDays.length>0,
  };
  const scored=records.flatMap(row=>row.forecasts).filter(row=>Number.isFinite(row.predictedMm) &&
    Number.isFinite(row.observedMm) && Number.isFinite(row.persistenceMm));
  const quality=[1,3,7].map(horizon=>{
    const rows=scored.filter(row=>row.horizon===horizon);
    const avg=(samples:number[])=>samples.length?samples.reduce((sum,value)=>sum+value,0)/samples.length:null;
    return {horizon,matches:rows.length,
      maeMm:avg(rows.map(row=>Math.abs(row.predictedMm-row.observedMm))),
      referenceMaeMm:avg(rows.map(row=>Math.abs(row.persistenceMm-row.observedMm))),
      biasMm:avg(rows.map(row=>row.predictedMm-row.observedMm))};
  });
  const {cutoff:_cutoff,...identity}=window;
  const method=seasonLedgerMethod;
  // Equivalent evidence gives the same fingerprint even when the ledger is generated again later.
  return {method,window,records,coverage,budget,quality,complete:input.complete,
    fingerprint:fingerprint([method,identity,records,input.complete])};
}
