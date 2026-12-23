import type {SqlClient,Store} from "../db/store";
import {uid} from "../organizations/service";
import {fingerprint} from "../terra-brain/kernel";
import {scoped,verifyScope} from "../terra-brain/service";
import {assetInput,type Manifest as FleetManifest,type Schedule} from "../operations/fleet-compiler";
import {rehearse,stationMethod,type Config,type Event,type Readiness,type StationTelemetryAdapter} from "./model";

export const stationColumns='id,geometry,config,version,next_at as "nextAt",updated_at as "updatedAt"';
export const runColumns='id,mode,slot,digest,summary,scout_id as "scoutId",created_at as "createdAt"';
export type Station={id:string;geometry:string;version:number;config:Config;updatedAt:Date|string;nextAt:Date|string|null};
export type Manifest={method:typeof stationMethod;station:string;version:number;geometry:string;config:Config;minutes:number;events:Event[];
  readiness?:Readiness;telemetry?:{source:string;observedAt:string};fleet:string|null;asset:string|null;slot:string|null};
export function rehearsalTelemetry(station:Station):StationTelemetryAdapter{
  return {mode:"rehearsal",async snapshot(id){
    if(id!==station.id)throw Error("Station telemetry scope mismatch.");
    return {source:"configured-rehearsal",observedAt:new Date(station.updatedAt).toISOString(),config:station.config};
  }};
}
const dayMs=86_400_000,offset=3*3600_000;
export function followingSlot(after:number,time:string){
  const [hour,minute]=time.split(":").map(Number);
  const day=Math.floor((after+offset)/dayMs);
  const slot=day*dayMs-offset+hour!*3600_000+minute!*60_000;
  return new Date(slot>after?slot:slot+dayMs).toISOString();
}
export async function readinessFor(tx:SqlClient,org:string,field:string,revision:string,config:Config,assetId:string,fleet:string|null){
  const unavailable=(reason:string):Readiness=>({eligible:false,flightWh:0,windLimit:config.windLimit,reason});
  const [row]=(await tx.query("select data,version from field_learning.fleet_assets where org_id=$1 and id=$2",[org,assetId])).rows;
  if(!row||!config.assets.includes(assetId))return unavailable("asset_lock");
  const asset=assetInput.safeParse(row.data);
  if(!asset.success||asset.data.kind!=="survey_drone"||!asset.data.enabled||asset.data.energyUnit!=="kWh"||
    asset.data.fields.length&&!asset.data.fields.includes(field))return unavailable("asset_lock");
  const ready={eligible:true,flightWh:Math.max(1,asset.data.drainPerHour*1_000*(config.daily?.minutes??22)/60),windLimit:asset.data.maxWind};
  if(!fleet)return ready;
  const [plan]=(await tx.query("select manifest,result,digest,result_digest from field_learning.fleet_plans where org_id=$1 and id=$2",[org,fleet])).rows;
  if(!plan||fingerprint(plan.result)!==plan.result_digest||fingerprint(plan.manifest)!==plan.digest)return unavailable("fleet_lock");
  const manifest=plan.manifest as FleetManifest,schedule=plan.result as Schedule;
  const targets=manifest.targets.filter(target=>target.field===field&&target.geometry===revision&&target.operation==="inspect");
  const slots=schedule.segments.filter(slot=>slot.asset===assetId&&targets.some(target=>target.id===slot.target));
  const frozenAsset=manifest.assets.find(item=>item.id===assetId);
  if(!slots.length||schedule.state!=="scheduled"||frozenAsset?.version!==Number(row.version))return unavailable("fleet_lock");
  const plannedMinutes=Math.max(...slots.map(slot=>slot.to))-Math.min(...slots.map(slot=>slot.from));
  if(config.daily&&plannedMinutes>config.daily.minutes)return unavailable("fleet_duration");
  return {...ready,flightWh:slots.reduce((sum,slot)=>sum+slot.energy*1000,0)};
}
export function project(manifest:Manifest){
  return rehearse(manifest.config,{minutes:manifest.minutes,events:manifest.events,
    ...(manifest.readiness?{readiness:manifest.readiness}:{})});
}
export async function saveRun(tx:SqlClient,scope:{org:string;field:string;actor:string},manifest:Manifest,createScout=false){
  const result=project(manifest),digest=fingerprint(manifest),params=[scope.org,scope.field,manifest.station];
  const [prior]=(await tx.query(`select ${runColumns} from field_learning.station_rehearsals where org_id=$1 and field_id=$2
    and station_id=$3 and (digest=$4 or slot=$5) limit 1`,[...params,digest,manifest.slot])).rows;
  if(prior)return {record:prior,result,replayed:true};
  const key=uid(),scoutId=createScout&&result.dispatchMinute!==null?key:null;
  if(scoutId)await tx.query(`insert into field_learning.live_scout_sessions
    (org_id,field_id,id,geometry,actor_id,label,mode,state)
    values($1,$2,$3,$4,$5,$6,'rehearsal','closed')`,
    [scope.org,scope.field,scoutId,manifest.geometry,scope.actor,("İstasyon provası · "+manifest.config.name).slice(0,80)]);
  const summary={phase:result.phase,queuedOffline:result.queuedOffline,dispatchMinute:result.dispatchMinute,actions:result.actions,
    timeline:result.timeline,resultDigest:fingerprint(result)};
  const [record]=(await tx.query(`insert into field_learning.station_rehearsals(org_id,field_id,station_id,id,digest,mode,slot,manifest,summary,scout_id)
    values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10) returning ${runColumns}`,
    [...params,key,digest,manifest.slot?"calendar":"manual",manifest.slot,JSON.stringify(manifest),JSON.stringify(summary),scoutId])).rows;
  return {record,result,replayed:false};
}
export async function workStations(store:Store,org:string,now=new Date()){
  return scoped(store,org,async tx=>{
    const rows=(await tx.query(`select ${stationColumns},field_id,actor_id from field_learning.field_stations
      where org_id=$1 and next_at<=$2 order by next_at,id limit 12 for update skip locked`,[org,now])).rows as unknown as
      (Station&{field_id:string;actor_id:string})[];
    for(const row of rows){
      const daily=row.config.daily!;
      const scope={org,field:row.field_id,actor:row.actor_id,legacy:false};
      const slot=new Date(row.nextAt!).toISOString();
      const next=followingSlot(now.valueOf(),daily.time);
      let current=false;
      try{
        const parcel=await verifyScope(tx,scope,row.geometry,false,true);
        current=!!parcel.geometry;
      }catch(error){
        if(!(error instanceof Error&&"status" in error&&[403,404,409].includes(Number(error.status))))throw error;
      }
      const expired=now.valueOf()-Date.parse(slot)>15*60_000;
      const readiness=!current||expired?{eligible:false,flightWh:0,windLimit:row.config.windLimit,reason:current?"calendar_expired":"scope_changed"}:
        await readinessFor(tx,org,row.field_id,row.geometry,row.config,daily.asset,daily.fleet??null);
      const {config,...telemetry}=await rehearsalTelemetry(row).snapshot(row.id);
      await saveRun(tx,scope,{method:stationMethod,station:row.id,version:row.version,geometry:row.geometry,config,telemetry,
        minutes:daily.minutes,events:[],asset:daily.asset,fleet:daily.fleet??null,slot,readiness},current);
      await tx.query("update field_learning.field_stations set next_at=$4 where org_id=$1 and field_id=$2 and id=$3",
        [org,row.field_id,row.id,current?next:null]);
    }
    return rows.length;
  });
}
