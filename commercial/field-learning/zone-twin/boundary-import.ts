import { createHash } from "node:crypto";
import type { z } from "zod";
import type { zoneBoundaryFile } from "./contracts";
import { DomainError } from "../../core/errors";
import { normalizeZoneShape } from "./geometry";
import type { ZoneGeometry } from "./contracts";

export const boundaryFileMethod="zone-geojson-wgs84-v1";

const invalid=(message:string)=>new DomainError("ZONE_BOUNDARY_FILE",message,422);
function object(value:unknown):value is Record<string,unknown> {
  return typeof value==="object"&&value!==null&&!Array.isArray(value);
}
function components(value:unknown):ZoneGeometry["coordinates"][] {
  if(!object(value)||"crs" in value)throw invalid("Dosya EPSG:4326 GeoJSON olmalı. Özel koordinat sistemi desteklenmiyor.");
  if(value.type==="Feature")return components(value.geometry);
  if(value.type!=="Polygon"&&value.type!=="MultiPolygon")
    throw invalid("Dosyada Polygon veya MultiPolygon geometrisi gerekli.");
  const checked=normalizeZoneShape({type:value.type,coordinates:value.coordinates});
  return checked.shape.type==="Polygon"?[checked.shape.coordinates]:checked.shape.coordinates;
}

export function readBoundaryFile(input:z.infer<typeof zoneBoundaryFile>) {
  if(Buffer.byteLength(input.text)>96_000)throw invalid("Sınır dosyası 96 KB sınırını aşıyor.");
  let value:unknown;
  try {value=JSON.parse(input.text.replace(/^\uFEFF/,""));}
  catch {throw invalid("GeoJSON dosyası ayrıştırılamadı.");}
  const collection=object(value)&&value.type==="FeatureCollection"?value:null;
  let features:unknown[]=[value];
  if(collection) {
    if("crs" in collection||!Array.isArray(collection.features)||collection.features.length<1||collection.features.length>8)
      throw invalid("EPSG:4326 dosyasında 1–8 alan özelliği olmalı.");
    features=collection.features;
  }
  // Decode one Feature layer only. A crafted file cannot recurse through nested features.
  const unpack=(area:unknown)=>{
    if(object(area)&&area.type==="Feature"){
      if(!object(area.geometry)||area.geometry.type==="Feature"||area.geometry.type==="FeatureCollection")
        throw invalid("GeoJSON özellikleri doğrudan bir alan geometrisi taşımalı.");
    }
    return components(area);
  };
  const parts=features.flatMap(unpack);
  const shape=parts.length===1 ? {type:"Polygon",coordinates:parts[0]} : {type:"MultiPolygon",coordinates:parts};
  const checked=normalizeZoneShape(shape);
  const filename=input.filename.split(/[\\/]/).at(-1)!.replace(/[\u0000-\u001f]/g,"").trim();
  if(!filename)throw invalid("Dosya adı gerekli.");
  return {...checked,features:features.length,
    filename,digestFile:createHash("sha256").update(input.text).digest("hex"),method:boundaryFileMethod};
}
