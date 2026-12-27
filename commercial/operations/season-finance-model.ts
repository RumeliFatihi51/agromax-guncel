import type {RiskPacket} from "./field-risk";
import { z } from "zod";
import { fingerprint } from "../terra-brain/kernel";
import { balanceInput,simulateRootZone } from "../simulation/water-balance";
import { roiInputCosts,type Manifest as RoiManifest } from "./roi-mrv/model";

export const seasonFinanceMethod="agromax-season-counterfactual-v1";
export const packageSchema="agromax.season-finance-evidence.v1";
export const identifier=z.string().regex(/^[a-f0-9]{32}$/);
export const sha=z.string().regex(/^[a-f0-9]{64}$/);
const fraction=z.number().min(0).max(1);
const critical=z.object({from:z.iso.date(),through:z.iso.date(),label:z.string().trim().min(3).max(60)}).strict();
export const runInput=z.object({
  geometry:sha, water:identifier, roi:identifier, rainEvidence:identifier.optional(), roiOption:z.number().int().min(0).max(11), hybrid:identifier.optional(),
  seed:z.number().int().min(0).max(0xffffffff), trials:z.number().int().min(1000).max(3000),
  strategies:z.array(z.number().int().min(0).max(11)).min(2).max(4).refine(items=>new Set(items).size===items.length),
  critical, cutoffRainMm:z.number().min(0).max(1000), fromDayHeatC:z.number().min(15).max(45),
  startQuotaM3:z.number().min(0).max(100_000_000), quotaChance:fraction, maxQuotaCut:fraction,
  heatChance:fraction, maxHeatC:z.number().min(0).max(12), heatDays:z.number().int().min(1).max(21),
  rainChance:fraction, maxRainShift:z.number().int().min(0).max(21), rainChange:fraction,
  inputChange:fraction, priceChange:fraction, waterSensitivity:z.number().min(0).max(1.5),
  heatSensitivity:z.number().min(0).max(.1), evidencePermission:z.literal(true),
}).strict();
export type Request=z.infer<typeof runInput>;
export type Water=z.infer<typeof balanceInput>;
type Roi=Extract<RoiManifest["request"],{kind:"roi"}>;
export type Match={id:string;report:string;measurement:string;date:string;horizon:number;observedMm:number;modeledMm:number|null;digest:string};
export type SeasonManifest={
  method:typeof seasonFinanceMethod; field:string; fieldName:string; geometry:string; areaM2:number;
  selection:Request; water:{id:string;digest:string;input:Water};
  roi:{id:string;digest:string;currency:RoiManifest["currency"];request:Roi};
  hybrid:{id:string;digest:string;dailyKc:number[]} | null;
  rainfall:{id:string;digest:string;source:string;method:string;days:{date:string;mm:number}[]} | null;
  matches:Match[];
  historyLimited:boolean;
  riskSignals?:RiskPacket;
};

const rounded=(value:number)=>Number(value.toFixed(6));
function sampled(seed:number) {
  let state=seed;
  return ()=>{
    state=(state+0x6d2b79f5)>>>0;
    let n=Math.imul(state^(state>>>15),state|1);
    n^=n+Math.imul(n^(n>>>7),n|61);
    return ((n^(n>>>14))>>>0)/4294967296;
  };
}
const percentile=(sorted:number[],p:number)=>sorted[Math.ceil(p*sorted.length)-1]!;
function meanBelow(sorted:number[],p:number) {
  const size=Math.ceil(sorted.length*p);
  const total=sorted.slice(0,size).reduce((a,b)=>a+BigInt(b),0n);
  const n=BigInt(size);
  return Number(total/n+BigInt(Math.round(Number(total%n)/size)));
}
const sum=(xs:number[])=>xs.reduce((a,b)=>a+b,0);
const unit=(value:number)=>Math.min(1,Math.max(0,value));
const boundedMoney=(value:number)=>{
  if(!Number.isSafeInteger(value)||Math.abs(value)>100_000_000_000_000)throw new RangeError("SEASON_MONEY_LIMIT");
  return value;
};
function metrics(days:ReturnType<typeof simulateRootZone>,from:number,to:number) {
  let potential=0, actual=0, stress=0;
  for(let i=from;i<=to;i++){
    const day=days[i]!;
    potential+=day.potentialEtMm;
    actual+=day.actualEtMm;
    if(day.actualEtMm+1e-9<day.potentialEtMm)stress++;
  }
  return {deficit:potential>0?unit(1-actual/potential):0,stress};
}
export function simulateSeason(manifest:SeasonManifest,observeYield?:(strategy:number,kg:number)=>void){
  const {selection:q,water:{input},roi,areaM2}=manifest;
  const option=roi.request.options[q.roiOption]!;
  const count=q.trials, areaHa=areaM2/10000, volumeRate=areaM2/1000;
  const first=input.days.findIndex(day=>day.date===q.critical.from);
  const last=input.days.findIndex(day=>day.date===q.critical.through);
  if(first<0||last-first<2)throw new RangeError("SEASON_WINDOW");
  const random=sampled(q.seed);
  const selections=q.strategies.map(index=>{
    const source=input.scenarios[index]!;
    return {index,name:source.name,schedule:source.irrigation,gross:sum(source.irrigation.map(row=>row.grossMm)),margins:[] as number[],
      delta:[] as number[],volumes:[] as number[],criticalStress:0,earlyStress:0,lateStress:0,
      budgetOver:0,quotaCut:0,violations:0,deficitTotal:0};
  });
  let triggers=0,heatInCritical=0,referenceRain=0,rainOutside=0;
  for(let day=first;day<=last;day++)referenceRain+=input.days[day]!.effectiveRainMm;
  for(let draw=0;draw<count;draw++){
    // Keep each shock on the same random lane when an assumption changes.
    const quotaEvent=random(),quotaAmount=random(),heatEvent=random(),heatAmount=random(),heatTiming=random();
    const rainEvent=random()<q.rainChance,rainTiming=random(),rainAmount=random();
    const outputFactor=1+(random()*2-1)*q.priceChange;
    const inputFactor=1+(random()*2-1)*q.inputChange;
    const quota=q.startQuotaM3*(quotaEvent<q.quotaChance?1-quotaAmount*q.maxQuotaCut:1);
    const heat=heatEvent<q.heatChance?heatAmount*q.maxHeatC:0;
    const heatStart=Math.floor(heatTiming*Math.max(1,input.days.length-q.heatDays+1));
    const shift=rainEvent?Math.floor(rainTiming*(q.maxRainShift*2+1))-q.maxRainShift:0;
    const rainFactor=rainEvent?1+(rainAmount*2-1)*q.rainChange:1;
    const rain=Array<number>(input.days.length).fill(0);
    for(const [i,day] of input.days.entries()){
      const shifted=i+shift;
      if(shifted>=0&&shifted<rain.length)rain[shifted]=day.effectiveRainMm*rainFactor;
      else rainOutside+=day.effectiveRainMm*rainFactor;
    }
    const totalCriticalRain=sum(rain.slice(first,last+1));
    if(totalCriticalRain<=q.cutoffRainMm)triggers++;
    let hotDays=0;
    const days=input.days.map((day,i)=>{
      const warming=i>=heatStart&&i<heatStart+q.heatDays?heat:0;
      const temperature=day.meanTempC+warming;
      if(i>=first&&i<=last&&temperature>=q.fromDayHeatC)hotDays++;
      return {...day,meanTempC:Math.min(60,temperature),et0Mm:Math.min(25,day.et0Mm*(1+.045*warming)),
        effectiveRainMm:rain[i]!,cropCoefficient:manifest.hybrid?.dailyKc[i]??day.cropCoefficient};
    });
    if(hotDays>0)heatInCritical++;
    let baseline=0;
    for(const strategy of selections){
      const grossVolume=strategy.gross*volumeRate;
      const ratio=grossVolume>0?Math.min(1,quota/grossVolume):1;
      const schedule=strategy.schedule.map(day=>({...day,grossMm:day.grossMm*ratio}));
      const result=simulateRootZone({...input,days},schedule);
      const critical=metrics(result,first,last);
      const full=metrics(result,0,days.length-1);
      const modeledYield=option.yieldKgHa[1]*Math.max(0,1-q.waterSensitivity*(.6*critical.deficit+.4*full.deficit))
        *Math.max(0,1-q.heatSensitivity*hotDays);
      observeYield?.(strategy.index,modeledYield*areaHa);
      const volume=grossVolume*ratio;
      const electricity=option.appliedM3Ha>0?volume*(option.electricityKwhHa/option.appliedM3Ha):option.electricityKwhHa*areaHa;
      const costs=roiInputCosts({waterM3:volume,nitrogenKg:option.nitrogenKgHa*areaHa,dieselL:option.dieselLHa*areaHa,
        electricityKwh:electricity,otherMinor:option.otherMinorHa*areaHa},roi.request.rates,inputFactor);
      const cost=boundedMoney(sum(Object.values(costs)));
      const revenue=boundedMoney(Math.round(modeledYield*areaHa*roi.request.priceMinorKg[1]*outputFactor));
      const margin=boundedMoney(revenue-cost);
      if(strategy===selections[0])baseline=margin;
      strategy.margins.push(margin);
      strategy.delta.push(boundedMoney(margin-baseline));
      strategy.volumes.push(volume);
      strategy.deficitTotal+=critical.deficit;
      if(critical.stress>0)strategy.criticalStress++;
      if(first>0&&metrics(result,0,first-1).stress>0)strategy.earlyStress++;
      if(last<days.length-1&&metrics(result,last+1,days.length-1).stress>0)strategy.lateStress++;
      const limits=roi.request.limits;
      const over=cost>Math.min(input.maxCostMinor,limits.budgetMinor??Infinity);
      if(over)strategy.budgetOver++;
      if(ratio<1)strategy.quotaCut++;
      if(over||volume>Math.min(input.maxVolumeM3,limits.appliedM3??Infinity)+1e-6||
        option.nitrogenKgHa*areaHa>(limits.nitrogenKg??Infinity)||electricity>(limits.electricityKwh??Infinity)||
        modeledYield<(limits.minimumYieldKgHa??0))strategy.violations++;
    }
  }
  let min=Infinity,max=-Infinity;
  for(const row of selections)for(const margin of row.margins){min=Math.min(min,margin);max=Math.max(max,margin);}
  const binCount=Math.min(16,max-min+1),step=(max-min+1)/binCount;
  const bins=Array.from({length:binCount},(_,i)=>({fromMinor:Math.ceil(min+i*step),throughMinor:Math.ceil(min+(i+1)*step)}));
  const strategies=selections.map(row=>{
    const sorted=row.margins.sort((a,b)=>a-b);
    const histogram=Array<number>(binCount).fill(0);
    for(const margin of sorted){const bin=Math.min(binCount-1,Math.floor((margin-min)/step));histogram[bin]=histogram[bin]!+1;}
    const criticalStress=rounded(row.criticalStress/count),loss=rounded(sorted.filter(p=>p<0).length/count);
    const constraintRisk=rounded(row.violations/count);
    const points={loss:Math.round(50*loss),criticalStress:Math.round(30*criticalStress),constraints:Math.round(20*constraintRisk)};
    return {index:row.index,name:row.name,p10:percentile(sorted,.1),p50:percentile(sorted,.5),p90:percentile(sorted,.9),
      lowerTailMean:meanBelow(sorted,.1),deltaP50:percentile(row.delta.sort((a,b)=>a-b),.5),
      loss,criticalStress,earlyStress:first>0?rounded(row.earlyStress/count):null,
      lateStress:last<input.days.length-1?rounded(row.lateStress/count):null,criticalDeficit:rounded(row.deficitTotal/count),
      constraintRisk,budgetRisk:rounded(row.budgetOver/count),rationed:rounded(row.quotaCut/count),
      medianWaterM3:rounded(percentile(row.volumes.sort((a,b)=>a-b),.5)),histogram,
      risk:{score:sum(Object.values(points)),points}};
  });
  const robust=strategies.filter(row=>row.constraintRisk<=.1).sort((a,b)=>b.lowerTailMean-a.lowerTailMean||
    b.p50-a.p50||a.medianWaterM3-b.medianWaterM3||a.index-b.index)[0]?.index??null;
  const verifiedDays=new Set(manifest.matches.map(row=>row.date)).size;
  const coveragePoints={sources:20,rainfall:manifest.rainfall?40:0,rootProfiles:Math.min(40,5*verifiedDays)};
  const riskReview=manifest.riskSignals?{...manifest.riskSignals,strategies:strategies.map(row=>({index:row.index,
    // Keep the simulated distribution and its original score intact. The separate review index is a transparent max of independent evidence and simulated risk.
    originalScore:row.risk.score,reviewScore:manifest.riskSignals!.yieldDownside===null?row.risk.score:Math.max(row.risk.score,Math.round(100*manifest.riskSignals!.yieldDownside!))
  }))}:undefined;
  return {method:seasonFinanceMethod,count,bins,strategies,robust,...(riskReview?{riskReview}:{}),climate:{
    rainIndex:{kind:"modeled_effective_rainfall",period:q.critical,thresholdMm:q.cutoffRainMm,
      referenceMm:rounded(referenceRain),referenceFlag:referenceRain<=q.cutoffRainMm,
      observed:manifest.rainfall?{source:manifest.rainfall.id,mm:rounded(sum(manifest.rainfall.days.map(day=>day.mm))),
        thresholdMet:sum(manifest.rainfall.days.map(day=>day.mm))<=q.cutoffRainMm}:null,
      simulatedRate:rounded(triggers/count),meanRainOutsideWindowMm:rounded(rainOutside/count)},
    heatInCritical:rounded(heatInCritical/count)},
    evidence:{matches:manifest.matches.length,verifiedDays,coverageScore:sum(Object.values(coveragePoints)),coveragePoints,
      limited:manifest.historyLimited,hybrid:manifest.hybrid?"local_shadow":"physical_reference",
      fieldLossVerified:false,issuance:"research_only"}};
}

export function seasonPackage(manifest:SeasonManifest,result:ReturnType<typeof simulateSeason>) {
  const payload={schema:packageSchema,manifest,result};
  return {...payload,integrity:{algorithm:"SHA-256",manifestDigest:fingerprint(manifest),resultDigest:fingerprint(result),digest:fingerprint(payload)}};
}
