import { z } from "zod";
import { createHash } from "node:crypto";
import { containsPoint } from "../../shared/spatial.js";
import type { ParcelGeometry } from "../../shared/spatial.js";
import { fingerprint } from "../terra-brain/kernel";
import { coverLabel } from "./region-study";
import { localDay } from "./engine";

export const pairedSurveyMethod = "paired-cover-point-counts-v1";
export const surveyColumns = ["pair","site","captured_at","longitude","latitude","vegetated","inspected"] as const;
const identifier = z.string().regex(/^[a-f0-9]{32}$/);
const metadata = z.object({
  source: z.string().trim().min(3).max(160),
  protocol: z.string().trim().min(3).max(120),
  device: z.string().trim().min(3).max(120),
  visitReference: z.string().trim().min(3).max(140),
  permissionConfirmed: z.literal(true),
}).strict();
const visit = z.object({
  jobId:identifier,
  regionId:z.string().regex(/^region-\d{1,4}$/),
  geometry:z.string().regex(/^[a-f0-9]{64}$/),
  csv:z.string().min(30).max(40_000),
  metadata,
}).strict();
export const pairedSurveyInput = z.discriminatedUnion("mode", [
  visit.extend({mode:z.literal("check")}).strict(),
  visit.extend({mode:z.literal("save"),checkedDigest:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
]);
export type SurveyInput = z.infer<typeof pairedSurveyInput>;
type Position = [number,number];
type SurveyArea = {
  shape:ParcelGeometry;
  target:Position;
  reference:Position;
  resolutionM:number;
  sceneDay:string;
  lastDay:string;
  audit?:{ firstVisit:string; lastVisit:string; protocol:string };
};
const sample = z.object({
  pair:z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/),
  site:z.enum(["target","reference"]),
  capturedAt:z.string().datetime({offset:true}).refine(value=>localDay(value)===value.slice(0,10) && Number.isFinite(Date.parse(value))),
  longitude:z.number().min(-180).max(180),
  latitude:z.number().min(-85).max(85),
  vegetated:z.number().int().min(0).max(500),
  inspected:z.number().int().min(10).max(500),
}).strict();
type PointCount = z.infer<typeof sample> & { row:number; utc:string };
type Pair = { target:PointCount; reference:PointCount };
const maxRows = 64;
const minPairs = 3;
const maxVisitHours = 5;
const minSeparationM = 8;
const number = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;
const toNumber = (value: string|undefined) => value && number.test(value) ? Number(value) : NaN;
const radians = (value:number)=>value*Math.PI/180;

function distanceM(a:Position,b:Position) {
  const dLat=radians(b[1]-a[1]),dLon=radians(b[0]-a[0]);
  const h=Math.sin(dLat/2)**2 + Math.cos(radians(a[1]))*Math.cos(radians(b[1]))*Math.sin(dLon/2)**2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1,h)));
}

function summarizePairs(pairs:Pair[]) {
  const percent = (site:"target"|"reference") =>
    pairs.reduce((sum,item)=>sum+item[site].vegetated/item[site].inspected,0)/pairs.length*100;
  const target=percent("target"), reference=percent("reference");
  return {target,reference,difference:target-reference};
}

export function inspectPairedSurvey(input:SurveyInput,area:SurveyArea,cutoff:string) {
  const lines=input.csv.replace(/^\uFEFF/,"").trim().split(/\r?\n/);
  const sep=lines[0]?.includes(";") ? ";" : ",";
  const issues:{ row:number; code:string; fields?:string[] }[]=[];
  const grouped=new Map<string,{target?:PointCount;reference?:PointCount}>();
  const captureIdentities=new Map<string,PointCount>();
  const radiusM=Math.max(minSeparationM,Math.min(25,area.resolutionM));
  const first=area.audit?.firstVisit??area.sceneDay;
  const last=area.audit?.lastVisit??area.lastDay;
  if (lines[0]?.split(sep).map(cell=>cell.trim()).join(",")!==surveyColumns.join(","))
    issues.push({row:1,code:"wrong_columns",fields:[...surveyColumns]});
  if (lines.length<minPairs*2+1 || lines.length>maxRows+1) issues.push({row:1,code:"row_count"});
  if (area.audit && input.metadata.protocol!==area.audit.protocol) issues.push({row:1,code:"protocol_mismatch"});
  if (distanceM(area.target,area.reference)<minSeparationM) issues.push({row:1,code:"points_too_close"});
  const times:number[]=[];
  const visitDays=new Set<string>();
  if (!issues.length) for (const [index,line] of lines.slice(1).entries()) {
    const row=index+2;
    const cells=line.split(sep).map(value=>value.trim());
    const [pair,site,capturedAt,longitude,latitude,vegetated,inspected]=cells;
    const parsed=sample.safeParse({pair,site,capturedAt,longitude:toNumber(longitude),latitude:toNumber(latitude),
      vegetated:toNumber(vegetated),inspected:toNumber(inspected)});
    if (!parsed.success || cells.length!==surveyColumns.length) {
      issues.push({row,code:"row_format",fields:parsed.success?undefined:parsed.error.issues.map(issue=>issue.path.join("."))});
      continue;
    }
    const value=parsed.data;
    const captured=Date.parse(value.capturedAt);
    const utc=new Date(captured).toISOString();
    const day=utc.slice(0,10);
    if (day<first || day>last || captured>Date.parse(cutoff)) {
      issues.push({row,code:"outside_time_window"});
      continue;
    }
    if (value.vegetated>value.inspected) {
      issues.push({row,code:"vegetated_over_inspected"});
      continue;
    }
    const point:Position=[value.longitude,value.latitude];
    const ownSite=area[value.site], other=area[value.site==="target"?"reference":"target"];
    const ownDistance=distanceM(point,ownSite);
    if (!containsPoint(area.shape,point) || ownDistance>radiusM || ownDistance+2>distanceM(point,other)) {
      issues.push({row,code:"wrong_site"});
      continue;
    }
    const group=grouped.get(value.pair)??{};
    const identity=[value.site,point.join(","),utc].join("/");
    const reading={...value,row,utc};
    if (group[value.site] || captureIdentities.has(identity)) {
      issues.push({row,code:"duplicate_sample"});
      continue;
    }
    group[value.site]=reading;
    grouped.set(value.pair,group);
    captureIdentities.set(identity,reading);
    times.push(captured);
    visitDays.add(day);
  }
  const pairs=[...grouped.values()].flatMap(({target,reference}):Pair[]=>{
    if (!target || !reference) {
      issues.push({row:target?.row??reference?.row??1,code:"missing_pair"});
      return [];
    }
    if (target.inspected!==reference.inspected) {
      issues.push({row:target.row,code:"unbalanced_counts"});
      return [];
    }
    return [{target,reference}];
  }).sort((a,b)=>a.target.pair.localeCompare(b.target.pair));
  if (pairs.length<minPairs) issues.push({row:1,code:"pairs_required"});
  if (visitDays.size>1 || times.length && Math.max(...times)-Math.min(...times)>maxVisitHours*3600000)
    issues.push({row:1,code:"multiple_visit_windows"});
  const day=visitDays.values().next().value;
  const ready=!issues.length && !!day;
  const rawDigest=createHash("sha256").update(input.csv).digest("hex");
  const sum=ready ? summarizePairs(pairs) : null;
  const sensitivity=ready ? pairs.map((_,index)=>summarizePairs(pairs.filter((_row,i)=>index!==i)).difference) : [];
  const variation=sensitivity.length ? {min:Math.min(...sensitivity),max:Math.max(...sensitivity),
    stableLabel:new Set(sensitivity.map(coverLabel)).size===1 && coverLabel(sensitivity[0]!)===coverLabel(sum!.difference)} : null;
  const snapshot={method:pairedSurveyMethod,geometry:input.geometry,jobId:input.jobId,regionId:input.regionId,
    rawDigest,metadata:input.metadata,day:day??null,first,last,radiusM,sites:{target:area.target,reference:area.reference},
    samplePairs:pairs,summary:sum,variation};
  const digest=ready ? fingerprint(snapshot) : null;
  return {
    snapshot,review:{ready,digest,rawDigest,normalizedUnit:"%",parsedPairs:pairs.length,
      firstVisit:first,lastVisit:last,radiusM,summary:sum,variation,issues},
  };
}
