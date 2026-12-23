import { z } from "zod";
import { simulateRootZone } from "../simulation/water-balance";

export const firstGrowthMethod = "agromax-gem-v1";
export const previousGrowthMethod = "agromax-gem-v2";
export const growthMethod = "agromax-gem-v3";
export type GrowthMethod=typeof firstGrowthMethod|typeof previousGrowthMethod|typeof growthMethod;
const dayMs = 86_400_000;
export const clamp = (value:number, low=0, high=1) => Math.min(high, Math.max(low, value));
export const stages = ["sowing","emergence","vegetative","flowering","grain-fill","maturity"] as const;
export const profileIds = ["early","balanced","late"] as const;
export const cropIds = ["wheat","maize"] as const;
export const climates = ["dry","normal","wet"] as const;
type Profile = {id:typeof profileIds[number]; thresholds:readonly number[]; base:number; ceiling:number;
  heat:number; rue:number; harvestIndex:number; criticalSensitivity:number; rootShare:number};
const profiles: Record<typeof cropIds[number],readonly Profile[]> = {
  wheat:[
    {id:"early",thresholds:[90,215,790,945,1320],base:4,ceiling:28,heat:29,rue:1.45,harvestIndex:.48,criticalSensitivity:.17,rootShare:.24},
    {id:"balanced",thresholds:[105,235,870,1030,1450],base:4,ceiling:28,heat:28,rue:1.58,harvestIndex:.47,criticalSensitivity:.22,rootShare:.23},
    {id:"late",thresholds:[110,260,960,1150,1600],base:4,ceiling:28,heat:27,rue:1.7,harvestIndex:.49,criticalSensitivity:.27,rootShare:.22},
  ],
  maize:[
    {id:"early",thresholds:[72,210,655,795,1150],base:8,ceiling:32,heat:33,rue:2.15,harvestIndex:.49,criticalSensitivity:.18,rootShare:.24},
    {id:"balanced",thresholds:[82,230,740,875,1280],base:8,ceiling:32,heat:32,rue:2.35,harvestIndex:.5,criticalSensitivity:.23,rootShare:.23},
    {id:"late",thresholds:[93,250,820,965,1430],base:8,ceiling:32,heat:31,rue:2.5,harvestIndex:.51,criticalSensitivity:.25,rootShare:.22},
  ],
};
const weatherEffect = {dry:{temp:2,rain:.62,et:1.14,radiation:1.07},normal:{temp:0,rain:1,et:1,radiation:1},wet:{temp:-.6,rain:1.28,et:.92,radiation:.94}};
const date = z.iso.date();
const dateAt = (start:string, i:number) => new Date(Date.parse(start)+i*dayMs).toISOString().slice(0,10);
export const planSchema = z.object({
  crop:z.enum(cropIds),
  profiles:z.array(z.enum(profileIds)).min(2).max(3),
  sowing:date,
  duration:z.number().int().min(30).max(340).default(300),
  initialN:z.number().min(0).max(400).default(45),
  mineralization:z.number().min(0).max(1).default(.24),
  fertilizer:z.array(z.object({date,n:z.number().min(0).max(250)}).strict()).max(24).default([]),
  referenceIrrigation:z.number().min(0).max(60).default(0),
}).strict().superRefine((plan, ctx)=>{
  if(new Set(plan.profiles).size!==plan.profiles.length)ctx.addIssue({code:"custom",path:["profiles"],message:"Farklı iki veya üç profil seç."});
  if(new Set(plan.fertilizer.map(item=>item.date)).size!==plan.fertilizer.length||plan.fertilizer.some(item=>item.date<plan.sowing||item.date>dateAt(plan.sowing,plan.duration-1)))
    ctx.addIssue({code:"custom",path:["fertilizer"],message:"Azot günleri sezon içinde ve benzersiz olmalı."});
});
export const radiationSchema=z.object({source:z.string().trim().min(4).max(180),version:z.string().trim().min(1).max(120),
  days:z.array(z.object({date,mj:z.number().min(0).max(45)}).strict()).min(1).max(340)}).strict()
  .refine(data=>new Set(data.days.map(day=>day.date)).size===data.days.length,"Her günün tek radyasyon kaydı olmalı.");
export const harvestSchema = z.object({profile:z.enum(profileIds),date,kgHa:z.number().gt(0).max(30_000),
  source:z.string().trim().min(5).max(180)}).strict();
type Plan = z.infer<typeof planSchema>;
type WaterInput = Parameters<typeof simulateRootZone>[0];
type Irrigation = Parameters<typeof simulateRootZone>[1];
type Weather = WaterInput["days"][number]&{radiation:number; radiationType:"reference"|"recorded"|"estimated"};
export type GrowthInput = {plan:Plan; profiles:Profile[]; soil:WaterInput["soil"]; days:Weather[]; irrigation:Irrigation; efficiency:number};
const ordinal=(date:string)=>(Date.parse(date)-Date.UTC(Number(date.slice(0,4)),0,1))/dayMs;
const annualCycle=(date:string,peak:number)=>Math.cos(2*Math.PI*(ordinal(date)-peak)/365.25);
const radiation=(date:string)=>13+8*annualCycle(date,172);
export function prepareGrowth(plan:Plan, balance:{days:WaterInput["days"];soil:WaterInput["soil"];efficiency:number;irrigation:Irrigation}|null,
  observed:z.infer<typeof radiationSchema>|undefined):GrowthInput {
  const values=new Map(observed?.days.map(row=>[row.date,row.mj]));
  const through=dateAt(plan.sowing,plan.duration-1);
  const days:Weather[]=balance
    ?balance.days.filter(day=>day.date>=plan.sowing&&day.date<=through).map(day=>({...day,radiation:values.get(day.date)??radiation(day.date),
      radiationType:values.has(day.date)?"recorded":"estimated"}))
    :Array.from({length:plan.duration},(_,i)=>{
      const date=dateAt(plan.sowing,i),r=radiation(date);
      return {date,et0Mm:Math.max(.65,(r-3)*.26),effectiveRainMm:i%9===2?12:i%9===6?4:0,
        cropCoefficient:0,meanTempC:13.2+9.2*annualCycle(date,203),radiation:values.get(date)??r,radiationType:values.has(date)?"recorded":"reference"};
    });
  if(!days.length||days[0]!.date!==plan.sowing)throw new RangeError("Su dengesi arşivi ekim gününden başlamalı. Ekimden önceki koşullar başlangıç su açığında saklanmalı.");
  if(balance&&balance.days[0]?.date!==plan.sowing)throw new RangeError("Başlangıç su açığını korumak için ekim gününde başlayan bir FAO-56 koşusu seç.");
  if(observed&&observed.days.some(row=>row.date<days[0]!.date||row.date>days.at(-1)!.date))
    throw new RangeError("Radyasyon kayıtları kullanılan hava serisinin kapsadığı günlerde olmalı.");
  const selected=profiles[plan.crop].filter(p=>plan.profiles.includes(p.id));
  const irrigation=balance?balance.irrigation.filter(row=>row.date<=days.at(-1)!.date):
    days.flatMap((day,i)=>plan.referenceIrrigation&&i>=40&&i%16===0?[{date:day.date,grossMm:plan.referenceIrrigation}]:[]);
  return {plan,profiles:selected,soil:balance?.soil??{fieldCapacity:.31,wiltingPoint:.15,rootDepthM:1.05,initialDepletionMm:42,depletionFraction:.52},
    days,irrigation,efficiency:balance?.efficiency??.82};
}
type GrowthDay={date:string;gdd:number;stage:typeof stages[number];roots:number;shoot:number;waterFactor:number;nFactor:number;heat:number;stress:number;
  criticalMemory:number;nitrogen:{incoming:number;uptake:number;leached:number;remaining:number};kc:number;depletion:number;radiation:number};
export function simulate(input:GrowthInput,profile:Profile,climate:typeof climates[number],method:GrowthMethod){
  const effect=weatherEffect[climate],thresholds=profile.thresholds;
  const initialRootWaterMm=input.soil.fieldCapacity*input.soil.rootDepthM*1000;
  let gdd=0;
  const canopyDays = input.days.map(day=>{
    const meanTempC=day.meanTempC+effect.temp;
    gdd+= Math.max(0,Math.min(meanTempC,profile.ceiling)-profile.base);
    const stageIndex=thresholds.filter(gate=>gdd>=gate).length;
    const leafArea=4.7*clamp((gdd-thresholds[0]!)/(thresholds[2]!-thresholds[0]!))
      * (1-.94*clamp((gdd-thresholds[3]!)/(thresholds[4]!-thresholds[3]!)));
    const cover=1-Math.exp(-.62*leafArea);
    return {...day,meanTempC,et0Mm:day.et0Mm*effect.et,effectiveRainMm:day.effectiveRainMm*effect.rain,
      cropCoefficient:.21+1.03*cover,gdd,stageIndex,cover,radiation:day.radiation*effect.radiation};
  });
  const water=simulateRootZone({days:canopyDays,soil:input.soil,systemEfficiency:input.efficiency,baseTemperatureC:profile.base},input.irrigation);
  const fertilizer=new Map(input.plan.fertilizer.map(row=>[row.date,row.n]));
  let n=input.plan.initialN,roots=0,shoot=0,memory=0,lastDepletion=input.soil.initialDepletionMm,et=0,irrigation=0,maxResidual=0;
  const days:GrowthDay[]=[];
  for (const [i,day] of canopyDays.entries()){
    const frame=water[i]!;
    const residual=frame.depletionMm-lastDepletion+frame.netIrrigationMm+day.effectiveRainMm-frame.drainageMm-frame.actualEtMm;
    maxResidual=Math.max(maxResidual,Math.abs(residual));
    lastDepletion=frame.depletionMm;
    const thermal=clamp((day.meanTempC-profile.base)/10)*(1-.55*clamp((day.meanTempC-profile.heat)/10));
    const potential=day.radiation*.48*day.cover*profile.rue*10*thermal;
    const waterFactor=frame.potentialEtMm>0?clamp(frame.actualEtMm/frame.potentialEtMm):1;
    const nIn=(fertilizer.get(day.date)??0)+input.plan.mineralization*thermal*waterFactor;
    const nBefore=n+nIn;
    const demand=potential*waterFactor*(day.stageIndex<3?.034:.021);
    const nFactor=demand>0?clamp(nBefore/demand):1;
    const uptake=demand*nFactor;
    const washedFraction=method===growthMethod
      ?.65*(1-Math.exp(-frame.drainageMm/initialRootWaterMm))
      :clamp(frame.drainageMm/180,0,.55);
    const leached=(nBefore-uptake)*washedFraction;
    n=nBefore-uptake-leached;
    const growth=potential*waterFactor*nFactor;
    const rootShare=clamp(profile.rootShare+.13*(1-waterFactor)-.14*day.gdd/thresholds[4]!,.07,.48);
    roots+=growth*rootShare; shoot+=growth*(1-rootShare);
    const heat=clamp((day.meanTempC-profile.heat)/8);
    const dailyStress=1-waterFactor*nFactor*(1-heat);
    if(method===firstGrowthMethod&&(day.stageIndex===3||day.stageIndex===4)){
      const impact=profile.criticalSensitivity*dailyStress*(day.stageIndex===3?1:.55);
      memory=1-(1-memory)*Math.exp(-impact);
    }
    if(method!==firstGrowthMethod){
      const priorGdd=canopyDays[i-1]?.gdd??0;
      const overlap=(from:number,to:number)=>Math.max(0,Math.min(day.gdd,to)-Math.max(priorGdd,from))/(to-from);
      const flowering=overlap(thresholds[2]!,thresholds[3]!);
      const filling=overlap(thresholds[3]!,thresholds[4]!);
      const impact=profile.criticalSensitivity*5*dailyStress*(flowering+.65*filling);
      memory=1-(1-memory)*Math.exp(-impact);
    }
    et+=frame.actualEtMm; irrigation+=frame.grossIrrigationMm;
    const budget={incoming:nIn,uptake,leached,remaining:n};
    days.push({date:day.date,gdd:day.gdd,stage:stages[day.stageIndex]!,roots,shoot,waterFactor,nFactor,heat,stress:dailyStress,
      criticalMemory:memory,nitrogen:budget,kc:day.cropCoefficient,depletion:frame.depletionMm,radiation:day.radiation});
    if(day.stageIndex===5)break;
  }
  if(maxResidual>1e-6)throw new Error("Growth daily water balance does not close");
  const last=days.at(-1)!;
  const mature=last.stage==="maturity";
  const yieldKgHa=mature?last.shoot*profile.harvestIndex*(1-.67*last.criticalMemory):null;
  return {profile:profile.id,climate,days,summary:{yieldKgHa,biomass:last.shoot+last.roots,maturity:mature?last.date:null,
    duration:mature?days.length:null,etMm:et,irrigationMm:irrigation,wue:yieldKgHa!==null&&et>0?yieldKgHa/(10*et):null,
    memory:last.criticalMemory,maxWaterResidualMm:maxResidual,
    stageDates:stages.map(stage=>({stage,date:days.find(day=>day.stage===stage)?.date??null}))}};
}
export function growth(input:GrowthInput,method:GrowthMethod=growthMethod){
  const curves=input.profiles.flatMap(profile=>climates.map(climate=>simulate(input,profile,climate,method)));
  const comparison=input.profiles.map(profile=>{
    const results=curves.filter(curve=>curve.profile===profile.id);
    const values=results.flatMap(curve=>curve.summary.yieldKgHa===null?[]:[curve.summary.yieldKgHa]);
    const normal=results.find(curve=>curve.climate==="normal")!.summary;
    return {profile:profile.id,normal,completed:values.length,range:values.length?[Math.min(...values),Math.max(...values)]:null};
  });
  const radiationDays=Object.fromEntries((["recorded","estimated","reference"] as const).map(key=>[key,input.days.filter(day=>day.radiationType===key).length]));
  return {curves,comparison,radiationDays};
}
