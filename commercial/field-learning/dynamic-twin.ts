import { z } from "zod";
import { localDate } from "../../shared/contracts/commercial";
import { simulateRootZone } from "../simulation/water-balance";
import { fingerprint, weather } from "../terra-brain/kernel";
import { addDays, type PilotForecast } from "./water-pilot";
import { applicationBill, combineBills, grossLiters, priceEnvelope } from "./zone-economics/pricing";

export const twinMethod = "agromax-dynamic-water-twin-v1";
const int = (max: number) => z.number().int().min(0).max(max);
const depth = z.number().min(0).max(100);
export const twinInput = z.object({
  report: z.string().regex(/^[a-f0-9]{32}$/),
  horizon: z.union([z.literal(3),z.literal(5),z.literal(7)]),
  goal: z.enum(["protect_crop","save_water","save_money"]),
  depthMm: depth,
  efficiencyPercent: z.number().int().min(1).max(100).nullable(),
  rainDownPercent: int(100), rainUpPercent: int(80), etVariationPercent: int(25), priceVariationPercent: int(50),
  maxWaterM3: z.number().min(0).max(100_000_000).nullable(),
  maxCostMinor: int(1_000_000_000_000).nullable(),
  maxStressDays: int(7).nullable(),
  maxWorkMinutes: z.number().int().min(1).max(1440).nullable(),
  availableOffsets: z.array(int(6)).max(7).nullable(),
  baseline: z.array(z.object({ date:localDate, grossMm:depth }).strict()).max(7).optional(),
  manual: z.array(z.object({ date:localDate, grossMm:depth }).strict()).max(7),
  tariff: z.object({
    waterMinorPerM3:int(1_000_000),energyMinorPerKWh:int(1_000_000),laborMinorPerHour:int(1_000_000),
    setupMinorPerApplication:int(10_000_000),pumpWatts:int(150_000),flowLitersPerHour:z.number().int().min(1).max(2_000_000),
    laborPeople:int(30),setupMinutes:int(240),
  }).strict().nullable(),
}).strict().superRefine((value, ctx) => {
  for (const key of ["baseline","manual"] as const) {
    const schedule=value[key];
    if (schedule && new Set(schedule.map(item=>item.date)).size!==schedule.length)
      ctx.addIssue({code:"custom",path:[key],message:"Her tarih için tek uygulama gir."});
  }
  if (value.availableOffsets && new Set(value.availableOffsets).size !== value.availableOffsets.length)
    ctx.addIssue({code:"custom",path:["availableOffsets"],message:"Uygun günleri birer kez gir."});
  if (value.tariff && (value.tariff.energyMinorPerKWh>0 && !value.tariff.pumpWatts ||
      value.tariff.laborMinorPerHour>0 && !value.tariff.laborPeople))
    ctx.addIssue({code:"custom",path:["tariff"],message:"Enerji ve işçilik giderleri için pompa gücü ve çalışan sayısını doldur."});
});
export type TwinInput = z.infer<typeof twinInput>;
type DiscoveryContext = { id:string; day:string; method:string; control:{key:string;title:readonly string[]} | null } | null;
export type TwinSnapshot = {
  method:typeof twinMethod; geometry:string; season:number; synthetic:boolean; input:TwinInput; forecast:PilotForecast;
  discovery:DiscoveryContext; initialSource:string;
};

export function runDynamicTwin(snapshot:TwinSnapshot) {
  const { input, forecast } = snapshot;
  const base = forecast.balance.input;
  const areaM2 = forecast.balance.areaM2;
  if (snapshot.method !== twinMethod || !Number.isFinite(areaM2) || areaM2 <= 0)
    return { state:"invalid_source" } as const;
  const dates = Array.from({length:input.horizon},(_,i)=>addDays(forecast.issuedOn,i+1));
  const byDay = new Map<string,z.infer<typeof weather>>();
  for (const raw of forecast.future.rows) {
    const parsed=weather.safeParse(raw);
    if (!parsed.success || !dates.includes(parsed.data.date)) continue;
    if (byDay.has(parsed.data.date)) return { state:"invalid_source" } as const;
    byDay.set(parsed.data.date,parsed.data);
  }
  const missing=dates.filter(date=>!byDay.has(date));
  if (missing.length) return {state:"weather_gap",missing} as const;
  if ([...input.manual,...input.baseline??[]].some(row=>!dates.includes(row.date))) return {state:"invalid_schedule",dates} as const;

  const weatherDays=dates.map(date=>{
    const day=byDay.get(date)!;
    return {date,et0Mm:Number(day.et0_mm),effectiveRainMm:Number(day.effective_rain_mm),
      cropCoefficient:Number(day.crop_coefficient),meanTempC:Number(day.temperature_c)};
  });
  const soil={...base.soil,initialDepletionMm:forecast.initialMm};
  const capacity=1000*soil.rootDepthM*(soil.fieldCapacity-soil.wiltingPoint);
  if (!Number.isFinite(capacity) || capacity<=0 || forecast.initialMm<0 || forecast.initialMm>capacity)
    return {state:"invalid_source"} as const;
  const inputs={soil,days:weatherDays,baseTemperatureC:base.baseTemperatureC,
    systemEfficiency:input.efficiencyPercent===null ? base.systemEfficiency : input.efficiencyPercent/100};
  const conditions=[
    {key:"reference",rain:1,et:1},
    {key:"dry",rain:1-input.rainDownPercent/100,et:1+input.etVariationPercent/100},
    {key:"wet",rain:1+input.rainUpPercent/100,et:1-input.etVariationPercent/100},
  ];
  const recorded=(input.baseline??forecast.irrigation).filter(row=>dates.includes(row.date)&&row.grossMm>0);
  const candidates=[
    {key:"baseline",schedule:recorded},
    {key:"none",schedule:[]},
    ...(input.manual.length ? [{key:"manual",schedule:input.manual.filter(row=>row.grossMm>0)}] : []),
    ...(input.depthMm>0 ? dates.map((date,offset)=>({key:"day-"+offset,schedule:[{date,grossMm:input.depthMm}]})) : []),
    ...(input.depthMm>=.002 && dates.length>=5 ? [{key:"split",schedule:[
      {date:dates[0]!,grossMm:input.depthMm/2},{date:dates[3]!,grossMm:input.depthMm/2}]}] : []),
  ];
  const options = candidates.map(({key,schedule})=>{
    const plan=[...schedule].sort((a,b)=>a.date.localeCompare(b.date));
    const traces=conditions.map(condition=>{
      const days=weatherDays.map(day=>({...day,effectiveRainMm:day.effectiveRainMm*condition.rain}));
      const rows=simulateRootZone({...inputs,days},plan,condition.et);
      let stored=capacity-forecast.initialMm;
      const verified=rows.every((row,i)=>{
        const next=capacity-row.depletionMm;
        const residual=stored+days[i]!.effectiveRainMm+row.netIrrigationMm-row.drainageMm-row.actualEtMm-next;
        stored=next;
        return Math.abs(residual)<=1e-6&&next>=-1e-6&&next<=capacity+1e-6;
      });
      return {key:condition.key,rows,verified,stress:rows.filter(row=>row.actualEtMm+1e-9<row.potentialEtMm).length,
        drainageMm:rows.reduce((sum,row)=>sum+row.drainageMm,0),finalMm:rows.at(-1)!.depletionMm};
    });
    const litres=plan.map(row=>grossLiters(row.grossMm,areaM2)).filter(n=>n>0);
    const volumeM3=litres.reduce((sum,n)=>sum+n,0)/1000;
    const bill=input.tariff ? combineBills(litres.map(n=>applicationBill(n,input.tariff!))) : null;
    const prices=input.tariff ? priceEnvelope(litres,input.tariff,input.priceVariationPercent) : null;
    const maxStressDays=Math.max(...traces.map(item=>item.stress));
    const peakDrainageMm=Math.max(...traces.map(item=>item.drainageMm));
    const excluded=[
      ...(!traces.every(item=>item.verified)?["mass_balance"]:[]),
      ...(input.maxWaterM3!==null&&volumeM3>input.maxWaterM3?["water_limit"]:[]),
      ...(input.maxCostMinor!==null&&(!prices||prices.maxMinor>input.maxCostMinor)?[prices?"budget_limit":"tariff_required"]:[]),
      ...(input.maxStressDays!==null&&maxStressDays>input.maxStressDays?["stress_limit"]:[]),
      ...(input.maxWorkMinutes!==null&&plan.length&&(!input.tariff || litres.some(l=>applicationBill(l,input.tariff!).workMinutes>input.maxWorkMinutes!))?
        [input.tariff?"time_limit":"pump_required"]:[]),
      ...(input.availableOffsets&&plan.some(row=>!input.availableOffsets!.includes(dates.indexOf(row.date)))?["unavailable_day"]:[]),
    ];
    return {key,plan,volumeM3,bill,prices,maxStressDays,peakDrainageMm,excluded,traces,feasible:excluded.length===0};
  });
  const eligible=options.filter(item=>item.feasible);
  const objectives=(item:typeof options[number])=>[
    item.maxStressDays,item.volumeM3,item.prices?.maxMinor ?? 0,item.peakDrainageMm,
  ];
  const frontier=eligible.filter(option=>!eligible.some(other=>{
    const a=objectives(other), b=objectives(option);
    return a.every((value,i)=>value<=b[i]!)&&a.some((value,i)=>value<b[i]!);
  }));
  const rank=input.goal==="save_water"?[1,0,2,3]:input.goal==="save_money"?[2,0,1,3]:[0,1,2,3];
  const compare=(a:typeof options[number],b:typeof options[number])=>{
    const left=objectives(a),right=objectives(b);
    return rank.map(i=>left[i]!-right[i]!).find(delta=>delta!==0)??0;
  };
  const selected=(input.goal==="save_money"&&!input.tariff)?null:[...frontier].sort(compare)[0]??null;
  const baseOption=options[0]!;
  const advice=selected ? {
    option:selected.key, baseline:baseOption.key, stressDelta:selected.maxStressDays-baseOption.maxStressDays,
    volumeDeltaM3:selected.volumeM3-baseOption.volumeM3,
    moneyDeltaMinor:selected.bill&&baseOption.bill?selected.bill.totalMinor-baseOption.bill.totalMinor:null,
    drainageDeltaMm:selected.peakDrainageMm-baseOption.peakDrainageMm,
    caution:selected.maxStressDays>baseOption.maxStressDays?"stress_tradeoff":
      selected.peakDrainageMm>baseOption.peakDrainageMm+1e-6?"drainage_tradeoff":"verify_on_field",
  } : null;
  return {state:"ready",method:twinMethod,dates,weatherDays,capacityMm:capacity,thresholdMm:capacity*soil.depletionFraction,
    soil,efficiency:inputs.systemEfficiency,areaM2,options,frontier:frontier.map(item=>item.key),advice} as const;
}
export function twinDigest(snapshot:TwinSnapshot) {
  return fingerprint(snapshot);
}
