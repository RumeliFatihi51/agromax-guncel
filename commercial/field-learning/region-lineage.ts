import { fingerprint } from "../terra-brain/kernel";
import { dayNumber } from "./engine";
import type { RegionFrame,maskOverlap } from "./region-memory";

export const regionLineageMethod="parcel-region-lineage-overlap-v1";
type Result=NonNullable<RegionFrame["result"]>;
type Region=Result["regions"][number];
type Compatible=RegionFrame&{result:Result};
type Overlap=ReturnType<typeof maskOverlap>;
type Previous={frame:Compatible;region:Region;track:string};
type Relation="continued"|"reappeared"|"split"|"merged"|"ambiguous";
type Coverage="visible"|"clouded"|"different_source"|"limited";
type Status="active"|"unconfirmed"|"possibly_improved"|"not_flagged"|"split"|"merged"|"ambiguous";
type Sample={
  key:string;jobId:string;regionId:string;day:string;point:Region["point"];pixels:number;meanNdviChange:number;
  commonShare:number;spectral:string|null;
};
type Track={
  id:string;first:string;last:string;samples:Sample[];status:Status;confidence:Coverage;
  related:string[];sources:string[];gapCount:number;
};
type Link={from:string;to:string;day:string;relation:Relation;iou:number;oldShare:number;newShare:number};

const maxGapDays=30;
const minGapDays=1;
const rounded=(value:number)=>Number(value.toFixed(3));
const isReady=(frame:RegionFrame):frame is Compatible=>frame.result?.state==="ready";
function compatible(a:Compatible,b:Compatible) {
  return a.cohort===b.cohort&&a.result.method===b.result.method&&a.result.grid.resolution.every((n,i)=>
    Math.abs(n-b.result.grid.resolution[i]!)<=.01);
}
function key(frame:Compatible,region:Region) {
  return frame.id+"/"+region.id;
}
function sample(frame:Compatible,region:Region):Sample {
  const spectral=frame.result.spectral?.state==="ready"?frame.result.spectral.regions.find(row=>row.id===region.id):null;
  return {key:key(frame,region),jobId:frame.id,regionId:region.id,day:frame.day,point:region.point,pixels:region.pixels,
    meanNdviChange:region.meanChange,commonShare:region.commonShare,spectral:spectral?.state??null};
}
function evidence(frames:RegionFrame[],before:string,later:string) {
  return frames.filter(frame=>frame.day>before&&frame.day<later);
}
function support(previous:Previous,current:Compatible,overlap:typeof maskOverlap) {
  const old={grid:previous.frame.result.grid,runs:previous.region.cellRuns};
  const now=current.result;
  if(!compatible(previous.frame,current))return {status:"unconfirmed" as const,confidence:"different_source" as const};
  if(now.totalRegions>now.regions.length)return {status:"unconfirmed" as const,confidence:"limited" as const};
  const coverage=overlap(old,{grid:now.grid,runs:now.comparableRuns??[]}).left;
  if(coverage<.85)return {status:"unconfirmed" as const,confidence:"clouded" as const};
  const improvement=overlap(old,{grid:now.grid,runs:now.increasingRuns??[]}).left;
  return {status:improvement>=.55?"possibly_improved" as const:"not_flagged" as const,confidence:"visible" as const};
}

export function traceRegionLineage(current:RegionFrame,history:RegionFrame[],overlap:typeof maskOverlap) {
  const frames=[...history,current].slice().sort((a,b)=>a.day.localeCompare(b.day)||a.id.localeCompare(b.id));
  const trackById=new Map<string,Track>();
  const nodeTracks=new Map<string,string>();
  const links:Link[]=[];
  let prior:Previous[]=[];
  let lastFrame:Compatible|null=null;
  const closed=new Set<string>();
  for(const frame of frames) {
    if(!isReady(frame))continue;
    const gap=lastFrame?dayNumber(frame.day)-dayNumber(lastFrame.day):0;
    const comparable=!!lastFrame&&gap>=minGapDays&&gap<=maxGapDays&&compatible(lastFrame,frame);
    const maskedBetween=lastFrame?evidence(frames,lastFrame.day,frame.day).filter(item=>!isReady(item)).length:0;
    const matchTable=new Map<string,{past:Previous;fit:Overlap}[]>();
    const related=new Map<string,string[]>();
    if(comparable) for(const area of frame.result.regions) {
      const candidates=prior.map(past=>({past,fit:overlap({grid:past.frame.result.grid,runs:past.region.cellRuns},
        {grid:frame.result.grid,runs:area.cellRuns})}))
        .filter(({fit})=>fit.intersectionOverUnion>=.14&&fit.left>=.19&&fit.right>=.19)
        .sort((a,b)=>b.fit.intersectionOverUnion-a.fit.intersectionOverUnion||a.past.track.localeCompare(b.past.track));
      for(const row of candidates) {
        const past=key(row.past.frame,row.past.region);
        const destinations=related.get(past)??[];
        destinations.push(area.id);related.set(past,destinations);
      }
      matchTable.set(area.id,candidates);
    }
    const next:Previous[]=[];
    for(const area of frame.result.regions) {
      const where=sample(frame,area);
      const candidates=matchTable.get(area.id)??[];
      const [best]=candidates;
      const pastKey=best ? key(best.past.frame,best.past.region) : null;
      const descendants=pastKey ? related.get(pastKey)?.length??0 : 0;
      const sameShape=best&&best.fit.intersectionOverUnion>=.35&&Math.min(best.fit.left,best.fit.right)>=.48;
      const relation=candidates.length>1&&descendants>1?"ambiguous":
        candidates.length>1?"merged":
        descendants>1?"split":
        sameShape?(maskedBetween||gap>17?"reappeared":"continued"):
        best?"ambiguous":null;
      const continuation=relation==="continued"||relation==="reappeared";
      const id=continuation?best!.past.track:fingerprint([regionLineageMethod,where.jobId,where.regionId]).slice(0,24);
      const tracked=trackById.get(id)??{
        id,first:frame.day,last:frame.day,samples:[],status:"active",confidence:"visible",related:[],sources:[],gapCount:0,
      } satisfies Track as Track;
      tracked.last=frame.day;
      tracked.samples.push(where);
      tracked.sources.push(frame.id);
      if (relation==="reappeared")tracked.gapCount+=Math.max(1,maskedBetween);
      trackById.set(id,tracked);
      nodeTracks.set(where.key,id);
      next.push({frame,region:area,track:id});
      if(!relation)continue;
      for(const row of candidates) {
        const past=trackById.get(row.past.track)!;
        links.push({from:key(row.past.frame,row.past.region),to:where.key,day:frame.day,relation,
          iou:rounded(row.fit.intersectionOverUnion),oldShare:rounded(row.fit.left),newShare:rounded(row.fit.right)});
        if(!continuation) {
          if(relation==="split"||relation==="merged"||relation==="ambiguous")past.status=relation;
          past.related.push(tracked.id);
          tracked.related.push(past.id);
          closed.add(past.id);
        }
      }
    }
    const alive=new Set(next.map(row=>row.track));
    for(const old of prior) {
      if(alive.has(old.track)||closed.has(old.track))continue;
      const track=trackById.get(old.track)!;
      const result=comparable?support(old,frame,overlap):{
        status:"unconfirmed" as const,confidence:gap>maxGapDays?"clouded" as const:"different_source" as const,
      };
      track.status=result.status;
      track.confidence=result.confidence;
      track.sources.push(frame.id);
      closed.add(old.track);
    }
    prior=next;
    lastFrame=frame;
  }

  const available=frames.map(frame=>({id:frame.id,day:frame.day,quality:frame.quality,ready:isReady(frame)}));
  const body=[...trackById.values()].map(track=>({...track,related:[...new Set(track.related)].sort(),
    sources:[...new Set(track.sources)]})).sort((a,b)=>
    Number(b.status==="active")-Number(a.status==="active")||b.last.localeCompare(a.last)||a.id.localeCompare(b.id));
  const currentRegions=current.result?.regions.map(area=>({id:area.id,track:nodeTracks.get(current.id+"/"+area.id)??null}))??[];
  return {
    method:regionLineageMethod,currentJob:current.id,tracks:body,links,available,currentRegions,
    digest:fingerprint([regionLineageMethod,current.id,body,links,available]),
  };
}
