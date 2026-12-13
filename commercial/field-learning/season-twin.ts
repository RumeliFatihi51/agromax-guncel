import { z } from "zod";
import { localDate } from "../../shared/contracts/commercial";
import { addDays } from "../operations/farm-planner";
import { resourceKey } from "../operations/resource-calendar";

export const seasonMethod = "agromax-season-twin-v1";
export const id = z.string().regex(/^[a-f0-9]{32}$/);
const name = z.string().trim().min(1).max(100);
const minor = z.number().int().min(0).max(10_000_000_000);
const days = z.number().int().min(0).max(550);
const quantity = z.number().min(0).max(100_000_000);
export const categories = ["seed","irrigation","fertilizer","protection","labor","equipment","fuel","energy","rent","storage","transport","harvest","inspection","other"] as const;
export const activityInput = z.object({
  title: name, category: z.enum(categories), day: localDate, payOn: localDate,
  costMinor: minor.nullable(), waterM3: quantity.nullable(),
  costRecord: id.optional(),
  team: name.or(z.literal("")), equipment: name.or(z.literal("")),
  start: z.number().int().min(360).max(1185), minutes: z.number().int().min(0).max(600),
  material: z.object({quantity, unit: z.enum(["kg","L","hour","unit"]), rateMinor:minor.nullable(),
    nPercent:z.number().min(0).max(100).nullable(), pPercent:z.number().min(0).max(100).nullable(),
    kPercent:z.number().min(0).max(100).nullable(),
  }).strict().refine(row => row.unit==="kg" || [row.nPercent,row.pPercent,row.kPercent].every(value=>value===null)).optional(),
}).strict().refine(row => row.start + row.minutes <= 1200 && (row.minutes === 0 || row.minutes >= 15))
  .refine(row => row.minutes === 0 || !!row.team, "Süre girilen işe ekip seç.");

const harvestInput = z.object({
  kgPerDecare: z.tuple([quantity,quantity,quantity]), pricesMinorPerKg: z.tuple([minor,minor,minor]),
  saleOn: localDate, lossPercent: z.number().min(0).max(100),
}).strict().refine(item => [item.kgPerDecare,item.pricesMinorPerKg].every(([low,mid,high]) => low<=mid && mid<=high));
const capturedPlan = z.object({
  title: name, crop: name, variety: name.or(z.literal("")), sowing: localDate, harvest: localDate,
  milestones: z.array(z.object({title:name, offset:days, targetGdd:z.number().positive().max(30000).nullable().optional()}).strict()).max(10),
  baseC:z.number().min(-10).max(30).nullable().optional(),
  activities: z.array(activityInput).max(36), harvestQuote: harvestInput.nullable(),
  waterOption: z.string().regex(/^[a-z0-9-]{1,24}$/).nullable(),
}).strict().superRefine((plan, ctx) => {
  if (plan.harvest < plan.sowing || plan.harvest > addDays(plan.sowing,550))
    ctx.addIssue({code:"custom",path:["harvest"],message:"Hasat tarihi ekimden sonraki 550 günlük pencereye sığmalı."});
  if (plan.harvestQuote && (plan.harvestQuote.saleOn < plan.harvest || plan.harvestQuote.saleOn > addDays(plan.harvest,365)))
    ctx.addIssue({code:"custom",path:["harvestQuote","saleOn"],message:"Tahsilat günü hasattan sonraki bir yıl içinde olmalı."});
  if (plan.milestones.some(row=>addDays(plan.sowing,row.offset)>plan.harvest))
    ctx.addIssue({code:"custom",path:["milestones"],message:"Gelişim evresi hasattan sonra olamaz."});
  if(plan.baseC==null && plan.milestones.some(row=>row.targetGdd!=null))
    ctx.addIssue({code:"custom",path:["baseC"],message:"Isı toplamı eşikleri için taban sıcaklığını gir."});
  if (plan.activities.some(row=>row.day<plan.sowing||row.day>addDays(plan.harvest,365)||
    row.payOn<addDays(plan.sowing,-365)||row.payOn>addDays(plan.harvest,365)))
    ctx.addIssue({code:"custom",path:["activities"],message:"İş ve ödeme tarihleri sezon penceresine sığmalı."});
  const linkedCosts=plan.activities.flatMap(row=>row.costRecord?[row.costRecord]:[]);
  if (new Set(linkedCosts).size!==linkedCosts.length)
    ctx.addIssue({code:"custom",path:["activities"],message:"Aynı gider kaydını bir seçenekte bir kez kullan."});
});

const limits = {
  dailyWaterM3: quantity.nullable(), dailyWorkMinutes: z.number().int().min(0).max(100_000).nullable(),
  budgetMinor: minor.nullable(),
};
export const seasonInput = z.object({
  title: name, sowing: localDate, through: localDate,
  openingMinor: minor.nullable(), ...limits, waterRun: id.nullable(), discovery: id.nullable(),
  plans: z.array(capturedPlan).min(2).max(4),
}).strict().superRefine((input, ctx) => {
  if (input.through < input.sowing || input.through > addDays(input.sowing,550))
    ctx.addIssue({code:"custom",path:["through"],message:"Sezon sonu başlangıçtan sonraki 550 günlük pencereye sığmalı."});
  if (input.plans.some(plan=>plan.sowing<addDays(input.sowing,-90)||plan.harvest>addDays(input.through,180)))
    ctx.addIssue({code:"custom",path:["plans"],message:"Seçenekler ortak sezon penceresine yakın olmalı."});
  if (new Set(input.plans.map(plan=>plan.title.toLocaleLowerCase("tr"))).size!==input.plans.length)
    ctx.addIssue({code:"custom",path:["plans"],message:"Seçeneklere farklı adlar ver."});
  if (input.plans.some(plan=>!!plan.waterOption!==!!input.waterRun))
    ctx.addIssue({code:"custom",path:["waterRun"],message:"Su koşumu seçildiyse her plan için bir su seçeneği seç."});
});

export const harvestActual = z.object({
  on: localDate, paidOn: localDate.nullable(), saleableKg: quantity, revenueMinor: minor.nullable(),
  reference: name, plan: z.number().int().min(0).max(3), mutation: id,
}).strict().refine(row=>(row.paidOn===null)===(row.revenueMinor===null) && (!row.paidOn || row.paidOn >= row.on));
export type SeasonInput = z.infer<typeof seasonInput>;
export type Activity = z.infer<typeof activityInput>;

export type WaterOption = {
  key: string; from: string; through: string; volumeM3: number;
  final: {condition: string; stress: number; depletionMm: number}[];
  applications: {day: string; waterM3: number; costMinor: number|null; minutes: number|null}[];
  costMinor: number | null; lowMinor: number | null; highMinor: number | null;
  excluded: string[];
};

export type WorkSlot = {field: string; title: string; day: string; team: string; equipment: string;
  start: number; minutes: number; waterM3: number | null};
export function overlappingResources(first: WorkSlot, next: WorkSlot) {
  if(first.day!==next.day || !first.minutes || !next.minutes ||
    first.start>=next.start+next.minutes || next.start>=first.start+first.minutes)return [];
  return (["team","equipment"] as const).filter(key=>first[key]&&resourceKey(first[key])===resourceKey(next[key]));
}
export function checkSchedule(rows: WorkSlot[], limit: Pick<SeasonInput,"dailyWaterM3"|"dailyWorkMinutes">) {
  const issues: {day:string; code:string; work:string[]}[] = [];
  const byDay = new Map<string,WorkSlot[]>();
  for(const row of rows) {
    if (!byDay.has(row.day)) byDay.set(row.day,[]);
    byDay.get(row.day)!.push(row);
  }
  for(const [day,work] of [...byDay].sort((a,b)=>a[0].localeCompare(b[0]))) {
    if(work.length>100) {
      issues.push({day,code:"schedule_capacity",work:[]});
      continue;
    }
    const attending = work.filter(row=>row.minutes>0);
    const names = work.map(row=>row.title);
    if (limit.dailyWorkMinutes!==null&&attending.reduce((sum,row)=>sum+row.minutes,0)>limit.dailyWorkMinutes)
      issues.push({day,code:"labor_limit",work:names});
    if (limit.dailyWaterM3!==null) {
      if (work.some(row=>row.waterM3===null)) issues.push({day,code:"water_unknown",work:names});
      else if (work.reduce((sum,row)=>sum+row.waterM3!,0)>limit.dailyWaterM3)
        issues.push({day,code:"water_limit",work:names});
    }
    for (const [index,first] of attending.entries()) for (const next of attending.slice(index+1)) {
      for(const key of overlappingResources(first,next)) issues.push({day,code:key+"_conflict",work:[first.title,next.title]});
    }
  }
  return issues;
}
export function calendarFor(field: string, activities: Activity[]): WorkSlot[] {
  return activities.filter(row=>row.minutes>0 || row.category==="irrigation").map(row=>({
    field,title:row.title,day:row.day,team:row.team,equipment:row.equipment,start:row.start,minutes:row.minutes,
    waterM3:row.category==="irrigation"?row.waterM3:0,
  }));
}

function cashFlow(events: {day:string; amount:number}[], opening: number | null) {
  const daily = new Map<string,number>();
  for(const event of events) daily.set(event.day,(daily.get(event.day)??0)+event.amount);
  const weeks = new Map<string,{changeMinor:number; closingMinor:number|null}>();
  let balance = opening ?? 0;
  let lowest = balance, lowestDay: string|null = null;
  for(const [day,change] of [...daily].sort((a,b)=>a[0].localeCompare(b[0]))) {
    const weekday = (new Date(day+"T12:00:00Z").getUTCDay()+6)%7;
    const week = addDays(day,-weekday);
    balance += change;
    if(balance<lowest){lowest=balance;lowestDay=day;}
    weeks.set(week,{changeMinor:(weeks.get(week)?.changeMinor??0)+change,closingMinor:opening===null?null:balance});
  }
  return {weeks:[...weeks].map(([week,row])=>({week,...row})), gapMinor:opening===null?null:Math.max(0,-lowest), lowestDay};
}

export function activityCost(row:Activity) {
  if(row.costMinor!==null)return row.costMinor;
  if(row.material?.rateMinor==null)return null;
  const total=Math.round(row.material.quantity*row.material.rateMinor);
  return total<=10_000_000_000?total:null;
}

export function computeSeason(input: SeasonInput, field: string, area: number, water: WaterOption[],
  temperature:{day:string;meanC:number}[] = []) {
  const plans = input.plans.map(plan=>{
    const linked = water.find(option=>option.key===plan.waterOption) ?? null;
    const costLines = plan.activities.map(row=>({day:row.payOn,costMinor:activityCost(row),category:row.category}));
    const missing = [
      ...(!plan.activities.length ? ["no_operations"] : []),
      ...(costLines.some(row=>row.costMinor===null)?["cost_unknown"]:[]),
      ...(plan.waterOption&&!linked?["water_run_required"]:[]),
    ];
    const waterRows = plan.activities.filter(row=>row.category==="irrigation");
    const blocks = [...linked?.excluded??[]];
    if (linked && (linked.from<plan.sowing || linked.through>plan.harvest)) blocks.push("water_window");
    if (linked && linked.applications.some(application=>
      Math.abs(waterRows.filter(row=>row.day===application.day).reduce((sum,row)=>sum+(row.waterM3??0),0)-application.waterM3)>.05) ||
      linked && waterRows.some(row=>row.day>=linked.from&&row.day<=linked.through &&
        (row.waterM3===null || row.waterM3>0&&!linked.applications.some(item=>item.day===row.day))))
      blocks.push("water_schedule_mismatch");
    const total = costLines.reduce((sum,row)=>sum+(row.costMinor??0),0);
    const incompleteCosts = missing.includes("cost_unknown") || missing.includes("no_operations");
    const costMinor = incompleteCosts ? null : total;
    const costByCategory = Object.fromEntries(categories.map(category=>[category,costLines.filter(row=>row.category===category)
      .reduce((sum,row)=>sum+(row.costMinor??0),0)]));
    const waterM3 = waterRows.length && waterRows.every(row=>row.waterM3!==null)
      ? waterRows.reduce((sum,row)=>sum+row.waterM3!,0):null;
    const quote=plan.harvestQuote;
    const cases=quote?.kgPerDecare.map((yieldRate,index)=>{
      const saleableKg = Math.round(yieldRate*area*(1-quote.lossPercent/100)*1000)/1000;
      const revenue = Math.round(saleableKg*quote.pricesMinorPerKg[index]!);
      const revenueMinor=Number.isSafeInteger(revenue)?revenue:null;
      return {saleableKg, revenueMinor, marginMinor:costMinor===null||revenueMinor===null?null:revenueMinor-costMinor,
        breakEvenMinorPerKg:costMinor===null||saleableKg<=0?null:Math.ceil(costMinor/saleableKg),
        cash:costMinor===null||revenueMinor===null?null:cashFlow([...costLines.map(row=>({day:row.day,amount:-row.costMinor!})),
          {day:quote.saleOn,amount:revenueMinor}],input.openingMinor)};
    })??null;
    if (!cases) missing.push("harvest_assumption");
    else if(cases.some(row=>row.revenueMinor===null)) missing.push("revenue_overflow");
    const timeline = [{day:plan.sowing,title:plan.crop}, ...plan.milestones.map(row=>({day:addDays(plan.sowing,row.offset),title:row.title})),
      {day:plan.harvest,title:"harvest"}].sort((a,b)=>a.day.localeCompare(b.day));
    const byDay=new Map(temperature.map(row=>[row.day,row.meanC]));
    const thermalDays:{day:string;gdd:number}[]=[];
    if(plan.baseC!=null) {
      let gdd=0;
      for(let day=plan.sowing;day<=plan.harvest && byDay.has(day);day=addDays(day,1)) {
        gdd+=Math.max(0,byDay.get(day)!-plan.baseC);
        thermalDays.push({day,gdd});
      }
    }
    const thermal={through:thermalDays.at(-1)?.day??null,total:thermalDays.at(-1)?.gdd??null,
      stages:plan.milestones.filter(row=>row.targetGdd!=null).map(row=>({title:row.title,threshold:row.targetGdd,
        day:thermalDays.find(point=>point.gdd>=row.targetGdd!)?.day??null}))};
    const nutrients=plan.activities.filter(row=>row.category==="fertilizer");
    const nutritionKg=Object.fromEntries((["nPercent","pPercent","kPercent"] as const).map(key=>[key,
      nutrients.length&&nutrients.every(row=>row.material?.[key]!=null)
        ? nutrients.reduce((total,row)=>total+row.material!.quantity*row.material![key]!/100,0):null]));
    const calendar=calendarFor(field,plan.activities);
    const issues=checkSchedule(calendar,input);
    if(input.dailyWaterM3!==null && !waterRows.length) blocks.push("water_unknown");
    if(input.budgetMinor!==null && (costMinor===null || costMinor>input.budgetMinor)) blocks.push(costMinor===null?"cost_unknown":"budget_limit");
    return {title:plan.title,timeline,calendar,linked,waterM3,knownCostMinor:total,costMinor,costByCategory,
      costMinorPerDecare:area>0&&costMinor!==null?Math.round(costMinor/area):null,cases,missing,blocks,issues,
      cash:costMinor===null?null:cashFlow(costLines.map(row=>({day:row.day,amount:-row.costMinor!})),input.openingMinor),
      thermal,nutritionKg,eligible:!blocks.length&&!issues.length&&calendar.length>0};
  });
  const reference = plans[0]!;
  const weatherAlternatives = ["reference","dry","wet"].map(condition=>{
    const ranked=plans.flatMap((plan,index)=>{
      const track=plan.linked?.final.find(row=>row.condition===condition);
      return plan.eligible&&plan.linked&&track ? [{index,stress:track.stress,depletionMm:track.depletionMm,water:plan.linked.volumeM3}]:[];
    }).sort((a,b)=>a.stress-b.stress||a.water-b.water||a.index-b.index);
    return {condition,best:ranked[0]?.index??null,ranked};
  });
  return {plans, weatherAlternatives, differences: plans.slice(1).map(plan=>({
    costMinor:reference.costMinor===null||plan.costMinor===null?null:plan.costMinor-reference.costMinor,
    waterM3:reference.waterM3===null||plan.waterM3===null?null:plan.waterM3-reference.waterM3,
    marginMinor:reference.cases?.[1]?.marginMinor==null||plan.cases?.[1]?.marginMinor==null?null:plan.cases[1].marginMinor-reference.cases[1].marginMinor,
    stress: plan.linked&&reference.linked?plan.linked.final.map(track=>({condition:track.condition,
      delta:track.stress-(reference.linked!.final.find(item=>item.condition===track.condition)?.stress??track.stress)})):null,
  }))};
}
