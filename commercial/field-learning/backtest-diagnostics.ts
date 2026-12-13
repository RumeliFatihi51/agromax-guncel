import { z } from "zod";
import { fingerprint } from "../terra-brain/kernel";
import { localDate } from "../../shared/contracts/commercial";
import { groupRows,pairedErrorSupport } from "./evaluation-support";
import { applyRootResidual } from "./adaptive-fitter";
import { checkRootFeatures } from "./root-residual-features";
import { geographicBlock,geographicGroups } from "./geography";
import { partitionWaterValidation,runWaterBacktest } from "./water-backtest";
import type { BacktestManifest,BacktestRow } from "./water-backtest";
import { etScales } from "./water-pilot";

export const backtestDiagnosticsMethod="root-zone-independent-case-review-v1";
export const diagnosticsQuery=z.object({
  horizon:z.union([z.literal(1),z.literal(3),z.literal(7)]),
  variant:z.enum(["et_multiplier","adaptive_residual"]),
  filter:z.enum(["all","better","worse","unsupported","outside_interval"]),
  split:z.enum(["test","training","calibration","interval"]),
  season:z.number().int().min(1980).max(2100).optional(),
  limit:z.number().int().min(1).max(60),
  after:z.object({day:localDate,reportId:z.string().regex(/^[a-f0-9]{32}$/)}).strict().optional(),
}).strict();
type Query=z.infer<typeof diagnosticsQuery>;
type Result=ReturnType<typeof runWaterBacktest>["results"][number];
const round=(value:number)=>Number(value.toFixed(4));
const average=(values:number[])=>values.length?values.reduce((sum,value)=>sum+value,0)/values.length:null;
const losses=(expected:number,prediction:number|null)=>prediction===null?null:round(prediction-expected);
const score=(rows:(number|null)[])=>{
  const items=rows.filter((row):row is number=>row!==null&&Number.isFinite(row));
  const mae=average(items.map(Math.abs)),bias=average(items);
  return {count:items.length,mae:mae===null?null:round(mae),bias:bias===null?null:round(bias)};
};

function forecastCase(row:BacktestRow,result:Result,variant:Query["variant"],group:string) {
  const scale=result.etScale, index=scale===null?-1:etScales.indexOf(scale);
  const et=index>=0?row.candidates[index]??null:null;
  const ready=variant==="adaptive_residual";
  const artifact=result.adaptive?.artifact??null;
  const candidate=ready?(artifact&&checkRootFeatures(row.features)&&et!==null?applyRootResidual(artifact,row.features,et):null):et;
  const reference=candidate===null?null:ready?et:row.physicalMm;
  const radius=ready?result.adaptive?.uncertainty?.radiusMm??null:result.interval?.radiusMm??null;
  const comparable=candidate!==null&&reference!==null;
  const physicalError=losses(row.observedMm,row.physicalMm),candidateError=losses(row.observedMm,candidate);
  const referenceError=losses(row.observedMm,reference);
  const gain=comparable ? round(Math.abs(referenceError!)-Math.abs(candidateError!)):null;
  const covered=radius===null||candidate===null?null:Math.abs(candidate-row.observedMm)<=radius;
  const status=gain===null?"unsupported":gain>.05?"better":gain<-.05?"worse":"similar";
  const moistureFraction=checkRootFeatures(row.features)?row.features.values[0]!:null;
  const agronomicBand=moistureFraction===null?"unknown":moistureFraction<.35?"lower_deficit":moistureFraction<.65?"mid_deficit":"higher_deficit";
  return {reportId:row.reportId,field:row.field,geometry:row.geometry,group,season:row.season,target:row.targetDay,
    issue:row.issueDay,availableAt:row.availableAt,
    observed:row.observedMm,physics:row.physicalMm,persistence:row.persistenceMm,et,candidate,
    physicalError,candidateError,referenceError,gain,covered,radius,status,agronomicBand,
    sources:{profile:row.measurementId,irrigation:row.irrigationId}};
}

export function readCaseDiagnostics(manifest:BacktestManifest,result:Result,query:Query) {
  const partition=partitionWaterValidation(manifest);
  const source=partition[query.split].filter(row=>row.horizon===query.horizon);
  const groups=geographicGroups(source);
  const cases=source.map(row=>forecastCase(row,result,query.variant,groups.get(row.field)??geographicBlock(row.footprint)));
  const seasons=[...new Set(cases.map(row=>row.season))].sort((a,b)=>b-a);
  const comparable=cases.filter(row=>query.season===undefined||row.season===query.season);
  const coverage=comparable.filter(row=>row.covered!==null);
  const estimate=pairedErrorSupport(comparable.flatMap(row=>row.candidate===null||row.referenceError===null?[]:[{
    id:row.reportId,group:row.group,actual:row.observed,candidate:row.candidate,reference:row.observed+row.referenceError,
  }]),manifest.method+"/"+query.variant+"/"+query.horizon+"/"+query.split);
  const ranges=[[-Infinity,-15],[-15,-5],[-5,0],[0,5],[5,15],[15,Infinity]];
  const histogram=ranges.map(([low,high])=>({
    min:Number.isFinite(low)?low:null,max:Number.isFinite(high)?high:null,
    physical:comparable.filter(row=>row.physicalError!==null&&row.physicalError>=low!&&row.physicalError<high!).length,
    candidate:comparable.filter(row=>row.candidateError!==null&&row.candidateError>=low!&&row.candidateError<high!).length,
  }));
  const strata=[...groupRows(comparable,row=>row.agronomicBand)].map(([name,rows])=>({
    name,cases:rows.length,fields:new Set(rows.map(row=>row.field)).size,physical:score(rows.map(row=>row.physicalError)),
    candidate:score(rows.map(row=>row.candidateError)),wins:rows.filter(row=>row.status==="better").length,
  })).sort((a,b)=>a.name.localeCompare(b.name));
  const matches=comparable.filter(row=>query.filter==="all"||query.filter==="outside_interval"&&row.covered===false||query.filter===row.status)
    .sort((a,b)=>b.target.localeCompare(a.target)||a.reportId.localeCompare(b.reportId));
  const page=matches.filter(row=>!query.after||row.target<query.after.day||
      row.target===query.after.day&&row.reportId>query.after.reportId).slice(0,query.limit+1);
  const last=page[query.limit-1];
  const next=page.length>query.limit&&last?{day:last.target,reportId:last.reportId}:null;
  return {
    method:backtestDiagnosticsMethod,modelMethod:manifest.method,cutoff:manifest.cutoff,
    split:query.split,horizon:query.horizon,variant:query.variant,season:query.season??null,seasons,
    synthetic:false,summary:{cases:comparable.length,matchedFilter:matches.length,fields:new Set(comparable.map(row=>row.field)).size,
      covered:coverage.length?round(coverage.filter(row=>row.covered).length/coverage.length):null,
      physics:score(comparable.map(row=>row.physicalError)),candidate:score(comparable.map(row=>row.candidateError)),
      justified:query.split==="test"&&(query.variant==="adaptive_residual"?result.adaptive?.status:result.status)==="review_ready"&&!manifest.truncated},
    estimate,histogram,strata,cases:page.slice(0,query.limit),next,
    digest:fingerprint([manifest.method,manifest.cutoff,query, page.slice(0,query.limit)]),
  };
}
