import { createHash } from "node:crypto";
import { z } from "zod";
import { containsPoint } from "../../shared/spatial.js";
import type { ParcelGeometry } from "../../shared/spatial.js";
import { localDate } from "../../shared/contracts/commercial";
import { fingerprint, parseImport, seasonInput, soil } from "../terra-brain/kernel";
import type { Dataset } from "../terra-brain/kernel";
import { localDay } from "./engine";

export const probeIntakeMethod="root-profile-probe-normalization-v1";
export const probeColumns=["probe","captured_at","top_cm","bottom_cm","moisture","unit","status"] as const;
const code=z.string().regex(/^[a-zA-Z0-9_-]{1,36}$/);
const key=z.string().regex(/^[a-f0-9]{32}$/);
const stratum=z.object({id:code,name:z.string().trim().min(3).max(80),areaPercent:z.number().gt(0).max(100)}).strict();
const station=z.object({
  id:code,stratum:code,longitude:z.number().min(-180).max(180),latitude:z.number().min(-85).max(85),
  calibrationId:z.string().trim().min(3).max(96),validFrom:localDate,validThrough:localDate,
  accuracyPp:z.number().gt(0).max(15),
}).strict();
const configuration=z.object({
  soilId:key,geometryVersion:z.string().regex(/^[a-f0-9]{64}$/),season:seasonInput,
  sitePlan:z.string().trim().min(8).max(160),
  source:z.string().trim().min(3).max(160),measurementMethod:z.string().trim().min(3).max(120),
  permissionConfirmed:z.literal(true),
  strata:z.array(stratum).min(2).max(6),probes:z.array(station).min(2).max(12),
  windowStartHourUtc:z.number().int().min(0).max(22),windowEndHourUtc:z.number().int().min(1).max(24),
  csv:z.string().min(35).max(160000).refine(value=>Buffer.byteLength(value)<=160000),
}).strict();
export const probeInput=z.discriminatedUnion("mode",[
  configuration.extend({mode:z.literal("check")}).strict(),
  configuration.extend({mode:z.literal("save"),checkedDigest:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
]);
export type ProbeInput=z.infer<typeof probeInput>;
type Probe=z.infer<typeof station>;
type Layer={top:number;bottom:number};
type Reading=Layer&{probe:string;day:string;at:string;value:number;row:number};
type Notice={code:string;row?:number;day?:string;probe?:string;detail?:string};
const datum=z.object({
  probe:code,at:z.string().datetime({offset:true}).refine(value=>localDay(value)===value.slice(0,10)&&Number.isFinite(Date.parse(value))),
  top:z.number().min(0).max(300),bottom:z.number().gt(0).max(300),
  level:z.number().min(0).max(100),unit:z.enum(["%","m3/m3"]),status:z.enum(["good","suspect","offline"]),
}).strict();
const maximumRows=2500;
const readingKey=(layer:Layer)=>layer.top+"/"+layer.bottom;
const round=(value:number)=>Number(value.toFixed(6));
const tidy=(value:string|undefined)=>value && /^\d+(?:\.\d+)?$/.test(value)?Number(value):NaN;
const median=(values:number[])=>{
  const sorted=values.slice().sort((a,b)=>a-b),middle=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[middle]!:(sorted[middle-1]!+sorted[middle]!)/2;
};

function validPlan(input:ProbeInput,geometry:ParcelGeometry) {
  const issues:Notice[]=[];
  const keys=new Set(input.strata.map(row=>row.id));
  if (keys.size!==input.strata.length) issues.push({code:"duplicate_stratum"});
  if (new Set(input.probes.map(row=>row.id)).size!==input.probes.length) issues.push({code:"duplicate_probe"});
  if (Math.abs(input.strata.reduce((sum,row)=>sum+row.areaPercent,0)-100)>1e-5)
    issues.push({code:"area_share_total"});
  if (!(input.windowStartHourUtc<input.windowEndHourUtc && input.windowEndHourUtc-input.windowStartHourUtc<=4))
    issues.push({code:"window_duration"});
  const locations=new Set<string>();
  for (const probe of input.probes) {
    if (!keys.has(probe.stratum)) issues.push({code:"unknown_stratum",probe:probe.id});
    if (probe.validThrough<probe.validFrom) issues.push({code:"calibration_dates",probe:probe.id});
    if (!containsPoint(geometry,[probe.longitude,probe.latitude])) issues.push({code:"probe_outside",probe:probe.id});
    const loc=[probe.longitude.toFixed(5),probe.latitude.toFixed(5)].join(",");
    if (locations.has(loc)) issues.push({code:"same_probe_site",probe:probe.id});
    locations.add(loc);
  }
  for (const stratum of input.strata) {
    if (!input.probes.some(probe=>probe.stratum===stratum.id)) issues.push({code:"stratum_without_probe",detail:stratum.id});
  }
  return issues;
}

function readProbeRows(input:ProbeInput,cutoff:string,rootCm:number) {
  const readings:Reading[]=[];
  const issues:Notice[]=[];
  const excluded:Notice[]=[];
  const sources=new Map(input.probes.map(probe=>[probe.id,probe]));
  const seen=new Set<string>();
  const lines=input.csv.replace(/^\uFEFF/,"").trim().split(/\r?\n/);
  const sep=lines[0]?.includes(";")?";":",";
  if (lines[0]?.split(sep).map(value=>value.trim()).join(",")!==probeColumns.join(","))
    return {readings,issues:[{code:"wrong_headers",row:1}],excluded};
  if (lines.length<2 || lines.length>maximumRows+1)
    return {readings,issues:[{code:"row_count",row:1}],excluded};
  const start=input.season+"-07-01",end=(input.season+1)+"-08-31";
  for (const [index,line] of lines.slice(1).entries()) {
    const row=index+2;
    const values=line.split(sep).map(cell=>cell.trim());
    const [probe,at,top,bottom,level,unit,status]=values;
    // Offline rows explicitly carry no numerical observation.
    if (["offline","suspect"].includes(status??"") && !level && values.length===probeColumns.length) {
      excluded.push({code:status!,row,probe});
      continue;
    }
    const parsed=datum.safeParse({probe,at,top:tidy(top),bottom:tidy(bottom),level:tidy(level),unit,status});
    if (!parsed.success || values.length!==probeColumns.length) {
      issues.push({code:"bad_columns",row,detail:parsed.success?undefined:parsed.error.issues.map(item=>item.path.join(".")).join(", ")});
      continue;
    }
    const value=parsed.data, station=sources.get(value.probe);
    if (!station) {issues.push({code:"unknown_probe",row,probe});continue;}
    const timestamp=new Date(value.at).toISOString();
    const day=timestamp.slice(0,10),hour=Number(timestamp.slice(11,13));
    const valueFraction=value.unit==="%"?value.level/100:value.level;
    if (value.top>=value.bottom||value.bottom>rootCm+1e-6||valueFraction>1) {
      issues.push({code:"invalid_depth_or_unit",row,probe});continue;
    }
    if (day<start||day>end||Date.parse(timestamp)>Date.parse(cutoff)) {
      issues.push({code:"outside_season_or_future",row,probe});continue;
    }
    if (value.status!=="good") {excluded.push({code:value.status,row,day,probe});continue;}
    if (day<station.validFrom||day>station.validThrough) {excluded.push({code:"expired_calibration",row,day,probe});continue;}
    if (hour<input.windowStartHourUtc||hour>=input.windowEndHourUtc) {
      excluded.push({code:"outside_measurement_window",row,day,probe});continue;
    }
    const identity=JSON.stringify([probe,timestamp,value.top,value.bottom]);
    if (seen.has(identity)) {issues.push({code:"duplicate_reading",row,day,probe});continue;}
    seen.add(identity);
    readings.push({top:value.top,bottom:value.bottom,probe:value.probe,day,at:timestamp,value:valueFraction,row});
  }
  return {readings,issues,excluded};
}

function probeProfile(readings:Reading[], station:Probe, rootCm:number) {
  const layers=new Map<string,Reading[]>();
  for (const row of readings) {
    const key=readingKey(row);
    const group=layers.get(key)??[];
    group.push(row);layers.set(key,group);
  }
  const sorted=[...layers.values()].sort((a,b)=>a[0]!.top-b[0]!.top||a[0]!.bottom-b[0]!.bottom);
  let top=0;
  const profile=[] as (Layer&{fraction:number;low:number;high:number;count:number;rapidChange:boolean})[];
  for (const layer of sorted) {
    const first=layer[0]!;
    if (Math.abs(first.top-top)>1e-6) return {reason:"depth_gap_or_overlap" as const};
    const observations=layer.map(row=>row.value);
    const span=(Date.parse(layer.map(row=>row.at).sort().at(-1)!)-Date.parse(layer.map(row=>row.at).sort()[0]!))/60000;
    if (observations.length<2 || span<15) return {reason:"few_repeats" as const};
    const mean=median(observations);
    const spread=Math.max(...observations)-Math.min(...observations);
    const bound=station.accuracyPp/100;
    profile.push({top:first.top,bottom:first.bottom,fraction:mean,low:Math.max(0,Math.min(...observations)-bound),
      high:Math.min(1,Math.max(...observations)+bound),count:observations.length,rapidChange:spread>Math.max(.05,2*bound)});
    top=first.bottom;
  }
  if (Math.abs(top-rootCm)>1e-6) return {reason:"partial_profile" as const};
  return {profile};
}

function combineLayer(source:Layer,plans:ProbeInput["strata"], profiles:{probe:Probe;profile:NonNullable<ReturnType<typeof probeProfile>["profile"]>}[]) {
  let fraction=0,low=0,high=0;
  const area=plans.reduce((sum,plan)=>sum+plan.areaPercent,0);
  for (const plan of plans) {
    const options=profiles.filter(entry=>entry.probe.stratum===plan.id).map(entry=>entry.profile.find(row=>readingKey(row)===readingKey(source))!);
    const weight=plan.areaPercent/area;
    fraction+=weight*options.reduce((sum,row)=>sum+row.fraction,0)/options.length;
    low+=weight*Math.min(...options.map(row=>row.low));
    high+=weight*Math.max(...options.map(row=>row.high));
  }
  return {top:source.top,bottom:source.bottom,fraction:round(fraction),low:round(low),high:round(high)};
}

function normalizeByDay(input:ProbeInput,readings:Reading[],rootCm:number) {
  const groups=new Map<string,Map<string,Reading[]>>();
  for (const row of readings) {
    const byProbe=groups.get(row.day)??new Map<string,Reading[]>();
    const series=byProbe.get(row.probe)??[];
    series.push(row);byProbe.set(row.probe,series);groups.set(row.day,byProbe);
  }
  return [...groups].sort(([a],[b])=>a.localeCompare(b)).map(([day,byProbe])=>{
    const issues:Notice[]=[];
    const warnings:Notice[]=[];
    const profiles=input.probes.flatMap(probe=>{
      const samples=byProbe.get(probe.id);
      if (!samples?.length) {issues.push({code:"missing_probe",day,probe:probe.id});return [];}
      const {reason,profile}=probeProfile(samples,probe,rootCm);
      if (!profile) {issues.push({code:reason??"partial_profile",day,probe:probe.id});return [];}
      if (profile.some(layer=>layer.rapidChange)) warnings.push({code:"changing_in_window",day,probe:probe.id});
      return [{probe,profile}];
    });
    const patterns=new Set(profiles.map(item=>item.profile.map(readingKey).join(",")));
    if (patterns.size>1) issues.push({code:"incompatible_depths",day});
    const layers=!issues.length && profiles[0] ? profiles[0].profile.map(layer=>combineLayer(layer,input.strata,profiles)) : [];
    const bound=layers.reduce((sum,row)=>sum+(row.high-row.low)*(row.bottom-row.top)*10,0);
    const supported=layers.length>0 && !warnings.length;
    return {day,issues,warnings,layers,probes:profiles.length,boundMm:layers.length?round(bound):null,supported};
  });
}

export function inspectProbeObservations(input:ProbeInput,geometry:ParcelGeometry,soilSource:Dataset,cutoff:string) {
  const profile=soil.parse(soilSource.rows[0]);
  const rootCm=round(profile.root_depth_m*100);
  const configIssues=validPlan(input,geometry);
  if (soilSource.kind!=="soil" || soilSource.metadata.origin!=="measurement" || soilSource.metadata.synthetic)
    configIssues.push({code:"measured_soil_required"});
  const parsed=readProbeRows(input,cutoff,rootCm);
  const days=configIssues.length?[]:normalizeByDay(input,parsed.readings,rootCm);
  const usable=days.filter(row=>row.supported);
  const issues=[...configIssues,...parsed.issues];
  const normalized=usable.length && !issues.length ? parseImport({
    schemaVersion:1,season:input.season,geometryVersion:input.geometryVersion,kind:"moisture",
    source:input.source,measurementMethod:input.measurementMethod,permissionConfirmed:true,origin:"measurement",
    observedOn:usable.at(-1)!.day,
    csv:["date,top_cm,bottom_cm,moisture,unit",...usable.flatMap(row=>row.layers.map(layer=>
      [row.day,layer.top,layer.bottom,layer.fraction,"m3/m3"].join(",")))].join("\n"),
  }):null;
  const rawDigest=createHash("sha256").update(input.csv).digest("hex");
  const metadata=normalized ? {...normalized.metadata,normalizationMethod:probeIntakeMethod,rawDigest,
    soilReference:soilSource.id,sitePlan:input.sitePlan,siteCount:input.probes.length,
    bounds:usable.map(row=>({day:row.day,widthMm:row.boundMm}))} : null;
  const dataset=normalized && metadata ? {...normalized,metadata,digest:fingerprint({kind:normalized.kind,metadata,rows:normalized.rows})} : null;
  const {csv,mode:_mode,...context}=input;
  const {checkedDigest:_checked,...parameters}=context as Omit<ProbeInput,"csv"|"mode"> & {checkedDigest?:string};
  const snapshot={method:probeIntakeMethod,soil:{id:soilSource.id,digest:soilSource.digest,rootCm},
    context:parameters,rawDigest,datasetDigest:dataset?.digest??null,days};
  const digest=dataset?fingerprint(snapshot):null;
  return {
    archive:{...snapshot,originalCsv:csv,digest},
    dataset,
    review:{method:probeIntakeMethod,rootCm,ready:!!dataset,digest,rawDigest,readings:parsed.readings.length,
      issues:issues.slice(0,40),issueCount:issues.length,exclusions:parsed.excluded.slice(0,40),excludedCount:parsed.excluded.length,
      days:days.map(({day,issues,warnings,supported,probes,boundMm})=>({day,issues,warnings,supported,probes,boundMm})),
      usableDays:usable.length,permitted:true},
  };
}

type PreparedProbeIntake=ReturnType<typeof inspectProbeObservations>;
export type ProbeIntakeManifest={method:typeof probeIntakeMethod; datasets:NonNullable<PreparedProbeIntake["dataset"]>[];
  quality:PreparedProbeIntake["review"]; digest:string; archive:PreparedProbeIntake["archive"]};
