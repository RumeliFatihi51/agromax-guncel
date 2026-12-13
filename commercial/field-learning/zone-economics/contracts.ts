import { z } from "zod";
import { zoneDate, zoneDigest, zoneId } from "../zone-twin/contracts";

export const economicsMethod="zone-irrigation-economics-v1";
export const tariffVersion="zone-tariff-try-v1";
export const planVersion="zone-irrigation-calendar-v1";
export const outcomeVersion="zone-economics-profile-outcome-v1";

const integer=(maximum:number)=>z.number().int().min(0).max(maximum);
const positive=(maximum:number)=>z.number().int().min(1).max(maximum);
const note=z.string().trim().min(5).max(360);
const text=z.string().trim().min(2).max(100);
const source=z.string().trim().min(3).max(160);
const precise=(max:number)=>z.number().finite().min(0).max(max).refine(value=>Math.abs(value*1000-Math.round(value*1000))<1e-5);
export const resourceCode=z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/);
const minor=integer(10_000_000_000);
const rate=integer(10_000_000);
export const scopeInput=z.object({boundary:zoneId,season:zoneId}).strict();
export const dateRange=z.object({from:zoneDate,through:zoneDate}).strict().refine(value=>value.from<=value.through);
export const tariffInput=scopeInput.extend({
  label:text,previous:zoneId.optional(),source,reason:note,permission:z.literal(true),
  startsOn:zoneDate,endsOn:zoneDate,
  rates:z.object({
    waterMinorPerM3:rate,energyMinorPerKWh:rate,laborMinorPerHour:rate,setupMinorPerApplication:rate,
    pumpWatts:integer(150_000),flowLitersPerHour:positive(2_000_000),laborPeople:integer(30),setupMinutes:integer(240),
  }).strict(),
}).strict().superRefine((value,context)=>{
  if(value.endsOn<value.startsOn)context.addIssue({code:"custom",path:["endsOn"],message:"Tarife bitişi başlangıçtan önce olamaz."});
  if(value.rates.pumpWatts===0&&value.rates.energyMinorPerKWh!==0)
    context.addIssue({code:"custom",path:["rates","pumpWatts"],message:"Enerji maliyeti için pompa gücünü gir."});
  if(value.rates.laborPeople===0&&value.rates.laborMinorPerHour!==0)
    context.addIssue({code:"custom",path:["rates","laborPeople"],message:"İşçilik maliyeti için çalışan sayısını gir."});
});
export type TariffRequest=z.infer<typeof tariffInput>;
export type Rates=TariffRequest["rates"];
export type TariffSnapshot={
  id:string; previous:string|null; revision:number; digest:string; version:typeof tariffVersion;
  label:string;source:string;reason:string; startsOn:string;endsOn:string; rates:Rates;
  createdAt:string; currency:"TRY";
};

const application=z.object({
  date:zoneDate,depthMm:precise(100).refine(mm=>mm>=.001),
  startMinute:integer(1439).optional(),
}).strict();
export type Application=z.infer<typeof application>;

const window=z.object({
  date:zoneDate,startMinute:integer(1439),endMinute:positive(1440),
}).strict().refine(value=>value.endMinute>value.startMinute,{path:["endMinute"],message:"Bitiş saati başlangıçtan sonra olmalı."});
export type Window=z.infer<typeof window>;
const scenarios=z.object({
  name:text,applications:z.array(application).max(7),
}).strict();
const strategies=["balanced","lowest_cost","lowest_water","minimum_stress"] as const;
export type Strategy=typeof strategies[number];
export const limitsInput=z.object({
  availableLiters:integer(10_000_000_000),budgetMinor:minor,resource:resourceCode,
  budgetMode:z.enum(["tariff","high_price"]).default("tariff"),
  maxDepthMm:precise(100).refine(mm=>mm>=.001),minGapDays:positive(7),maxApplications:integer(7),
  worstStressDays:integer(7).nullable(),worstDrainageMm:precise(1000).nullable(),windows:z.array(window).max(14),
}).strict();
export const weatherSensitivity=z.object({
  dryRainPercent:integer(100),wetRainPercent:z.number().int().min(100).max(180),
  etVariationPercent:integer(25),priceVariationPercent:integer(50),
}).strict();
export const compareInput=scopeInput.extend({
  handoff:zoneId,tariff:zoneId,
  horizon:positive(7),strategy:z.enum(strategies),
  limits:limitsInput,sensitivity:weatherSensitivity,
  baseline:scenarios,alternative:scenarios.nullable(),
  depthOptionsMm:z.array(precise(100).refine(mm=>mm>=.001)).min(1).max(7),
  request:zoneId,
}).strict().superRefine((value,context)=>{
  const add=(path:(string|number)[],message:string)=>context.addIssue({code:"custom",path,message});
  for(const key of ["baseline","alternative"] as const) {
    const item=value[key];
    if(item&&new Set(item.applications.map(row=>row.date)).size!==item.applications.length)
      add([key,"applications"],"Bir bölgede bir gün için tek sulama satırı gir.");
  }
  if(value.alternative&&value.alternative.name.toLocaleLowerCase("tr-TR")===value.baseline.name.toLocaleLowerCase("tr-TR"))
    add(["alternative","name"],"Plan adları farklı olmalı.");
  if(value.depthOptionsMm.some(mm=>mm>value.limits.maxDepthMm))
    add(["depthOptionsMm"],"Denenecek sulama derinliği tek uygulama sınırını aşıyor.");
});
export type CompareRequest=z.infer<typeof compareInput>;
export type Limits=CompareRequest["limits"];

export const confirmInput=scopeInput.extend({
  run:zoneId,candidate:zoneDigest,expected:zoneDigest,note,request:zoneId,
}).strict();
export const cancelInput=scopeInput.extend({expected:zoneDigest,reason:note,request:zoneId}).strict();

export const costKinds=["water","energy","labor","setup","other"] as const;
export const proofKinds=["invoice","meter","field_log","declared"] as const;
export type CostKind=typeof costKinds[number];
export type ProofKind=typeof proofKinds[number];
export const costLine=z.object({
  category:z.enum(costKinds),minor,proof:z.enum(proofKinds),reference:source,
}).strict();
const measuredActual={
  actualOn:zoneDate,grossMm:precise(350),runMinutes:integer(1440).nullable(),energyWh:integer(1_000_000_000).nullable(),
  laborMinutes:integer(44_640).nullable(),source,method:source,receipt:zoneId.optional(),
  accounting:z.enum(["complete","partial"]),costs:z.array(costLine).max(40),permission:z.literal(true),
};
export const actualInput=scopeInput.extend({
  expected:zoneDigest,note,request:zoneId,
  outcome:z.discriminatedUnion("kind",[
    z.object({kind:z.literal("performed"),...measuredActual}).strict(),
    z.object({kind:z.literal("skipped"),actualOn:zoneDate,reason:note,
      costs:z.array(costLine).max(40).optional(),permission:z.literal(true).optional()}).strict(),
  ]),
}).strict().superRefine((value,context)=>{
  const costs=value.outcome.costs??[];
  if(value.outcome.kind==="skipped"&&costs.length&&value.outcome.permission!==true)
    context.addIssue({code:"custom",path:["outcome","permission"],message:"Gerçekleşmeyen işin masraf belgelerini bağlamak için izin gerekli."});
  const keys=costs.map(row=>row.category+"/"+row.reference.toLocaleLowerCase("tr-TR"));
  if(new Set(keys).size!==keys.length)
    context.addIssue({code:"custom",path:["outcome","costs"],message:"Aynı belge ve maliyet kalemini iki kez ekleme."});
  if(value.outcome.kind==="performed"&&value.outcome.accounting==="complete"&&costKinds.slice(0,4).some(category=>!costs.some(row=>row.category===category)))
    context.addIssue({code:"custom",path:["outcome","accounting"],message:"Tam maliyet için su, enerji, işçilik ve başlangıç kalemlerini kaydet. Belgelenmiş sıfır miktar geçerlidir."});
});
export type ActualRequest=z.infer<typeof actualInput>;
export type RecordedCost=z.infer<typeof costLine>;
export type ConfirmRequest=z.infer<typeof confirmInput>;

export const cursor=z.object({at:z.string().datetime(),id:zoneId}).strict();
export type Cursor=z.infer<typeof cursor>;
export const maxOperationalDays=7;
export const maxStoredScenarios=12;
