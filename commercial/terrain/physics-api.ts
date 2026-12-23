import {canReadDesktopDemoArchive} from "../desktop-demo-archive.js";
import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission, uid } from "../organizations/service";
import { scoped, verifyScope } from "../terra-brain/service";
import { fingerprint, moisture } from "../terra-brain/kernel";
import { validateGeometry } from "../../shared/geometry.js";
import type { SqlClient } from "../db/store";
import type { Dataset } from "./jobs";
import { buildSurface, demRaster, droneRaster } from "./physics-surface";
import { physicsInput, physicsMethod, profileTheta, solvePhysics, type Observed, type PhysicsManifest } from "./physics-model";

const endpoint=/^\/api\/v1\/fields\/([a-f0-9]{32})\/physics-twin(?:\/([a-f0-9]{32}))?$/;
const reject=(message:string,status=422)=>new DomainError("PHYSICS_TWIN",message,status);
const reply=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private, no-store"}});
const terrainWhere=`from domain_records where organization_id=$1 and field_id=$2 and kind='terrain_dataset' and deleted_at is null
  and data->>'geometryVersion'=$3 and data->>'state'='ready' and data->'layers'->'dtm'->>'sha256' is not null`;
const moistureWhere=`from terra_brain.datasets where org_id=$1 and field_id=$2 and geometry_version=$3 and kind='moisture'
  and metadata->>'origin'='measurement' and metadata->>'permissionConfirmed'='true'
  and coalesce(metadata->>'synthetic','false')='false' and metadata->>'normalizationMethod' is null
  and trim(coalesce(metadata->>'source','')) !~* '^(qa|demo|test|fixture|sentetik|synthetic)([[:space:]:._-]|$)'`;
const active=new Set<string>();
const columns="id,geometry,digest,result_digest as \"resultDigest\",created_at as \"createdAt\"";
const metaSchema=z.object({source:z.string(),measurementMethod:z.string(),observedOn:z.iso.date()});

function measured(row:Record<string,unknown>,from:string,to:string):Observed[]{
  const meta=metaSchema.safeParse(row.metadata), data=z.array(moisture).safeParse(row.rows);
  if(!meta.success||!data.success||fingerprint({kind:"moisture",metadata:row.metadata,rows:row.rows})!==row.digest)return [];
  const groups=new Map<string,Observed["layers"]>();
  for(const record of data.data){
    if(record.date<from||record.date>to||record.date>meta.data.observedOn||record.unit!=="m3/m3")continue;
    const group=groups.get(record.date)??[];
    group.push({top:record.top_cm,bottom:record.bottom_cm,theta:record.moisture});
    groups.set(record.date,group);
  }
  return [...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).flatMap(([date,layers])=>{
    layers.sort((a,b)=>a.top-b.top);
    if(layers.some((l,i)=>l.bottom<=l.top||l.top!==(i?layers[i-1]!.bottom:0)))return [];
    return [{id:String(row.id),digest:String(row.digest),label:meta.data.source,method:meta.data.measurementMethod,date,layers}];
  });
}
const dateOffset=(day:string,offset:number)=>new Date(Date.parse(day)+offset*86400000).toISOString().slice(0,10);
type Run={id:string;geometry:string;digest:string;resultDigest:string;createdAt:Date;manifest:PhysicsManifest};
export async function physicsRun(tx:SqlClient,org:string,field:string,id:string){
  return (await tx.query(`select ${columns},manifest from field_learning.physics_twin_runs where org_id=$1 and field_id=$2 and id=$3`,
    [org,field,id])).rows[0] as unknown as Run|undefined;
}
export function replayPhysics(record:Run){
  if(record.manifest.method!==physicsMethod||fingerprint(record.manifest)!==record.digest)
    throw reject("4D girdi özeti doğrulanamadı.",409);
  const result=solvePhysics(record.manifest);
  if(fingerprint(result)!==record.resultDigest)throw reject("4D sonuç özeti doğrulanamadı.",409);
  return result;
}
export async function physicsRoutes({path,method,body,context,options}:WorkspaceRequest) {
  const match=path.match(endpoint);
  if(!match)return;
  const field=match[1]!,id=match[2],write=method==="POST"&&!id;
  if(!write&&method!=="GET")throw reject("4D işlem türü desteklenmiyor.",405);
  const org=context.organization.id,store=options.store,scope={org,field,actor:context.actor.id,legacy:false};
  if(context.actor.guest||context.actor.authentication==="legacy-session")throw reject("İşletme parseli bulunamadı.",404);
  requirePermission(context,write?"calculate":"read");
  const input=write?physicsInput.parse(body):null;
  const frozen=await scoped(store,org,async tx=>{
    const parcel=await verifyScope(tx,scope,input?.geometry);
    if(!parcel.geometry||(parcel.demo&&!canReadDesktopDemoArchive(context.actor,method)))throw reject("Sınırı kayıtlı işletme parseli gerekli.",422);
    const params=[org,field,parcel.geometryVersion];
    if(id){
      const record=await physicsRun(tx,org,field,id);
      if(!record)throw reject("4D kaydı bulunamadı.",404);
      return {record,current:record.geometry===parcel.geometryVersion};
    }
    if(!input){
      const terrain=(await tx.query(`select id,data->>'source' as source,data->>'capturedOn' as date,
        data #>> '{layers,dtm,displayResolutionM}' as resolution ${terrainWhere} order by created_at desc limit 20`,params)).rows;
      const measurements=(await tx.query(`select id, metadata->>'source' as label,metadata->>'observedOn' as date ${moistureWhere}
        order by created_at desc limit 20`,params)).rows;
      const archive=(await tx.query(`select ${columns},manifest #>> '{input,start}' as start from field_learning.physics_twin_runs
        where org_id=$1 and field_id=$2 order by created_at desc limit 30`,[org,field])).rows;
      return {overview:{geometry:parcel.geometryVersion,terrain,measurements,archive,
        canRun:context.actor.emailVerified&&["owner","manager","worker"].includes(context.role)}};
    }
    const terrain=input.terrain==="dem"?null:(await tx.query(`select data ${terrainWhere} and id=$4`,[...params,input.terrain])).rows[0]?.data as Dataset|undefined;
    if(input.terrain!=="dem"&&!terrain)throw reject("Güncel sınır için bu drone DTM bulunamadı.",404);
    const before=dateOffset(input.start,-1),last=dateOffset(input.start,Math.ceil(input.hours/24)-1);
    const rows=(await tx.query(`select id, digest, metadata, rows ${moistureWhere} and
      (id=$4 or (metadata->>'observedOn' >= $5 and metadata->>'observedOn' <= $6))
      order by (id=$4) desc nulls last,created_at desc,id desc limit 30`,
      [...params,input.initialMeasurement??null,input.start,dateOffset(last,31)])).rows;
    const initialSource=input.initialMeasurement?
      measured(rows.find(row=>row.id===input.initialMeasurement)??{},dateOffset(before,-13),before).at(-1):null;
    if(input.initialMeasurement&&!initialSource)throw reject("Başlangıç nemi için önceki 14 gün içinde derinlikleri tutarlı ölçüm gerekli.");
    if(initialSource){
      let top=0;
      for(const layer of input.layers){
        const theta=profileTheta(initialSource,top,top+layer.depthCm);
        if(theta===null||theta>layer.saturation)throw reject("Başlangıç ölçümü tüm profili kapsamalı ve doygunluğu aşmamalı.");
        layer.initial=theta;
        top+=layer.depthCm;
      }
    }
    const comparisons=rows.flatMap(row=>measured(row,input.start,last))
      .filter(row=>profileTheta(row,0,input.rootCm)!==null).slice(0,25);
    return {terrain,initialSource:initialSource??null,comparisons,geometry:validateGeometry(parcel.geometry).geometry};
  },true);
  if(frozen.overview)return reply(frozen.overview);
  if(frozen.record)return reply({record:frozen.record,current:frozen.current,result:replayPhysics(frozen.record)});
  if(!input||!frozen.geometry)throw reject("4D çalışma girdisi bulunamadı.");
  if(active.size>=3||active.has(org))throw reject("Bir 4D çalışma sürüyor. Biraz sonra tekrar dene.",429);
  active.add(org);
  try{
    const raster=frozen.terrain?await droneRaster(frozen.geometry,org,field,input.terrain,frozen.terrain):await demRaster(frozen.geometry);
    const surface=buildSurface(frozen.geometry,raster);
    const manifest:PhysicsManifest={method:physicsMethod,field,input,surface,initialSource:frozen.initialSource,comparisons:frozen.comparisons};
    const digest=fingerprint(manifest),result=solvePhysics(manifest),resultDigest=fingerprint(result);
    return await scoped(store,org,async tx=>{
      await verifyScope(tx,scope,input.geometry,true);
      const [created]=(await tx.query(`insert into field_learning.physics_twin_runs(org_id,field_id,id,geometry,digest,result_digest,manifest,actor_id)
        values($1,$2,$3,$4,$5,$6,$7::jsonb,$8) on conflict(org_id,field_id,digest) do nothing returning ${columns}`,
        [org,field,uid(),input.geometry,digest,resultDigest,JSON.stringify(manifest),scope.actor])).rows;
      const record=created??(await tx.query(`select ${columns} from field_learning.physics_twin_runs where org_id=$1 and field_id=$2 and digest=$3`,
        [org,field,digest])).rows[0];
      return reply({record:{...record,manifest},current:true,result,replayed:!created},created?201:200);
    });
  } finally { active.delete(org); }
}
