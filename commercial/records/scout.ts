import {canReadDesktopDemoArchive} from "../desktop-demo-archive.js";
import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission, uid } from "../organizations/service";
import { scoped, verifyScope } from "../terra-brain/service";
import { fingerprint } from "../terra-brain/kernel";
import { notifyFieldLearning } from "../field-learning/reassessment-queue";
import { businessDay } from "../operations/farm-planner";
import { databaseNow } from "../field-learning/zone-twin/receipts";
import { containsPoint } from "../../shared/spatial.js";
import { parseDraft } from "../../shared/platform-contracts.js";
import { sensorMetrics } from "../../shared/field-observations.js";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/scout(?:\/([a-f0-9]{32})\/photo)?$/;
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers});
const id=z.string().regex(/^[a-f0-9]{32}$/);
const code=z.string().regex(/^[a-f0-9]{64}$/);
const date=z.iso.date();
const revision=z.object({version:z.number().int().positive(),geometry:code}).strict();
const point=z.tuple([z.number().min(-180).max(180),z.number().min(-85).max(85)]);
const note=z.string().trim().min(1).max(4000);
const photo=z.string().min(8).max(720000).regex(/^[A-Za-z0-9+/]+={0,2}$/);
const entry=z.discriminatedUnion("kind",[
  z.object({kind:z.literal("observation"),date,note,point:point.nullable(),photo:photo.optional()}).strict(),
  z.object({kind:z.literal("task"),date,title:z.string().trim().min(2).max(150),note:note.optional(),point:point.nullable()}).strict(),
  z.object({kind:z.literal("measurement"),date,note,point,device:z.string().trim().min(1).max(150),
    metric:z.enum(["soilMoisture","soilTemperature","airTemperature","waterFlow"]),value:z.number().finite(),
    depthCm:z.number().min(1).max(300).nullable(),photo:photo.optional()}).strict(),
]);
const command=z.object({actor:z.string().min(1).max(200),org:z.string().min(1).max(200),mutation:id,
  capture:revision,target:revision,review:z.literal(true).optional(),entry}).strict();

function mistake(code:string,message:string,status=422,details?:unknown) {
  return new DomainError(code,message,status,details);
}
export function checkPhoto(value:string) {
  const bytes=Buffer.from(value,"base64");
  if(bytes.toString("base64")!==value||bytes.length<16||bytes.length>540000||
    bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||bytes.at(-2)!==255||bytes.at(-1)!==217)
    throw mistake("SCOUT_PHOTO","Fotoğraf geçerli, boyutu sınırlı bir JPEG olmalı.");
  return bytes;
}
function validateMeasurement(value:Extract<z.infer<typeof entry>,{kind:"measurement"}>) {
  const spec=sensorMetrics[value.metric];
  const depth=value.metric==="soilMoisture"||value.metric==="soilTemperature";
  if(value.value<spec.min||value.value>spec.max||depth!==(value.depthCm!==null))
    throw mistake("SCOUT_MEASUREMENT","Sensör birimi, değer aralığı veya ölçüm derinliği geçersiz.");
}

export async function scoutRoutes({path,method,body,context,options}:WorkspaceRequest) {
  const match=path.match(route);
  if(!match)return;
  const [,field,photoId]=match;
  const write=method==="POST"&&!photoId;
  if(!write&&method!=="GET")throw mistake("METHOD_NOT_ALLOWED","Bu işlem desteklenmiyor.",405);
  requirePermission(context,write?"record.write":"read");
  const scope={org:context.organization.id,field:field!,actor:context.actor.id,legacy:context.actor.authentication==="legacy-session"};
  const input=write?command.parse(body):null;
  if(input&&(input.org!==scope.org||input.actor!==scope.actor))throw mistake("SCOUT_ACCOUNT","Taslak başka bir oturuma ait.",403);
  return scoped(options.store,scope.org,async tx=>{
    if(input)await tx.query("select id from organizations where id=$1 for no key update",[scope.org]);
    const parcel=await verifyScope(tx,scope,undefined,write);
    if((parcel.demo&&!canReadDesktopDemoArchive(context.actor,method))||!parcel.geometry)throw mistake("SCOUT_FIELD","Kaydedilmiş sınırı olan kendi parselini seç.");
    const fieldVersion=Number((parcel as typeof parcel&{version?:number}).version||1);
    const current={version:fieldVersion,geometry:parcel.geometryVersion};
    const fieldInfo={id:field!,name:parcel.name,version:fieldVersion,hash:current.geometry,geometry:parcel.geometry};
    const params=[scope.org,scope.field];
    const records=scope.legacy?"records":"farm_records";
    const files=scope.legacy?"platform_records":"farm_platform_records";
    const revisions=scope.legacy?"platform_revisions":"farm_platform_revisions";
    const owner=scope.legacy?scope.actor:scope.org;
    if(photoId) {
      const [row]=(await tx.query("select photo from field_learning.scout_entries where org_id=$1 and field_id=$2 and id=$3",
        [...params,photoId])).rows;
      let encoded=typeof row?.photo==="string"?row.photo:null;
      if(!encoded) {
        const [operation]=(await tx.query("select outcome->>'photo' as photo from field_learning.farm_operations where org_id=$1 and field_id=$2 and id=$3",
          [...params,photoId])).rows;
        const existing=operation?.photo;
        if(typeof existing==="string"&&existing.startsWith("data:image/jpeg;base64,"))encoded=existing.slice(23);
      }
      if(!encoded)throw mistake("NOT_FOUND","Saha fotoğrafı bulunamadı.",404);
      return new Response(checkPhoto(encoded),{headers:{...headers,"Content-Type":"image/jpeg",
        "Content-Disposition":'inline; filename="saha-fotografi.jpg"'}});
    }
    if(!input) {
      const items=(await tx.query(`select id,kind,entry,photo is not null as "hasPhoto",capture,accepted,
        to_char(synced_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "syncedAt"
        from field_learning.scout_entries where org_id=$1 and field_id=$2 order by synced_at desc,id desc limit 60`,params)).rows;
      const tasks=(await tx.query(`select id,body::jsonb as data from ${records} where user_id=$1 and kind='task'
        and body::jsonb->>'fieldId'=$2 and body::jsonb->>'deletedAt' is null order by body::jsonb->>'date' desc,id limit 40`,[owner,field])).rows;
      const observations=(await tx.query(`select id,name,body::jsonb->'payload' as data from ${files}
        where user_id=$1 and field_id=$2 and kind='observation' and status<>'archived'
        and body::jsonb #>> '{fieldSnapshot,geometryHash}'=$3 order by updated_at desc,id limit 50`,
      [owner,field,current.geometry])).rows;
      const notes=(await tx.query(`select id,data->>'date' as day,data->>'observation' as note from domain_records
        where organization_id=$1 and field_id=$2 and kind='evaluation' and deleted_at is null order by updated_at desc,id limit 30`,params)).rows;
      const operationPhotos=(await tx.query(`select id,plan->>'title' as name,outcome->>'observedOn' as day,
        outcome->>'observation' as note from field_learning.farm_operations where org_id=$1 and field_id=$2
        and geometry=$3 and outcome->>'photo' like 'data:image/jpeg;base64,%'
        order by created_at desc,id desc limit 8`,[...params,current.geometry])).rows;
      return reply({schema:"field-scout-v1",scope:{actor:scope.actor,org:scope.org},field:fieldInfo,
        items,tasks,observations,notes,operationPhotos,fetchedAt:await databaseNow(tx)});
    }
    const receiptDigest=fingerprint([scope.field,input.capture,input.entry]);
    const [existing]=(await tx.query("select id,field_id,digest,accepted from field_learning.scout_entries where org_id=$1 and actor_id=$2 and mutation=$3",
      [scope.org,scope.actor,input.mutation])).rows;
    if(existing) {
      if(existing.field_id!==scope.field||existing.digest!==receiptDigest)
        throw mistake("SCOUT_IDEMPOTENCY","Bu işlem kimliği farklı içerikle kullanılmış.",409);
      return reply({id:existing.id,accepted:existing.accepted,replayed:true});
    }
    if(input.target.version!==current.version||input.target.geometry!==current.geometry||
      ((input.capture.version!==current.version||input.capture.geometry!==current.geometry)&&!input.review))
      throw mistake("SCOUT_CONFLICT","Parsel sürümü değişti. Güncel sınırı incele.",409,{field:fieldInfo});
    const now=await databaseNow(tx);
    const value=input.entry;
    if(value.kind!=="task"&&value.date>businessDay(new Date(now)))
      throw mistake("SCOUT_DATE","Gözlem veya ölçüm tarihi gelecekte olamaz.");
    if(value.point&&!containsPoint(parcel.geometry,value.point))
      throw mistake("SCOUT_POINT","Ölçüm veya gözlem noktası güncel parsel sınırının dışında.",422,{field:fieldInfo});
    if(value.kind==="measurement")validateMeasurement(value);
    const storedPhoto="photo" in value?value.photo:undefined;
    if(storedPhoto)checkPhoto(storedPhoto);
    const recordId=uid();
    const audit={channel:"offline_scout",captured:input.capture,accepted:current,review:input.review===true};
    const {photo:_photo,...entryData}=value as typeof value&{photo?:string};
    if(value.kind==="task") {
      await tx.query(`insert into ${records}(id,user_id,kind,body) values($1,$2,'task',$3)`,
        [recordId,owner,JSON.stringify({name:value.title,date:value.date,done:false,fieldId:field,
          createdAt:now,notes:value.note,coordinate:value.point,scout:audit})]);
    } else {
      const [count]=(await tx.query(`select count(*)::int as n from ${files} where user_id=$1 and field_id=$2`,[owner,field])).rows;
      if(Number(count?.n)>=250)throw mistake("SCOUT_CAPACITY","Parselin kayıt sınırı dolu. Taslak cihazda saklanır.",409);
      const name=value.kind==="measurement"?sensorMetrics[value.metric].label+" · "+value.date:"Saha gözlemi · "+value.date;
      const draft=parseDraft({kind:"observation",fieldId:field,name,payload:value.kind==="measurement"?
        {category:"sensor",observedAt:value.date,notes:value.note,coordinate:value.point,
          sensor:{device:value.device,metric:value.metric,value:value.value}}:
        {category:"other",observedAt:value.date,notes:value.note,...(value.point?{coordinate:value.point}:{})}});
      const recordBody={createdBy:scope.actor,updatedBy:scope.actor,payload:draft.payload,fieldSnapshot:{
        id:field,name:parcel.name,geometry:parcel.geometry,geometryHash:current.geometry},
        review:{approval:"not_approved",machineExecution:false},scout:{...audit,
          ...(value.kind==="measurement"?{depthCm:value.depthCm}:{})},...(storedPhoto?{scoutPhoto:recordId}:{})};
      await tx.query(`insert into ${files}(id,user_id,field_id,kind,name,status,version,body,created_at,updated_at)
        values($1,$2,$3,'observation',$4,'draft',1,$5,$6,$6)`,[recordId,owner,field,name,JSON.stringify(recordBody),now]);
      await tx.query(`insert into ${revisions}(id,user_id,record_id,version,body,created_at) values($1,$2,$3,1,$4,$5)`,
        [uid(),owner,recordId,JSON.stringify({...recordBody,id:recordId,fieldId:field,kind:"observation",name,
          status:"draft",version:1,createdAt:now,updatedAt:now}),now]);
    }
    await tx.query(`insert into field_learning.scout_entries(org_id,field_id,actor_id,mutation,id,kind,digest,capture,accepted,entry,photo)
      values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11)`,
    [...params,scope.actor,input.mutation,recordId,value.kind,receiptDigest,JSON.stringify(input.capture),
      JSON.stringify(current),JSON.stringify(entryData),storedPhoto??null]);
    if(value.kind==="measurement"&&!scope.legacy)
      await notifyFieldLearning(tx,{...scope,geometry:current.geometry,kind:"measurement",source:recordId});
    return reply({id:recordId,accepted:current,replayed:false},201);
  });
}
