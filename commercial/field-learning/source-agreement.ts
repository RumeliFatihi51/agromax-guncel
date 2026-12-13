import { fingerprint,irrigation,weather } from "../terra-brain/kernel";
import type { PilotSource } from "./water-pilot";

export const sourceAgreementMethod="daily-source-agreement-v1";
const rules={
  irrigation:{gross_mm:{absolute:2,fraction:.15,units:"mm"}},
  weather:{
    effective_rain_mm:{absolute:3,fraction:.35,units:"mm"},
    et0_mm:{absolute:.9,fraction:.2,units:"mm"},
    temperature_c:{absolute:2.5,fraction:0,units:"°C"},
    crop_coefficient:{absolute:.1,fraction:0,units:"Kc"},
  },
} as const;
type Kind=keyof typeof rules;
type Variable=keyof typeof rules.weather|keyof typeof rules.irrigation;
type SourceReference={
  id:string; digest:string; name:string; method:string; origin:"measurement"|"provider"|"declaration";
  resolutionMetres:number|null; receivedAt:string; coverageEnd:string;
};
type SourceValue={value:number;source:SourceReference};
type Bucket={day:string;kind:Kind;variable:Variable;values:SourceValue[]};
type Issue={
  day:string; kind:Kind; variable:Variable; state:"review"|"context"; units:string; spread:number;
  expectedTolerance:number; zeroDisagreement:boolean; sourceCount:number; low:SourceValue; high:SourceValue;
};
const tidy=(value:number)=>Number(value.toFixed(4));
const normalized=(text:string)=>text.normalize("NFKC").trim().toLocaleLowerCase("tr-TR").replace(/\s+/g," ");
const sourceOrder=(left:SourceValue,right:SourceValue)=>left.value-right.value||left.source.id.localeCompare(right.source.id);
const eligibility=(row:PilotSource,at:number,day:string)=>row.metadata.permissionConfirmed&&!row.metadata.synthetic&&
  Number.isFinite(Date.parse(row.availableAt))&&Date.parse(row.availableAt)<=at&&row.metadata.observedOn<=day;

function recordSource(row:PilotSource):SourceReference {
  const resolution=(row.metadata as {nativeResolutionMetres?:number}).nativeResolutionMetres;
  return {id:row.id,digest:row.digest,name:row.metadata.source,method:row.metadata.measurementMethod,
    origin:row.metadata.origin,resolutionMetres:typeof resolution==="number"&&Number.isFinite(resolution)&&resolution>0?resolution:null,
    receivedAt:row.availableAt,coverageEnd:row.metadata.observedOn};
}

function addRows(buckets:Map<string,Bucket>,source:PilotSource,dates:Set<string>) {
  const reference=recordSource(source);
  const save=(day:string,kind:Kind,variable:Variable,value:number)=>{
    if (!dates.has(day)||day>reference.coverageEnd) return;
    const key=day+"/"+kind+"/"+variable;
    const bucket=buckets.get(key)??{day,kind,variable,values:[]};
    bucket.values.push({value,source:reference});
    buckets.set(key,bucket);
  };
  if(source.kind==="irrigation"&&reference.origin==="measurement") {
    for(const raw of source.rows) {
      const row=irrigation.safeParse(raw);
      if(row.success)save(row.data.date,"irrigation","gross_mm",row.data.gross_mm);
    }
  }
  if(source.kind==="weather"&&reference.origin!=="declaration") {
    const variables=Object.keys(rules.weather) as (keyof typeof rules.weather)[];
    for(const raw of source.rows) {
      const row=weather.safeParse(raw);
      if(row.success) for(const key of variables)save(row.data.date,"weather",key,row.data[key]);
    }
  }
}

function strongestIssue(bucket:Bucket) {
  const {day,kind,variable,values}=bucket;
  const best=new Map<"review"|"context",Issue>();
  const rule=variable==="gross_mm"?rules.irrigation.gross_mm:rules.weather[variable];
  const compare=(group:SourceValue[],state:Issue["state"])=>{
    if(group.length<2)return;
    const ordered=group.slice().sort(sourceOrder);
    const low=ordered[0]!,high=ordered.at(-1)!;
    const tolerance=Math.max(rule.absolute,rule.fraction*Math.max(Math.abs(low.value),Math.abs(high.value)));
    const spread=high.value-low.value;
    const zeroDisagreement=kind==="irrigation"&&low.value===0&&high.value>=.5;
    if(spread<=tolerance+1e-9&&!zeroDisagreement)return;
    const candidate={day,kind,variable,state,units:rule.units,expectedTolerance:tidy(tolerance),spread:tidy(spread),
      low,high,sourceCount:group.length,zeroDisagreement};
    const earlier=best.get(state);
    if(!earlier || spread>earlier.spread || spread===earlier.spread&&low.source.id<earlier.low.source.id)best.set(state,candidate);
  };
  if(kind==="irrigation")compare(values,"review");
  else {
    const local=values.filter(row=>row.source.origin==="measurement");
    const comparable=new Map<string,SourceValue[]>();
    for(const value of local) {
      const method=normalized(value.source.method);
      const group=comparable.get(method)??[];
      group.push(value);
      comparable.set(method,group);
    }
    if(variable!=="crop_coefficient") {
      for(const group of comparable.values())compare(group,"review");
    }
    if(!best.has("review"))compare(values,"context");
  }
  return best.get("review")??best.get("context")??null;
}

export function checkSourceAgreement(input:{
  sources:PilotSource[];dates:string[];cutoff:string;day:string;truncated:boolean;
}) {
  const {dates,cutoff,day,truncated}=input;
  const at=Date.parse(cutoff);
  const unique=new Map(input.sources.filter(row=>eligibility(row,at,day)).map(row=>[row.id,row]));
  const buckets=new Map<string,Bucket>();
  const gaps={irrigation:[] as string[],weather:[] as string[]};
  const observedDates=new Set(dates.filter(date=>date<=day));
  for(const source of unique.values())addRows(buckets,source,observedDates);
  let compared=0;
  const issues:Issue[]=[];
  for(const item of buckets.values()) {
    if (new Set(item.values.map(value=>value.source.id)).size<2)continue;
    ++compared;
    const issue=strongestIssue(item);
    if(issue)issues.push(issue);
  }
  for(const date of observedDates) {
    if(!buckets.has(date+"/irrigation/gross_mm"))gaps.irrigation.push(date);
    if(!buckets.has(date+"/weather/et0_mm"))gaps.weather.push(date);
  }
  issues.sort((a,b)=>Number(b.state==="review")-Number(a.state==="review")||
    b.day.localeCompare(a.day)||a.kind.localeCompare(b.kind)||a.variable.localeCompare(b.variable));
  const review=issues.filter(item=>item.state==="review");
  const context=issues.length-review.length;
  const sortedDates=[...observedDates].sort();
  const summary={
    method:sourceAgreementMethod,cutoff,through:sortedDates.at(-1)??null,from:sortedDates[0]??null,truncated,
    totals:{days:sortedDates.length,compared,review:review.length,context,gaps:{irrigation:gaps.irrigation.length,weather:gaps.weather.length}},
    gaps:{irrigation:gaps.irrigation.sort(),weather:gaps.weather.sort()},
    issues:issues.slice(0,120),
    status:review.length?"needs_review":context?"different_contexts":truncated?"partial":!compared?"no_overlap":"checked",
    next:review[0]?{kind:review[0].kind,day:review[0].day,sourceIds:[review[0].low.source.id,review[0].high.source.id]}:null,
  };
  return {...summary,digest:fingerprint(summary)};
}
