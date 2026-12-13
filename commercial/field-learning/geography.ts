import { createHash } from "node:crypto";
import { geometryBounds } from "../../shared/spatial.js";
import type { ParcelGeometry } from "../../shared/spatial.js";

export type Footprint=[number,number,number,number];
export type GeoSite={field:string; footprint:Footprint};
export type GeographicSupport={policy:string;training:GeoSite[];holdout:GeoSite[]};
export const geographicPolicy="wgs84-grid-quarter-degree-embargo-2km-v1";
export const minimumGapM=2000;
const conservativeRadiusM=6300000;
const radians=(degrees:number)=>degrees*Math.PI/180;

export function isFootprint(value:unknown):value is Footprint {
  return Array.isArray(value) && value.length===4 &&
    value.every(coordinate=>typeof coordinate==="number" && Number.isFinite(coordinate)) &&
    value[0]>=-180 && value[2]<=180 && value[1]>=-85 && value[3]<=85 &&
    value[0]<value[2] && value[1]<value[3] && value[2]-value[0]<=2 && value[3]-value[1]<=2;
}
export function footprintOf(geometry:unknown):Footprint|null {
  if (!geometry || typeof geometry!=="object" || !("type" in geometry) ||
    (geometry.type!=="Polygon" && geometry.type!=="MultiPolygon")) return null;
  try {
    const bounds=geometryBounds(geometry as ParcelGeometry);
    return isFootprint(bounds) ? bounds : null;
  } catch { return null; }
}
export function geographicBlock(a:Footprint) {
  return Math.floor(((a[0]+a[2])/2+180)*4)+"/"+Math.floor(((a[1]+a[3])/2+90)*4);
}
export const reservedBlock=(block:string)=>createHash("sha256").update(geographicPolicy+"/"+block).digest()[0]!<89;
const gap=(a0:number,a1:number,b0:number,b1:number)=>Math.max(0,a0-b1,b0-a1);
export function lowerBoundDistance(a:Footprint,b:Footprint) {
  const latitude=gap(a[1],a[3],b[1],b[3]);
  const longitude=Math.min(gap(a[0],a[2],b[0],b[2]),gap(a[0],a[2],b[0]-360,b[2]-360),gap(a[0],a[2],b[0]+360,b[2]+360));
  // Bound each term of the spherical distance using the closest axis and the smallest allowed cosines.
  const cosA=Math.cos(radians(Math.max(Math.abs(a[1]),Math.abs(a[3]))));
  const cosB=Math.cos(radians(Math.max(Math.abs(b[1]),Math.abs(b[3]))));
  const chord=Math.sin(radians(latitude)/2)**2+cosA*cosB*Math.sin(radians(longitude)/2)**2;
  return 2*conservativeRadiusM*Math.asin(Math.sqrt(Math.min(1,chord)));
}
export function uniqueSites(sites: GeoSite[]) {
  const keyed=new Map<string,GeoSite>();
  for (const {field,footprint} of sites) keyed.set(JSON.stringify([field,footprint]),{field,footprint});
  return [...keyed.values()];
}

export function isSeparated(footprint: Footprint, sites: GeoSite[]) {
  return sites.every(site=>lowerBoundDistance(footprint,site.footprint)>minimumGapM);
}

export function geographicGroups(input: GeoSite[]) {
  const sites=uniqueSites(input).sort((a,b)=>a.footprint[1]-b.footprint[1] || a.field.localeCompare(b.field));
  const roots=new Map(sites.map(site=>[site.field,site.field]));
  function root(field: string) {
    let current=field;
    while (roots.get(current)!==current) current=roots.get(current)!;
    roots.set(field,current);
    return current;
  }
  function join(a: string,b: string) {
    const x=root(a),y=root(b);
    if (x<y) roots.set(y,x);
    else if (y<x) roots.set(x,y);
  }
  const byBlock=new Map<string,string>();
  const maxLatitudeGap=minimumGapM/conservativeRadiusM * 180/Math.PI;
  for (let i=0;i<sites.length;i++) {
    const site=sites[i]!;
    const cell=geographicBlock(site.footprint);
    const representative=byBlock.get(cell);
    if (representative) join(representative,site.field);
    else byBlock.set(cell,site.field);
    for (let j=i+1;j<sites.length;j++) {
      const other=sites[j]!;
      if (other.footprint[1]-site.footprint[3]>maxLatitudeGap) break;
      if (root(site.field)!==root(other.field) && lowerBoundDistance(site.footprint,other.footprint)<=minimumGapM)
        join(site.field,other.field);
    }
  }
  return new Map([...roots.keys()].map(field=>[field,root(field)]));
}

export function supportsGeography(value:unknown):value is GeographicSupport {
  if (!value || typeof value!=="object") return false;
  const source=value as Partial<GeographicSupport>;
  const valid=(list:unknown):list is GeoSite[]=>Array.isArray(list) && list.length>0 &&
    list.every(row=>typeof row?.field==="string" && isFootprint(row.footprint));
  return source.policy===geographicPolicy && valid(source.training) && valid(source.holdout);
}
export function independentSite(field:string,footprint:Footprint|null|undefined,support:GeographicSupport,fresh:boolean) {
  if (!isFootprint(footprint) || !reservedBlock(geographicBlock(footprint))) return false;
  const avoid=fresh ? [...support.training,...support.holdout] : support.training;
  return !avoid.some(site=>site.field===field) && isSeparated(footprint,avoid);
}
