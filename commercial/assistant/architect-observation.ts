import { containsPoint,pixelIndex,type ParcelGeometry } from "../../shared/spatial.js";
import { demoRaster,isDemoAnalysis } from "../../shared/demo-raster.js";
import { availableMetrics } from "../../shared/metrics.js";
import { openSentinelMetrics,openSentinelProvider } from "../../shared/open-sentinel.js";
import { readOpenSentinelLayers } from "../../server/open-sentinel.js";
import { fetchSpatialRaster } from "../../server/satellite.js";

type RasterMeta={values:(number|null)[];resolution:number[];bounds:[number,number,number,number];width:number;height:number;unit:string;method:string};
type Request={day:string;metric:string;point:string};
type Observation={from:string;to:string;stats?:Record<string,{mean?:number}>};
type Scene={id:string;demoStep?:number;demoProfile?:string;properties:{datetime?:string}};
export async function sampleArchitectPoint(geometry:ParcelGeometry,raw:string,input:Request) {
  const coordinate=input.point.split(",").map(Number) as [number,number];
  if(!coordinate.every(Number.isFinite)||!containsPoint(geometry,coordinate)) return null;
  const analysis=JSON.parse(raw) as {source?:string;provider?:string;method?:string;demo?:boolean;resolution?:number;
    scenes?:Scene[];observations?:Observation[]};
  if((analysis.provider===openSentinelProvider?openSentinelMetrics:availableMetrics(analysis.provider)).every(metric=>metric.id!==input.metric))return null;
  const scene=analysis.scenes?.filter(item=>item.properties.datetime?.slice(0,10)===input.day)
    .sort((a,b)=>b.properties.datetime!.localeCompare(a.properties.datetime!))[0];
  if(!scene)return null;
  const instant=Date.parse(scene.properties.datetime!);
  const period=analysis.observations?.find(item=>instant>=Date.parse(item.from)&&instant<Date.parse(item.to));
  if(!period||!Number.isFinite(period.stats?.[input.metric]?.mean))return null;
  const signal=AbortSignal.timeout(9_000);
  const raster=(isDemoAnalysis(analysis)?demoRaster(geometry,scene.demoStep,input.metric,scene.demoProfile):
    analysis.provider===openSentinelProvider?(await readOpenSentinelLayers(geometry,scene.id,[input.metric],signal,analysis.resolution))[input.metric]:
      await fetchSpatialRaster(geometry,input.metric,period,signal)) as RasterMeta|undefined;
  if(!raster)return null;
  const value=raster.values[pixelIndex(raster,coordinate)];
  return {value:Number.isFinite(value)?value:null,coordinate,source:analysis.source??analysis.provider,scene:scene.id,
    resolution:raster.resolution,unit:raster.unit,method:raster.method,synthetic:isDemoAnalysis(analysis)};
}
