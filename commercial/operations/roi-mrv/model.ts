import type {RiskPacket} from "../field-risk";
import { z } from "zod";
import { fingerprint } from "../../terra-brain/kernel";

export const method = "agromax-zone-roi-mrv-v1";
export const references = {
  water: "https://www.fao.org/aquastat/en/data-analysis/irrig-water-use/irrig-water-withdrawal/",
  nitrogen: "https://www.ipcc-nggip.iges.or.jp/public/2019rf/pdf/4_Volume4/19R_V4_Ch11_Soils_N2O_CO2.pdf",
  carbon: "https://ghgprotocol.org/land-sector-and-removals-guidance",
};
const ref = z.string().trim().min(5).max(220);
const id = z.string().regex(/^[a-f0-9]{32}$/);
export const digest = z.string().regex(/^[a-f0-9]{64}$/);
const qty = z.number().min(0).max(100_000_000);
const factor = z.object({ value: z.number().min(0).max(100_000), source: ref, version: ref }).strict();
const money = z.number().int().min(0).max(10_000_000_000);
const date = z.iso.date();
export const period = z.object({ from: date, through: date }).strict().refine(p => {
  const days = (Date.parse(p.through) - Date.parse(p.from)) / 86400000;
  return days >= 0 && days <= 369;
}, "Dönem 1–370 gün aralığında olmalı.");
const interval = z.tuple([qty,qty,qty]).refine(([low,mid,high])=>low<=mid&&mid<=high,"Düşük, orta ve yüksek değerleri sıralı gir.");
const option = z.object({
  name: z.string().trim().min(2).max(75),
  appliedM3Ha: qty, nitrogenKgHa: qty, electricityKwhHa: qty, dieselLHa: qty,
  otherMinorHa: money, yieldKgHa: interval,
  evidence: ref,
}).strict();
const roi = z.object({
  kind: z.literal("roi"), priceMinorKg: interval, priceSource: ref,
  rates: z.object({ waterMinorM3: money, nitrogenMinorKg: money, electricityMinorKwh: money, dieselMinorL: money, source: ref }).strict(),
  limits: z.object({ appliedM3: qty.nullable(), nitrogenKg: qty.nullable(), budgetMinor: money.nullable(),
    electricityKwh: qty.nullable(), minimumYieldKgHa: qty.nullable() }).strict(),
  options: z.array(option).min(2).max(12),
}).strict();
const observed = z.object({ value: qty, source: ref }).strict();
const stock = z.object({ day: date, concentrationPercent: z.number().gt(0).max(25),
  bulkDensity: z.number().gt(0).max(3), coarsePercent: z.number().min(0).lt(100),
  depthCm: z.number().gt(0).max(200), samples: z.number().int().min(3).max(10_000),
  design: ref, labMethod: ref, source: ref,
}).strict();
const mrv = z.object({
  kind: z.literal("mrv"),
  actual: z.object({ applied: observed.nullable(), withdrawal: observed.nullable(), output: observed.nullable(),
    fertilizerN: observed.nullable(), diesel: observed.nullable(), electricity: observed.nullable() }).strict(),
  baseline: z.object({ value: qty, period, source: ref }).strict().nullable(),
  factors: z.object({ grid: factor.nullable(), diesel: factor.nullable(), upstreamN: factor.nullable(),
    directN: factor.nullable(), gwp: factor.nullable() }).strict(),
  carbon: z.tuple([stock,stock]).nullable(),
  application: z.enum(["context", "closed_register"]),
}).strict();
export const command = z.object({
  geometry: digest, zone: z.union([id,z.literal("parcel")]), period,
  currency: z.enum(["TRY","EUR","USD"]), evidencePermission: z.literal(true),
  request: z.discriminatedUnion("kind",[roi,mrv]),
  expected: digest.optional(),
}).strict().superRefine((item, ctx) => {
  const req=item.request;
  const flag = (path: (string|number)[], message: string) => ctx.addIssue({code:"custom",path,message});
  if (req.kind==="roi") {
    if (new Set(req.options.map(r=>r.name.toLocaleLowerCase("tr-TR"))).size!==req.options.length)
      flag(["request","options"],"Seçenek adlarını ayır.");
    if (req.priceMinorKg.some(value=>!Number.isSafeInteger(value)))
      flag(["request","priceMinorKg"],"Satış fiyatını kuruş cinsinden gir.");
  } else {
    if (req.factors.directN && req.factors.directN.value>1)
      flag(["request","factors","directN"],"Doğrudan N₂O-N katsayısı 0–1 kg N₂O-N/kg N aralığında olmalı.");
    if (req.factors.gwp && req.factors.gwp.value<=0)
      flag(["request","factors","gwp"],"Küresel ısınma potansiyeli pozitif olmalı.");
    if (req.carbon && (req.carbon[0].day>=req.carbon[1].day||req.carbon[1].day<item.period.from||
      req.carbon[1].day>item.period.through))
      flag(["request","carbon"],"İkinci toprak örneklemesi rapor döneminde ve ilk örneklemeden sonra olmalı.");
  }
});

export type Basin = { id: string; name: string; areaM2: number; version: number | null; shapeDigest: string };
export type Applied = { id: string; version: number; digest: string; kind: string; day: string;
  disposition: string; areaHa: number; amount: number | null; costMinor: number | null; currency: string; reference: string };
export type ModelEt = { id: string; digest: string; mm: number; days: number };
type Request = z.infer<typeof command>;
export type Manifest = {
  method: typeof method; field: string; fieldName: string; geometry: string; zone: Basin; period: Request["period"];
  currency: Request["currency"]; request: Request["request"]; evidencePermission: true;
  applied: Applied[]; inventoryTruncated: boolean; modelEt: ModelEt | null;
  riskSignals?:RiskPacket;
  procurement?: Array<{id:string;day:string;amountMinor:number;contract:string;plan:string}>;
};
const rounded = (value: number) => Number(value.toFixed(5));
const totalOrNull = (rows: (number|null)[]) => rows.some(row=>row===null)?null:rows.reduce<number>((s,v)=>s+(v??0),0);
const ratio = (n:number|null,d:number|null) => n!==null && d!==null && d>0 ? rounded(n/d) : null;
const diff = (base:number|null, other:number|null) => base===null || other===null ? null : rounded(other-base);

export function roiInputCosts(inputs:{waterM3:number;nitrogenKg:number;electricityKwh:number;dieselL:number;otherMinor:number},
  rates:z.infer<typeof roi>["rates"],inputPriceFactor=1) {
  return {
    water:Math.round(inputs.waterM3*rates.waterMinorM3),
    nitrogen:Math.round(inputs.nitrogenKg*rates.nitrogenMinorKg*inputPriceFactor),
    electricity:Math.round(inputs.electricityKwh*rates.electricityMinorKwh*inputPriceFactor),
    diesel:Math.round(inputs.dieselL*rates.dieselMinorL*inputPriceFactor),
    other:Math.round(inputs.otherMinor),
  };
}

function evaluateRoi(manifest:Manifest, req:z.infer<typeof roi>) {
  const area=manifest.zone.areaM2/10_000;
  const baselineName=req.options[0]!.name;
  const rows=req.options.map((option,index)=>{
    const inputs={ waterM3:rounded(option.appliedM3Ha*area),nitrogenKg:rounded(option.nitrogenKgHa*area),
      electricityKwh:rounded(option.electricityKwhHa*area),dieselL:rounded(option.dieselLHa*area) };
    const {rates,limits}=req;
    const costs=roiInputCosts({waterM3:option.appliedM3Ha*area,nitrogenKg:option.nitrogenKgHa*area,
      electricityKwh:option.electricityKwhHa*area,dieselL:option.dieselLHa*area,otherMinor:option.otherMinorHa*area},rates);
    const costMinor=Object.values(costs).reduce((a,b)=>a+b,0);
    const outcomes=option.yieldKgHa.map((rate,i)=>{
      const outputKg=rate*area;
      const revenueMinor=Math.round(outputKg*req.priceMinorKg[i]!);
      return { outputKg:rounded(outputKg), revenueMinor, marginMinor:revenueMinor-costMinor };
    });
    if (![costMinor,...outcomes.flatMap(row=>[row.marginMinor,row.revenueMinor])].every(value=>Number.isSafeInteger(value)&&Math.abs(value)<=100_000_000_000_000))
      throw new RangeError("ROI_MONEY_LIMIT");
    const constraints = [
      limits.appliedM3!==null&&option.appliedM3Ha*area>limits.appliedM3?"water":null,
      limits.nitrogenKg!==null&&option.nitrogenKgHa*area>limits.nitrogenKg?"nitrogen":null,
      limits.budgetMinor!==null&&costMinor>limits.budgetMinor?"budget":null,
      limits.electricityKwh!==null&&option.electricityKwhHa*area>limits.electricityKwh?"electricity":null,
      limits.minimumYieldKgHa!==null&&option.yieldKgHa[0]<limits.minimumYieldKgHa?"yield_floor":null,
    ].filter(item=>item!==null);
    return { index, name:option.name, evidence:option.evidence, inputs,costs,costMinor,outcomes,constraints,
      breakEvenMinorKg:ratio(costMinor,outcomes[1]!.outputKg), breakEvenKg:ratio(costMinor,req.priceMinorKg[1]) };
  });
  const base=rows[0]!;
  const eligible=rows.filter(row=>!row.constraints.length);
  const dominates=(left:typeof base,right:typeof base)=>{
    const gains=[left.outcomes[0]!.marginMinor-right.outcomes[0]!.marginMinor,
      left.outcomes[1]!.marginMinor-right.outcomes[1]!.marginMinor,right.inputs.waterM3-left.inputs.waterM3,
      right.inputs.nitrogenKg-left.inputs.nitrogenKg,right.inputs.electricityKwh-left.inputs.electricityKwh,
      right.inputs.dieselL-left.inputs.dieselL,right.costMinor-left.costMinor];
    return gains.every(item=>item>=0)&&gains.some(item=>item>0);
  };
  const frontier=eligible.filter(row=>!eligible.some(other=>dominates(other,row)));
  const ranked=[...frontier].sort((a,b)=>b.outcomes[0]!.marginMinor-a.outcomes[0]!.marginMinor||
    b.outcomes[1]!.marginMinor-a.outcomes[1]!.marginMinor||a.inputs.waterM3-b.inputs.waterM3||
    a.inputs.nitrogenKg-b.inputs.nitrogenKg||a.costMinor-b.costMinor||a.index-b.index);
  return {kind:"roi", baselineName, recommended:ranked[0]?.index??null, frontier:frontier.map(row=>row.index),
    evaluated:rows.length, rows:rows.map(item=>{
      const extraCostMinor=item.costMinor-base.costMinor;
      const deltas=item.outcomes.map((outcome,index)=>({
        harvestKg:diff(base.outcomes[index]!.outputKg,outcome.outputKg),
        marginMinor:outcome.marginMinor-base.outcomes[index]!.marginMinor,
        roiPercent:extraCostMinor>0?rounded(100*(outcome.marginMinor-base.outcomes[index]!.marginMinor)/extraCostMinor):null,
      }));
      return {...item,incrementalCostMinor:extraCostMinor,deltas,waterDifferenceM3:diff(base.inputs.waterM3,item.inputs.waterM3),
        nitrogenDifferenceKg:diff(base.inputs.nitrogenKg,item.inputs.nitrogenKg)};
    }) } as const;
}

function soilCarbon(input:z.infer<typeof mrv>["carbon"],area:number) {
  if (!input) return null;
  const [a,b]=input;
  const mass=(row:typeof a)=>row.depthCm*100*row.bulkDensity*(1-row.coarsePercent/100);
  const stocks=[a,b].map(row=>rounded(mass(row)*row.concentrationPercent/100));
  const masses=[mass(a),mass(b)];
  const compatible=a.depthCm===b.depthCm && a.samples===b.samples && a.design===b.design &&
    a.labMethod===b.labMethod;
  const nearMass=Math.abs(masses[0]!-masses[1]!)<=.01*Math.max(...masses);
  const change=compatible&&nearMass?rounded((masses[1]!*b.concentrationPercent-masses[0]!*a.concentrationPercent)/100):null;
  return { stocksTonnesCHa:stocks, soilMassTonnesHa:masses.map(rounded), changeTonnesCHa:change,
    indicativeChangeKgCo2:change===null?null:rounded(change*area*1000*44/12),
    state:!compatible?"sampling_mismatch":!nearMass?"soil_mass_mismatch":"indicative_stock_change" };
}

function evaluateMrv(manifest:Manifest, req:z.infer<typeof mrv>) {
  const area=manifest.zone.areaM2/10_000;
  const uses=manifest.applied.filter(row=>row.kind==="irrigation");
  const register=req.application==="closed_register"&&!manifest.inventoryTruncated;
  const registerApplied=register&&uses.length?totalOrNull(uses.map(row=>row.disposition==="skipped"?0:row.amount)):null;
  const applied=req.actual.applied?.value??registerApplied;
  const observedWater=req.actual.withdrawal?.value??null;
  const harvest=req.actual.output?.value??null;
  const n=req.actual.fertilizerN?.value??null;
  function product(amount:number|null,factor:z.infer<typeof mrv>["factors"]["grid"], extra:number|null=1) {
    if(amount===null)return null;
    if(amount===0)return 0;
    return factor!==null && extra!==null?rounded(amount*factor.value*extra):null;
  }
  const terms={electricity:product(req.actual.electricity?.value??null,req.factors.grid),
    diesel:product(req.actual.diesel?.value??null,req.factors.diesel),
    fertilizerSupply:product(n,req.factors.upstreamN),
    directN2o:product(n,req.factors.directN,req.factors.gwp?44/28*req.factors.gwp.value:null)};
  const components=Object.values(terms);
  const gross=totalOrNull(components);
  const partial=components.filter((item):item is number=>item!==null);
  const fertilizer=manifest.applied.filter(row=>row.kind==="nutrition");
  const supportedCost=manifest.inventoryTruncated?null:totalOrNull(manifest.applied
    .filter(row=>row.currency===manifest.currency).map(row=>row.costMinor));
  const baselineComparable=req.baseline!==null &&
    Date.parse(req.baseline.period.through)-Date.parse(req.baseline.period.from)===
      Date.parse(manifest.period.through)-Date.parse(manifest.period.from);
  return { kind:"mrv",
    water:{appliedM3:applied,appliedSource:req.actual.applied?"document":registerApplied!==null?"completed_register":null,
      withdrawalM3:observedWater, modelEtM3:manifest.modelEt?rounded(manifest.modelEt.mm*manifest.zone.areaM2/1000):null,
      appliedM3PerKg:ratio(applied,harvest), withdrawalM3PerKg:ratio(observedWater,harvest),
      baselineDifferenceM3:baselineComparable?diff(req.baseline!.value,observedWater):null,
      baselineComparable, harvestKg:harvest },
    emissions:{ terms, grossKgCo2e:gross===null?null:rounded(gross), partialKnownKgCo2e:partial.length?rounded(partial.reduce((a,b)=>a+b,0)):null,
      intensityKgCo2eKg:ratio(gross,harvest), incomplete:Object.entries(terms).filter(([,value])=>value===null).map(([key])=>key)},
    soil:soilCarbon(req.carbon,area),
    application:{records:manifest.applied.length,reportedCostMinor:manifest.applied.length&&manifest.applied.every(row=>row.currency===manifest.currency)?supportedCost:null,
      completeRegister:register, reportedProductKg:manifest.inventoryTruncated||!fertilizer.length?null:totalOrNull(fertilizer.map(row=>row.disposition==="skipped"?0:row.amount)),
      recordedAppliedM3:registerApplied},
    use:"review_inventory", uncovered:["indirect_n2o","residues","urea_lime","land_use_change","other_value_chain"],
  } as const;
}

export function computeReport(manifest:Manifest) {
  const baseResult=manifest.request.kind==="roi"?evaluateRoi(manifest,manifest.request):evaluateMrv(manifest,manifest.request);
  const result=manifest.procurement?.length?{...baseResult,procurement:{rows:manifest.procurement,
    totalMinor:manifest.procurement.reduce((sum,row)=>sum+row.amountMinor,0)}}:baseResult;
  if(manifest.riskSignals&&baseResult.kind==="roi"){
    const packet=manifest.riskSignals;
    const sensitivity=packet.yieldDownside===null?null:baseResult.rows.map(row=>({index:row.index,outcomes:row.outcomes.map(outcome=>{
      const revenueMinor=Math.round(outcome.revenueMinor*(1-packet.yieldDownside!));return {revenueMinor,marginMinor:revenueMinor-row.costMinor};
    })}));
    const enriched={...result,riskReview:{...packet,sensitivity}};
    return {result:enriched,digest:fingerprint(manifest),resultDigest:fingerprint(enriched)};
  }
  return { result, digest:fingerprint(manifest), resultDigest:fingerprint(result) };
}
export type Result=ReturnType<typeof computeReport>["result"];
