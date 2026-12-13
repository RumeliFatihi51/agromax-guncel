import { z } from "zod";
import { DomainError } from "../core/errors";
import { fingerprint, importInput, parseImport, seasonInput, moisture, soil as soilSchema } from "../terra-brain/kernel";
import type { Imported } from "../terra-brain/kernel";
import { addDays, horizons } from "./water-pilot";

export const intakeMethod="water-study-intake-v1";
const file=importInput.omit({schemaVersion:true,season:true,geometryVersion:true}).extend({
  label:z.string().trim().min(1).max(120),
}).strict();
export const intakeInput=z.object({
  season:seasonInput,geometryVersion:importInput.shape.geometryVersion,
  mode:z.enum(["check","save"]),checkedDigest:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  files:z.array(file).min(1).max(5),
}).strict().superRefine(({files},ctx)=>{
  if (Buffer.byteLength(files.map(entry=>entry.csv).join(""))>160_000)
    ctx.addIssue({code:"custom",path:["files"],message:"Toplam CSV boyutu 160 KB’ı geçmemeli."});
  if (new Set(files.map(entry=>entry.kind)).size!==files.length)
    ctx.addIssue({code:"custom",path:["files"],message:"Bir pakette her veri türünden bir dosya kullan."});
});
export type IntakeRequest=z.infer<typeof intakeInput>;
export type IntakeManifest={method:typeof intakeMethod;datasets:Imported[];digest:string;quality:ReturnType<typeof studyQuality>};
type DateRows=Imported["rows"];
const dates=(rows:DateRows)=>[...new Set(rows.flatMap(row=>"date" in row ? [row.date] : []))].sort();
function missingDays(days:string[]) {
  if (!days.length) return [];
  const present=new Set(days);
  const missing=[];
  for (let day=days[0]!;day<days.at(-1)!;day=addDays(day,1))
    if (!present.has(day)) missing.push(day);
  return missing;
}
function checkProfiles(dataset:Imported|undefined,depthCm:number|null) {
  if (!dataset || depthCm===null) return [];
  const byDay=new Map<string, z.infer<typeof moisture>[]>();
  for (const raw of dataset.rows) {
    const row=moisture.parse(raw);
    const group=byDay.get(row.date)??[];
    group.push(row);
    byDay.set(row.date,group);
  }
  return [...byDay.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([date,layers])=>{
    let depth=0,problem:string|null=null;
    for (const layer of layers.sort((a,b)=>a.top_cm-b.top_cm)) {
      if (layer.top_cm<depth) {problem="overlapping_layers";break;}
      if (layer.top_cm>depth) {problem="missing_depth";break;}
      depth=layer.bottom_cm;
      if (depth>depthCm+1e-6) {problem="beyond_root_zone";break;}
    }
    if (!problem && Math.abs(depth-depthCm)>1e-6) problem="incomplete_profile";
    return {date,depthCm:depth,problem};
  });
}
function studyQuality(datasets:Imported[]) {
  const profile=datasets.find(row=>row.kind==="soil");
  const daily=datasets.find(row=>row.kind==="weather");
  const irrigation=datasets.find(row=>row.kind==="irrigation");
  const future=datasets.find(row=>row.kind==="forecast_weather");
  const measurement=datasets.find(row=>row.kind==="moisture");
  const weatherDays=dates(daily?.rows??[]),irrigationDays=new Set(dates(irrigation?.rows??[]));
  const profileDepth=profile ? soilSchema.parse(profile.rows[0]).root_depth_m*100 : null;
  const profiles=checkProfiles(measurement,profileDepth);
  const forecastDays=new Set(dates(future?.rows??[]));
  const declaredProfile=profile && profile.metadata.origin!=="measurement";
  const declaredIrrigation=irrigation && irrigation.metadata.origin!=="measurement";
  const declaredWeather=daily && !["provider","measurement"].includes(daily.metadata.origin);
  const weatherGaps=missingDays(weatherDays);
  const missingIrrigation=weatherDays.filter(day=>!irrigationDays.has(day));
  const weatherSet=new Set(weatherDays);
  const irrigationOutsideWeather=weatherDays.length ? [...irrigationDays].filter(day=>!weatherSet.has(day)) : [];
  return {
    rootDepthCm:profileDepth,weatherDays:weatherDays.length,weatherGaps,missingIrrigation,irrigationOutsideWeather,
    irrigationZeroDays:irrigation?.rows.filter(row=>"gross_mm" in row && row.gross_mm===0).length??0,
    balanced:!!profile && !!irrigation && weatherDays.length>=2 && !weatherGaps.length && !missingIrrigation.length && !irrigationOutsideWeather.length &&
      !declaredProfile && !declaredIrrigation && !declaredWeather,
    sourcesNeedingMeasurements:[declaredProfile && "soil",declaredIrrigation && "irrigation",declaredWeather && "weather"].filter(Boolean),
    profiles,forecast:horizons.map(horizon=>{
      const required=future ? Array.from({length:horizon},(_,i)=>addDays(future.metadata.observedOn,i+1)) : [];
      return {horizon,complete:!!future && required.every(day=>forecastDays.has(day)),missing:required.filter(day=>!forecastDays.has(day))};
    }),
  };
}

export function inspectStudyIntake(input:IntakeRequest) {
  const datasets:Imported[]=[];
  const files=input.files.map(({label,...source})=>{
    try {
      const parsed=parseImport({...source,season:input.season,geometryVersion:input.geometryVersion,schemaVersion:1});
      datasets.push(parsed);
      return {label,kind:parsed.kind,state:"accepted",count:parsed.rows.length,digest:parsed.digest,
        source:parsed.metadata.source,origin:parsed.metadata.origin,observedOn:parsed.metadata.observedOn};
    } catch(error) {
      if (!(error instanceof DomainError) && !(error instanceof z.ZodError)) throw error;
      const details=error instanceof DomainError ? error.details : error.issues;
      return {label,kind:source.kind,state:"rejected",error:error.message,details};
    }
  });
  const quality=studyQuality(datasets);
  const digest=fingerprint([intakeMethod,input.season,input.geometryVersion,
    datasets.map(row=>[row.kind,row.digest]).sort(([a],[b])=>a!.localeCompare(b!))]);
  const ready=files.every(entry=>entry.state==="accepted");
  return {manifest:{method:intakeMethod,datasets,digest,quality} satisfies IntakeManifest,
    review:{method:intakeMethod,season:input.season,geometryVersion:input.geometryVersion,digest:ready?digest:null,files,quality,ready}};
}
