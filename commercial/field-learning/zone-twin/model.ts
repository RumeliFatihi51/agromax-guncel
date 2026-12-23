import { simulateRootZone } from "../../simulation/water-balance";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import type { BoundaryVersion, DataReference, Moisture, Receipt, Season, Settings, Soil, Weather } from "./contracts";
import { activeReceipts, buildCoverage, dayList, latestSettings, soilAt } from "./coverage";
import { inspectWaterBudget } from "./water-budget";
import { assessHybrid, hybridVersion, type HybridContext } from "./hybrid-calibration";

import { researchWeather } from "../crop-intelligence/catalog";

export const zoneWaterMethod = "zone-root-balance-fao56-v1";
export const zoneCropProfile = "trakya-winter-wheat-zone-v1";
export const maxZoneSeasonDays = 366;
export const horizons = [1,3,7] as const;
const precision = (value:number) => Number(value.toFixed(6));
type RootDay = ReturnType<typeof simulateRootZone>[number];
type WaterReading = {id:string; date:string; mm:number; source:DataReference; point:Moisture["point"]|null; survey?:{count:number;fromMm:number;throughMm:number}};
type ReadingContext = {soil:Soil; source:DataReference};
export type BlockCode = "season_expired"|"season_not_started"|"soil_missing"|"soil_conflict"|"initial_profile_missing"|
  "soil_changed"|"weather_missing"|"weather_conflict"|"irrigation_missing"|"irrigation_conflict"|"settings_missing"|
  "crop_freeze_risk"|"forecast_not_ready"|"forecast_weather_missing"|"forecast_weather_conflict"|"chosen_anchor_unusable";
export type Block = {code:BlockCode; from:string; through:string; count:number; sources:string[]};
export type ModelManifest = {
  method:typeof zoneWaterMethod; asOf:string; cutoff:string; season:Season;
  boundary:Pick<BoundaryVersion,"id"|"shapeDigest"|"fieldRevision"|"areaM2"|"version">;
  receipts:Receipt[];
  hybrid?:HybridContext;
};
export type Outlook = {
  days:number; target:string; status:"ready"|"needs_data"; depletionMm:number|null;
  sensitivityMm:[number,number]|null; gaps:Block[]; sources:DataReference[]; assumedIrrigationMm:0;
};
type ReadingRejection = "other_time"|"profile_gap"|"incompatible_water_content"|"missing_soil"|"outside_calendar"|"survey_soil_changed";
type ClassifiedReading = {id:string;date:string;point:Moisture["point"]|null;source:DataReference} & (
  {state:"usable"; reading:WaterReading} | {state:"context_only"; reason:ReadingRejection}
);

function capacity(soil:Soil) {
  return (soil.fieldCapacity-soil.wiltingPoint)*soil.rootDepthCm*10;
}
function sameSoil(a:Soil,b:Soil) {
  return a.rootDepthCm===b.rootDepthCm && a.fieldCapacity===b.fieldCapacity && a.wiltingPoint===b.wiltingPoint;
}
export function classifyMoisture(receipt:Receipt, context:ReadingContext|null, from:string, through:string):ClassifiedReading {
  const {moisture} = receipt.input;
  const {evidence} = receipt;
  if(!moisture||!evidence)throw new Error("Expected sealed zone moisture receipt.");
  const {date,point} = moisture;
  const survey=receipt.input.survey;
  const info = {id:receipt.id,date,point:survey?null:point,source:evidence};
  if(date<from||date>through)return {...info,state:"context_only",reason:"outside_calendar"};
  if(moisture.timing!=="day_end")return {...info,state:"context_only",reason:"other_time"};
  if(!context)return {...info,state:"context_only",reason:"missing_soil"};
  if(survey&&survey.soilId!==context.source.id)return {...info,state:"context_only",reason:"survey_soil_changed"};
  const layers = [...moisture.layers].sort((a,b)=>a.topCm-b.topCm);
  let cursor=0, stored=0;
  for(const layer of layers) {
    if(Math.abs(layer.topCm-cursor)>1e-6 || layer.bottomCm > context.soil.rootDepthCm+1e-6)
      return {...info,state:"context_only",reason:"profile_gap"};
    stored+=(layer.bottomCm-layer.topCm)*10*layer.fraction;
    cursor=layer.bottomCm;
  }
  if(Math.abs(cursor-context.soil.rootDepthCm)>1e-6)return {...info,state:"context_only",reason:"profile_gap"};
  const depletion=context.soil.fieldCapacity*cursor*10-stored;
  if(depletion < -1e-6 || depletion > capacity(context.soil)+1e-6)
    return {...info,state:"context_only",reason:"incompatible_water_content"};
  return {...info,state:"usable",reading:{...info,mm:precision(Math.max(0,depletion)),
    ...(survey&&{survey:{count:survey.sites.length,fromMm:survey.fromMm,throughMm:survey.throughMm}})}};
}

export function tidyBlocks(values:{code:BlockCode;day:string;sources?:string[]}[]):Block[] {
  const groups:Block[]=[];
  const ordered=[...values].sort((a,b)=>a.code.localeCompare(b.code)||a.day.localeCompare(b.day));
  for (const {code,day,sources=[]} of ordered) {
    const previous=groups.at(-1);
    if(previous?.code===code&&addDays(previous.through,1)===day) {
      previous.through=day;
      previous.count++;
      previous.sources=[...new Set([...previous.sources,...sources])].sort();
    } else {
      groups.push({code,from:day,through:day,count:1,sources:[...new Set(sources)].sort()});
    }
  }
  return groups.sort((a,b)=>a.from.localeCompare(b.from)||a.code.localeCompare(b.code));
}

function modelSettings(soil:Soil,settings:Settings,start:number,days:Weather[]) {
  return {soil:{fieldCapacity:soil.fieldCapacity,wiltingPoint:soil.wiltingPoint,rootDepthM:soil.rootDepthCm/100,
    initialDepletionMm:start,depletionFraction:settings.thresholdFraction},days,
    systemEfficiency:settings.efficiency,baseTemperatureC:settings.baseTemperature};
}
const unique = (values:DataReference[]) => [...new Map(values.map(row=>[row.id,row])).values()].sort((a,b)=>a.id.localeCompare(b.id));
const ids = (values:DataReference[])=>values.map(row=>row.id);
function formatDay(row:RootDay,sources:DataReference[],areaM2:number) {
  return {...row,depletionMm:precision(row.depletionMm),
    waterM3:precision(row.grossIrrigationMm*areaM2/1000),stressed:row.potentialEtMm-row.actualEtMm>1e-9,
    sources:unique(sources)};
}

function readOutlook(manifest:ModelManifest, context:ReadingContext|null, state:{date:string;mm:number}|null, settings:Settings|null,
  coverage:ReturnType<typeof buildCoverage>):Outlook[] {
  const finalDay=addDays(manifest.asOf,-1);
  return horizons.map(days=>{
    const target=addDays(manifest.asOf,days);
    const base = {days,target,assumedIrrigationMm:0 as const};
    const unresolved=(gaps:Block[]):Outlook=>({...base,status:"needs_data",depletionMm:null,sensitivityMm:null,gaps,sources:[]});
    if (!state || !settings || !context || state.date!==finalDay || target>(manifest.season.cropConfiguration?.calendar.end??addDays(manifest.season.sowing,maxZoneSeasonDays-1)))
      return unresolved(tidyBlocks([{code:"forecast_not_ready",day:target}]));
    const dates=dayList(manifest.asOf,target,8);
    const weather:Weather[]=[], sources:DataReference[]=[], problems:{code:BlockCode;day:string;sources:string[]}[]=[];
    for (const date of dates) {
      const expected=coverage.forecast(date);
      if (expected.state==="present") {
        if(manifest.season.cropConfiguration?.id==="winter-wheat-fao56-v1"&&expected.value.meanTempC<=0)
          problems.push({code:"crop_freeze_risk",day:date,sources:ids(expected.sources)});
        weather.push(expected.value);
        sources.push(...expected.sources);
      } else {
        problems.push({code:expected.state==="conflict"?"forecast_weather_conflict":"forecast_weather_missing",day:date,sources:ids(expected.sources)});
      }
    }
    if (problems.length)return unresolved(tidyBlocks(problems));
    const input=modelSettings(context.soil,settings,state.mm,weather);
    const [low,normal,high]=[.9,1,1.1].map(multiplier=>precision(simulateRootZone(input,[],multiplier).at(-1)!.depletionMm));
    return {...base,status:"ready",depletionMm:normal!,sensitivityMm:[Math.min(low!,normal!,high!),Math.max(low!,normal!,high!)],
      gaps:[],sources:unique(sources)};
  });
}

export function assessZone(manifest:ModelManifest) {
  const {asOf,cutoff,season,boundary}=manifest;
  const current=activeReceipts(manifest.receipts,cutoff);
  const settings=latestSettings(current);
  const through=addDays(asOf,-1);
  const lastAllowed=season.cropConfiguration?.calendar.end??addDays(season.sowing,maxZoneSeasonDays-1);
  const dates=dayList(season.sowing,through<lastAllowed?through:lastAllowed,maxZoneSeasonDays);
  const stateDay=dates.at(-1)??season.sowing;
  const coverage=buildCoverage(current,asOf,row=>researchWeather(season.cropConfiguration,row));
  const daily=dates.map(day=>coverage.day(day));
  const dataProblems:{code:BlockCode;day:string;sources?:string[]}[]=[];
  if (asOf<=season.sowing) dataProblems.push({code:"season_not_started",day:season.sowing});
  if (through>lastAllowed) dataProblems.push({code:"season_expired",day:lastAllowed});
  if (!settings) dataProblems.push({code:"settings_missing",day:stateDay});

  const moistureEvidence=current.filter(row=>row.kind==="moisture").map(row=>{
    const candidate=soilAt(current,row.input.moisture!.date);
    return classifyMoisture(row,candidate.state==="present"?{soil:candidate.value,source:candidate.source}:null,
      season.sowing,dates.at(-1)??"");
  }).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
  const usable=moistureEvidence.flatMap(item=>item.state==="usable"?[item.reading]:[]);
  const earliest=usable[0]?.date;
  const initialSamples=usable.filter(row=>row.date===earliest);
  // A single point is retained as the assumption. Multiple same-day initial readings need the user to choose one via the source archive.
  const clearInitial=initialSamples.length===1||initialSamples.every(row=>Math.abs(row.mm-initialSamples[0]!.mm)<.1);
  const anchorPreference=settings?.input.anchorSource;
  const anchor=anchorPreference ? usable.find(row=>row.id===anchorPreference)??null :
    clearInitial ? initialSamples[0]??null : null;
  if(anchorPreference&&!anchor)dataProblems.push({code:"chosen_anchor_unusable",day:stateDay,sources:[anchorPreference]});
  const recentSoil=soilAt(current,stateDay);
  const anchorSoil=anchor?soilAt(current,anchor.date):null;
  const context=anchorSoil?.state==="present"?{soil:anchorSoil.value,source:anchorSoil.source}:null;
  if (recentSoil.state!=="present") dataProblems.push({
    code:recentSoil.state==="conflict"?"soil_conflict":"soil_missing",day:anchor?.date??stateDay,sources:ids(recentSoil.sources),
  });
  if (!anchor&&dates.length)dataProblems.push({code:"initial_profile_missing",day:earliest??stateDay,sources:initialSamples.map(row=>row.id)});

  const later=daily.filter(row=>!anchor||row.date>anchor.date);
  const inputs = later.map(row=>{
    const soil=soilAt(current,row.date);
    const blocks:{code:BlockCode;day:string;sources:string[]}[]=[];
    if(row.weather.state!=="present")blocks.push({
      code:row.weather.state==="conflict"?"weather_conflict":"weather_missing",day:row.date,sources:ids(row.weather.sources),
    });
    if(row.weather.state==="present"&&season.cropConfiguration?.id==="winter-wheat-fao56-v1"&&row.weather.value.meanTempC<=0)
      blocks.push({code:"crop_freeze_risk",day:row.date,sources:ids(row.weather.sources)});
    if(row.irrigation.state!=="present")blocks.push({
      code:row.irrigation.state==="conflict"?"irrigation_conflict":"irrigation_missing",day:row.date,sources:ids(row.irrigation.sources),
    });
    if(anchor&&context) {
      if(soil.state!=="present")blocks.push({
        code:soil.state==="conflict"?"soil_conflict":"soil_missing",day:row.date,sources:ids(soil.sources),
      });
      else if(!sameSoil(context.soil,soil.value))blocks.push({code:"soil_changed",day:row.date,sources:[soil.source.id,context.source.id]});
    }
    return {...row,blocks};
  });
  dataProblems.push(...inputs.flatMap(row=>row.blocks));
  const firstGap = inputs.findIndex(row=>row.blocks.length>0);
  const continuous=firstGap<0?inputs:inputs.slice(0,firstGap);
  const trace = settings&&context&&anchor ? simulateRootZone(
    modelSettings(context.soil,settings.input,anchor.mm,continuous.flatMap(row=>row.weather.state==="present"?[row.weather.value]:[])),
    continuous.flatMap(row=>row.irrigation.state==="present"?[row.irrigation.value]:[]),
  ) : [];
  const budget=anchor&&context?inspectWaterBudget({days:trace,sources:continuous,initialDepletionMm:anchor.mm,
    capacityMm:capacity(context.soil),areaM2:boundary.areaM2,soilReference:context.source,anchorId:anchor.id}):null;
  const values=trace.map((row,index)=>formatDay(row,[
    ...continuous[index]!.weather.sources,...continuous[index]!.irrigation.sources,context!.source,
  ],boundary.areaM2));
  const final=values.at(-1);
  const actual=final?{date:final.date,mm:final.depletionMm,kind:"model" as const}:
    anchor?{date:anchor.date,mm:anchor.mm,kind:"measurement" as const}:null;
  const days = new Map(values.map(row=>[row.date,row.depletionMm]));
  const comparisons=usable.filter(row=>days.has(row.date)).map(row=>({
    ...row,modelMm:days.get(row.date)!,modelMinusObservedMm:precision(days.get(row.date)!-row.mm),
  }));
  const sources=unique(current.flatMap(row=>row.evidence?[row.evidence]:[]));
  const gaps=tidyBlocks(dataProblems);
  const displaying=actual&&context ? context : recentSoil.state==="present" ? {soil:recentSoil.value,source:recentSoil.source} : null;
  const bounds=displaying?{
    rootDepthCm:displaying.soil.rootDepthCm,capacityMm:precision(capacity(displaying.soil)),
    reference:displaying.source,
    thresholdMm:settings?precision(capacity(displaying.soil)*settings.input.thresholdFraction):null,
  }:null;
  const audit = daily.map(({date,weather,irrigation})=>({
    date,weather:weather.state,irrigation:irrigation.state,
    weatherRefs:ids(weather.sources),irrigationRefs:ids(irrigation.sources),
    appliedMm:irrigation.state==="present"?irrigation.value.grossMm:null,
    recordedZero:irrigation.state==="present"&&irrigation.value.grossMm===0,
    evaluated:days.has(date),
  }));
  return {
    method:zoneWaterMethod,asOf,zone:season.zone,boundary:boundary.id,season:season.id,
    scope:"research_pilot",
    ...(manifest.hybrid?.method===hybridVersion&&season.cropConfiguration&&{
      hybrid:assessHybrid({...manifest,hybrid:manifest.hybrid}),
    }),
    status:final&&final.date===through?"calculated":actual?"partial":"needs_data",
    computed:actual,bounds,settings:settings?.input??null,
    anchor,anchorPreference:anchorPreference??null,
    anchorOptions:usable.map(item=>({id:item.id,date:item.date,point:item.point,source:item.source.name,mm:item.mm})),
    waterDays:values,budget,comparisons,moistureEvidence,
    gaps,sources,dailyAudit:audit,
    totals:{evaluated:values.length,irrigationM3:precision(values.reduce((sum,row)=>sum+row.waterM3,0)),
      stressDays:values.filter(row=>row.stressed).length,explicitZero:audit.filter(row=>row.recordedZero).length},
    outlook:readOutlook(manifest,context,actual,settings?.input??null,coverage),
    nextCheck:gaps.find(gap=>gap.code==="soil_missing"||gap.code==="initial_profile_missing")??gaps[0]??null,
  } as const;
}

export type ZoneAssessment = ReturnType<typeof assessZone>;
export function freezeZoneAssessment(manifest:ModelManifest) {
  const result=assessZone(manifest);
  const {cutoff,...identity}=manifest;
  return {result,resultDigest:fingerprint(result),digest:fingerprint(identity)};
}
