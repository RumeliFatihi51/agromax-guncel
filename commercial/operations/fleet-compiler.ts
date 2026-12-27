import { z } from "zod";

export const fleetMethod="agromax-fleet-rehearsal-v1";
export const fid=z.string().regex(/^[a-f0-9]{32}$/);
const quantity=z.number().min(0).max(1_000_000);
const time=z.number().int().min(0).max(10080);
const rate=z.number().min(.001).max(10000);
const wind=z.number().min(0).max(80);
const rain=z.number().min(0).max(100);
const work=z.enum(["inspect","water","protect"]);
const weather=z.object({from:time,to:time,wind,rain}).strict();
export const assetInput=z.object({
  name:z.string().trim().min(2).max(80), kind:z.enum(["survey_drone","spray_drone","tractor","rover","pivot"]),
  waterTank:quantity, liquidTank:quantity, waterFlow:quantity, liquidFlow:quantity,
  energyUnit:z.enum(["kWh","L"]), energyCapacity:rate, reserve:quantity, drainPerHour:rate,
  areaPerHour:rate, transit:time.max(180), service:time.min(1).max(360),
  maxWind:wind,maxRain:rain, enabled:z.boolean(), availability:z.enum(["available","maintenance","fault"]).optional(), fields:z.array(fid).max(30),
}).strict().superRefine((a,ctx)=>{
  if(a.enabled&&a.availability&&a.availability!=="available")ctx.addIssue({code:"custom",path:["enabled"],message:"Bakım/arızalı araç etkin olamaz."});
  if(a.reserve>=a.energyCapacity || (a.kind==="pivot"&&(a.fields.length!==1||a.transit!==0)))
    ctx.addIssue({code:"custom",path:["reserve"],message:"Enerji rezervi kapasitenin altında olmalı. Pivot için tek parsel ve sıfır transfer gerekli."});
  if(new Set(a.fields).size!==a.fields.length)ctx.addIssue({code:"custom",path:["fields"],message:"Aynı parsel tekrarlanamaz."});
});
export type Asset=z.infer<typeof assetInput>&{id:string;version:number};
export const targetInput=z.object({
  field:fid,source:z.enum(["field","recipe","scout","physics"]),
  reference:fid.optional(), entry:z.string().min(1).max(40).optional(),
  operation:work, areaHa:z.number().min(.00001).max(10000).optional(),
  waterM3:quantity,liquidL:quantity,priority:z.number().int().min(1).max(5),
}).strict().refine(t=>t.source==="field"?(!t.reference&&!t.entry):!!t.reference);
export const intentInput=z.object({
  title:z.string().trim().min(3).max(120), start:z.iso.datetime(), minutes:time.min(15),
  waterM3:quantity, liquidL:quantity, weather:z.array(weather).min(1).max(50),
  targets:z.array(targetInput).min(1).max(20),
}).strict().refine(r=>r.weather.every((w,i)=>w.from<w.to&&w.to<=r.minutes&&(!i||r.weather[i-1]!.to<=w.from)),
  {message:"Hava pencereleri sıralı, süre içinde ve çakışmasız olmalı."});
export const incidentInput=z.discriminatedUnion("kind",[
  z.object({kind:z.literal("failure"),at:time,asset:fid}).strict(),
  z.object({kind:z.literal("battery"),at:time,asset:fid,remaining:z.number().min(0).max(1_000_000)}).strict(),
  z.object({kind:z.literal("weather"),at:time,until:time,wind,rain}).strict(),
]);
export type Intent=z.infer<typeof intentInput>;
export type Incident=z.infer<typeof incidentInput>;
export type Target={
  id:string; field:string; name:string; geometry:string; shape:unknown; point:[number,number]|null;
  bounds:number[]; areaHa:number; waterM3:number; liquidL:number; operation:z.infer<typeof work>;
  priority:number; source:string; reference?:string; revision:string; earliest?:number; latest?:number;
};
export type Segment={
  asset:string; target:string; field:string; from:number; to:number; workFrom:number; workTo:number;
  amount:number; water:number; liquid:number; energy:number; serviceFrom:number; serviceTo:number;
  state:"scheduled"|"finished"|"partial";
};
type Failure="water"|"liquid"|"energy"|"weather"|"load"|"asset"|"deadline"|"search";
type Block={target:string|null;code:Failure;required?:number;available?:number};
export type Schedule={state:"scheduled"|"blocked";segments:Segment[];blocking:Block[];
  remainder:{target:string; fraction:number}[]; minute:number; events:Incident[]; nodes:number};
export type Manifest={method:typeof fleetMethod; intent:Intent; targets:Target[]; assets:Asset[]};
const EPS=1e-8;
const MAX_SEGMENTS=100;
const MAX_NODES=1900;
const supported:Record<Asset["kind"],Target["operation"][]>={
  survey_drone:["inspect"],spray_drone:["protect"],tractor:["inspect","water","protect"],
  rover:["inspect","water","protect"],pivot:["water"],
};
const mobile=(a:Asset)=>a.kind!=="pivot";
const overlaps=(a:number[],b:number[])=>!(a[2]!<b[0]!||b[2]!<a[0]!||a[3]!<b[1]!||b[3]!<a[1]!);
const budget=(slots:Segment[],key:"water"|"liquid")=>slots.reduce((sum,s)=>sum+s[key],0);
const allowed=(a:Asset,target:Target)=>a.enabled&&supported[a.kind].includes(target.operation)&&(!a.fields.length||a.fields.includes(target.field));
function winAt(windows:Intent["weather"],from:number,to:number,a:Asset):number|null{
  let edge=from;
  for(const w of windows){
    if(w.to<=edge)continue;
    if(w.from>edge)return w.from;
    if(w.wind>a.maxWind||w.rain>a.maxRain)return w.to;
    edge=w.to;
    if(edge>=to)return null;
  }
  return Infinity;
}
function weatherAt(initial:Intent["weather"], events:Incident[]){
  let windows=initial.map(w=>({...w}));
  for(const e of events)if(e.kind==="weather"){
    windows=windows.flatMap(w=>{
      if(w.to<=e.at||w.from>=e.until)return [w];
      const result:Intent["weather"]=[];
      if(w.from<e.at)result.push({...w,to:e.at});
      if(w.to>e.until)result.push({...w,from:e.until});
      return result;
    });
    windows.push({from:e.at,to:e.until,wind:e.wind,rain:e.rain});
    windows.sort((a,b)=>a.from-b.from);
  }
  return windows;
}
function progress(previous:Schedule|null,event:Incident|undefined){
  if(!previous||!event)return [];
  return previous.segments.flatMap(s=>{
    if(s.from>=event.at)return [];
    if(s.to<=event.at)return [{...s,state:s.state==="scheduled"?"finished" as const:s.state}];
    const active=Math.max(0,Math.min(1,(event.at-s.workFrom)/(s.workTo-s.workFrom)));
    return [{...s,to:event.at,workTo:Math.max(s.workFrom,Math.min(s.workTo,event.at)),serviceTo:Math.min(s.serviceTo,event.at),
      amount:s.amount*active,water:s.water*active,liquid:s.liquid*active,
      energy:s.energy*Math.max(0,(event.at-s.from)/(s.to-s.from)),state:"partial" as const}];
  });
}
function serviceKey(a:Asset){return a.energyUnit==="kWh"?"electrical":"fuel";}
function scheduleSlot(a:Asset,t:Target,fraction:number,minimum:number,slots:Segment[],weather:Intent["weather"],
  deadline:number,targets:Map<string,Target>,assets:Map<string,Asset>,energyCap:number):Segment|Failure {
  const water=t.waterM3*fraction,liquid=t.liquidL*fraction;
  if(water>a.waterTank+EPS||liquid>a.liquidTank+EPS||water>0&&a.waterFlow<=0||liquid>0&&a.liquidFlow<=0)return "load";
  const work=Math.max(1,Math.ceil(60*Math.max(t.areaHa*fraction/a.areaPerHour,water>0?water/a.waterFlow:0,liquid>0?liquid/a.liquidFlow:0)));
  const active=work+2*a.transit,energy=active/60*a.drainPerHour;
  if(energy>energyCap-a.reserve+EPS)return "energy";
  let start=minimum,weatherBlocked=false;
  for(let iterations=0;iterations<350;iterations++){
    const from=start+a.service,to=from+active;
    if(to>deadline)return weatherBlocked?"weather":"deadline";
    const blocked=winAt(weather,from,to,a);
    if(blocked!==null){
      if(!Number.isFinite(blocked))return "weather";
      weatherBlocked=true;
      start=Math.max(start+1,blocked-a.service);
      continue;
    }
    let shift=start;
    for(const s of slots){
      if(s.state!=="scheduled")continue;
      const other=assets.get(s.asset)!,region=targets.get(s.target)!;
      if(start<s.to&&to>s.serviceFrom&&a.id===s.asset)shift=Math.max(shift,s.to);
      if(start<s.serviceTo&&from>s.serviceFrom&&serviceKey(a)===serviceKey(other))shift=Math.max(shift,s.serviceTo);
      if(from<s.to&&to>s.from&&(overlaps(t.bounds,region.bounds)||mobile(a)&&mobile(other)))shift=Math.max(shift,s.to-a.service);
    }
    if(shift>start){start=shift;continue;}
    return {asset:a.id,target:t.id,field:t.field,from,to,workFrom:from+a.transit,workTo:to-a.transit,amount:fraction,
      water,liquid,energy,serviceFrom:start,serviceTo:from,state:"scheduled"};
  }
  return "search";
}
const sortSlots=(a:Segment,b:Segment)=>a.from-b.from||a.asset.localeCompare(b.asset)||a.target.localeCompare(b.target);

export function compileFleet(m:Manifest,previous:Schedule|null=null,event?:Incident):Schedule {
  const {intent,targets,assets}=m;
  const events=[...previous?.events??[],...event?[event]:[]];
  const minute=event?.at??0;
  const kept=progress(previous,event);
  const result=(slots:Segment[],blocking:Block[],nodes:number):Schedule=>({
    state:blocking.length?"blocked":"scheduled",segments:[...slots].sort(sortSlots),blocking,minute,events,nodes,
    remainder:targets.map(t=>({target:t.id,fraction:Math.max(0,1-slots.filter(s=>s.target===t.id).reduce((sum,s)=>sum+s.amount,0))})),
  });
  const requiredWater=targets.reduce((sum,t)=>sum+t.waterM3,0);
  const requiredLiquid=targets.reduce((sum,t)=>sum+t.liquidL,0);
  const budgetIssues:Block[]=[];
  if(requiredWater>intent.waterM3+EPS)budgetIssues.push({target:null,code:"water",required:requiredWater,available:intent.waterM3});
  if(requiredLiquid>intent.liquidL+EPS)budgetIssues.push({target:null,code:"liquid",required:requiredLiquid,available:intent.liquidL});
  if(budgetIssues.length)return result(kept,budgetIssues,0);
  const failed=new Set(events.flatMap(e=>e.kind==="failure"?[e.asset]:[]));
  const energyCaps=new Map(events.flatMap(e=>e.kind==="battery"?[[e.asset,e.remaining] as const]:[]));
  const aMap=new Map(assets.map(a=>[a.id,a])),tMap=new Map(targets.map(t=>[t.id,t]));
  const weather=weatherAt(intent.weather,events);
  const failures=new Map<string,Set<Failure>>();
  const seen=new Set<string>();
  let nodes=0,best:Segment[]|null=null,bestFinish=Infinity;
  function visit(slots:Segment[]){
    if(nodes++>=MAX_NODES)return;
    const latest=Math.max(minute,...slots.map(s=>s.to));
    if(latest>bestFinish)return;
    const todo=targets.map(t=>({t,remaining:1-slots.filter(s=>s.target===t.id).reduce((s,row)=>s+row.amount,0)}))
      .filter(t=>t.remaining>EPS).sort((a,b)=>b.t.priority-a.t.priority||a.t.id.localeCompare(b.t.id));
    if(!todo.length){
      if(latest<bestFinish||best===null){best=slots;bestFinish=latest;}
      return;
    }
    if(slots.length>=MAX_SEGMENTS)return;
    const key=JSON.stringify(slots.filter(x=>x.state==="scheduled").sort(sortSlots));
    if(seen.has(key))return;
    seen.add(key);
    for(const {t,remaining} of todo){
      const reasons=failures.get(t.id)??new Set<Failure>();
      failures.set(t.id,reasons);
      const candidates=assets.filter(a=>!failed.has(a.id)&&allowed(a,t));
      if(!candidates.length)reasons.add("asset");
      const next:Segment[]=[];
      for(const a of candidates){
        const cap=Math.min(a.energyCapacity,energyCaps.get(a.id)??Infinity);
        const maxWorking=Math.floor((cap-a.reserve)*60/a.drainPerHour)-2*a.transit;
        if(maxWorking<1){reasons.add("energy");continue;}
        const loadLimit=Math.min(t.waterM3? a.waterTank/t.waterM3:1,t.liquidL?a.liquidTank/t.liquidL:1);
        const loadTime=Math.max(t.areaHa/a.areaPerHour,t.waterM3?(a.waterFlow?t.waterM3/a.waterFlow:Infinity):0,
          t.liquidL?(a.liquidFlow?t.liquidL/a.liquidFlow:Infinity):0)*60;
        if(loadLimit<=EPS||!Number.isFinite(loadTime)){reasons.add("load");continue;}
        const max=Math.min(remaining,loadLimit,maxWorking/loadTime);
        if(max<=EPS){reasons.add("energy");continue;}
        const earliest=Math.max(t.earliest??0,minute+(event?5:0)),deadline=Math.min(t.latest??intent.minutes,intent.minutes);
        const spans=weather.filter(w=>w.wind<=a.maxWind&&w.rain<=a.maxRain)
          .map(w=>Math.min(w.to,deadline)-Math.max(w.from,earliest+a.service)-2*a.transit)
          .filter(span=>span>0).sort((a,b)=>b-a).slice(0,2);
        const splits=[...new Set([max,...max>=.2?[max/2]:[],...spans.map(span=>Math.min(max,span/loadTime))])];
        for(const fraction of splits){
          if(fraction<=EPS||remaining/fraction>MAX_SEGMENTS)continue;
          const option=scheduleSlot(a,t,fraction,earliest,slots,weather,deadline,tMap,aMap,cap);
          if(typeof option==="string")reasons.add(option);
          else next.push(option);
        }
      }
      next.sort((a,b)=>b.amount-a.amount||a.to-b.to||a.asset.localeCompare(b.asset));
      for(const slot of next.slice(0,6)){
        if(nodes>=MAX_NODES)return;
        visit([...slots,slot]);
      }
      if(next.length===0&&reasons.size===0)reasons.add("search");
    }
  }
  visit(kept);
  if(best!==null){
    const schedule=result(best,[],nodes);
    if(budget(schedule.segments,"water")<=intent.waterM3+EPS&&budget(schedule.segments,"liquid")<=intent.liquidL+EPS)return schedule;
  }
  const remaining=targets.filter(t=>!kept.some(s=>s.target===t.id)||kept.filter(s=>s.target===t.id).reduce((sum,s)=>sum+s.amount,0)<1-EPS);
  const blocks:Block[]=remaining.flatMap(t=>[...failures.get(t.id)??[]].map(code=>({target:t.id,code})));
  if(nodes>=MAX_NODES||!blocks.length)blocks.push({target:null,code:"search"});
  return result(kept,blocks,nodes);
}
