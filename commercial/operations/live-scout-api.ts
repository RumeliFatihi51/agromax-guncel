import {canReadDesktopDemoArchive} from "../desktop-demo-archive.js";
import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import type { SqlClient } from "../db/store";
import { requirePermission } from "../organizations/service";
import { scoped,verifyScope } from "../terra-brain/service";
import { fingerprint } from "../terra-brain/kernel";
import { fieldScope } from "../field-learning/zone-twin/zones";
import { businessDay } from "./farm-planner";
import { containsPoint } from "../../shared/spatial.js";
import { localVisionOrigin } from "../../shared/vision-route.js";
import { insertApplicationDraft,recordApplicationEvent } from "./application-api";
import { prepareApplication } from "./application-plan";
import { asDate,coordinate,invalid,loadVisionEvidence,rehearsalFinding,type Batch } from "./live-scout-evidence";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/live-scout(?:\/([a-f0-9]{32}))?$/;
const index="org_id=$1 and field_id=$2";
const identifier=z.string().regex(/^[a-f0-9]{32}$/);
const start=z.object({mutation:identifier,geometry:z.string().regex(/^[a-f0-9]{64}$/),
  label:z.string().trim().min(3).max(80),mode:z.enum(["observation","rehearsal"])}).strict();
const mutation={mutation:identifier,version:z.number().int().positive()};
const approve={...mutation,batch:identifier,feature:z.number().int().min(0).max(49),confirmation:z.literal(true)};
const action=z.discriminatedUnion("action",[
  z.object({...mutation,action:z.literal("pulse"),at:z.iso.datetime(),battery:z.number().min(0).max(100).nullable(),online:z.boolean(),
    point:coordinate.nullable()}).strict(),
  z.object({...mutation,action:z.literal("advance")}).strict(),
  z.object({...mutation,action:z.literal("evidence"),job:identifier}).strict(),
  z.object({...approve,action:z.literal("rehearse"),kind:z.enum(["spot_review","water_review"])}).strict(),
  z.object({...approve,action:z.literal("draft"),note:z.string().trim().min(5).max(240)}).strict(),
  z.object({...mutation,action:z.literal("close")}).strict(),
]);
type Pulse={at:string;point:[number,number]|null;online:boolean;battery:number|null;inside:boolean;slots?:number};
type Session={id:string;geometry:string;label:string;mode:"observation"|"rehearsal";state:"open"|"closed";
  version:number;stage:number;started_at:Date;actor_id:string;pulse:Pulse|null;application_id:string|null};
type Event={id:string;version:number;at:Date;payload:{kind:string;batch?:Batch}};
const header="id,geometry,label,mode,state,version,stage,started_at,actor_id,pulse,application_id";
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const refError=()=>invalid("Bu parselde keşif kaydı bulunamadı.",404);
const live=(pulse:Pulse|null,now:Date)=>!!pulse?.online&&now.getTime()-Date.parse(pulse.at)<=45_000;
const overview=(row:Session,geometry:string,now:Date)=>{
  const {actor_id:_,...data}=row;
  return {...data,current:row.geometry===geometry,connected:row.state==="open"&&row.geometry===geometry&&live(row.pulse,now)};
};
async function archivedLinks(tx:SqlClient,params:string[],plan:string) {
  const [application]=(await tx.query(`select id,state,version from field_learning.application_plans where ${index} and id=$3`,
    [...params,plan])).rows;
  const reports=(await tx.query(`select r.id,r.kind from field_learning.roi_mrv_reports r where ${index} and r.kind='mrv'
    and exists (select 1 from jsonb_array_elements(r.manifest->'applied') item where item->>'id'=$3)
    order by r.created_at desc limit 12`,[...params,plan])).rows;
  return {application,reports};
}

export async function liveScoutRoutes({path,method,url,context,options,body}:WorkspaceRequest) {
  const matched=route.exec(path);
  if(!matched)return;
  if(context.actor.guest||context.actor.authentication==="legacy-session")throw refError();
  if(method!=="GET"&&method!=="POST"||url.search)throw invalid("İstek desteklenmiyor.",405);
  const write=method==="POST",field=matched[1]!,id=matched[2];
  const command=write&&id?action.parse(body):null;
  const opening=write&&!id?start.parse(body):null;
  const review=command?.action==="draft"||command?.action==="rehearse";
  requirePermission(context,review?"organization.manage":write?"record.write":"read");
  const org=context.organization.id,actor=context.actor.id,params=[org,field];
  return scoped(options.store,org,async tx=>{
    if(opening||command?.action==="draft")
      await tx.query("select id from organizations where id=$1 for no key update",[org]);
    const parcel=await verifyScope(tx,{org,actor,field,legacy:false},opening?.geometry,write);
    if(!parcel.geometry||(parcel.demo&&!canReadDesktopDemoArchive(context.actor,method))||(parcel as {synthetic?:boolean}).synthetic)throw refError();
    const clock=(await tx.query("select clock_timestamp() as time")).rows[0]!;
    const now=asDate(clock.time);
    const geometry=parcel.geometryVersion;
    if(opening){
      const [existing]=(await tx.query(`select ${header} from field_learning.live_scout_sessions where ${index} and id=$3`,
        [...params,opening.mutation])).rows as unknown as Session[];
      if(existing){
        if(existing.actor_id!==actor||existing.geometry!==geometry||existing.mode!==opening.mode||existing.label!==opening.label)
          throw invalid("Bu istek kimliği başka oturum için kullanıldı.",409);
        return reply({id:existing.id,replayed:true});
      }
      const [limit]=(await tx.query(`select count(*)::int as n from field_learning.live_scout_sessions where ${index}
        and (state='open' or started_at>$3::timestamptz-interval '1 day')`,[...params,now])).rows;
      if(Number(limit?.n)>=40)throw invalid("Parselin oturum sınırına ulaşıldı.",409);
      await tx.query(`insert into field_learning.live_scout_sessions(org_id,field_id,id,geometry,actor_id,label,mode)
        values($1,$2,$3,$4,$5,$6,$7)`,[...params,opening.mutation,geometry,actor,opening.label,opening.mode]);
      return reply({id:opening.mutation},201);
    }
    if(!id) {
      const rows=(await tx.query(`select ${header} from field_learning.live_scout_sessions where ${index}
        order by started_at desc,id desc limit 30`,params)).rows as unknown as Session[];
      return reply({geometry,items:rows.map(row=>overview(row,geometry,now)),
        canWrite:["owner","manager","worker"].includes(context.role),canReview:["owner","manager"].includes(context.role)});
    }
    const keys=[...params,id];
    const [row]=(await tx.query(`select ${header} from field_learning.live_scout_sessions where ${index} and id=$3
      ${command?"for update":""}`,keys)).rows as unknown as Session[];
    if(!row)throw refError();
    if(!command){
      const events=(await tx.query(`select mutation as id,version,created_at as at,payload
        from field_learning.live_scout_events where ${index} and session_id=$3 and payload->>'kind'<>'pulse'
        order by version desc limit 80`,keys)).rows;
      const links=row.application_id?await archivedLinks(tx,params,row.application_id):null;
      return reply({session:overview(row,geometry,now),events,links});
    }
    const hash=fingerprint(command);
    const [existing]=(await tx.query(`select hash,actor_id,payload from field_learning.live_scout_events
      where ${index} and session_id=$3 and mutation=$4`,[...keys,command.mutation])).rows;
    if(existing){
      if(existing.hash!==hash||existing.actor_id!==actor)throw invalid("Bu istek kimliği başka işlem için kullanıldı.",409);
      return reply({event:existing.payload,replayed:true});
    }
    if(row.state!=="open"||command.version!==row.version)throw invalid("Oturum değişti. Güncel akışı aç.",409);
    if(row.geometry!==geometry&&command.action!=="close")throw invalid("Parsel sınırı değişti. Yeni oturum başlat.",409);
    if(row.version>=600&&command.action!=="close")throw invalid("Oturum kayıt sınırına ulaşıldı.",409);
    let event:Record<string,unknown>;
    let {pulse,stage,application_id:application}=row;
    let state:Session["state"]=row.state;
    if(command.action==="close"){
      state="closed";
      event={kind:"close"};
    }else if(command.action==="pulse"){
      if(row.mode!=="observation")throw invalid("Prova telemetrisi sunucu tarafından üretilir.",409);
      const observed=Date.parse(command.at);
      if(observed>now.getTime()+5000||observed<now.getTime()-45000||pulse&&observed<=Date.parse(pulse.at))
        throw invalid("Telemetri eski, ileri tarihli veya sıra dışı.",409);
      pulse={at:command.at,online:command.online,point:command.point,battery:command.battery,
        inside:!!command.point&&containsPoint(parcel.geometry,command.point)};
      event={kind:"pulse",pulse};
    }else if(command.action==="advance"){
      if(row.mode!=="rehearsal"||stage>=6)throw invalid("İlerletilebilir prova adımı yok.",409);
      stage++;
      const batch=stage===1||stage===2?rehearsalFinding(parcel.geometry,stage):null;
      const point=batch?.findings[0]?.point??pulse?.point??null;
      pulse={at:now.toISOString(),online:stage!==3,point,battery:stage===5?19:78,
        inside:stage!==5&&!!point&&containsPoint(parcel.geometry,point),slots:stage===5?0:2};
      event={kind:batch?"finding":"rehearsal-step",stage,...(batch?{batch}:{}),pulse};
    }else if(command.action==="evidence"){
      if(row.mode!=="observation"||!localVisionOrigin(url))throw invalid("İşçi çıktısını yerel gözlem oturumunda aç.",409);
      const duplicate=(await tx.query(`select 1 from field_learning.live_scout_events where ${index}
        and session_id=$3 and payload #>> '{batch,source}'=$4 limit 1`,[...keys,command.job])).rows.length;
      if(duplicate)throw invalid("Bu görüntü işi bu oturumda zaten kayıtlı.",409);
      const scope=fieldScope(org,field,actor,JSON.stringify(parcel));
      const batch=await loadVisionEvidence(tx,params,geometry,scope.parcel,command.job,asDate(row.started_at),now);
      event={kind:"finding",batch};
    }else{
      const [entry]=(await tx.query(`select mutation as id,version,created_at as at,payload from field_learning.live_scout_events
        where ${index} and session_id=$3 and mutation=$4 and payload->>'kind'='finding'`,[...keys,command.batch])).rows as unknown as Event[];
      const finding=entry?.payload.batch?.findings[command.feature];
      if(!entry||!finding||!containsPoint(parcel.geometry,finding.point))throw invalid("Geçerli parsel içi bulguyu seç.");
      if(!live(pulse,now)||!pulse?.inside||pulse.battery===null||pulse.battery<25)throw invalid("Bağlantı, sınır veya batarya kontrolü onayı durdurdu.",409);
      if(now.getTime()-asDate(entry.at).getTime()>30*60_000)throw invalid("Bu bulgu için yeni saha kontrolü gerekli.",409);
      if(command.action==="rehearse"){
        if(row.mode!=="rehearsal"||!pulse.slots)throw invalid("Prova kapasitesi veya oturum türü uygun değil.",409);
        const repeated=(await tx.query(`select 1 from field_learning.live_scout_events where ${index} and session_id=$3
          and payload->>'kind'='rehearsed' and payload->>'batchId'=$4 and payload->>'feature'=$5`,
          [...keys,command.batch,String(command.feature)])).rows.length;
        if(repeated)throw invalid("Bu nokta için prova onayı zaten kaydedildi.",409);
        pulse={...pulse,slots:pulse.slots-1};
        event={kind:"rehearsed",batchId:command.batch,feature:command.feature,scenario:command.kind,
          checks:["signal","boundary","reserve","operator"],checkpoints:["observation","operator_review","rehearsal_complete"]};
      }else{
        if(row.mode!=="observation"||application)throw invalid("Yalnızca yeni saha gözlemi 2A kontrol taslağına bağlanabilir.",409);
        const current=fieldScope(org,field,actor,JSON.stringify(parcel)), day=businessDay(now);
        const plan=prepareApplication({name:"Keşif saha kontrolü · "+row.label.slice(0,65),kind:"scouting",day,currency:"TRY",
          zones:[{zone:"parcel",activity:command.note,rate:null,costMinor:null,evidenceDay:day,reference:"live-scout:"+id+":"+command.batch}]},
          [{id:"parcel",name:parcel.name,geometry:current.parcel,areaM2:current.areaM2}],current.parcel,day);
        const created=await insertApplicationDraft(tx,params,geometry,plan);
        application=created.id;
        await recordApplicationEvent(tx,params,created,command.mutation,actor,"create",hash);
        event={kind:"drafted",id:application,batchId:command.batch,feature:command.feature};
      }
    }
    await tx.query(`update field_learning.live_scout_sessions set state=$4,stage=$5,pulse=$6::jsonb,application_id=$7,
      version=version+1 where ${index} and id=$3`,[...keys,state,stage,pulse?JSON.stringify(pulse):null,application]);
    await tx.query(`insert into field_learning.live_scout_events(org_id,field_id,session_id,mutation,version,actor_id,hash,payload)
      values($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,[...keys,command.mutation,row.version+1,actor,hash,JSON.stringify(event)]);
    return reply({event,version:row.version+1});
  });
}
