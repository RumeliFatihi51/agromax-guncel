import { fingerprint,irrigation,soil,weather } from "../terra-brain/kernel";
import { localDay,dayNumber } from "./engine";
import { addDays,horizons,measuredRootDepletion } from "./water-pilot";
import type { PilotSource } from "./water-pilot";
import { checkSourceAgreement } from "./source-agreement";

export const readinessMethod="pilot-evidence-readiness-v1";
type SourceKind="soil"|"weather"|"irrigation"|"forecast_weather"|"moisture";
type State="ready"|"needs_data"|"partial"|"stale"|"incompatible";
type Entry={kind:SourceKind;state:State;examples:string[];available:number;expected:number;
  refs:{id:string;name:string;recordedAt:string;origin:string}[]};
type Input={field:string;season:number;geometry:string;cutoff:string;sowing:string|null;
  sources:PilotSource[];truncated:boolean;latestBalanceDay:string|null};

const before=(stamp:string,cutoff:string)=>Number.isFinite(Date.parse(stamp))&&Date.parse(stamp)<=Date.parse(cutoff);
const refs=(sources:PilotSource[])=>[...new Map(sources.map(item=>[item.id,item])).values()].slice(0,18)
  .map(item=>({id:item.id,name:item.metadata.source,recordedAt:item.availableAt,origin:item.metadata.origin}));
const range=(from:string,to:string)=>Array.from({length:Math.max(0,dayNumber(to)-dayNumber(from)+1)},(_,i)=>addDays(from,i));
const ordered=(a:PilotSource,b:PilotSource)=>Date.parse(b.availableAt)-Date.parse(a.availableAt) || b.id.localeCompare(a.id);

function supportDays(sources:PilotSource[],dates:string[],kind:"weather"|"irrigation") {
  const ids=new Set(dates);
  const found=new Map<string,{source:PilotSource;zero?:boolean}>();
  for(const source of sources) {
    const origins=kind==="weather"?["provider","measurement"]:["measurement"];
    if(source.kind!==kind||!origins.includes(source.metadata.origin))continue;
    for(const raw of source.rows) {
      const normalized=(kind==="weather"?weather:irrigation).safeParse(raw);
      if(!normalized.success)continue;
      const row=normalized.data;
      if(!ids.has(row.date)||row.date>source.metadata.observedOn||found.has(row.date))continue;
      found.set(row.date,{source,zero:"gross_mm" in row&&row.gross_mm===0});
    }
  }
  const gaps=dates.filter(day=>!found.has(day));
  return {kind,available:found.size,expected:dates.length,examples:gaps.slice(0,12),
    refs:refs([...found.values()].map(row=>row.source)),zero:[...found.values()].filter(row=>row.zero).length,
    state:!dates.length||!found.size?"needs_data":gaps.length?"partial":"ready"} satisfies Entry&{zero:number};
}

export function diagnosePilotReadiness(input:Input) {
  const asOf=localDay(input.cutoff)!;
  const end=addDays(asOf,-1);
  const start=localDay(input.sowing)??addDays(end,-13);
  const lookback=addDays(end,-13);
  const dates=range(start>lookback?start:lookback,end);
  const current=input.sources.filter(row=>!row.metadata.synthetic&&row.metadata.permissionConfirmed&&
    before(row.availableAt,input.cutoff)&&row.metadata.observedOn<=asOf).sort(ordered);
  const proposedSoils=current.filter(row=>row.kind==="soil"&&row.metadata.origin==="measurement");
  const selectedSoil=proposedSoils.find(row=>soil.safeParse(row.rows[0]).success);
  const modelSoil=selectedSoil?soil.parse(selectedSoil.rows[0]):null;
  const soilEntry:Entry={kind:"soil",state:modelSoil?"ready":proposedSoils.length?"incompatible":"needs_data",
    available:Number(!!modelSoil),expected:1,examples:[],refs:refs(selectedSoil?[selectedSoil]:proposedSoils)};

  const newestProfile=current.filter(row=>row.kind==="moisture"&&row.metadata.origin==="measurement")
    .flatMap(source=>{
      const latestIncluded=source.rows.reduce<string>((greatest,raw)=>{
        const date="date" in raw?raw.date:"";
        return typeof date==="string"&&date<=asOf&&date<=source.metadata.observedOn&&date>greatest?date:greatest;
      },"");
      return latestIncluded?[{source,day:latestIncluded}]:[];
    }).sort((a,b)=>b.day.localeCompare(a.day)||ordered(a.source,b.source))[0];
  const root=modelSoil?modelSoil.root_depth_m*100:null;
  const measured=selectedSoil&&modelSoil&&newestProfile ? measuredRootDepletion(newestProfile.source,newestProfile.day,{
    fieldCapacity:modelSoil.field_capacity,wiltingPoint:modelSoil.wilting_point,rootDepthM:modelSoil.root_depth_m,
    initialDepletionMm:modelSoil.initial_depletion_mm,depletionFraction:.5,
  },selectedSoil.id):null;
  const profileEntry:Entry={kind:"moisture",state:!newestProfile?"needs_data":!modelSoil?"incompatible":
    measured===null?"partial":dayNumber(asOf)-dayNumber(newestProfile.day)>7?"stale":"ready",
    available:Number(measured!==null),expected:1,examples:newestProfile?[newestProfile.day]:[],refs:refs(newestProfile?[newestProfile.source]:[])};

  const weatherEntry=supportDays(current,dates,"weather");
  const irrigationEntry=supportDays(current,dates,"irrigation");
  const forecast=current.find(row=>row.kind==="forecast_weather"&&row.metadata.origin==="provider"&&row.metadata.observedOn===asOf);
  const lastForecast=current.find(row=>row.kind==="forecast_weather"&&row.metadata.origin==="provider");
  const days=new Set(forecast?.rows.flatMap(raw=>{const value=weather.safeParse(raw);return value.success?[value.data.date]:[];})??[]);
  const missingBridge=!!input.latestBalanceDay&&input.latestBalanceDay===end&&!days.has(asOf);
  const horizon=horizons.map(span=>{
    const missing=range(addDays(asOf,1),addDays(asOf,span)).filter(day=>!days.has(day));
    if(missingBridge)missing.unshift(asOf);
    return {span,ready:!!forecast&&missing.length===0,through:addDays(asOf,span),missing};
  });
  const forecastEntry:Entry={kind:"forecast_weather",state:!forecast?(lastForecast?"stale":"needs_data"):
    !horizon.at(-1)?.ready?"partial":"ready",
    available:horizon.filter(row=>row.ready).length,expected:horizon.length,
    examples:horizon.at(-1)?.missing??[],refs:refs(forecast?[forecast]:lastForecast?[lastForecast]:[])};
  const checklist=[soilEntry,weatherEntry,irrigationEntry,forecastEntry,profileEntry];
  const needed=checklist.find(entry=>entry.state!=="ready")?.kind??null;
  const payload={
    method:readinessMethod,field:input.field,geometry:input.geometry,asOf,season:input.season,sowing:input.sowing,
    window:{from:dates[0]??null,through:dates.at(-1)??null},checklist,
    measurements:{rootDepthCm:root,lastProfile:newestProfile?.day??null,depletionMm:measured},
    balance:{latestDay:input.latestBalanceDay,completeInputs:soilEntry.state==="ready"&&weatherEntry.state==="ready"&&irrigationEntry.state==="ready"},
    horizon,nextSource:needed,incomplete:input.truncated,
    agreement:checkSourceAgreement({sources:current,dates,cutoff:input.cutoff,day:asOf,truncated:input.truncated}),
  };
  return {...payload,fingerprint:fingerprint(payload)};
}
