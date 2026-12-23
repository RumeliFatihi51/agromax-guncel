import {z} from "zod";
import {growthMethod,simulate,type GrowthInput} from "./growth";
import {drainage,type Surface} from "../terrain/physics-model";
import {simulateRootZone} from "../simulation/water-balance";
import {roiInputCosts} from "../operations/roi-mrv/model";
import type {SeasonManifest} from "../operations/season-finance-model";
import {fingerprint} from "../terra-brain/kernel";

export const shock=z.object({
 date:z.iso.date(),duration:z.number().int().min(1).max(90),
 temperature:z.number().min(-20).max(15),rainPct:z.number().min(-100).max(200),
 irrigation:z.number().min(0).max(150).nullable(),frost:z.boolean()
}).strict();
export type Shock=z.infer<typeof shock>;
export type Season={
 method:string;geometry:string;surface:Surface;flat:boolean;area:number;input:GrowthInput;
 rainDays:Record<string,number>;signals:Record<string,Record<string,number>>;observed:Record<string,number>;images:string[];ndvi:Record<string,number>;minima:Record<string,number[]>;
 finance:Pick<SeasonManifest,"roi"|"selection">|null;labels:string[]
};
const round=(n:number)=>Math.round(n*1000)/1000;
export function timeline(s:Season,q:Shock|null){
 const {input,area,surface}=s;
 const fork=q?input.days.findIndex(d=>d.date===q.date):-1;
 if(q&&fork<0)throw RangeError("Sezon dışında dal");
 const schedule=new Map(input.irrigation.map(x=>[x.date,x.grossMm]));
 for(const [date,mm] of Object.entries(s.observed))schedule.set(date,mm);
 if(q&&q.irrigation!==null)schedule.set(q.date,q.irrigation);
 const irrigation=Array.from(schedule,([date,grossMm])=>({date,grossMm}));
 const days=input.days.map((day,i)=>{
   if(!q||i<fork||i>=fork+q.duration)return day;
   const dt=q.frost?Math.min(q.temperature,-2-day.meanTempC):q.temperature;
   return {...day,meanTempC:day.meanTempC+dt,et0Mm:day.et0Mm*Math.max(.2,1+.035*dt),
     effectiveRainMm:day.effectiveRainMm*(1+q.rainPct/100)};
 });
 const profile=input.profiles.find(p=>p.id==="balanced")??input.profiles[0]!;
 const curve=simulate({...input,days,irrigation},profile,"normal",growthMethod);
 const cells=surface.cells.flatMap((cell,i)=>cell?[{...cell,i}]:[]);
 const topology=drainage(surface),mean=cells.reduce((a,c)=>a+c.area*c.elevation,0)/area;
 const canopy=days.map((day,i)=>({...day,cropCoefficient:curve.days[i]?.kc??.21}));
 const water=cells.map(c=>{
   const slope=topology[c.i]?.slopePct??0;
   const capture=1-Math.min(.35,.008*slope);
   return simulateRootZone({soil:input.soil,systemEfficiency:input.efficiency,baseTemperatureC:profile.base,
    days:canopy.map(d=>({...d,effectiveRainMm:d.effectiveRainMm*capture}))},irrigation);
 });
 const ha=area/10000,roi=s.finance?.roi.request,opt=roi?.options[s.finance!.selection.roiOption];
 let stress=0,gross=0,damage=1;
 const frames=days.map((day,i)=>{
   const date=day.date,g=curve.days[i]??curve.days.at(-1)!;
   const mm=schedule.get(date)??0;
   gross+=mm;
   const root=cells.map((_,j)=>round(water[j]![i]!.depletionMm));
   const temp=cells.map(c=>round((s.minima[date]?.[c.i]??(input.days[i]!.meanTempC-5-(c.elevation-mean)*.0065-
      Math.min(3,(topology[c.i]?.depressionMm??0)/1000)))+day.meanTempC-input.days[i]!.meanTempC));
   const average=(values:number[])=>cells.reduce((v,c,j)=>v+c.area*values[j]!/area,0);
   const cold=average(temp.map(t=>Math.max(0,-t)));
   if(curve.days[i]&&g.stage!=="maturity"&&g.stage!=="sowing"){
     if(cold>0||g.waterFactor<.99999||g.heat>0)stress++;
     damage*=Math.exp(-cold*(g.stage==="flowering"?.045:.008));
   }
   return {date,mm,signals:q&&i>=fork?{}:s.signals[date]??{},rainObserved:(!q||i<fork)&&date in s.rainDays,rain:round(day.effectiveRainMm),root,temp,deficit:round(average(root)),moisture:round(100*(input.soil.fieldCapacity-average(root)/(1000*input.soil.rootDepthM))),stress,
    gdd:round(g.gdd),biomass:round((g.shoot+g.roots)*damage),stage:g.stage,
    climate:!!s.minima[date],ndvi:q&&i>=fork?null:s.ndvi[date]??null,
    image:(!q||i<fork)&&s.images.includes(date),actual:(!q||i<fork)&&date in s.observed};
 });
 const volume=gross*ha*10;
 const costs=opt&&roi?roiInputCosts({waterM3:volume,nitrogenKg:opt.nitrogenKgHa*ha,dieselL:opt.dieselLHa*ha,
    electricityKwh:opt.appliedM3Ha>0?volume*opt.electricityKwhHa/opt.appliedM3Ha:opt.electricityKwhHa*ha,
    otherMinor:opt.otherMinorHa*ha},roi.rates):null;
 const cost=costs?Object.values(costs).reduce((a,b)=>a+b,0)/100:round(volume*2+ha*32000);
 const yieldKg=curve.summary.yieldKgHa===null?null:round(curve.summary.yieldKgHa*damage);
 const profit=yieldKg===null?null:round(yieldKg*ha*(roi?roi.priceMinorKg[1]/100:12)-cost);
 return {frames,summary:{yieldKg,profit,cost,stress,volume:round(volume),biomass:frames.at(-1)!.biomass,deficit:frames.at(-1)!.deficit}};
}
export function compare(s:Season,q:Shock){
 const base=timeline(s,null),branch=timeline(s,q);
 const index=base.frames.findIndex(f=>f.date===q.date);
 const prefix=fingerprint(base.frames.slice(0,index));
 if(prefix!==fingerprint(branch.frames.slice(0,index)))throw Error("Branch prefix changed");
 const digest=fingerprint({s,q}),resultDigest=fingerprint({digest,base,branch});
 return {base,branch,digest,resultDigest,prefix,index};
}
