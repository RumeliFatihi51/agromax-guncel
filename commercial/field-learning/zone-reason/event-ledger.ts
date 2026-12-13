import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import { knownReadings, spanDays } from "./context";
import type { Manifest } from "./contracts";

const method="zone-water-event-ledger-v1";
const maxWindow=14;
type EventType="irrigation"|"rain"|"drainage"|"water_stress"|"paired_measurement"|"missing_input";
type Quantity={name:string;unit:"mm"|"days"|"locations";value:number};
type Event={type:EventType;date:string;through:string;quantities:Quantity[];references:string[];basis:"model"|"record"|"point"};
const mm=(name:string,value:number):Quantity=>({name,unit:"mm",value});
const unique=(values:string[])=>[...new Set(values)].sort();

function event(type:EventType,date:string,through:string,quantities:Quantity[],references:string[],basis:Event["basis"]):Event {
  return {type,date,through,quantities,references:unique(references),basis};
}

function groupedStress(rows:Manifest["water"]["daily"]) {
  const streaks:typeof rows[]=[];
  for(const row of rows) {
    if(!row.stressed)continue;
    const last=streaks.at(-1);
    if(last?.length&&spanDays(last.at(-1)!.date,row.date)===1)last.push(row);
    else streaks.push([row]);
  }
  return streaks;
}

function throughAnchor(input:Manifest,anchor:string|null) {
  const end=addDays(input.observedThrough,-1);
  if(!anchor)return end;
  const availableEnd=addDays(anchor,3);
  return availableEnd<end?availableEnd:end;
}

export function waterEventLedger(input:Manifest,anchor:string|null) {
  const through=throughAnchor(input,anchor);
  const start=addDays(through,1-maxWindow);
  const from=start<input.season.sowing?input.season.sowing:start;
  const rows=input.water.daily.filter(row=>row.date>=from&&row.date<=through);
  const byDate=new Map(rows.map(row=>[row.date,row]));
  const referenceSet=new Set(input.packet.references.map(row=>row.id));
  const events:Event[]=[];
  const checks=knownReadings(input).filter(row=>row.date>=from&&row.date<=through&&row.depthCm===input.water.depthCm);
  const paired=checks.flatMap(row=>{
    const model=byDate.get(row.date);
    if(!model)return [];
    const facts={date:row.date,measuredMm:row.depletionMm,modelMm:model.depletionMm,
      deltaMm:model.depletionMm-row.depletionMm,count:row.sampleCount,
      point:row.point,reference:row.id,depthCm:row.depthCm};
    events.push(event("paired_measurement",row.date,row.date,
      [mm("measured",facts.measuredMm),mm("model",facts.modelMm),mm("error",facts.deltaMm),
        {name:"sample_count",unit:"locations",value:row.sampleCount}],
      [input.assessment,row.id],"point"));
    return facts;
  });
  for(const row of rows) {
    if(row.grossMm>0)events.push(event("irrigation",row.date,row.date,
      [mm("gross",row.grossMm),mm("net",row.netMm)],row.irrigationIds.filter(id=>referenceSet.has(id)),"record"));
    if(row.effectiveRainMm>0)events.push(event("rain",row.date,row.date,
      [mm("effective",row.effectiveRainMm)],row.weatherIds.filter(id=>referenceSet.has(id)),"record"));
    if(row.drainageMm>=1)events.push(event("drainage",row.date,row.date,
      [mm("drainage",row.drainageMm)],[input.assessment],"model"));
  }
  for(const streak of groupedStress(rows)) {
    const first=streak[0]!,last=streak.at(-1)!;
    events.push(event("water_stress",first.date,last.date,
      [{name:"duration",unit:"days",value:streak.length},mm("closing",last.depletionMm)],[input.assessment],"model"));
  }
  const knownGaps=input.packet.gaps.filter(gap=>gap.from<=through&&gap.through>=from);
  for(const gap of knownGaps) {
    if(gap.code!=="irrigation_missing"&&gap.code!=="weather_missing"&&gap.code!=="irrigation_conflict"&&gap.code!=="weather_conflict")continue;
    events.push(event("missing_input",gap.from>=from?gap.from:from,gap.through<=through?gap.through:through,[],
      gap.sources.filter(id=>referenceSet.has(id)),"record"));
  }
  const observedSpan=rows.length?{from:rows[0]!.date,through:rows.at(-1)!.date}:null;
  const modeledDays=rows.length;
  const totals=rows.reduce((acc,row)=>({
    irrigationMm:acc.irrigationMm+row.grossMm, rainMm:acc.rainMm+row.effectiveRainMm,
    drainageMm:acc.drainageMm+row.drainageMm, stressDays:acc.stressDays+Number(row.stressed),
  }),{irrigationMm:0,rainMm:0,drainageMm:0,stressDays:0});
  const calendarDays=through<from?0:spanDays(from,through)+1;
  const chronology=events.sort((a,b)=>b.through.localeCompare(a.through)||b.date.localeCompare(a.date)||a.type.localeCompare(b.type))
    .map((row,index)=>({...row,id:fingerprint([method,input.scope.boundary,index,row]).slice(0,24)}));
  return {method,from,through,anchor,modeledDays,calendarDays,observedSpan,totals,thresholdMm:input.water.thresholdMm,
    complete:modeledDays>0&&modeledDays===calendarDays,paired,rows,events:chronology};
}
