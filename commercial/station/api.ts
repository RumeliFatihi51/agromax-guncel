import {readInsights} from "../operations/insight-read";
import {z} from "zod";
import type {WorkspaceRequest} from "../core/api";
import {DomainError} from "../core/errors";
import {requirePermission,uid} from "../organizations/service";
import {scoped,verifyScope} from "../terra-brain/service";
import {fingerprint} from "../terra-brain/kernel";
import {geometryBounds} from "../../shared/spatial.js";
import {configSchema,eventSchema,geometry,network,stationMethod,type Config} from "./model";
import {followingSlot,project,readinessFor,rehearsalTelemetry,runColumns,saveRun,stationColumns,type Manifest,type Station} from "./service";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/station-mesh(?:\/([a-f0-9]{32})(?:\/(rehearse|runs)(?:\/([a-f0-9]{32}))?)?)?$/;
const save=z.object({geometry,expected:z.number().int().positive().optional(),config:configSchema}).strict();
const simulation=z.object({geometry,version:z.number().int().positive(),minutes:z.number().int().min(5).max(90),
  events:z.array(eventSchema).max(20)}).strict();
const fail=(message:string,status=422)=>new DomainError("STATION_MESH",message,status);
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
type Bounds=ReturnType<typeof geometryBounds>;
function example(bounds:Bounds):Config{
  const [west,south,east,north]=bounds;
  const at=(x:number,y:number):[number,number]=>[west+(east-west)*x,south+(north-south)*y];
  const position=at(.10,.17);
  const node=(id:string,name:string,kind:Config["nodes"][number]["kind"],x:number,y:number,battery:number)=>
    ({id,name,kind,point:at(x,y),battery,online:true});
  const link=(from:string,to:string,rssi:number,snr:number,loss:number,latencyMs:number)=>({from,to,rssi,snr,loss,latencyMs});
  return {name:"Parsel kenarı istasyonu",position,assets:[],lid:"closed",wind:3.6,windLimit:10,rainLock:false,temperature:19,humidity:63,
    battery:82,reserve:32,capacityWh:2400,solarW:125,idleW:17,chargerW:540,maintenance:false,backhaul:true,network:"mesh",
    nodes:[node("dock","İstasyon","station",.10,.17,82),node("relay-a","Kuzey rölesi","relay",.38,.74,87),node("relay-b","Güney rölesi","relay",.48,.30,79),
      node("gate-a","Birincil geçit","gateway",.90,.80,96),node("gate-b","Yedek geçit","gateway",.90,.20,92),node("soil","Toprak sensörü","sensor",.65,.55,64),
      node("weather","Hava sensörü","sensor",.25,.55,74)],
    links:[link("dock","relay-a",-82,11,.02,63),link("relay-a","gate-a",-84,9,.025,62),link("dock","relay-b",-93,6,.05,89),
      link("relay-b","gate-b",-94,5,.045,85),link("soil","relay-a",-92,7,.025,72),link("soil","relay-b",-99,3,.07,81),
      link("weather","relay-a",-88,11,.035,55),link("weather","relay-b",-98,5,.055,83)]};
}
export async function stationRoutes({path,method,context,options,body}:WorkspaceRequest){
  const matched=route.exec(path);if(!matched)return;
  const field=matched[1]!,station=matched[2],action=matched[3],run=matched[4],write=method==="POST";
  if((method!=="GET"&&!write)||(write&&action==="runs")||(!write&&action==="rehearse")||(action==="runs"&&!run))throw fail("İşlem desteklenmiyor.",405);
  if(context.actor.guest||context.actor.authentication==="legacy-session")throw fail("İşletme hesabı gerekli.",403);
  requirePermission(context,write?(action==="rehearse"?"record.write":"organization.manage"):"read");
  const org=context.organization.id,actor=context.actor.id,scope={org,actor,field,legacy:false};
  const change=write&&action!=="rehearse"?save.parse(body):null;
  const rehearsal=write&&action==="rehearse"?simulation.parse(body):null;
  return scoped(options.store,org,async tx=>{
    const parcel=await verifyScope(tx,scope,change?.geometry??rehearsal?.geometry,write);
    if(!parcel.geometry)throw fail("Kayıtlı parsel sınırı gerekli.");
    const version=parcel.geometryVersion,bounds=geometryBounds(parcel.geometry);
    const [west,south,east,north]=bounds;
    const params=[org,field],lock=write?" for update":"";
    if(write&&!station)await tx.query("select id from organizations where id=$1 for no key update",[org]);
    const [current]=station?(await tx.query(`select ${stationColumns} from field_learning.field_stations
      where org_id=$1 and field_id=$2 and id=$3${lock}`,[...params,station])).rows as unknown as Station[]:[];
    if(station&&!current)throw fail("İstasyon bulunamadı.",404);
    if(change){
      const config=change.config;
      const outside=([x,y]:[number,number])=>x<west-.02||x>east+.02||y<south-.02||y>north+.02;
      const dock=config.nodes.find(node=>node.kind==="station");
      if(outside(config.position)||config.nodes.some(node=>outside(node.point))||!dock||outside(dock.point)||
        dock.point[0]!==config.position[0]||dock.point[1]!==config.position[1])throw fail("İstasyon ve ağ düğümleri parsel çevresinde bulunmalı. İstasyon düğümü konumla aynı olmalı.");
      const mapping=(await tx.query(`select id,data from field_learning.fleet_assets where org_id=$1 and id=any($2::text[])`,[org,config.assets])).rows;
      if(mapping.length!==config.assets.length||mapping.some(row=>{const data=row.data as {fields?:string[]};return data.fields?.length&&!data.fields.includes(field);}))
        throw fail("Bağlı filo kaydı bulunamadı.",404);
      if(config.daily){
        const check=await readinessFor(tx,org,field,version,config,config.daily.asset,config.daily.fleet??null);
        if(!check.eligible)throw fail("Takvim için bu parsele uygun keşif aracı ve geçerli 4.2 planı seç.",409);
      }
      const next=config.daily?followingSlot(Date.now(),config.daily.time):null;
      if(current){
        if(change.expected!==current.version)throw fail("İstasyon sürümü değişti.",409);
        await tx.query(`update field_learning.field_stations set config=$4::jsonb,geometry=$5,actor_id=$6,version=version+1,
          next_at=$7,updated_at=clock_timestamp() where org_id=$1 and field_id=$2 and id=$3`,
          [...params,station,JSON.stringify(config),version,actor,next]);
        return reply({id:station,version:current.version+1,nextAt:next});
      }
      const count=Number((await tx.query("select count(*) as count from field_learning.field_stations where org_id=$1",[org])).rows[0]?.count);
      if(count>=100)throw fail("İşletme istasyon sınırı doldu.",429);
      const key=uid();
      await tx.query(`insert into field_learning.field_stations(org_id,field_id,id,actor_id,geometry,config,next_at)
        values($1,$2,$3,$4,$5,$6::jsonb,$7)`,[...params,key,actor,version,JSON.stringify(config),next]);
      return reply({id:key,version:1,nextAt:next},201);
    }
    if(rehearsal&&current){
      if(current.geometry!==version||current.version!==rehearsal.version)throw fail("İstasyon veya parsel sürümü değişti.",409);
      for(const event of rehearsal.events)if(event.change.kind==="node"){
        const key=event.change.node;
        if(!current.config.nodes.some(node=>node.id===key))throw fail("Ağ düğümü bulunamadı.",404);
      }
      const {config,...telemetry}=await rehearsalTelemetry(current).snapshot(current.id);
      const manifest:Manifest={station:current.id,method:stationMethod,version:current.version,geometry:version,config,telemetry,
        minutes:rehearsal.minutes,events:rehearsal.events,slot:null,fleet:null,asset:null};
      const result=await saveRun(tx,scope,manifest);
      return reply({...result,config:manifest.config,telemetry:manifest.telemetry},result.replayed?200:201);
    }
    if(run&&current){
      const [record]=(await tx.query(`select ${runColumns},manifest from field_learning.station_rehearsals
        where org_id=$1 and field_id=$2 and station_id=$3 and id=$4`,[...params,station,run])).rows;
      if(!record)throw fail("Prova bulunamadı.",404);
      const result=project(record.manifest as Manifest);
      if(fingerprint(record.manifest)!==record.digest||fingerprint(result)!==(record.summary as {resultDigest:string}).resultDigest)
        throw fail("Arşiv doğrulanamadı.",409);
      const manifest=record.manifest as Manifest;
      return reply({record,result,config:manifest.config,telemetry:manifest.telemetry,fleet:manifest.fleet});
    }
    if(current){
      const runs=(await tx.query(`select ${runColumns} from field_learning.station_rehearsals where org_id=$1 and field_id=$2 and station_id=$3
        order by created_at desc,id desc limit 25`,[...params,station])).rows;
      return reply({station:current,current:current.geometry===version,routes:network(current.config),runs});
    }
    const stations=(await tx.query(`select ${stationColumns} from field_learning.field_stations where org_id=$1 and field_id=$2 order by updated_at desc,id`,params)).rows;
    const assets=(await tx.query(`select id,version,data->>'name' name,data->>'kind' kind from field_learning.fleet_assets
      where org_id=$1 and (jsonb_array_length(data->'fields')=0 or (data->'fields') ? $2) order by updated_at desc limit 80`,params)).rows;
    const plans=(await tx.query(`select id,manifest#>>'{intent,title}' title from field_learning.fleet_plans
      where org_id=$1 and result->>'state'='scheduled' and exists(select 1 from jsonb_array_elements(manifest->'targets') item
        where item->>'field'=$2 and item->>'geometry'=$3 and item->>'operation'='inspect')
      order by created_at desc limit 40`,[...params,version])).rows;
    const [sync]=(await tx.query(`select count(*)::int count,max(synced_at) as latest from field_learning.scout_entries
      where org_id=$1 and field_id=$2`,params)).rows;
    const frostTasks=(await tx.query("select id,state,data,proposal_id,updated_at from field_learning.automation_actions where org_id=$1 and field_id=$2 and geometry=$3 and kind='frost_scout' order by updated_at desc limit 20",[...params,version])).rows;
    return reply({frostTasks,advisories:await readInsights(tx,org,field,version,["microclimate","fleet"]),geometry:version,bounds,stations,assets,plans,sync,template:example(bounds),routes:network(example(bounds)),canConfigure:context.role==="owner"||context.role==="manager",
      canRehearse:context.role!=="viewer",simulationOnly:true});
  },!write);
}
