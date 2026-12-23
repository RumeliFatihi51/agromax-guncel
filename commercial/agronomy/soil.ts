import { z } from "zod";
import {clamp} from "./growth";

export const soilMethod="agromax-soil-stock-v1";
export const reviewThresholds={ec:4,phLow:5.5,phHigh:8.4,carbonLossFraction:.1,mineralN:95} as const;
export const labSchema=z.object({
  date:z.iso.date(), reference:z.string().trim().min(5).max(180), method:z.string().trim().min(3).max(120),
  depthCm:z.number().min(10).max(100), density:z.number().min(.5).max(2.2), coarse:z.number().min(0).max(.6),
  mineralN:z.number().min(0).max(500).optional(), organicN:z.number().min(0).max(4000).optional(),
  p:z.number().min(0).max(500).optional(), k:z.number().min(0).max(1500).optional(),
  soc:z.number().min(.01).max(20).optional(), ec:z.number().min(0).max(30).optional(), ph:z.number().min(3).max(10).optional(),
}).strict();
const management=z.object({
  n:z.number().min(0).max(350),p:z.number().min(0).max(160),k:z.number().min(0).max(240),
  irrigation:z.number().min(0).max(1600),waterEc:z.number().min(0).max(12),drainage:z.number().min(0).max(1600),
  lime:z.number().min(0).max(3),residue:z.number().min(0).max(5),
}).strict();
export const soilPlan=z.object({
  years:z.number().int().min(5).max(10), firstYear:z.number().int().min(1900).max(2100),
  management, lab:labSchema.optional(), mrv:z.string().regex(/^[a-f0-9]{32}$/).optional(),
  recipe:z.string().regex(/^[a-f0-9]{32}$/).optional(),
}).strict();
export type SoilPlan=z.infer<typeof soilPlan>;
export type Lab=z.infer<typeof labSchema>;
export type CarbonSample={day:string;concentrationPercent:number;bulkDensity:number;coarsePercent:number;depthCm:number;labMethod:string;source:string};
const defaults={depthCm:30,density:1.35,coarse:.05,mineralN:32,organicN:650,p:18,k:135,soc:1.38,ec:.7,ph:7.18};
const mgKgToKgHa=(value:number,soilKgHa:number)=>value*soilKgHa/1e6;
export function fineSoilKgHa(depthCm:number,density:number,coarse:number){
  return depthCm/100*10_000*density*1000*(1-coarse);
}
type Pools={mineralN:number;organicN:number;availableP:number;reserveP:number;availableK:number;reserveK:number;
  activeC:number;stableC:number;salt:number;ph:number};
type Element="n"|"p"|"k"|"carbon"|"salt";
type Budgets=Record<Element,{opening:number;inputs:number;outputs:number;closing:number;residual:number}>;
const fields=["mineralN","organicN","p","k","soc","ec","ph"] as const;
const conductanceMassPerMm=6.4; // 640 mg/L per dS/m is a scenario conversion. Actual water chemistry may differ.
const makeBudget=(opening:number,inputs:number,outputs:number,closing:number)=>{
  const residual=opening+inputs-outputs-closing;
  if(Math.abs(residual)>1e-6)throw new Error("Soil mass balance does not close");
  return {opening,inputs,outputs,closing,residual};
};
type Strategy = "monoculture"|"rotation"|"cover-controlled";
const crop = {
  cereal:{n:125,p:23,k:86,fix:0,return:.31,c:1.0},
  oilseed:{n:118,p:22,k:73,fix:0,return:.37,c:1.16},
  legume:{n:112,p:19,k:70,fix:68,return:.42,c:.95},
};
export function soilTwin(plan:SoilPlan,carbonSample:CarbonSample|null) {
  const lab=plan.lab;
  const carbonCompatible=carbonSample&&(!lab||
    lab.depthCm===carbonSample.depthCm&&lab.density===carbonSample.bulkDensity&&Math.abs(lab.coarse-carbonSample.coarsePercent/100)<1e-12);
  const carbon=carbonCompatible?carbonSample:null;
  const measured=fields.filter(key=>lab?.[key]!==undefined||key==="soc"&&carbon!==null);
  const missing=fields.filter(key=>!measured.includes(key));
  const values={...defaults,depthCm:lab?.depthCm??carbon?.depthCm??defaults.depthCm,
    density:lab?.density??carbon?.bulkDensity??defaults.density,coarse:lab?.coarse??(carbon?carbon.coarsePercent/100:defaults.coarse),
    ...Object.fromEntries(fields.filter(key=>lab?.[key]!==undefined).map(key=>[key,lab![key]])),
    soc:lab?.soc??carbon?.concentrationPercent??defaults.soc};
  const soilKgHa=fineSoilKgHa(values.depthCm,values.density,values.coarse);
  const effectiveWaterMm=values.depthCm*2.8; // Effective water-equivalent in the EC proxy.
  const stockC=soilKgHa*values.soc/100/1000;
  const seasonPool: Pools={
    mineralN:mgKgToKgHa(values.mineralN,soilKgHa),organicN:mgKgToKgHa(values.organicN,soilKgHa),
    availableP:mgKgToKgHa(values.p,soilKgHa),reserveP:mgKgToKgHa(values.p,soilKgHa)*2.2,
    availableK:mgKgToKgHa(values.k,soilKgHa),reserveK:mgKgToKgHa(values.k,soilKgHa)*1.8,
    activeC:stockC*.21,stableC:stockC*.79,salt:values.ec*effectiveWaterMm*conductanceMassPerMm,ph:values.ph,
  };
  const strategies=(["monoculture","rotation","cover-controlled"] as const).map((strategy:Strategy)=>{
    let pool={...seasonPool};
    const years=Array.from({length:plan.years},(_,i)=>{
      const management=plan.management,cover=strategy==="cover-controlled";
      const cropName=strategy==="monoculture"? "cereal":(["cereal","legume","oilseed"] as const)[i%3]!;
      const plant=crop[cropName],prev=pool;
      const fertN=management.n*(cover?(cropName==="legume"?.25:.78):1);
      const fertP=management.p*(cover&&prev.availableP>80?.78:1);
      const fertK=management.k*(cover&&prev.availableK>225?.82:1);
      const plantFix=plant.fix*(.4+.6*clamp(1-prev.mineralN/180));
      const netMineral=prev.organicN*(cover?.015:.017);
      const mobilizedP=prev.reserveP*.023,mobilizedK=prev.reserveK*.027;
      const nSupply=prev.mineralN+fertN+netMineral+plantFix;
      const pSupply=prev.availableP+fertP+mobilizedP,kSupply=prev.availableK+fertK+mobilizedK;
      const uptakeFactor=Math.min(1,nSupply/plant.n,pSupply/plant.p,kSupply/plant.k);
      const uptake={n:plant.n*uptakeFactor,p:plant.p*uptakeFactor,k:plant.k*uptakeFactor};
      const retained=plant.return+(cover?.09:0);
      const harvest={n:uptake.n*(1-retained),p:uptake.p*(1-retained),k:uptake.k*(1-retained)};
      const availableN=nSupply-uptake.n;
      const leachFactor=clamp(management.drainage/800,0,.65)*(cover?.68:1);
      const leachedN=availableN*leachFactor;
      const gaseousN=(availableN-leachedN)*(.045+Math.min(.06,management.irrigation/9000));
      const pAfter=pSupply-uptake.p;
      const fixedP=pAfter*.095,erosionP=(pAfter-fixedP)*(cover?.008:.02);
      const kAfter=kSupply-uptake.k;
      const fixedK=kAfter*.055,leachedK=(kAfter-fixedK)*leachFactor*.18;
      const carbonInput=management.residue*plant.c*(.2+.8*uptakeFactor)+(cover?.65:0);
      const activeDecay=prev.activeC*(cover?.084:.11);
      const humified=activeDecay*.27;
      const stableDecay=prev.stableC*.009;
      const respiration=activeDecay-humified+stableDecay;
      const erodedC=(prev.activeC-activeDecay)*(cover?.003:.011);
      const saltIn=management.irrigation*management.waterEc*conductanceMassPerMm;
      const saltOut=(prev.salt+saltIn)*(1-Math.exp(-.48*management.drainage/effectiveWaterMm));
      const acidLoad=(fertN*.0012+leachedN*.001+gaseousN*.0005);
      const buffering=Math.max(.55,soilKgHa/4_000_000);
      pool={mineralN:availableN-leachedN-gaseousN,organicN:prev.organicN-netMineral+uptake.n*retained,
        availableP:pAfter-fixedP-erosionP+uptake.p*retained,reserveP:prev.reserveP-mobilizedP+fixedP,
        availableK:kAfter-fixedK-leachedK+uptake.k*retained,reserveK:prev.reserveK-mobilizedK+fixedK,
        activeC:prev.activeC-activeDecay-erodedC+carbonInput,stableC:prev.stableC-stableDecay+humified,
        salt:prev.salt+saltIn-saltOut,ph:clamp(prev.ph+(.16*management.lime-acidLoad)/buffering,3,10)};
      const budget:Budgets={
        n:makeBudget(prev.mineralN+prev.organicN,fertN+plantFix,harvest.n+leachedN+gaseousN,pool.mineralN+pool.organicN),
        p:makeBudget(prev.availableP+prev.reserveP,fertP,harvest.p+erosionP,pool.availableP+pool.reserveP),
        k:makeBudget(prev.availableK+prev.reserveK,fertK,harvest.k+leachedK,pool.availableK+pool.reserveK),
        carbon:makeBudget(prev.activeC+prev.stableC,carbonInput,respiration+erodedC,pool.activeC+pool.stableC),
        salt:makeBudget(prev.salt,saltIn,saltOut,pool.salt),
      };
      const ec=pool.salt/(effectiveWaterMm*conductanceMassPerMm),carbon=pool.activeC+pool.stableC;
      const risks=[...(ec>=reviewThresholds.ec?["salinity"]:[]),...(pool.ph<reviewThresholds.phLow||pool.ph>reviewThresholds.phHigh?["ph"]:[]),
        ...(carbon<stockC*(1-reviewThresholds.carbonLossFraction)?["carbon"]:[]),...(pool.mineralN>=reviewThresholds.mineralN?["nitrogen"]:[]),
        ...(uptakeFactor<.84?["uptake"]:[])];
      return {year:plan.firstYear+i,crop:cropName,ec,carbon,ph:pool.ph,risks,pool,budget,uptakeFactor,
        flux:{fertN,fertP,fertK,plantFix,netMineral,leachedN,gaseousN,mobilizedP,mobilizedK,erosionP,leachedK,harvest,
          carbonInput,respiration,erodedC,saltIn,saltOut,acidLoad}};
    });
    const final=years.at(-1)!;
    return {strategy,years,final,carbonDelta:final.carbon-stockC,firstRisk:years.find(year=>year.risks.length)?.year??null};
  });
  return {strategies,missing,measured,baseline:{values,soilKgHa,carbon:stockC},thresholds:reviewThresholds,
    sampleIncompatible:carbonSample!==null&&!carbonCompatible};
}
