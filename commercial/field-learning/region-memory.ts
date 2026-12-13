import { dayNumber } from "./engine";
import type { screenSpatialDecline } from "./spatial-engine";
import type { AttributionResult } from "./attribution";
import { classifyRegionTrajectory } from "./region-trajectory";
import { traceRegionLineage } from "./region-lineage";

export const regionMemoryMethod="parcel-region-overlap-memory-v2";
type SpatialResult=Extract<ReturnType<typeof screenSpatialDecline>,{state:"ready"}>;
type Region=SpatialResult["regions"][number];
type Grid=SpatialResult["grid"];
type Run=[number,number,number];
type GridMask={grid:Grid;runs:Run[]};
type Box=[number,number,number,number];
export type RegionFrame={
  id:string; day:string; cohort:string; result:SpatialResult|null; quality:string;
  acquisitions?: string[];
  attribution?: {id:string; result:AttributionResult} | null;
};
const sameGrid=(a:Grid,b:Grid)=>a.width===b.width && a.height===b.height && a.bounds.every((n,i)=>n===b.bounds[i]);
const compatible=(a:Grid,b:Grid)=>a.resolution.every((n,i)=>Math.abs(n-b.resolution[i]!)<=.01);
const sum=(values:number[])=>values.reduce((total,value)=>total+value,0);

function boxes(mask:GridMask):Box[] {
  const {grid,runs}=mask;
  const [west,south,east,north]=grid.bounds;
  const dx=(east-west)/grid.width,dy=(north-south)/grid.height;
  return runs.map(([y,left,right])=>[west+left*dx,north-(y+1)*dy,west+(right+1)*dx,north-y*dy]);
}
const area=([x,y,r,t]:Box)=>Math.max(0,r-x)*Math.max(0,t-y);
function sameGridIntersection(a:Run[],b:Run[]) {
  const rows=new Map<number,Run[]>();
  for (const run of b) {
    const list=rows.get(run[0])??[];
    list.push(run);
    rows.set(run[0],list);
  }
  return sum(a.map(([y,left,right])=>sum((rows.get(y)??[]).map(([,start,end])=>
    Math.max(0,Math.min(right,end)-Math.max(left,start)+1)))));
}
function intersectBoxes(aBoxes:Box[],bBoxes:Box[]) {
  const before=[...aBoxes].sort((a,b)=>a[1]-b[1]),after=[...bBoxes].sort((a,b)=>a[1]-b[1]);
  let start=0,total=0;
  for (const box of before) {
    while (start<after.length && after[start]![3]<=box[1]) start++;
    for (let j=start;j<after.length && after[j]![1]<box[3];j++) {
      const other=after[j]!;
      total+=area([Math.max(box[0],other[0]),Math.max(box[1],other[1]),
        Math.min(box[2],other[2]),Math.min(box[3],other[3])]);
    }
  }
  return total;
}
export function maskOverlap(a:GridMask,b:GridMask) {
  const width=(a.grid.bounds[2]-a.grid.bounds[0])/a.grid.width;
  const height=(a.grid.bounds[3]-a.grid.bounds[1])/a.grid.height;
  const aBoxes=boxes(a),bBoxes=boxes(b);
  const squareMeters=sameGrid(a.grid,b.grid) ? sameGridIntersection(a.runs,b.runs)*width*height :
    intersectBoxes(aBoxes,bBoxes);
  const leftArea=sum(aBoxes.map(area)),rightArea=sum(bBoxes.map(area));
  return {left:leftArea ? Math.min(1,squareMeters/leftArea):0,
    right:rightArea ? Math.min(1,squareMeters/rightArea):0,
    intersectionOverUnion:leftArea+rightArea>squareMeters ? squareMeters/(leftArea+rightArea-squareMeters):0};
}

type EpisodeStatus="matched"|"ambiguous"|"not_flagged"|"unobservable"|"incompatible"|"limited";
function locate(previous:RegionFrame, current:RegionFrame, region:Region) {
  const base={jobId:previous.id,day:previous.day};
  const earliest=previous.result;
  if (!earliest) return {...base,state:"unobservable" as const,quality:previous.quality};
  if (previous.cohort!==current.cohort || !compatible(current.result!.grid,earliest.grid))
    return {...base,state:"incompatible" as const,quality:"provider_or_resolution"};
  const mask={grid:current.result!.grid,runs:region.cellRuns};
  const matches=earliest.regions.map(other=>({other,overlap:maskOverlap(mask,{grid:earliest.grid,runs:other.cellRuns})}));
  const candidates=matches.filter(({overlap})=>overlap.left>=.20 && overlap.right>=.20);
  const [best]=candidates;
  if (candidates.length>1 || best && current.result!.regions.some(other=>other.id!==region.id &&
      maskOverlap({grid:current.result!.grid,runs:other.cellRuns},{grid:earliest.grid,runs:best.other.cellRuns}).right>=.20))
    return {...base,state:"ambiguous" as const,quality:"split_or_merge"};
  if (best && best.overlap.intersectionOverUnion>=.35 && best.overlap.left>=.5 && best.overlap.right>=.5)
    return {...base,state:"matched" as const,regionId:best.other.id,meanChange:best.other.meanChange,
      overlap:Number(best.overlap.intersectionOverUnion.toFixed(3))};
  if (earliest.totalRegions>earliest.regions.length) return {...base,state:"limited" as const,quality:"stored_regions_truncated"};
  if (!earliest.comparableRuns?.length || maskOverlap(mask,{grid:earliest.grid,runs:earliest.comparableRuns}).left<.8)
    return {...base,state:"unobservable" as const,quality:"coverage_not_proven"};
  return best ? {...base,state:"ambiguous" as const,quality:"weak_overlap"} :
    {...base,state:"not_flagged" as const,quality:"comparable_area"};
}
const reasons={
  conflict:"Aynı bölgedeki saha ölçümleri birbiriyle çelişiyor.",
  recurring:"Uydu geçmişinde aynı bölgede tekrar eden gerileme var.",
  supported:"Eşli saha ölçümü, bu bölgedeki farkı destekliyor.",
  new:"Bu bölge için geçmişte yeterli sayıda eşleşme yok.",
} as const;
export function buildRegionMemory(current:RegionFrame,history:RegionFrame[],includeLineage=false) {
  const regions=current.result?.regions??[];
  const prior=[...history].sort((a,b)=>b.day.localeCompare(a.day)||a.id.localeCompare(b.id));
  const unique=new Map<string,RegionFrame>();
  for (const frame of prior) {
    const gap=dayNumber(current.day)-dayNumber(frame.day);
    if (gap>=3 && gap<=90 && !unique.has(frame.day)) unique.set(frame.day,frame);
  }
  const frames=[...unique.values()].slice(0,20);
  const provenance=new Map(frames.map(frame=>[frame.id,frame.acquisitions]));
  const entries=regions.map(region=>{
    const episodes=frames.map(frame=>locate(frame,current,region));
    const count=(state:EpisodeStatus)=>episodes.filter(item=>item.state===state).length;
    const repeats=count("matched");
    const field=current.attribution?.result.regions.find(row=>row.id===region.id);
    const conflicting=field?.hypotheses.some(item=>item.state==="conflicting")===true || !!field?.depthPattern;
    const supported=field?.hypotheses.some(item=>
      (item.code==="local_water_disparity" || item.code==="canopy_difference") && item.state==="supported")===true;
    const reason=conflicting ? "conflict" : supported ? "supported" : repeats>=2 ? "recurring" : "new";
    const trajectory=classifyRegionTrajectory(current,episodes.map(item=>({...item,acquisitions:provenance.get(item.jobId)})),
      {fieldConflict:conflicting,pairedSupports:supported,hasComparison:!!region.comparison,change:region.meanChange,share:region.commonShare});
    const spectral=current.result?.spectral?.state==="ready"?
      current.result.spectral.regions.find(row=>row.id===region.id):null;
    const priority=trajectory.score*10+Math.min(5,trajectory.recentMatches)+(region.comparison?1:0)+
      (spectral?.state==="local_joint_decline"?2:0);
    return {id:region.id,target:region.point,comparison:region.comparison?.point??null,
      reason,reasonText:reasons[reason],priority,meanChange:region.meanChange,episodes,trajectory,
      spectralContext:spectral?.state??null,
      fieldAssessment:field ? {id:current.attribution!.id,action:field.action,measurementIds:[...new Set(field.groups.flatMap(group=>group.sources))]}:null,
      counts:{matched:repeats,notFlagged:count("not_flagged"),ambiguous:count("ambiguous"),
        unverified:count("unobservable")+count("incompatible")+count("limited")}};
  }).sort((a,b)=>b.priority-a.priority || a.meanChange-b.meanChange || a.id.localeCompare(b.id));
  const previous=frames.find(frame=>frame.result && frame.cohort===current.cohort &&
    current.result && compatible(frame.result.grid,current.result.grid));
  const earlier=previous?.result;
  const latest=current.result;
  const former=earlier && latest ? earlier.regions.flatMap(region=>{
    const old={grid:earlier.grid,runs:region.cellRuns};
    if (latest.regions.some(item=>maskOverlap(old,{grid:latest.grid,runs:item.cellRuns}).left>=.2)) return [];
    const observable=latest.comparableRuns && maskOverlap(old,{grid:latest.grid,runs:latest.comparableRuns}).left>=.8;
    const positive=observable && latest.increasingRuns &&
      maskOverlap(old,{grid:latest.grid,runs:latest.increasingRuns}).left>=.5;
    return [{id:region.id,target:region.point,previousDay:previous!.day,previousJobId:previous!.id,
      state:!observable ? "unobservable" : latest.totalRegions>latest.regions.length ? "limited" :
        positive ? "signal_improved" : "not_flagged"}];
  }) : [];
  return {method:regionMemoryMethod,jobId:current.id,date:current.day,checkedDates:frames.length,regions:entries,former,
    recommendedRegionId:entries[0]?.id??null,...(includeLineage&&{lineage:traceRegionLineage(current,frames,maskOverlap)})};
}
