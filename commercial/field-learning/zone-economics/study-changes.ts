import { fingerprint } from "../../terra-brain/kernel";
import { chronological } from "../zone-reason/context";
import type { EconomyManifest } from "./context";
import { economyError } from "./errors";
import { applicationBill,combineBills,grossLiters } from "./pricing";
import type { StoredRun } from "./runs";

const difference=(a:number,b:number)=>b-a;
const weatherInputs=(value:EconomyManifest)=>value.weather.map(({sources,...row})=>row);
const physics=(value:EconomyManifest)=>({
  method:value.profile.waterMethod,soil:value.soil,systemEfficiency:value.systemEfficiency,
  baseTemperatureC:value.baseTemperatureC,
  weather:weatherInputs(value),weatherSensitivity:{
    dryRainPercent:value.conditions.sensitivity.dryRainPercent,wetRainPercent:value.conditions.sensitivity.wetRainPercent,
    etVariationPercent:value.conditions.sensitivity.etVariationPercent,
  },
});
const schedule=(run:StoredRun)=>run.manifest.conditions.baseline.applications.map(row=>({day:row.date,grossMm:row.depthMm}));
function budgetOf(manifest:EconomyManifest) {
  const {availableLiters,budgetMinor,maxDepthMm,minGapDays,maxApplications,worstStressDays,worstDrainageMm,budgetMode,windows,resource}=manifest.conditions.limits;
  return {availableLiters,budgetMinor,maxDepthMm,minGapDays,maxApplications,worstStressDays,worstDrainageMm,budgetMode,windows,resource};
}

function sourceChanges(a:EconomyManifest,b:EconomyManifest) {
  const groups=(item:EconomyManifest)=>new Map(item.weather.map(row=>[
    row.date,row.sources.map(source=>({id:source.id,digest:source.digest,name:source.name})).sort((x,y)=>x.id.localeCompare(y.id)),
  ]));
  const earlier=groups(a),later=groups(b);
  return [...new Set([...earlier.keys(),...later.keys()])].sort().flatMap(date=>{
    const before=earlier.get(date)??[],after=later.get(date)??[];
    if(fingerprint(before)===fingerprint(after))return [];
    return [{date,before,after}];
  });
}

function baselinePricing(a:StoredRun,b:StoredRun) {
  const old=a.result.alternatives[0]!.bill,newer=b.result.alternatives[0]!.bill;
  const volume=schedule(a).map(row=>grossLiters(row.grossMm,a.manifest.planning.scope.areaM2)).filter(Boolean);
  const nextRates=b.manifest.terms.rates,baseRates=a.manifest.terms.rates;
  const priceOnly=combineBills(volume.map(litres=>applicationBill(litres,{
    ...baseRates,waterMinorPerM3:nextRates.waterMinorPerM3,energyMinorPerKWh:nextRates.energyMinorPerKWh,
    laborMinorPerHour:nextRates.laborMinorPerHour,setupMinorPerApplication:nextRates.setupMinorPerApplication,
  })));
  return {beforeMinor:old.totalMinor,afterMinor:newer.totalMinor,totalDeltaMinor:newer.totalMinor-old.totalMinor,
    nominalTariffDeltaMinor:priceOnly.totalMinor-old.totalMinor,operatingAssumptionDeltaMinor:newer.totalMinor-priceOnly.totalMinor,
    intervalOnly:"nominal_tariff_repricing" as const};
}

export function compareStudies(before:StoredRun,after:StoredRun) {
  if(before.id===after.id||chronological(before.createdAt,after.createdAt)>0)
    throw economyError("STUDY_ORDER","Geçmiş karşılaştırması için önceki bir kayıt seç.");
  const a=before.manifest,b=after.manifest;
  const areaSame=a.planning.scope.boundary===b.planning.scope.boundary&&a.planning.scope.areaM2===b.planning.scope.areaM2;
  const dateSame=fingerprint(a.dates)===fingerprint(b.dates);
  const physicsSame=fingerprint(physics(a))===fingerprint(physics(b));
  const baseSame=fingerprint(schedule(before))===fingerprint(schedule(after));
  const baselineA=before.result.alternatives[0]!,baselineB=after.result.alternatives[0]!;
  const commonDays=a.dates.filter(date=>b.dates.includes(date));
  const changed={
    boundary:!areaSame,calendar:!dateSame,physics:!physicsSame,baseline:!baseSame,
    tariff:a.terms.digest!==b.terms.digest,limits:fingerprint(budgetOf(a))!==fingerprint(budgetOf(b)),
    strategy:a.conditions.strategy!==b.conditions.strategy,
  };
  const result={version:"zone-study-revision-diff-v1",before:{id:before.id,date:before.createdAt,digest:before.resultDigest},
    after:{id:after.id,date:after.createdAt,digest:after.resultDigest},
    changed,weatherSources:sourceChanges(a,b),commonDays,
    nominalCost:areaSame&&baseSame&&dateSame?baselinePricing(before,after):null,
    physicalOutcome:areaSame&&dateSame&&physicsSame?{
      worstStressDays:difference(baselineA.risk.maxStressDays,baselineB.risk.maxStressDays),
      grossLiters:difference(baselineA.bill.volumeLiters,baselineB.bill.volumeLiters),
      worstDrainageMm:difference(baselineA.risk.maxDrainageMm,baselineB.risk.maxDrainageMm),
      endOfWindowDeficitMm:difference(baselineA.central.finalDepletionMm,baselineB.central.finalDepletionMm),
    }:null,
    limits:{budgetMinor:{before:a.conditions.limits.budgetMinor,after:b.conditions.limits.budgetMinor},
      availableLiters:{before:a.conditions.limits.availableLiters,after:b.conditions.limits.availableLiters}},
  };
  return {...result,digest:fingerprint(result)};
}
