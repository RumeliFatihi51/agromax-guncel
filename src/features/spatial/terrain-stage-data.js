import { metricFrame } from "../../../shared/spatial";
import { basemaps, mapboxEnabled } from "../fields/basemaps";
import { loadTerrain } from "./terrain";
import { mosaic } from "./terrain-imagery";

const cache = new Map();
export const surroundingsExtent = 3.25;

export function terrainFrame(geometry, surface, points) {
  if (geometry) return metricFrame(geometry);
  const cells = surface?.cells.filter(Boolean) ?? [];
  const coordinates = cells.length ? cells.map(cell => [cell.lon, cell.lat]) : points;
  return metricFrame({type:"Polygon",coordinates:[coordinates]});
}

export function loadStageBackdrop(frame, radius) {
  const key = [frame.center.join(","), radius].join("/");
  let entry = cache.get(key);
  if (!entry) {
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(11000)]);
    const edge=radius*surroundingsExtent;
    const bounds = [-edge,-edge,edge,edge];
    const imagery = async () => {
      if (mapboxEnabled) {
        try { return await mosaic(frame,bounds,basemaps.satellite,18,signal); }
        catch { signal.throwIfAborted(); }
      }
      return mosaic(frame,bounds,basemaps.archive,14,signal);
    };
    const wide = {...frame,width:edge*2,depth:edge*2,span:edge};
    entry = { users:0, abort, complete:false };
    entry.promise = Promise.allSettled([loadTerrain(wide,signal),imagery()]).then(([terrain,aerial]) => {
      entry.complete = true;
      if (cache.get(key) === entry && (terrain.status !== "fulfilled" || aerial.status !== "fulfilled")) cache.delete(key);
      return { terrain:terrain.value, aerial:aerial.value };
    });
    cache.set(key,entry);
    if (cache.size > 6) {
      const removable = [...cache].find(([id,item]) => id !== key && item.complete && !item.users);
      if (removable) cache.delete(removable[0]);
    }
  }
  entry.users++;
  return {
    promise:entry.promise,
    release() {
      if (--entry.users === 0 && !entry.complete) {
        if (cache.get(key) === entry) cache.delete(key);
        entry.abort.abort();
      }
    },
  };
}

export function surfaceIndex(surface,x,z) {
  const col=Math.floor(x/surface.dx+surface.cols/2);
  const row=Math.floor(z/surface.dy+surface.rows/2);
  if(col<0||row<0||col>=surface.cols||row>=surface.rows)return -1;
  const index=row*surface.cols+col;
  return surface.cells[index]?index:-1;
}

export function smoothCell(surface,x,z,read) {
  const col=x/surface.dx+(surface.cols-1)/2;
  const row=z/surface.dy+(surface.rows-1)/2;
  const left=Math.floor(col),top=Math.floor(row);
  let total=0,weight=0;
  for(let i=0;i<=1;i++)for(let j=0;j<=1;j++){
    const c=left+i,r=top+j;
    if(c<0||r<0||c>=surface.cols||r>=surface.rows)continue;
    const index=r*surface.cols+c;
    if(!surface.cells[index])continue;
    const value=read(index);
    if(!Number.isFinite(value))continue;
    const contribution=(1-Math.abs(col-c))*(1-Math.abs(row-r));
    total+=value*contribution;
    weight+=contribution;
  }
  return weight>0?total/weight:null;
}

export function localRings(geometry, frame, surface) {
  if(geometry) return (geometry.type==="Polygon"?[geometry.coordinates]:geometry.coordinates)
    .map(parts=>parts.map(ring=>ring.map(frame.local)));
  return surface?.cells.flatMap(c=>c?.footprint??[])??[];
}
