import test from "node:test";
import assert from "node:assert/strict";
import { fingerprint } from "../terra-brain/kernel";
import { runInput,seasonFinanceMethod,seasonPackage,simulateSeason,type SeasonManifest } from "./season-finance-model";

function manifest():SeasonManifest{
  const days=Array.from({length:35},(_,i)=>({date:new Date(Date.UTC(2026,2,1+i)).toISOString().slice(0,10),
    et0Mm:4,effectiveRainMm:i%5===0?10:0,cropCoefficient:1,meanTempC:25}));
  const geo="a".repeat(64);
  const selection=runInput.parse({geometry:geo,water:"b".repeat(32),roi:"c".repeat(32),roiOption:0,seed:3301,trials:1200,strategies:[0,1],
    critical:{from:days[11]!.date,through:days[20]!.date,label:"Kritik evre"},cutoffRainMm:16,fromDayHeatC:28,
    startQuotaM3:400,quotaChance:.45,maxQuotaCut:.7,heatChance:.65,maxHeatC:8,heatDays:9,
    rainChance:.6,maxRainShift:8,rainChange:.4,inputChange:.3,priceChange:.4,waterSensitivity:1,heatSensitivity:.015,evidencePermission:true});
  const none={name:"Sulamasız",irrigation:[]},some={name:"Kritik öncelikli",irrigation:[{date:days[11]!.date,grossMm:42}]};
  const input={scope:"trakya-winter-wheat" as const,weatherSource:"Isolated weather",soilSource:"Isolated soil",sowingDate:days[0]!.date,days,
    soil:{fieldCapacity:.31,wiltingPoint:.16,rootDepthM:1,initialDepletionMm:80,depletionFraction:.4},systemEfficiency:.8,
    baseTemperatureC:4,scenarios:[none,some],waterCostMinorPerM3:10,maxVolumeM3:1000,maxCostMinor:1000000};
  return {method:seasonFinanceMethod,field:"d".repeat(32),fieldName:"Isolated parcel",geometry:geo,areaM2:10000,selection,
    water:{id:selection.water,digest:fingerprint(input),input},
    roi:{id:selection.roi,digest:"f".repeat(64),currency:"TRY",request:{kind:"roi",priceMinorKg:[500,700,1000],priceSource:"Isolated prices",
      rates:{waterMinorM3:10,nitrogenMinorKg:100,electricityMinorKwh:100,dieselMinorL:100,source:"Test costs"},
      limits:{appliedM3:400,nitrogenKg:null,budgetMinor:null,electricityKwh:null,minimumYieldKgHa:null},
      options:[{name:"Base costs",appliedM3Ha:300,nitrogenKgHa:30,electricityKwhHa:100,dieselLHa:5,otherMinorHa:450000,
        yieldKgHa:[2500,3200,4000],evidence:"Explicit fixture"}]}},
    hybrid:null,rainfall:null,matches:[],historyLimited:false};
}

test("weighted shocks use paired draws, reproducible distribution, and exact aggregate probabilities",()=>{
  const value=manifest();
  const first=simulateSeason(value), second=simulateSeason(JSON.parse(JSON.stringify(value)));
  assert.deepEqual(first,second);
  assert.notEqual(fingerprint(first),fingerprint(simulateSeason({...value,selection:{...value.selection,seed:3302}})));
  assert.equal(first.count,1200);
  assert.equal(first.evidence.fieldLossVerified,false);
  assert.equal(first.climate.rainIndex.observed,null);
  for(const row of first.strategies){
    assert.equal(row.histogram.reduce((a,b)=>a+b,0),1200);
    assert.ok(row.p10<=row.p50&&row.p50<=row.p90);
    assert.ok(row.medianWaterM3<=400);
    assert.equal(row.risk.score,row.risk.points.loss+row.risk.points.criticalStress+row.risk.points.constraints);
    assert.ok(row.risk.score>=0&&row.risk.score<=100);
  }
  assert.equal(first.strategies[0]!.deltaP50,0);
  const noHeat=simulateSeason({...value,selection:{...value.selection,heatChance:0}});
  assert.equal(noHeat.climate.rainIndex.simulatedRate,first.climate.rainIndex.simulatedRate);
  assert.equal(noHeat.strategies[1]!.medianWaterM3,first.strategies[1]!.medianWaterM3);
  const paired=simulateSeason({...value,selection:{...value.selection,strategies:[1,0]}});
  assert.equal(paired.strategies[0]!.p50,first.strategies[1]!.p50);
  assert.equal(paired.strategies[1]!.p10,first.strategies[0]!.p10);
  const {integrity,...packagePayload}=seasonPackage(value,first);
  assert.equal(integrity.digest,fingerprint(packagePayload));
  packagePayload.result.strategies[0]!.p10++;
  assert.notEqual(integrity.digest,fingerprint(packagePayload));
});

test("zero quota and zero price shocks are preserved; observed zero rainfall is valid but cannot establish a loss",()=>{
  const value=manifest(), selection={...value.selection,startQuotaM3:0,quotaChance:0,heatChance:0,rainChance:0,inputChange:0,priceChange:0};
  const baseline=simulateSeason({...value,selection,rainfall:{id:"x",digest:"y",source:"Verified field file",method:"Effective rainfall method",
    days:Array.from({length:10},(_,i)=>({date:value.water.input.days[i+11]!.date,mm:0}))}});
  const [a,b]=baseline.strategies;
  assert.equal(a!.p10,a!.p90);
  assert.deepEqual([a!.p50,b!.p50],Array(2).fill(a!.p50));
  assert.equal(b!.medianWaterM3,0);
  assert.equal(b!.rationed,1);
  assert.equal(baseline.climate.rainIndex.observed?.mm,0);
  assert.equal(baseline.climate.rainIndex.observed?.thresholdMet,true);
  assert.equal(baseline.evidence.fieldLossVerified,false);
  const blocked=structuredClone(value);
  if(blocked.roi.request.kind==="roi")blocked.roi.request.limits.budgetMinor=1;
  assert.equal(simulateSeason(blocked).robust,null);
});
