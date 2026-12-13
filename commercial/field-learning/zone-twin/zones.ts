import type { SqlClient } from "../../db/store";
import { DomainError } from "../../core/errors";
import { uid } from "../../organizations/service";
import { geometryHash } from "../../../server/analysis-jobs.js";
import { validateGeometry } from "../../../shared/geometry.js";
import { checkZonePlacement, rasterZoneShape } from "./geometry";
import type { SpatialResult } from "./geometry";
import type { BoundaryOrigin, BoundaryVersion, ShapeRequest, ZoneGeometry } from "./contracts";
import { footprintOf } from "../geography";
import { readBoundaryFile } from "./boundary-import";

import { profileForCrop, type CropId } from "../crop-intelligence/catalog";

export type FieldScope = {
  org:string; field:string; actor:string; fieldRevision:string; parcel:ZoneGeometry;
  demo:boolean; eligible:boolean; areaM2:number; researchCrop?:CropId|null;
};
export type ZoneScope = FieldScope & { zone:string };
type Column = Record<string,unknown>;
export const maxZones = 24;
const commandError=(code:string,message:string,status=409)=>new DomainError(code,message,status);
export const missingZone=()=>commandError("ZONE_NOT_FOUND","Bölge bulunamadı.",404);
const trigo = /(?:^|[^\p{L}])(edirne|tekirdağ|kırklareli)(?:$|[^\p{L}])/u;
const crops = new Set(["kışlık buğday","kislik bugday","winter wheat","winter-wheat","winter_wheat"]);

export function fieldScope(org:string, field:string, actor:string, body:string):FieldScope {
  const record=JSON.parse(body);
  if(!record.geometry)throw commandError("ZONE_FIELD_GEOMETRY","Önce parselin sınırını kaydet.",422);
  const validated=validateGeometry(record.geometry);
  const box=footprintOf(record.geometry);
  const inTrakya=box&&box[0]>=25.5&&box[2]<=29.1&&box[1]>=39.9&&box[3]<=42.2;
  const eligible=Boolean(inTrakya&&trigo.test(String(record.location??"").toLocaleLowerCase("tr-TR"))&&
    crops.has(String(record.crop??"").toLocaleLowerCase("tr-TR")));
  return {org,field,actor,parcel:record.geometry,fieldRevision:geometryHash(record.geometry),demo:record.demo===true,
    eligible,researchCrop:profileForCrop(record.crop),areaM2:validated.area*1000};
}

const columns = `id,zone_id as zone,version,field_revision as "fieldRevision",shape_digest as "shapeDigest",name,
  boundary as shape,origin,area_m2 as "areaM2",state,reason,
  to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt"`;
function boundaryRecord(row:Column) { return row as unknown as BoundaryVersion; }

export function assertFieldRevision(scope:FieldScope, revision:string) {
  if(scope.demo)throw commandError("ZONE_DEMO","Ölçümleri kaydetmek için gerçek bir parsel seç.",422);
  if(revision!==scope.fieldRevision)throw commandError("ZONE_GEOMETRY_CHANGED","Parsel sınırı değişti. Güncel haritayı açıp tekrar dene.");
}

export async function fieldZones(tx:SqlClient, scope:FieldScope) {
  const result=await tx.query(`select distinct on (zone_id) ${columns} from field_learning.zone_boundaries
    where org_id=$1 and field_id=$2 order by zone_id,version desc`,[scope.org,scope.field]);
  return result.rows.map(boundaryRecord).sort((a,b)=>a.name.localeCompare(b.name,"tr")||a.zone.localeCompare(b.zone));
}
export async function mapSummary(tx:SqlClient,scope:FieldScope,zones:BoundaryVersion[],today:string) {
  const active=zones.filter(item=>item.fieldRevision===scope.fieldRevision&&item.state==="active");
  const activeAreaM2=active.reduce((sum,item)=>sum+item.areaM2,0);
  const query=active.length?await tx.query(`select s.boundary_id as boundary,s.id as season,
      a.id as assessment,a.as_of_day::text as "asOf",a.result->>'status' as status,
      a.result #>> '{computed,mm}' as depletion,a.result #>> '{nextCheck,code}' as blocker,
      a.result #>> '{computed,date}' as "computedDay"
    from (select distinct on (boundary_id) id,org_id,field_id,zone_id,boundary_id
      from field_learning.zone_seasons where org_id=$1 and field_id=$2 and boundary_id=any($3::text[])
      order by boundary_id,sowing_day desc) s
    left join lateral (select id,as_of_day,result from field_learning.zone_assessments a
      where (a.org_id,a.field_id,a.zone_id,a.boundary_id,a.season_id)=(s.org_id,s.field_id,s.zone_id,s.boundary_id,s.id)
        and a.kind='current' order by as_of_day desc,created_at desc,id desc limit 1) a on true`,
    [scope.org,scope.field,active.map(item=>item.id)]):{rows:[]};
  const reports=query.rows.map(row=>({boundary:String(row.boundary),season:String(row.season),
    assessment:row.assessment??null,asOf:row.asOf??null,status:row.status??null,blocker:row.blocker??null,
    computedDay:row.computedDay??null,fresh:row.asOf===today,depletion:row.depletion==null?null:Number(row.depletion)}));
  return {activeAreaM2,unassignedM2:Math.max(0,scope.areaM2-activeAreaM2),
    activeCount:active.length,archiveCount:zones.length-active.length,
    readyCount:reports.filter(row=>row.fresh&&row.status==="calculated").length,reports};
}
export async function boundaryVersions(tx:SqlClient, scope:ZoneScope) {
  const result=await tx.query(`select ${columns} from field_learning.zone_boundaries
    where org_id=$1 and field_id=$2 and zone_id=$3 order by version desc`,[scope.org,scope.field,scope.zone]);
  if(!result.rows.length)throw missingZone();
  return result.rows.map(boundaryRecord);
}
export async function findBoundary(tx:SqlClient, scope:ZoneScope, id:string) {
  const [row]=(await tx.query(`select ${columns} from field_learning.zone_boundaries
    where org_id=$1 and field_id=$2 and zone_id=$3 and id=$4`,[scope.org,scope.field,scope.zone,id])).rows;
  if(!row)throw missingZone();
  return boundaryRecord(row);
}

export async function editableBoundary(tx:SqlClient,scope:ZoneScope,id:string) {
  const [head]=await boundaryVersions(tx,scope);
  if(head!.id!==id||head!.state!=="active"||head!.fieldRevision!==scope.fieldRevision)
    throw commandError("ZONE_BOUNDARY_STALE","Bu kayıt önceki bir sınırda. Yeni kayıt için güncel bölgeyi aç.");
  return head!;
}

async function resolveShape(tx:SqlClient, scope:FieldScope, input:ShapeRequest, old?:BoundaryVersion) {
  if(input.type==="drawn")return {geometry:input.shape,origin:{type:"drawn"} as BoundaryOrigin};
  if(input.type==="geojson") {
    const file=readBoundaryFile(input);
    return {geometry:file.shape,origin:{type:"geojson",filename:file.filename,digestFile:file.digestFile,method:file.method} as BoundaryOrigin};
  }
  if(input.type==="keep") {
    if(!old)throw missingZone();
    return {geometry:old.shape,origin:old.origin};
  }
  const [stored]=(await tx.query(`select result,manifest from field_learning.spatial_jobs
    where org_id=$1 and field_id=$2 and geometry=$3 and id=$4 and state='ready' and available_at<=clock_timestamp()`,
    [scope.org,scope.field,scope.fieldRevision,input.job])).rows;
  const grid=stored?.result as SpatialResult|undefined;
  const area=grid?.regions?.find(region=>region.id===input.region);
  const archive=stored?.manifest as {frames?:{day:string}[]}|undefined;
  if(!grid||grid.state!=="ready"||!area||!archive?.frames?.[2]) {
    throw commandError("ZONE_SATELLITE_NOT_FOUND","Bu uydu bölgesi güncel parsel için kullanılamıyor.",404);
  }
  const checked=rasterZoneShape(scope.parcel,grid,area);
  return {geometry:checked.shape,origin:{type:"satellite",job:input.job,region:input.region,
    day:archive.frames[2].day,resolution:grid.grid.resolution,coverage:grid.commonCoverage} as BoundaryOrigin};
}

export async function previewShape(tx:SqlClient,scope:FieldScope,input:{fieldRevision:string;zone?:string;previous?:string;boundary:ShapeRequest}) {
  assertFieldRevision(scope,input.fieldRevision);
  const list=await fieldZones(tx,scope);
  const current=list.find(item=>item.zone===input.zone);
  if(input.zone&&(!current||current.id!==input.previous))
    throw commandError("ZONE_EDIT_CONFLICT","Bölge sınırı güncellendi. Son sürümü seç.");
  const subject=await resolveShape(tx,scope,input.boundary,current);
  const others=list.filter(item=>item.state==="active"&&item.fieldRevision===scope.fieldRevision&&item.zone!==input.zone);
  const value=checkZonePlacement(subject.geometry,scope.parcel,others);
  const occupied=others.reduce((sum,item)=>sum+item.areaM2,0);
  return {...value,origin:subject.origin,parcelShare:value.areaM2/scope.areaM2,
    coverageAfter:Math.min(1,(occupied+value.areaM2)/scope.areaM2)};
}

export async function changeZone(tx:SqlClient, scope:FieldScope, options:{
  zone?:string; previous?:string; name?:string; boundary?:ShapeRequest; reason:string; fieldRevision:string;
}) {
  assertFieldRevision(scope,options.fieldRevision);
  const list=await fieldZones(tx,scope);
  const previous=list.find(item=>item.zone===options.zone);
  const active=list.filter(item=>item.state==="active"&&item.fieldRevision===scope.fieldRevision&&item.zone!==options.zone);
  if(options.zone&&!previous)throw missingZone();
  if(previous&&previous.id!==options.previous)throw commandError("ZONE_EDIT_CONFLICT","Bir başka işlem bu bölgeyi güncelledi. Son sürümü aç.");
  if(previous?.state==="archived"&&!options.boundary)throw commandError("ZONE_ALREADY_ARCHIVED","Bu bölge zaten arşivde.");
  if(!previous&&list.length>=maxZones)throw commandError("ZONE_CAPACITY","Parsel başına en fazla 24 bölge kimliği oluşturulabilir.");
  if(!options.boundary&&!previous)throw missingZone();
  const subject=options.boundary?await resolveShape(tx,scope,options.boundary,previous):null;
  const candidate=subject?checkZonePlacement(subject.geometry,scope.parcel,active):{
    shape:previous!.shape,areaM2:previous!.areaM2,digest:previous!.shapeDigest,
  };
  const origin=subject?.origin??previous!.origin;
  const name=options.name??previous!.name;
  const state=options.boundary?"active":"archived";
  if(state==="active"&&active.some(item=>item.name.toLocaleLowerCase("tr-TR")===name.toLocaleLowerCase("tr-TR")))
    throw commandError("ZONE_DUPLICATE_NAME","Güncel bir bölgede bu ad kullanılıyor.");
  if(previous&&previous.state===state&&previous.fieldRevision===scope.fieldRevision&&previous.name===name&&
    previous.shapeDigest===candidate.digest&&JSON.stringify(previous.origin)===JSON.stringify(origin))return previous;
  const zone=previous?.zone??uid();
  if(!previous)await tx.query(`insert into field_learning.zone_twins(id,org_id,field_id,created_by)
    values($1,$2,$3,$4)`,[zone,scope.org,scope.field,scope.actor]);
  const [row]=(await tx.query(`insert into field_learning.zone_boundaries
    (id,org_id,field_id,zone_id,version,field_revision,shape_digest,name,boundary,origin,area_m2,state,reason,created_by)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,$14) returning ${columns}`,
  [uid(),scope.org,scope.field,zone,(previous?.version??0)+1,subject?scope.fieldRevision:previous!.fieldRevision,candidate.digest,
    name,JSON.stringify(candidate.shape),JSON.stringify(origin),candidate.areaM2,state,options.reason,scope.actor])).rows;
  return boundaryRecord(row!);
}
