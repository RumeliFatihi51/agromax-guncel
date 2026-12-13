import { area, booleanPointInPolygon, difference, featureCollection, intersect, polygon, union } from "@turf/turf";
import type { Feature, MultiPolygon, Polygon } from "geojson";
import { validateGeometry } from "../../../shared/geometry.js";
import { containsPoint, pixelBounds, unproject } from "../../../shared/spatial.js";
import { DomainError } from "../../core/errors";
import { fingerprint } from "../../terra-brain/kernel";
import type { screenSpatialDecline } from "../spatial-engine";
import { zoneGeometry } from "./contracts";
import { zoneSamplePair } from "./sampling-sites";
import type { BoundaryVersion, Point, ZoneGeometry } from "./contracts";

export type SpatialResult = Extract<ReturnType<typeof screenSpatialDecline>, {state:"ready"}>;
type Grid = SpatialResult["grid"];
type Runs = SpatialResult["regions"][number]["cellRuns"];
export const geometryMethod = "zone-wgs84-intersection-v1";
const geometryError = (message:string) => new DomainError("ZONE_SHAPE_INVALID",message,422);
type Surface = Feature<Polygon | MultiPolygon>;

const surface = (geometry:ZoneGeometry):Surface => ({type:"Feature",geometry,properties:{}});
const roundCoordinate = (x:number) => Number(x.toFixed(9));

export function normalizeZoneShape(value:unknown) {
  const result = zoneGeometry.safeParse(value);
  if (!result.success) throw geometryError("Bölge sınırının koordinatlarını ve köşe sayısını kontrol et.");
  try {
    const shape = result.data;
    const normalizeRing = (ring:Point[]) => ring.map(([x,y]):Point => [roundCoordinate(x),roundCoordinate(y)]);
    const normalized:ZoneGeometry = shape.type === "Polygon"
      ? {...shape,coordinates:shape.coordinates.map(normalizeRing)}
      : {...shape,coordinates:shape.coordinates.map(part=>part.map(normalizeRing))};
    const checked = validateGeometry(normalized);
    if(normalized.type==="MultiPolygon") {
      const polygons=normalized.coordinates.map(part=>polygon(part));
      for(const [i,first] of polygons.entries()) {
        for(const second of polygons.slice(0,i)) {
          const overlap=intersect(featureCollection([first,second]));
          if(overlap&&area(overlap)>.05)throw geometryError("Bir dosyadaki bölge parçaları üst üste binemez.");
        }
      }
    }
    return {shape:normalized,areaM2:checked.area*1000,digest:fingerprint([geometryMethod,normalized])};
  } catch (error) {
    throw geometryError(error instanceof Error ? error.message : "Bölge sınırı geçersiz.");
  }
}

export function checkZonePlacement(value:unknown, parcel:unknown, active:BoundaryVersion[]) {
  const candidate = normalizeZoneShape(value);
  const parcelValidation = validateGeometry(parcel);
  try {
    const shape = surface(candidate.shape);
    const overflow = difference(featureCollection([shape,surface(parcelValidation.geometry)]));
    if (overflow && area(overflow)>.05)
      throw geometryError("Tüm köşeler ve bölgenin içi seçili parsel sınırında kalmalı.");
    for (const existing of active) {
      const overlap = intersect(featureCollection([shape,surface(existing.shape)]));
      if (overlap && area(overlap)>.05)
        throw new DomainError("ZONE_OVERLAP",existing.name+" bölgesiyle çakışıyor. Ortak çizgi paylaşılabilir.",409,{zone:existing.zone});
    }
    return candidate;
  } catch(error) {
    if(error instanceof DomainError)throw error;
    throw geometryError("Bölge sınırının parsel içinde olduğunu doğrulayamadık.");
  }
}

export function assertSamplePoint(shape:ZoneGeometry, point:Point) {
  if (!booleanPointInPolygon(point,surface(shape),{ignoreBoundary:true})) {
    throw new DomainError("ZONE_SAMPLE_POINT","Ölçüm noktasını seçili bölgenin içinde işaretle.",422);
  }
}

function runSurfaces(grid:Grid,runs:Runs) {
  if (runs.length>1800) throw geometryError("Uydu bölgesini çizime aktarmak için sınır fazla parçalı.");
  return runs.map(([row,left,right]) => {
    const [west,south,,north] = pixelBounds(grid,row*grid.width+left);
    const [,,east] = pixelBounds(grid,row*grid.width+right);
    const positions = [[west,south],[east,south],[east,north],[west,north],[west,south]];
    return polygon([positions.map(point=>unproject(point as Point))]);
  });
}

export function rasterZoneShape(parcel:ZoneGeometry, result:SpatialResult, region:SpatialResult["regions"][number]) {
  try {
    const strips = runSurfaces(result.grid,region.cellRuns);
    const shape = strips.length===1 ? strips[0]! : union(featureCollection(strips));
    if (!shape)throw geometryError("Seçilen görüntüde bir bölge sınırı bulunamadı.");
    const clipped = intersect(featureCollection([shape,surface(parcel)]));
    if (!clipped)throw geometryError("Uydu işareti parsel sınırının dışında.");
    return normalizeZoneShape(clipped.geometry);
  } catch(error) {
    if(error instanceof DomainError)throw error;
    throw geometryError("Uydu şekli birden fazla küçük parçaya ayrılıyor. Bölgeyi haritada çiz.");
  }
}

function insideCells(shape:ZoneGeometry,grid:Grid) {
  const set = new Set<number>();
  for (let index=0;index<grid.width*grid.height;index++) {
    const [west,south,east,north] = pixelBounds(grid,index);
    if (containsPoint(shape,unproject([(west+east)/2,(south+north)/2]) as Point))set.add(index);
  }
  return set;
}
function hits(runs:Runs,grid:Grid,cells:Set<number>) {
  let count=0;
  for (const [row,left,right] of runs) {
    for (let col=left;col<=right;col++) if (cells.has(row*grid.width+col))count++;
  }
  return count;
}
export function projectZoneObservation(shape:ZoneGeometry,result:SpatialResult,withSite=false) {
  const {grid} = result;
  const cells = insideCells(shape,grid);
  const comparable = hits(result.comparableRuns,grid,cells);
  const coverage = cells.size ? comparable/cells.size : null;
  const signals = result.regions.map(region=>({
    observationRegion:region.id,
    changedPixels:hits(region.cellRuns,grid,cells),
    ndviChange:region.meanChange,
    spectral:result.spectral?.state==="ready" ? result.spectral.regions.find(row=>row.id===region.id)?.state??null : null,
  })).filter(row=>row.changedPixels>0).sort((a,b)=>b.changedPixels-a.changedPixels || a.observationRegion.localeCompare(b.observationRegion));
  const inventoryComplete = result.totalRegions===result.regions.length;
  const comparableArea = cells.size>=3 && comparable>=3 && coverage!==null && coverage>=.65;
  return {
    pixels:cells.size,comparablePixels:comparable,coverage,resolution:grid.resolution,
    state: !comparableArea ? "limited" : signals.length ? "change_observed" : inventoryComplete ? "no_flag" : "partial_inventory",
    signals: comparableArea ? signals : [],
    ...(withSite&&{samplePair:comparableArea?zoneSamplePair(shape,result,cells):null}),
    ...(comparableArea&&inventoryComplete&&{flaggedShare:signals.reduce((total,row)=>total+row.changedPixels,0)/comparable}),
  } as const;
}
