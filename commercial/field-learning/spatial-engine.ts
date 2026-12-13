import { compareRasters, containsPoint, pixelBounds, unproject } from "../../shared/spatial.js";
import type { ParcelGeometry as Geometry } from "../../shared/spatial.js";
import { compareSpectralContext } from "./spatial-spectral";
import type { SpectralContext } from "./spatial-spectral";

export const spatialMethod = "persistent-pixel-decline-v1";
type Position = [number,number];
export type Raster = {
  metric: string; unit: string; crs: string; provider: string; method: string; geometryHash: string;
  width: number; height: number; bounds: [number,number,number,number]; resolution: [number,number];
  values: (number|null)[];
};
type Region = {
  id: string; pixels: number; commonShare: number; meanChange: number; worstChange: number; point: Position;
  comparison: { point: Position; change: number } | null;
  cellRuns: [number,number,number][];
};
const round = (n: number)=>Number(n.toFixed(5));
function median(values: number[]) {
  const ordered=[...values].sort((a,b)=>a-b);
  return (ordered[Math.floor((ordered.length-1)/2)]!+ordered[Math.floor(ordered.length/2)]!)/2;
}
function validGrid(value: Raster) {
  return value?.metric==="NDVI" && value.crs==="EPSG:3857" &&
    Number.isInteger(value.width) && Number.isInteger(value.height) &&
    value.width>0 && value.height>0 && value.width<=96 && value.height<=96 &&
    value.values?.length===value.width*value.height && value.bounds?.length===4 && value.bounds.every(Number.isFinite) &&
    value.bounds[0]<value.bounds[2] && value.bounds[1]<value.bounds[3] && value.resolution?.length===2 &&
    value.resolution.every(cell=>Number.isFinite(cell)&&cell>0);
}
function cellCenter(grid: Raster,index: number): Position {
  const [west,south,east,north]=pixelBounds(grid,index);
  return unproject([(west+east)/2,(south+north)/2]) as Position;
}
function encodeRows(group: number[], width: number): Region["cellRuns"] {
  const rows: Region["cellRuns"]=[];
  for (const i of [...group].sort((a,b)=>a-b)) {
    const row=Math.floor(i/width), col=i%width, tail=rows.at(-1);
    if (tail && tail[0]===row && tail[2]+1===col) tail[2]=col;
    else rows.push([row,col,col]);
  }
  return rows;
}
function connected(grid: Raster, changes: Map<number,number>) {
  const unseen=new Set(changes.keys());
  const groups: number[][]=[];
  for (const start of changes.keys()) {
    if (!unseen.delete(start)) continue;
    const group=[start];
    for (let head=0;head<group.length;head++) {
      const i=group[head]!, col=i%grid.width;
      const neighbors=[i-grid.width,i+grid.width];
      if (col>0) neighbors.push(i-1);
      if (col<grid.width-1) neighbors.push(i+1);
      for (const neighbor of neighbors) if (unseen.delete(neighbor)) group.push(neighbor);
    }
    if (group.length>=3) groups.push(group);
  }
  return groups;
}
export function screenSpatialDecline(geometry: Geometry, frames: [Raster,Raster,Raster],
  secondary?:[Raster,Raster,Raster]) {
  const [older,earlier,latest]=frames;
  const invalid={state:"incompatible_grid" as const,method:spatialMethod};
  if (frames.some(frame=>!validGrid(frame)) || frames.some(frame=>frame.resolution.some((n,i)=>n!==latest.resolution[i]))) return invalid;
  const before=compareRasters(latest,older), previous=compareRasters(latest,earlier);
  if (!before || !previous) return invalid;

  const comparable: {index: number; change: number; baseline: number; retained: boolean; increasing:boolean}[]=[];
  let parcelPixels=0;
  for (let i=0;i<latest.values.length;i++) {
    if (!containsPoint(geometry,cellCenter(latest,i))) continue;
    parcelPixels++;
    const a=before.values[i], b=previous.values[i];
    if (![older.values[i],earlier.values[i],latest.values[i]].every(n=>typeof n==="number" && Number.isFinite(n) && n>=-1 && n<=1) ||
      typeof a!=="number" || typeof b!=="number") continue;
    comparable.push({index:i,change:(a+b)/2,baseline:(older.values[i]!+earlier.values[i]!)/2,retained:a<=-.06 && b<=-.06,increasing:a>=.075 && b>=.075});
  }
  const commonPixels=comparable.length;
  const commonCoverage=parcelPixels ? commonPixels/parcelPixels : 0;
  const support={commonPixels,parcelPixels,commonCoverage:round(commonCoverage)};
  if (commonPixels<24 || commonCoverage<.65) return {state:"insufficient_coverage" as const,method:spatialMethod,...support};
  const center=median(comparable.map(row=>row.change));
  const mad=median(comparable.map(row=>Math.abs(row.change-center)));
  // Absolute decline relative to both controls and separation from the parcel-wide change.
  const limit=Math.min(-.075,center-Math.max(.035,2.5*mad));
  const focal=new Map(comparable.filter(row=>row.retained && row.change<=limit).map(row=>[row.index,row.change]));
  const regions=connected(latest,focal).map(group=>{
    const samples=group.map(i=>focal.get(i)!);
    const minimum=Math.min(...samples);
    const weakest=group[samples.indexOf(minimum)]!;
    return {id:"region-"+Math.min(...group),pixels:group.length,commonShare:round(group.length/commonPixels),
      meanChange:round(samples.reduce((s,v)=>s+v,0)/group.length),worstChange:round(minimum),
      targetIndex:weakest,point:cellCenter(latest,weakest),cellRuns:encodeRows(group,latest.width)};
  }).sort((a,b)=>a.meanChange-b.meanChange || b.pixels-a.pixels || a.id.localeCompare(b.id));
  const nearby = regions.slice(0,8).map(({targetIndex,...region}): Region=>{
    const target=comparable.find(row=>row.index===targetIndex)!;
    const row=Math.floor(targetIndex/latest.width), col=targetIndex%latest.width;
    let best: typeof target|undefined, bestDistance=Infinity;
    for (const option of comparable) {
      const distance=(Math.floor(option.index/latest.width)-row)**2+(option.index%latest.width-col)**2;
      if (option.retained || focal.has(option.index) || Math.abs(option.baseline-target.baseline)>.10 ||
        distance<4 || distance>225 || distance>=bestDistance) continue;
      best=option; bestDistance=distance;
    }
    return {...region,comparison:best ? {point:cellCenter(latest,best.index),change:round(best.change)} : null};
  });
  const spectral:SpectralContext|undefined=secondary ?
    compareSpectralContext({geometry,primary:frames,moisture:secondary,regions:nearby,parcelSupport:parcelPixels}) : undefined;
  return {state:"ready" as const,method:spatialMethod,...support,...(spectral&&{spectral}),grid:{bounds:latest.bounds,width:latest.width,height:latest.height,
    resolution:latest.resolution}, center:round(center),limit:round(limit),
    broadDeclineShare:round(comparable.filter(row=>row.retained).length/commonPixels),
    comparableRuns:encodeRows(comparable.map(row=>row.index),latest.width),
    increasingRuns:encodeRows(comparable.filter(row=>row.increasing).map(row=>row.index),latest.width),
    totalRegions:regions.length,regions:nearby};
}
