import area from "@turf/area";
import clipping from "polygon-clipping";
import { metricFrame, pixelIndex, polygons, project, rasterGrid, unproject } from "./spatial.js";
import { measuredCells } from "./raster-footprints.js";
import { validateGeometry } from "./geometry.js";

export function architectRasterPair(current, prior) {
  if (!current || !prior || current.date <= prior.date ||
      current.crs !== prior.crs || current.metric !== prior.metric || current.unit !== prior.unit ||
      current.provider !== prior.provider || current.method !== prior.method || current.geometryHash !== prior.geometryHash ||
      current.width !== prior.width || current.height !== prior.height ||
      current.bounds.length !== 4 || !current.bounds.every((n,i)=>n===prior.bounds[i]) ||
      current.resolution.length !== 2 || !current.resolution.every((n,i)=>n===prior.resolution[i])) return null;
  return { ...current, priorDate:prior.date, priorScene:prior.sceneId ?? prior.analysisId ?? null, screen:null,
    values:current.values.map((value,i)=>Number.isFinite(value)&&Number.isFinite(prior.values[i])?value-prior.values[i]:null) };
}

export function architectArea(vertices, parcel) {
  if (vertices.length < 3 || vertices.length > 32) return null;
  try {
    const {geometry:shape}=validateGeometry({type:"Polygon",coordinates:[[...vertices,vertices[0]]]});
    const projected=geometry=>polygons(geometry).map(poly=>poly.map(ring=>ring.map(project)));
    const clipped=clipping.intersection(projected(shape),projected(parcel));
    return clipped.length ? {type:"MultiPolygon",coordinates:clipped.map(poly=>poly.map(ring=>ring.map(unproject)))} : null;
  } catch { return null; }
}

export function architectStats(raster,geometry,scale) {
  if (!raster || !geometry || !scale) return null;
  const total=area(geometry);
  if (!(total>0)) return null;
  const buckets=Array.from({length:8},()=>0), samples=[];
  const cells=measuredCells(raster,geometry);
  let covered=0,weighted=0,sine=0,cosine=0,min=Infinity,max=-Infinity;
  for (let i=0;i<cells.length;i++) {
    const cell=cells[i];
    if (!cell) continue;
    const value=raster.values[i], m2=cell.squareMeters;
    const t=scale.max>scale.min?(value-scale.min)/(scale.max-scale.min):.5;
    buckets[Math.max(0,Math.min(7,Math.floor(t*8)))]+=m2;
    covered+=m2;
    weighted+=m2*value;
    if (raster.metric==="ASPECT") {
      sine+=m2*Math.sin(value*Math.PI/180);
      cosine+=m2*Math.cos(value*Math.PI/180);
    }
    min=Math.min(min,value);max=Math.max(max,value);
    samples.push({index:i,value,areaM2:m2});
  }
  const center=raster.metric==="ASPECT" ?
    Math.hypot(sine,cosine)/covered>.05 ? (Math.atan2(sine,cosine)*180/Math.PI+360)%360 : null : weighted/covered;
  return {total,covered,coverage:Math.min(1,covered/total),mean:covered?center:null,
    min:covered?min:null,max:covered?max:null,buckets,samples};
}

export function architectPoint(raster,prior,coordinate,matched,index) {
  if (!raster) return null;
  const cell=Number.isInteger(index)?index:pixelIndex(raster,coordinate);
  const value=raster.values[cell];
  const before=matched ? prior?.values[cell] : null;
  const valid=Number.isFinite(value);
  return {index:cell,value:valid?value:null,before:Number.isFinite(before)?before:null,
    difference:Number.isFinite(before)&&valid?value-before:null};
}

export function reliefHeight(value,scale,span,strength=1,difference=false) {
  const denominator=difference?Math.max(Math.abs(scale.min),Math.abs(scale.max)):scale.max-scale.min;
  const fraction=denominator>0?(difference?Math.abs(value)/denominator:(value-scale.min)/denominator):.5;
  return Math.max(3,Math.min(70,span*.17))*strength*Math.max(.02,Math.min(1,fraction));
}

export function terrainMetrics(terrain,east,south) {
  if (!terrain?.sample || !(terrain.resolution>0)) return null;
  const step=terrain.resolution;
  const values=[terrain.sample(east-step,south),terrain.sample(east+step,south),
    terrain.sample(east,south-step),terrain.sample(east,south+step)];
  if (!values.every(Number.isFinite) || !Number.isFinite(terrain.sample(east,south))) return null;
  const dx=(values[1]-values[0])/(2*step);
  const dy=(values[3]-values[2])/(2*step);
  const slope=Math.atan(Math.hypot(dx,dy))*180/Math.PI;
  return {slope,aspect:slope>.1?(Math.atan2(-dx,dy)*180/Math.PI+360)%360:null};
}

export function terrainRaster(geometry,terrain,metric,evidence) {
  if (!terrain?.sample || !(terrain.resolution>0)) return null;
  const frame=metricFrame(geometry);
  const grid=rasterGrid(geometry,terrain.resolution,88);
  const [west,south,east,north]=grid.bounds;
  const values=Array.from({length:grid.width*grid.height},(_,i)=>{
    const coordinate=unproject([west+((i%grid.width)+.5)*(east-west)/grid.width,north-(Math.floor(i/grid.width)+.5)*(north-south)/grid.height]);
    const [x,y]=frame.local(coordinate);
    const n=metric==="ELEVATION"?terrain.sample(x,y):terrainMetrics(terrain,x,y)?.[metric==="SLOPE"?"slope":"aspect"];
    return Number.isFinite(n)?n:null;
  });
  return {...grid,values,metric,unit:metric==="ELEVATION"?"m":"°",...evidence};
}

export function terrainSection(frame,terrain,vertices) {
  if (!terrain?.sample || !Number.isFinite(terrain.resolution) || terrain.resolution<=0 || vertices.length!==2) return null;
  const [[ax,ay],[bx,by]]=vertices.map(coordinate=>frame.local(coordinate));
  const distance=Math.hypot(bx-ax,by-ay);
  if (distance<terrain.resolution) return null;
  const steps=Math.max(1,Math.min(150,Math.floor(distance/terrain.resolution)));
  return {distance,spacing:distance/steps,rows:Array.from({length:steps+1},(_,i)=>{
    const n=terrain.sample(ax+(bx-ax)*i/steps,ay+(by-ay)*i/steps);
    return {distance:distance*i/steps,elevation:Number.isFinite(n)?n:null};
  })};
}

export function regionFromCells(grid,runs,parcel) {
  if (!grid || !Number.isInteger(grid.width) || !Number.isInteger(grid.height) ||
      grid.width<1 || grid.height<1 || grid.width>96 || grid.height>96 ||
      !grid.bounds?.every(Number.isFinite) || !Array.isArray(runs) || runs.length>9216) return null;
  const [west,south,east,north]=grid.bounds;
  const dx=(east-west)/grid.width,dy=(north-south)/grid.height;
  if (!(dx>0&&dy>0)) return null;
  const strips=[];
  for(const [row,start,end] of runs) {
    if (![row,start,end].every(Number.isInteger) || row<0 || row>=grid.height || start<0 || end<start || end>=grid.width) return null;
    const x=west+start*dx, right=west+(end+1)*dx, top=north-row*dy,bottom=north-(row+1)*dy;
    strips.push([[x,top],[x,bottom],[right,bottom],[right,top],[x,top]]);
  }
  if(!strips.length) return null;
  const merged=clipping.union(...strips.map(ring=>[ring]));
  const shape=clipping.intersection(merged,polygons(parcel).map(poly=>poly.map(ring=>ring.map(project))));
  return shape.length?{type:"MultiPolygon",coordinates:shape.map(poly=>poly.map(ring=>ring.map(unproject)))}:null;
}
