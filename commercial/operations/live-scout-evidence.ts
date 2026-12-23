import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { area,pointOnFeature } from "@turf/turf";
import clipping from "polygon-clipping";
import { z } from "zod";
import { containsPoint, geometryBounds } from "../../shared/spatial.js";
import type { SqlClient } from "../db/store";
import type { ZoneGeometry } from "../field-learning/zone-twin/contracts";
import { DomainError } from "../core/errors";
import { localPath, taskSchema, type Job, type ImageData } from "../vision/domain";

export const coordinate=z.tuple([z.number().min(-180).max(180),z.number().min(-85).max(85)]);
type Coordinate=z.infer<typeof coordinate>;
export type Finding={point:Coordinate; task:z.infer<typeof taskSchema>; score:number|null; priority:"priority"|"review"};
export type Batch={source:string; model:string|null; capturedOn:string|null; findings:Finding[]; excluded:number};
export const asDate=(value:unknown)=>value instanceof Date?value:new Date(String(value));
export const invalid=(message:string,status=422)=>new DomainError("LIVE_SCOUT",message,status);
export function classify(point:Coordinate,task:Finding["task"],score:number|null,reviewFraction:number|null):Finding {
  return {point,task,score,priority:score!==null&&score>=0.9&&reviewFraction!==null&&reviewFraction<=0.1?"priority":"review"};
}
const maxArtifact=2_000_000;
const ring=z.array(coordinate).min(4).max(300);
const polygon=z.object({type:z.literal("Polygon"),coordinates:z.array(ring).min(1).max(8)});
const multi=z.object({type:z.literal("MultiPolygon"),coordinates:z.array(z.array(ring).min(1).max(8)).min(1).max(8)});
const feature=z.object({geometry:z.discriminatedUnion("type",[polygon,multi]),properties:z.object({score:z.number().min(0).max(1).optional()})});

export async function loadVisionEvidence(tx:SqlClient,scope:string[],geometryVersion:string,parcel:ZoneGeometry,jobId:string,started:Date,now:Date):Promise<Batch> {
  const [row]=(await tx.query(`select j.data as job,j.updated_at as published,i.data as image from domain_records j
    join domain_records i on (i.organization_id,i.field_id,i.id)=(j.organization_id,j.field_id,j.data #>> '{manifest,imageId}')
    where (j.organization_id,j.field_id,j.id)=($1,$2,$3) and j.kind='vision_job' and j.deleted_at is null
      and i.kind='vision_image' and i.deleted_at is null`,[...scope,jobId])).rows;
  const job=row?.job as Job|undefined,image=row?.image as ImageData|undefined;
  if(!job||!image)throw invalid("Bu parselde görüntü işi bulunamadı.",404);
  const file=job.files?.["findings.geojson"];
  if(job.state!=="succeeded"||job.kind!=="infer"||job.origin!=="field"||image.origin!=="field"||
     job.geometryVersion!==geometryVersion||image.geometryVersion!==geometryVersion||!file||
     !Number.isFinite(asDate(row?.published).getTime())||asDate(row?.published)<started||asDate(row?.published)>now||
     (image.capturedOn!==now.toISOString().slice(0,10)&&image.capturedOn!==new Date(now.getTime()-86400000).toISOString().slice(0,10)))
    throw invalid("Bu oturumda tamamlanan, güncel sınır ve yakın tarihli gerçek görüntüye ait iş gerekli.",409);
  if(file.bytes<1||file.bytes>maxArtifact)throw invalid("Bulgular dosyası boyut sınırını aşıyor.");
  const handle=await open(localPath(file.key),"r").catch(()=>null);
  if(!handle)throw invalid("Bulgular dosyası bulunamadı.",404);
  let raw:Buffer;
  try{
    if((await handle.stat()).size!==file.bytes)throw invalid("Bulgular dosyası boyutu uyuşmuyor.",409);
    raw=Buffer.alloc(file.bytes);
    let offset=0;
    while(offset<raw.length){
      const {bytesRead}=await handle.read(raw,offset,raw.length-offset,offset);
      if(!bytesRead)throw invalid("Bulgular okunamadı.",409);
      offset+=bytesRead;
    }
  }finally{await handle.close();}
  if(createHash("sha256").update(raw).digest("hex")!==file.sha256)throw invalid("Bulgular özeti uyuşmuyor.",409);
  const parsed=z.object({type:z.literal("FeatureCollection"),features:z.array(z.unknown()).max(300)})
    .parse(JSON.parse(raw.toString("utf8")));
  const task=taskSchema.parse(job.task??"weed");
  const valid=Number(job.result?.validPixels), near=Number(job.result?.reviewPixels);
  const reviewFraction=valid>0&&Number.isFinite(near)?near/valid:null;
  const findings:Finding[]=[];
  let excluded=0;
  for(const entry of parsed.features){
    const value=feature.safeParse(entry);
    if(!value.success){excluded++;continue;}
    const shape=value.data.geometry;
    const rings=shape.type==="Polygon"?[shape.coordinates]:shape.coordinates;
    const closed=rings.every(poly=>poly.every(line=>line[0]![0]===line.at(-1)![0]&&line[0]![1]===line.at(-1)![1]));
    if(!closed){excluded++;continue;}
    try{
      const outside=clipping.difference(rings,parcel.type==="Polygon"?[parcel.coordinates]:parcel.coordinates);
      if(outside.length&&area({type:"MultiPolygon",coordinates:outside})>0.01){excluded++;continue;}
    }catch{excluded++;continue;}
    const point=coordinate.safeParse(pointOnFeature(shape).geometry.coordinates);
    if(!point.success||!containsPoint(parcel,point.data)){excluded++;continue;}
    if(findings.length===50){excluded++;continue;}
    // Segmentation artifacts do not provide per-region confidence.
    findings.push(classify(point.data,task,value.data.properties.score??null,reviewFraction));
  }
  return {source:jobId,capturedOn:image.capturedOn,model:String(job.result?.modelId??"")||null,findings,excluded};
}

export function rehearsalFinding(geometry:unknown,stage:number):Batch {
  const [west,south,east,north]=geometryBounds(geometry);
  const interior:Coordinate[]=[];
  for(let row=0;row<13;row++)for(let col=0;col<13;col++){
    const point:Coordinate=[west+(east-west)*(col+.5)/13,south+(north-south)*(row+.5)/13];
    if(containsPoint(geometry,point))interior.push(point);
  }
  if(!interior.length)throw invalid("Prova için parsel içinde örnek nokta bulunamadı.");
  const point=interior[Math.floor(interior.length*(stage===1?.35:.65))]!;
  return {source:"rehearsal-"+stage,model:null,capturedOn:null,excluded:0,
    findings:[classify(point,stage===1?"stress":"weed",stage===1?.95:.55,0)]};
}
