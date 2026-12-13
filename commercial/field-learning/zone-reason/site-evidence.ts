import { distance } from "@turf/turf";
import type { Point } from "../zone-twin/contracts";
import type { ZoneSamplePair } from "../zone-twin/sampling-sites";
import type { Satellite } from "./contracts";

type Shot=Satellite["shots"][number];
type SiteOverview={
  kind:"raster_pair"|"raster_target"|"interior_only";target:Point|null;control:Point|null;
  scene:string|null;date:string|null;region:string|null;supportPixels:number|null;
  resolutionM:number|null;separationM:number|null;
};

export function describeSite(shot:Shot|undefined,fallback:Point|null):SiteOverview {
  const pair=shot?.observation?.samplePair;
  if(!pair)return {kind:"interior_only",target:fallback,control:null,scene:null,date:null,region:null,
    supportPixels:null,resolutionM:null,separationM:null};
  return {kind:pair.control?"raster_pair":"raster_target",target:pair.target.point,control:pair.control?.point??null,
    scene:shot!.id,date:shot!.day??null,region:pair.region,supportPixels:pair.supportPixels,
    resolutionM:pair.horizontalResolutionM,separationM:pair.separationM};
}

export function stableFootprint(first:ZoneSamplePair|null|undefined,other:ZoneSamplePair|null|undefined) {
  if(!first||!other)return false;
  const threshold=2*Math.max(first.horizontalResolutionM,other.horizontalResolutionM);
  return distance(first.target.point,other.target.point,{units:"meters"})<=threshold;
}

export function pointCorrespondence(site:SiteOverview,point:Point|null,role:"target"|"control") {
  const chosen=site[role];
  if(!chosen||!point||site.resolutionM===null)return null;
  return distance(chosen,point,{units:"meters"});
}

export function rootEvidenceScope(site:SiteOverview,position:Point|null,count:number) {
  const distanceM=pointCorrespondence(site,position,"target");
  if(site.kind==="interior_only")return {basis:count===1?"point":"sampled_zone",distanceM};
  if(count>1)return {basis:"sampled_zone",distanceM:null};
  if(distanceM!==null&&distanceM<=2*site.resolutionM!)return {basis:"near_raster_target",distanceM};
  return {basis:"different_location",distanceM};
}
