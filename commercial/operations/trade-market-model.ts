import {z} from "zod";
import {tradeId,money,regions} from "./trade-policy";
import {otp,issue} from "./trade-core";
import {qualityKey,units} from "./trade-catalog";

export const modes=["spot","auction","forward","rfq","pool","capacity"] as const;
export const grade=z.enum(["A","B","C","ungraded"]);
export const evidenceDigest=z.string().regex(/^[a-f0-9]{64}$/);
export const quantity=z.number().int().min(1).max(1_000_000_000);
export const qualityValues=z.partialRecord(qualityKey,z.number()).default({});
export const images=z.array(z.string().min(12).max(280000)).max(2).default([]);
const date=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul",year:"numeric",month:"2-digit",day:"2-digit"});
export const marketDay=(now:Date)=>date.format(now);
const terms=z.object({key:qualityKey,baseline:z.number(),step:z.number().positive().max(1000),
  direction:z.enum(["above","below"]),basisPoints:z.number().int().min(-2000).max(2000),maxSteps:z.number().int().min(1).max(10)}).strict();
export const lotInput=z.object({
  product:z.string().min(3).max(80),mode:z.enum(modes),title:z.string().trim().min(4).max(100),description:z.string().trim().max(1400).default(""),
  province:z.number().int().min(1).max(81),region:z.enum(regions),origin:z.string().trim().max(70).optional(),organicReference:z.string().trim().max(90).optional(),
  quantity,price:money,quality:qualityValues,grade:grade.default("ungraded"),harvest:z.iso.date().optional(),ends:z.iso.datetime(),
  from:z.iso.date(),to:z.iso.date(),images,code:otp.optional(),
  auction:z.object({step:money,ceiling:money,reserve:money.optional(),privateReserve:z.boolean().default(true)}).strict().optional(),
  forecast:z.object({field:tradeId,passport:tradeId,report:tradeId,source:z.enum(["roi","season"]),option:z.number().int().min(0).max(11).default(0)}).strict().optional(),
  escrow:z.boolean().default(false),rating:z.array(terms).max(8).default([]),sealed:z.boolean().default(false),maximumKm:z.number().min(1).max(2500).optional(),
  deliveryField:tradeId.optional(),
  prescription:z.object({field:tradeId,id:tradeId}).strict().optional(),
  capacity:z.object({entry:tradeId,rateUnit:z.enum(units),basis:quantity}).strict().optional(),
}).strict();
export type LotInput=z.infer<typeof lotInput>;
export type LotRecord={
  id:string;org_id:string;actor:string;admission:string;product:string;mode:LotInput["mode"];
  state:"open"|"closed"|"cancelled";stock:number;ends:Date|string;initial_ends:Date|string;
  data:Omit<LotInput,"images"|"code">&{unit:string;decision?:string;source?:Source;point?:number[];capacityKind?:string;photoCount?:number};
  admission_state?:string;availability_paused?:boolean;
};
export type Source={field:string;geometry:string;plan?:string;version?:number;report?:string;digest:string;low?:number};
export const offerInput=z.object({token:tradeId,mode:z.enum(["buy","offer","counter","bid","quote","reserve"]),price:money.optional(),
  quantity,reference:tradeId.optional(),quality:qualityValues,grade:grade.default("ungraded"),
  field:tradeId.optional(),request:tradeId.optional(),message:z.string().trim().max(1400).default(""),images,code:otp}).strict();
export type OfferRecord={
  id:string;org_id:string;actor:string;lot:string;admission:string;decision:string;price:number|string;quantity:number;
  state:string;data:Omit<z.infer<typeof offerInput>,"images"|"code">&{distance?:number;qualityScore?:number;trust?:number|null;total?:number};
  created_at:Date|string;admission_state:string;decision_state:string;parent:string|null;
};
export const safeTotal=(price:number,amount:number,limit=1_000_000_000_000)=>{
  const out=price*amount;
  if(!Number.isSafeInteger(out)||out>limit)throw issue("Sözleşme tutarı desteklenen sınırın üzerinde.");
  return out;
};
export function priceAdjustment(base:number,table:LotInput["rating"],readings:Record<string,number>){
  let points=0;
  const items=table.map(r=>{
    const value=readings[r.key];
    if(value===undefined)throw issue("Teslimat fiyatı için ölçüm eksik. "+r.key);
    const delta=(r.direction==="above"?value-r.baseline:r.baseline-value);
    const steps=Math.min(r.maxSteps,Math.max(0,Math.floor(delta/r.step+1e-9)));
    const adjustment=steps*r.basisPoints;
    points+=adjustment;
    return {key:r.key,value,steps,basisPoints:adjustment};
  });
  points=Math.max(-5000,Math.min(5000,points));
  return {price:Math.max(1,Math.round(base*(10000+points)/10000)),basisPoints:points,items};
}
export function extendedEnd(ends:number,initial:number,now:number){
  return ends-now<=120_000?Math.min(initial+30*60_000,Math.max(ends,now+120_000)):ends;
}
export function quoteRanking<T extends {id:string;price:number;distance:number;quality:number;trust:number|null}>(rows:T[]){
  const floor=Math.min(...rows.map(r=>r.price));
  return rows.map(row=>({...row,score:Number((55*floor/row.price+20/(1+row.distance/100)+.15*row.quality+.10*(row.trust??0)).toFixed(5))}))
    .sort((a,b)=>b.score-a.score||a.price-b.price||a.id.localeCompare(b.id));
}
export function distribute(total:number,parts:{id:string;quantity:number}[]){
  const sum=parts.reduce((s,p)=>s+p.quantity,0);
  if(!sum)return [];
  const rows=parts.map(p=>{const exact=BigInt(total)*BigInt(p.quantity);return {id:p.id,
    value:Number(exact/BigInt(sum)),remainder:Number(exact%BigInt(sum))};});
  const missing=total-rows.reduce((s,r)=>s+r.value,0);
  return rows.sort((a,b)=>b.remainder-a.remainder||a.id.localeCompare(b.id))
    .map((row,index)=>({id:row.id,value:row.value+(index<missing?1:0)}));
}
