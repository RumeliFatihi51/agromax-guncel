import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import type { DataReference, Irrigation, Receipt, Settings, Soil, Weather } from "./contracts";

export type DailyEvidence<T> =
  | { state:"present"; value:T; sources:DataReference[] }
  | { state:"missing"; sources:[] }
  | { state:"conflict"; sources:DataReference[] };
type Candidate<T> = { value:T; source:DataReference; sequence:number };

export function activeReceipts(receipts:Receipt[], cutoff:string) {
  const eligible = receipts.filter(row=>Date.parse(row.createdAt)<=Date.parse(cutoff));
  const superseded = new Set(eligible.flatMap(row=>row.replaces?[row.replaces]:[]));
  return eligible.filter(row=>!superseded.has(row.id) && row.kind!=="withdrawal").sort((a,b)=>a.sequence-b.sequence);
}

function candidates<T extends {date:string}>() {
  return new Map<string,Candidate<T>[]>();
}
function include<T extends {date:string}>(target:Map<string,Candidate<T>[]>, values:T[], receipt:Receipt) {
  if(!receipt.evidence)return;
  for(const value of values) {
    const entries=target.get(value.date)??[];
    entries.push({value,source:receipt.evidence,sequence:receipt.sequence});
    target.set(value.date,entries);
  }
}
function assess<T>(values:Candidate<T>[]|undefined):DailyEvidence<T> {
  if(!values?.length)return {state:"missing",sources:[]};
  const ordered=[...values].sort((a,b)=>b.sequence-a.sequence);
  const hashes=new Set(ordered.map(row=>fingerprint(row.value)));
  const sources=ordered.map(row=>row.source);
  if(hashes.size>1)return {state:"conflict",sources};
  return {state:"present",value:ordered[0]!.value,sources};
}

export function dayList(from:string, through:string, maximum=366) {
  if (from>through) return [];
  const length = Math.round((Date.parse(through)-Date.parse(from))/86400000)+1;
  if (!Number.isSafeInteger(length)||length>maximum)return [];
  return Array.from({length},(_,i)=>addDays(from,i));
}

export function buildCoverage(receipts:Receipt[], asOf:string, normalizeWeather=(row:Weather)=>row) {
  const sites=candidates<Weather>(), context=candidates<Weather>();
  const applications=candidates<Irrigation>();
  const prediction=candidates<Weather>(), predictedContext=candidates<Weather>();
  for(const receipt of receipts) {
    const days=receipt.input.weather?.map(normalizeWeather);
    if (receipt.kind==="weather"&&days)include(sites,days,receipt);
    if (receipt.kind==="parcel_weather"&&days)include(context,days,receipt);
    if (receipt.kind==="irrigation"&&receipt.input.irrigation)include(applications,receipt.input.irrigation,receipt);
    if (receipt.evidence?.observedOn!==asOf||!days)continue;
    if (receipt.kind==="forecast")include(prediction,days,receipt);
    if (receipt.kind==="parcel_forecast")include(predictedContext,days,receipt);
  }
  return {
    day(date:string) {
      return {date,weather:assess(sites.get(date)??context.get(date)),irrigation:assess(applications.get(date))};
    },
    forecast(date:string) {
      return assess(prediction.get(date)??predictedContext.get(date));
    },
  };
}

type SoilAssessment =
  | {state:"present"; value:Soil; source:DataReference}
  | {state:"missing"|"conflict"; sources:DataReference[]};
export function soilAt(receipts:Receipt[], day:string):SoilAssessment {
  const soils=receipts.filter(row=>row.kind==="soil"&&row.input.soil&&row.evidence&&row.input.soil.date<=day);
  const latest=soils.map(row=>row.input.soil!.date).sort().at(-1);
  const concurrent=soils.filter(row=>row.input.soil!.date===latest);
  const matches=concurrent.map(row=>row.input.soil!);
  if (!matches.length) return {state:"missing",sources:[]};
  const values=new Set(matches.map(({fieldCapacity,wiltingPoint,rootDepthCm})=>
    fingerprint({fieldCapacity,wiltingPoint,rootDepthCm})));
  if (values.size>1)return {state:"conflict",sources:concurrent.map(row=>row.evidence!)};
  const newest=concurrent.at(-1)!;
  return {state:"present",value:newest.input.soil!,source:newest.evidence!};
}
export function latestSettings(receipts:Receipt[]) {
  const row=receipts.findLast(row=>row.kind==="settings"&&row.input.settings);
  return row ? {id:row.id,digest:row.digest,input:row.input.settings as Settings}:null;
}
