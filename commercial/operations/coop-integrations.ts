import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { DomainError } from "../core/errors";
import { boundedRequest } from "../core/request";
import type { SqlClient, Store } from "../db/store";
import { uid } from "../organizations/service";
import { geometryHash } from "../../server/analysis-jobs.js";
import { coopId } from "./coop-triage";
import { coopScope } from "./coop-tasks";

export const connectorKinds=["erp","weather","machine"] as const;
export const newConnector=z.object({label:z.string().trim().min(2).max(80),kind:z.enum(connectorKinds),
  field:coopId.nullable(),days:z.number().int().min(1).max(90)}).strict();
export const integrationPattern=/^\/api\/v1\/cooperative\/external\/([a-f0-9]{32})\/([a-f0-9]{32})\/(fields|events)$/;
export const coopReply=(value:unknown,status=200)=>Response.json(value,{status,headers:{
  "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
}});
const digest=(value:Buffer|string)=>createHash("sha256").update(value).digest();
const safeLikeness=(actual:Buffer,expected:Buffer)=>actual.length===expected.length&&timingSafeEqual(actual,expected);
const webhookKey=(key:string,org:string,id:string)=>createHmac("sha256",key).update("agromax/coop/webhook/v1/"+org+"/"+id).digest("hex");
const invalid=()=>new DomainError("COOP_EXTERNAL_AUTH","Entegrasyon kimliği doğrulanamadı.",401);
const notFound=()=>new DomainError("COOP_NOT_FOUND","Parsel veya entegrasyon kapsamda bulunamadı.",404);
const stamp=z.iso.datetime({offset:true});
const base={id:z.string().trim().min(1).max(100).regex(/^[a-zA-Z0-9._:-]+$/),field:coopId,
  geometry:z.string().regex(/^[a-f0-9]{64}$/),observedAt:stamp};
const event=z.discriminatedUnion("type",[
  z.object({...base,type:z.literal("erp.expense"),data:z.object({category:z.enum(["seed","nutrition","protection","fuel","labor","other"]),
    amountMinor:z.number().int().nonnegative().max(10_000_000_000),currency:z.string().regex(/^[A-Z]{3}$/),
    reference:z.string().trim().min(1).max(128)}).strict()}).strict(),
  z.object({...base,type:z.literal("weather.observation"),data:z.object({airTemperatureC:z.number().min(-90).max(70).optional(),
    precipitationMm:z.number().min(0).max(1000).optional(),relativeHumidityPct:z.number().min(0).max(100).optional(),
    windSpeedMps:z.number().min(0).max(150).optional(),station:z.string().trim().min(1).max(100),
  }).strict().refine(data=>Object.keys(data).length>1,"En az bir hava ölçümü gerekli.")}).strict(),
  z.object({...base,type:z.literal("machine.work"),data:z.object({machine:z.string().trim().min(1).max(100),
    activity:z.enum(["sowing","tillage","harvest","irrigation","inspection","other"]),
    durationMinutes:z.number().int().min(1).max(10080),areaHa:z.number().positive().max(100000).optional(),
    fuelLitres:z.number().min(0).max(100000).optional(),
  }).strict()}).strict(),
]);
const kindOf={"erp.expense":"erp","weather.observation":"weather","machine.work":"machine"} as const;

export async function createConnector(tx:SqlClient,secret:string,org:string,actor:string,input:z.infer<typeof newConnector>) {
  if (secret.length<32) throw new DomainError("COOP_SECRET_CONFIG","Entegrasyon anahtar altyapısı yapılandırılmamış.",503);
  if (input.field && !(await tx.query(`select 1 from farm_records where user_id=$1 and id=$2 and kind='field'
    and body::jsonb->>'deletedAt' is null and coalesce(body::jsonb->>'demo','false')<>'true'`,[org,input.field])).rows.length)
    throw notFound();
  await tx.query("select pg_advisory_xact_lock(hashtext($1))",["coop-connector:"+org]);
  const [count]=(await tx.query(`select count(*)::int as n from field_learning.coop_connectors
    where org_id=$1 and revoked_at is null and expires_at>now()`,[org])).rows;
  if (Number(count?.n)>=24) throw new DomainError("COOP_CONNECTOR_LIMIT","En fazla 24 etkin bağlantı oluşturulabilir.",429);
  const id=uid(),token=randomBytes(32).toString("base64url");
  const [created]=(await tx.query(`insert into field_learning.coop_connectors
    (org_id,id,field_id,label,kind,token_digest,created_by,expires_at)
    values($1,$2,$3,$4,$5,$6,$7,clock_timestamp()+$8::int*interval '1 day') returning expires_at as "expiresAt"`,
    [org,id,input.field,input.label,input.kind,digest(token).toString("hex"),actor,input.days])).rows;
  const path="/api/v1/cooperative/external/"+org+"/"+id;
  return {id,token,webhookKey:webhookKey(secret,org,id),expiresAt:created?.expiresAt,
    fieldsPath:path+"/fields",eventsPath:path+"/events"};
}
export async function integrationOverview(tx:SqlClient,org:string) {
  const connectors=(await tx.query(`select id,field_id as field,label,kind,created_at as "createdAt",
    expires_at as "expiresAt",revoked_at as "revokedAt",expires_at<=now() as expired from field_learning.coop_connectors
    where org_id=$1 order by (revoked_at is null and expires_at>now()) desc,created_at desc,id limit 80`,[org])).rows;
  const deliveries=(await tx.query(`select d.event_id as id,d.field_id as field,d.connector_id as connector,
    d.received_at as "receivedAt",d.entry as event,c.label from field_learning.coop_deliveries d
    join field_learning.coop_connectors c on (c.org_id,c.id)=(d.org_id,d.connector_id)
    where d.org_id=$1 order by d.received_at desc,d.event_id limit 40`,[org])).rows;
  return {connectors,deliveries};
}
export async function revokeConnector(tx:SqlClient,org:string,id:string) {
  const row=(await tx.query(`update field_learning.coop_connectors set revoked_at=coalesce(revoked_at,clock_timestamp())
    where org_id=$1 and id=$2 returning id`,[org,id])).rows[0];
  if (!row) throw notFound();
  return row;
}

export async function externalCoop(request:Request,store:Store,secret:string) {
  const url=new URL(request.url), match=url.pathname.match(integrationPattern);
  if (!match) return;
  const [,org,id,endpoint]=match as unknown as [string,string,string,"fields"|"events"];
  const read=endpoint==="fields";
  if (request.method!==(read?"GET":"POST"))
    throw new DomainError("METHOD_NOT_ALLOWED","Bu işlem desteklenmiyor.",405);
  const bearer=request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  const timestamp=request.headers.get("x-agromax-timestamp")??"";
  const signature=request.headers.get("x-agromax-signature")?.match(/^sha256=([a-f0-9]{64})$/)?.[1];
  if (secret.length<32 || (read?!bearer:!signature||!/^\d{10}$/.test(timestamp)||
    Math.abs(Date.now()-Number(timestamp)*1000)>300000)) throw invalid();
  if (!read && request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json")
    throw new DomainError("COOP_MEDIA_TYPE","Content-Type application/json kullanılmalı.",415);
  const payload=read?null:Buffer.from(await (await boundedRequest(request,32768)).arrayBuffer());
  if (payload) {
    const computed=createHmac("sha256",webhookKey(secret,org,id))
      .update(timestamp+"."+url.pathname+".").update(payload).digest();
    if (!safeLikeness(computed,Buffer.from(signature!,"hex"))) throw invalid();
  }
  const {offset}=z.object({offset:z.coerce.number().int().min(0).max(25000).default(0)}).strict()
    .parse(Object.fromEntries(url.searchParams));
  return coopScope(store,org,"",async tx=>{
    const [connector]=(await tx.query(`select c.field_id,c.kind,c.token_digest,c.created_by
      from field_learning.coop_connectors c join memberships m on m.organization_id=c.org_id and m.user_id=c.created_by
      where c.org_id=$1 and c.id=$2 and c.revoked_at is null and c.expires_at>now() and m.role in ('owner','manager')
      ${read?"for share of c, m":"for update of c for share of m"}`,[org,id])).rows;
    if (!connector || (read&&!safeLikeness(digest(bearer!),Buffer.from(String(connector.token_digest),"hex")))) throw invalid();
    if (read) {
      const rows=(await tx.query(`select id,body from farm_records
        where user_id=$1 and kind='field' and body::jsonb->>'deletedAt' is null and coalesce(body::jsonb->>'demo','false')<>'true'
        and ($2::text is null or id=$2) order by id limit 101 offset $3`,[org,connector.field_id,offset])).rows;
      return coopReply({fields:rows.slice(0,100).map(row=>{
        const parcel=JSON.parse(String(row.body));
        return {id:row.id,name:parcel.name,geometry:parcel.geometry?geometryHash(parcel.geometry):null};
      }),next:rows.length>100?offset+100:null});
    }
    if (url.search) throw new DomainError("COOP_QUERY","Webhook uç noktası sorgu parametresi almaz.",400);
    let input:unknown;
    try { input=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(payload!)); }
    catch { throw new DomainError("INVALID_JSON","Geçerli UTF-8 JSON gerekli.",400); }
    const parsed=event.parse(input);
    if (kindOf[parsed.type]!==connector.kind || connector.field_id && connector.field_id!==parsed.field) throw notFound();
    const hash=digest(payload!).toString("hex");
    const [prior]=(await tx.query(`select digest,received_at as "receivedAt" from field_learning.coop_deliveries
      where org_id=$1 and connector_id=$2 and event_id=$3`,[org,id,parsed.id])).rows;
    if (prior) {
      if (prior.digest!==hash) throw new DomainError("COOP_EVENT_CONFLICT","Olay kimliği farklı içerikle gönderilmiş.",409);
      return coopReply({id:parsed.id,receivedAt:prior.receivedAt,replayed:true});
    }
    const [field]=(await tx.query(`select body from farm_records where user_id=$1 and id=$2
      and kind='field' and body::jsonb->>'deletedAt' is null and coalesce(body::jsonb->>'demo','false')<>'true' for share`,[org,parsed.field])).rows;
    const boundary=field&&JSON.parse(String(field.body)).geometry;
    if (!boundary) throw notFound();
    if (geometryHash(boundary)!==parsed.geometry)
      throw new DomainError("COOP_GEOMETRY_CHANGED","Olay güncel parsel sınırıyla eşleşmiyor.",409);
    if (Date.parse(parsed.observedAt)>Date.now()+300000)
      throw new DomainError("COOP_EVENT_TIME","Gözlem zamanı gelecekte olamaz.",422);
    const [quota]=(await tx.query(`select count(*)::int as n from (select 1 from field_learning.coop_deliveries
      where org_id=$1 and connector_id=$2 and received_at>now()-interval '1 minute' limit 120) bounded`,[org,id])).rows;
    if (Number(quota?.n)>=120) return Response.json({code:"COOP_RATE_LIMIT",error:"Dakika sınırı doldu."},
      {status:429,headers:{"Retry-After":"60","Cache-Control":"no-store"}});
    const [saved]=(await tx.query(`insert into field_learning.coop_deliveries(org_id,connector_id,event_id,field_id,digest,entry)
      values($1,$2,$3,$4,$5,$6::jsonb) returning received_at as "receivedAt"`,[org,id,parsed.id,parsed.field,hash,JSON.stringify(parsed)])).rows;
    return coopReply({id:parsed.id,receivedAt:saved?.receivedAt,replayed:false},201);
  });
}
