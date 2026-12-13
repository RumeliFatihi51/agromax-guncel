import { booleanPointInPolygon, distance } from "@turf/turf";
import { pixelBounds, unproject } from "../../../shared/spatial.js";
import type { Point, ZoneGeometry } from "./contracts";
import type { SpatialResult } from "./geometry";

type Grid = SpatialResult["grid"];
type Runs = SpatialResult["comparableRuns"];
type SampleSite={point:Point;pixel:number;edgeMetres:number};
export type ZoneSamplePair={
  method:"zone-comparable-pixel-pair-v1";target:SampleSite;control:SampleSite|null;
  region:string;supportPixels:number;separationM:number|null;horizontalResolutionM:number;
};

function runCells(runs:Runs,grid:Grid,allowed:Set<number>) {
  const ids:number[]=[];
  for(const [row,left,right] of runs) {
    for(let col=left;col<=right;col++) {
      const id=row*grid.width+col;
      if(allowed.has(id))ids.push(id);
    }
  }
  return ids;
}
function cellPoint(grid:Grid,index:number) {
  const [west,south,east,north]=pixelBounds(grid,index);
  return unproject([(west+east)/2,(south+north)/2]) as Point;
}
function cellSite(grid:Grid,id:number,shape:ZoneGeometry):SampleSite|null {
  const point=cellPoint(grid,id);
  if(!booleanPointInPolygon(point,shape,{ignoreBoundary:true}))return null;
  const [west,south,east,north]=pixelBounds(grid,id);
  const corners=[[west,south],[west,north],[east,south],[east,north]];
  const inside=corners.every(value=>booleanPointInPolygon(unproject(value as Point) as Point,shape,{ignoreBoundary:true}));
  return {point,pixel:id,edgeMetres:inside?Math.min(east-west,north-south)/2:0};
}
const rasterDistance=(grid:Grid,a:number,b:number)=>Math.hypot(
  ((a%grid.width)-(b%grid.width))*grid.resolution[0],
  (Math.floor(a/grid.width)-Math.floor(b/grid.width))*grid.resolution[1],
);

function centralSite(grid:Grid,zone:ZoneGeometry,ids:number[]) {
  const xs=ids.reduce((sum,id)=>sum+id%grid.width,0)/ids.length;
  const ys=ids.reduce((sum,id)=>sum+Math.floor(id/grid.width),0)/ids.length;
  const centerGap=(id:number)=>Math.hypot(
    (id%grid.width-xs)*grid.resolution[0],(Math.floor(id/grid.width)-ys)*grid.resolution[1],
  );
  const ordered=[...ids].sort((a,b)=>centerGap(a)-centerGap(b)||a-b);
  const checked=ordered.slice(0,24).flatMap(id=>cellSite(grid,id,zone)??[]);
  return checked.find(site=>site.edgeMetres>0)??checked[0]??null;
}

function nearbyControl(grid:Grid,zone:ZoneGeometry,available:number[],excluded:Set<number>,target:SampleSite,maxDistance:number) {
  const diagonal=Math.hypot(...grid.resolution);
  // Resolve a separately observable, unflagged pixel within the same boundary and acquisition.
  const candidates=available.filter(id=>!excluded.has(id)&&
    rasterDistance(grid,target.pixel,id)>=Math.max(3,diagonal)&&rasterDistance(grid,target.pixel,id)<=maxDistance);
  const choose=(a:number,b:number)=>rasterDistance(grid,target.pixel,a)-rasterDistance(grid,target.pixel,b)||a-b;
  const sites=candidates.sort(choose).slice(0,32).flatMap(id=>cellSite(grid,id,zone)??[]);
  return sites.find(row=>row.edgeMetres>0)??sites[0]??null;
}

export function zoneSamplePair(shape:ZoneGeometry,result:SpatialResult,inside:Set<number>):ZoneSamplePair|null {
  const {grid,regions}=result;
  const available=runCells(result.comparableRuns,grid,inside);
  const common=new Set(available);
  const hits=regions.map(region=>({region:region.id,ids:runCells(region.cellRuns,grid,common)}));
  const ranked=hits.filter(row=>row.ids.length>=3).sort((a,b)=>b.ids.length-a.ids.length||a.region.localeCompare(b.region));
  const first=ranked[0];
  if(!first)return null;
  const target=centralSite(grid,shape,first.ids);
  if(!target)return null;
  const resolution=Math.max(...grid.resolution);
  const groundScale=Math.cos(target.point[1]*Math.PI/180);
  const used=new Set(hits.flatMap(row=>row.ids));
  // If the source only identified some regions, absence from its inventory cannot establish a reference.
  const control=result.totalRegions===regions.length?nearbyControl(grid,shape,available,used,target,8*resolution):null;
  const separationM=control?distance(target.point,control.point,{units:"meters"}):null;
  return {method:"zone-comparable-pixel-pair-v1",target,control,region:first.region,
    supportPixels:first.ids.length,horizontalResolutionM:resolution*groundScale,separationM};
}
