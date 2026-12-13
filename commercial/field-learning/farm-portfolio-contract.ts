import { z } from "zod";
import { id } from "./season-twin";

export const portfolioMethod = "agromax-farm-portfolio-v1";
export const strategies = ["current","partial","wait","backup"] as const;
const strategy = z.enum(strategies);
const minor = z.number().int().min(0).max(100_000_000_000);
const volume = z.number().min(0).max(100_000_000);
const choice = z.number().int().min(0).max(3);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const choiceProfile = z.object({ index:choice, strategy }).strict();
export const parcelPortfolio = z.object({
  field:id, run:id, priority:z.number().int().min(1).max(5),
  choices:z.array(choiceProfile).min(1).max(4),
}).strict().refine(row => row.choices.filter(item=>item.strategy==="current").length===1 &&
  new Set(row.choices.map(item=>item.index)).size===row.choices.length &&
  new Set(row.choices.map(item=>item.strategy)).size===row.choices.length,
  "Bir mevcut plan ve her strateji için ayrı bir seçenek seç.");

export const portfolioInput = z.object({
  title:z.string().trim().min(3).max(100),
  parcels:z.array(parcelPortfolio).min(2).max(16),
  dailyWaterM3:volume, seasonWaterM3:volume.nullable(),
  dailyWorkMinutes:z.number().int().min(0).max(100_000).nullable(),
  budgetMinor:minor.nullable(), openingMinor:minor.nullable(),
  reduction:z.number().int().min(0).max(100),
  objective:z.enum(["preserve","margin","water"]),
}).strict().refine(row=>new Set(row.parcels.map(item=>item.field)).size===row.parcels.length,
  "Bir parsel yalnızca bir kez seçilebilir.");
export const portfolioCreate = z.object({mutation:id,input:portfolioInput}).strict();
export const portfolioApprove = z.object({mutation:id,expected:digest,candidate:digest,
  replace:z.object({id,approval:digest}).strict().optional()}).strict();
export const portfolioRetire = z.object({expected:digest}).strict();
export type PortfolioInput = z.infer<typeof portfolioInput>;
export type Strategy = z.infer<typeof strategy>;

export const litres = (cubicMetres:number) => Math.round(cubicMetres*1000);
export const reducedWater = (original:number,reduction:number) => Math.floor(litres(original)*(100-reduction)/100);

export type PlanWork = {
  field:string; run:string; option:number; activity:number; title:string;
  day:string; start:number; minutes:number; team:string; equipment:string;
  kind:"irrigation"|"inspection"|"desk";
  waterLitres:number|null; costMinor:number|null;
};
export type Booking = Omit<PlanWork,"run"|"option"|"activity"> & {
  id:string; revision:number; geometry:string; state:"approved"|"completed";
  run:string|null; option:number|null; activity:number|null;
};
export type ResourceWindow = {
  id:string; day:string; kind:"team"|"equipment"; key:string; start:number; end:number;
};
export type CashItem = { day:string; amount:number };
export type PortfolioOption = {
  field:string; run:string; index:number; strategy:Strategy; title:string;
  work:PlanWork[]; cash:CashItem[]; cashComplete:boolean;
  costMinor:number|null; revenueMinor:number|null; saleableKg:number|null;
  sourceIssues:string[];
};
export type PortfolioField = {
  id:string; title:string; priority:number; geometry:string; run:string; resultDigest:string;
  options:PortfolioOption[];
};
export type PortfolioBasis = {
  today:string; fields:PortfolioField[]; bookings:Booking[]; unavailable:ResourceWindow[];
  scheduleIncomplete:boolean;
};
