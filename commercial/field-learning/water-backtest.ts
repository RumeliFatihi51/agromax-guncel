import { createHash } from "node:crypto";
import { geographicBlock, geographicGroups, isSeparated, minimumGapM, reservedBlock, uniqueSites } from "./geography";
import type { Footprint } from "./geography";
import { etScales, horizons } from "./water-pilot";
import type { ObservationMatch } from "./water-pilot";
import { geographyPairedLoss,verifyWaterValidationCases } from "./water-validation";
import { studyRootResidual } from "./adaptive-study";

export const previousBacktestMethod="root-zone-et-multiplier-geographic-v1";
export const backtestMethod="root-zone-et-multiplier-geographic-v2";
export const backtestMethods=[backtestMethod,previousBacktestMethod] as const;
export type BacktestRow=Omit<ObservationMatch,"forecast"> & {footprint: Footprint; issuedAt?:string};
export type ReviewLimits={minimumGainMm:number;maximumAbsBiasMm:number;maximumIntervalWidthMm:number;minimumCoverage:number};
export type BacktestManifest={method: (typeof backtestMethods)[number]; cutoff:string; cases:BacktestRow[];
  limits:ReviewLimits; reason:string; truncated:boolean};
const blocksFor = (block:string, method:BacktestManifest["method"]) => {
  if (reservedBlock(block)) return "test";
  const tier=createHash("sha256").update(method+"/"+block).digest()[0]!;
  return tier<86 ? "training" : tier<171 ? "calibration" : "interval";
};
const mean=(rows:number[])=>rows.length ? rows.reduce((a,b)=>a+b,0)/rows.length : null;
const score=(rows:BacktestRow[], predict:(row:BacktestRow)=>number) => {
  const errors=rows.map(row=>predict(row)-row.observedMm);
  return {count:rows.length,maeMm:mean(errors.map(Math.abs)),biasMm:mean(errors)};
};

export function partitionWaterValidation(manifest: BacktestManifest) {
  if (!backtestMethods.includes(manifest.method)) throw new Error("Unsupported water learning method");
  const modern=manifest.method===backtestMethod;
  const verified=modern ? verifyWaterValidationCases(manifest.cases,manifest.cutoff,etScales.length) : null;
  const cases=verified?.rows??manifest.cases.filter(row=>row.availableAt<=manifest.cutoff &&
    row.targetDay>row.issueDay && row.candidates.length===etScales.length);
  const groupsOfField=new Map<string,Set<string>>();
  for (const row of cases) {
    const blocks=groupsOfField.get(row.field)??new Set<string>();
    blocks.add(geographicBlock(row.footprint));
    groupsOfField.set(row.field,blocks);
  }
  const rows=cases.filter(row=>groupsOfField.get(row.field)?.size===1)
    .sort((a,b)=>a.issueDay.localeCompare(b.issueDay)||a.reportId.localeCompare(b.reportId));
  const seasons=[...new Set(rows.map(row=>row.season))].sort((a,b)=>a-b);
  const testSeasons=seasons.slice(-2);
  const old=seasons.slice(0,-2);
  const partition={
    test:rows.filter(row=>testSeasons.includes(row.season) && blocksFor(geographicBlock(row.footprint),manifest.method)==="test"),
    interval:rows.filter(row=>row.season===old.at(-1) && old.length>=3 && blocksFor(geographicBlock(row.footprint),manifest.method)==="interval"),
    calibration:rows.filter(row=>row.season===old.at(-2) && old.length>=3 && blocksFor(geographicBlock(row.footprint),manifest.method)==="calibration"),
    training:rows.filter(row=>old.slice(0,-2).includes(row.season) && blocksFor(geographicBlock(row.footprint),manifest.method)==="training"),
  };
  const firstIssue=(subset:BacktestRow[])=>subset.reduce<string|undefined>((day,row)=>!day || row.issueDay<day ? row.issueDay : day,undefined);
  function excludeNear(subset:BacktestRow[], later:BacktestRow[]) {
    const first=firstIssue(later);
    const sites=uniqueSites(later);
    const embargoed=new Set(uniqueSites(subset).filter(site=>!isSeparated(site.footprint,sites)).map(site=>site.field));
    return first ? subset.filter(row=>row.availableAt.slice(0,10)<first && !embargoed.has(row.field)) : [];
  }
  const test=partition.test;
  const interval=excludeNear(partition.interval,test);
  const calibration=excludeNear(partition.calibration,[...interval,...test]);
  const training=excludeNear(partition.training,[...calibration,...interval,...test]);
  return {test,interval,calibration,training,modern,verified,cases};
}

export function runWaterBacktest(manifest: BacktestManifest) {
  const {test,interval,calibration,training,modern,verified,cases}=partitionWaterValidation(manifest);
  const geographic=geographicGroups(test);
  const results=horizons.map(horizon=>{
    const on=(rows:BacktestRow[])=>rows.filter(row=>row.horizon===horizon);
    const fit=on(calibration), train=on(training), errorSet=on(interval), held=on(test);
    const slice=etScales.map((scale,index)=>({scale,index,loss:score(fit,row=>row.candidates[index]!).maeMm}));
    const best=fit.length>=12 && train.length>=12
      ? slice.sort((a,b)=>a.loss!-b.loss! || Math.abs(a.index-6)-Math.abs(b.index-6) || a.index-b.index)[0]! : null;
    const physical=score(held,row=>row.physicalMm);
    const persistence=score(held,row=>row.persistenceMm);
    const candidate=best ? score(held,row=>row.candidates[best.index]!) : null;
    const errors=best ? errorSet.map(row=>Math.abs(row.observedMm-row.candidates[best.index]!)).sort((a,b)=>a-b) : [];
    const rank=Math.ceil((errors.length+1)*.8)-1;
    const radius=errors.length>=20 ? errors[rank]??null : null;
    const coverage=radius!==null && best && held.length ?
      held.filter(row=>Math.abs(row.observedMm-row.candidates[best.index]!)<=radius).length/held.length : null;
    const fieldSeasons=new Set(held.map(row=>[row.field,row.season].join("/"))).size;
    const testGroups=new Set(held.map(row=>geographic.get(row.field))).size;
    const testSeasons=new Set(held.map(row=>row.season)).size;
    const bySeason=[...new Set(held.map(row=>row.season))].map(season=>{
      const filtered=held.filter(row=>row.season===season);
      return {season,physical:score(filtered,row=>row.physicalMm), persistence:score(filtered,row=>row.persistenceMm),
        candidate:best ? score(filtered,row=>row.candidates[best.index]!) : null};
    });
    const byGeography=[...new Set(held.map(row=>geographic.get(row.field)))].map(group=>{
      const filtered=held.filter(row=>geographic.get(row.field)===group);
      return {block:geographicBlock(filtered[0]!.footprint),physical:score(filtered,row=>row.physicalMm),
        candidate:best ? score(filtered,row=>row.candidates[best.index]!) : null};
    });
    const robustness=modern && best ? geographyPairedLoss(held,best.index,geographic,backtestMethod+"/"+horizon) : null;
    const adaptive=modern&&best ? studyRootResidual({
      train,calibration:fit,interval:errorSet,holdout:held,modelIndex:best.index,
      limits:manifest.limits,identity:backtestMethod+"/"+horizon+"/adaptive",truncated:manifest.truncated,
    }) : null;
    const sufficient=!manifest.truncated && held.length>=50 && fieldSeasons>=10 && testGroups>=3 && testSeasons>=2 &&
      best!==null && radius!==null && coverage!==null;
    const {limits}=manifest;
    const improvement=!!candidate && physical.maeMm!==null && persistence.maeMm!==null &&
      Math.min(physical.maeMm,persistence.maeMm)-candidate.maeMm!>=limits.minimumGainMm &&
      Math.abs(candidate.biasMm!)<=limits.maximumAbsBiasMm && coverage!==null && coverage>=limits.minimumCoverage &&
      radius!==null && radius*2<=limits.maximumIntervalWidthMm &&
      bySeason.every(row=>row.candidate!.maeMm!<=row.physical.maeMm!);
    return {horizon,status:!sufficient ? "needs_data" : improvement ? "review_ready" : "rejected",
      physical,persistence,candidate,bySeason,byGeography,...(modern && {robustness,adaptive}),fieldSeasons,testGroups,testSeasons,
      trainCount:train.length,calibrationCount:fit.length,intervalCount:errorSet.length,
      etScale:best?.scale??null, interval:radius!==null ? {nominal:.8, radiusMm:radius, independentCoverage:coverage} : null};
  });
  return {kind:"pilot_backtest",method:manifest.method,cutoff:manifest.cutoff,gapM:minimumGapM,
    excluded:cases.length-training.length-calibration.length-interval.length-test.length,
    truncated:manifest.truncated,limits:manifest.limits,...(verified && {validation:verified.report}),results,verification:"shadow_only"};
}
