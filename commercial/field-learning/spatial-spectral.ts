import { containsPoint,pixelBounds,project,unproject } from "../../shared/spatial.js";
import type { ParcelGeometry } from "../../shared/spatial.js";
import type { Raster } from "./spatial-engine";

export const spectralContextMethod="paired-ndvi-ndmi-common-footprint-v1";
type Position=[number,number];
type Run=[number,number,number];
type Region={
  id:string;
  point:Position;
  comparison:{point:Position}|null;
  cellRuns:Run[];
  pixels:number;
};
type Cell={index:number;vi:number;mi:number;referenceMi:number;decline:boolean;cooccurs:boolean};
type ContextInput={
  geometry:ParcelGeometry;
  primary:[Raster,Raster,Raster];
  moisture:[Raster,Raster,Raster];
  regions:Region[];
  parcelSupport:number;
};
const missing=(reason:string)=>({method:spectralContextMethod,state:"unavailable" as const,reason});
const round=(value:number)=>Number(value.toFixed(4));
const finite=(value:unknown):value is number=>typeof value==="number"&&Number.isFinite(value)&&value>=-1&&value<=1;

function sameGrid(a:Raster,b:Raster) {
  return a.crs==="EPSG:3857" && b.crs===a.crs && a.geometryHash===b.geometryHash &&
    a.width===b.width && a.height===b.height && a.bounds.every((value,index)=>Math.abs(value-b.bounds[index]!)<=.01) &&
    a.resolution.every((value,index)=>Math.abs(value-b.resolution[index]!)<=.01) &&
    b.values?.length===a.width*a.height;
}
const median=(value:number[])=>{
  const sorted=value.slice().sort((a,b)=>a-b),n=sorted.length;
  return n?((sorted[Math.floor((n-1)/2)]!+sorted[Math.floor(n/2)]!)/2):null;
};
function center(grid:Raster,i:number) {
  const [l,b,r,t]=pixelBounds(grid,i);
  return unproject([(l+r)/2,(b+t)/2]) as Position;
}
function sampleCells(input:ContextInput) {
  const [a,b,c]=input.primary;
  const [x,y,z]=input.moisture;
  const cells=new Map<number,Cell>();
  for(let index=0;index<c.values.length;index++) {
    const v=[a.values[index],b.values[index],c.values[index]];
    const m=[x.values[index],y.values[index],z.values[index]];
    if(!v.every(finite)||!m.every(finite)||!containsPoint(input.geometry,center(c,index)))continue;
    const [v0,v1,v2]=v as [number,number,number], [m0,m1,m2]=m as [number,number,number];
    const decline=v2-v0<=-.06&&v2-v1<=-.06;
    const cooccurs=decline&&m2-m0<=-.05&&m2-m1<=-.05;
    cells.set(index,{
      index,vi:v2-(v0+v1)/2,mi:m2-(m0+m1)/2,referenceMi:(m0+m1)/2,decline,cooccurs,
    });
  }
  return cells;
}
function cellIndices(runs:Run[],grid:Raster) {
  const result=new Set<number>();
  for(const[at,first,last] of runs) {
    if(![at,first,last].every(Number.isInteger)||at<0||at>=grid.height||first<0||last>=grid.width||first>last)continue;
    for(let col=first;col<=last;col++)result.add(at*grid.width+col);
  }
  return result;
}
function nearby(point:Position,grid:Raster,cells:Map<number,Cell>,excluded:Set<number>) {
  const [x,y]=project(point);
  const [left,bottom,right,top]=grid.bounds;
  const row=Math.floor((top-y)/(top-bottom)*grid.height),col=Math.floor((x-left)/(right-left)*grid.width);
  if(row<0||row>=grid.height||col<0||col>=grid.width)return [];
  const values:Cell[]=[];
  for(let by=Math.max(0,row-1);by<=Math.min(grid.height-1,row+1);by++) {
    for(let across=Math.max(0,col-1);across<=Math.min(grid.width-1,col+1);across++){
      const index=by*grid.width+across;
      const cell=cells.get(index);
      if(cell&&!excluded.has(index)&&!cell.decline)values.push(cell);
    }
  }
  return values;
}
function distribution(cells:Cell[]) {
  const ranges=[{id:"below",lower:-2,upper:-.15},{id:"decline",lower:-.15,upper:-.05},
    {id:"stable",lower:-.05,upper:.05},{id:"increase",lower:.05,upper:2.01}];
  return ranges.map(band=>({...band,count:cells.filter(cell=>cell.mi>=band.lower&&cell.mi<band.upper).length}));
}
function encodeIndices(indices:number[],width:number) {
  const runs:Run[]=[];
  for(const cell of indices.sort((a,b)=>a-b)){
    const at=Math.floor(cell/width),col=cell%width,last=runs.at(-1);
    if(last&&last[0]===at&&last[2]+1===col)last[2]=col;
    else runs.push([at,col,col]);
  }
  return runs;
}
function contextForRegion(region:Region, cells:Map<number,Cell>,grid:Raster,blocked:Set<number>,parcelMi:number) {
  const domain=cellIndices(region.cellRuns,grid);
  const samples=[...domain].flatMap(index=>cells.has(index)?[cells.get(index)!]:[]);
  const fraction=domain.size?samples.length/domain.size:0;
  const coverage=round(fraction);
  const raw=median(samples.map(row=>row.mi));
  const baseline=median(samples.map(row=>row.referenceMi));
  const reference=region.comparison&&baseline!==null ? nearby(region.comparison.point,grid,cells,blocked)
    .filter(row=>Math.abs(row.referenceMi-baseline)<=.12):[];
  const against=median(reference.map(row=>row.mi));
  const cooccurs=samples.filter(row=>row.cooccurs).length;
  const agreement=samples.length?round(cooccurs/samples.length):null;
  const delta=raw!==null&&against!==null?round(raw-against):null;
  const ready=coverage>=.67&&samples.length>=4&&raw!==null;
  const state=!ready?"insufficient" :
    reference.length>=3&&delta!==null&&delta<=-.06&&raw<=-.06&&(agreement??0)>=.55?"local_joint_decline":
    raw<=-.06&&parcelMi<=-.05&&Math.abs(raw-parcelMi)<.035?"parcel_wide":
    raw>=-.025&&agreement!==null&&agreement<=.2?"cover_only":"mixed";
  return {id:region.id,state,coverage,zoneCells:domain.size,validCells:samples.length,controlCells:reference.length,
    ndmiMedian:raw===null?null:round(raw),parcelRelative:raw===null?null:round(raw-parcelMi),
    controlDifference:delta,cooccurrence:agreement,
    cooccurringRuns:encodeIndices(samples.filter(row=>row.cooccurs).map(row=>row.index),grid.width),
    distribution:distribution(samples)};
}

export function compareSpectralContext(input:ContextInput) {
  const {primary,moisture,regions,parcelSupport}=input;
  const latest=primary[2];
  if(primary.some((frame,index)=>!sameGrid(latest,frame)||!sameGrid(latest,moisture[index]!)||
      moisture[index]!.provider!==frame.provider||moisture[index]!.method!==frame.method||
      frame.metric!=="NDVI"||moisture[index]!.metric!=="NDMI"))
    return missing("different_grid_or_provider");
  const cells=sampleCells(input);
  const support=parcelSupport?cells.size/parcelSupport:0;
  const parcelMi=median([...cells.values()].map(cell=>cell.mi));
  if(support<.6||cells.size<24||parcelMi===null)return missing("insufficient_joint_mask");
  const blocked=new Set(regions.flatMap(row=>[...cellIndices(row.cellRuns,latest)]));
  const outputs=regions.map(region=>contextForRegion(region,cells,latest,blocked,parcelMi));
  const joint=[...cells.values()].filter(row=>row.cooccurs);
  return {
    method:spectralContextMethod,state:"ready" as const,units:"index_delta",
    source:{provider:latest.provider,algorithm:latest.method,grid:latest.crs,resolution:latest.resolution},
    validCells:cells.size,coverage:round(support),parcelNdmiChange:round(parcelMi),
    parcelNdviChange:round(median([...cells.values()].map(row=>row.vi))!),
    jointShare:round(joint.length/cells.size),regions:outputs,
    distribution:distribution([...cells.values()]),
  };
}
export type SpectralContext=ReturnType<typeof compareSpectralContext>;
