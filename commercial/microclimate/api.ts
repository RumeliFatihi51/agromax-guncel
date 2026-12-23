
import {z} from "zod";
import {canReadDesktopDemoArchive} from "../desktop-demo-archive";
import {containsPoint} from "../../shared/spatial.js";
import {validateGeometry} from "../../shared/geometry.js";
import type {WorkspaceRequest} from "../core/api";
import {DomainError} from "../core/errors";
import {requirePermission,uid} from "../organizations/service";
import {fingerprint} from "../terra-brain/kernel";
import {scoped,verifyScope} from "../terra-brain/service";
import {buildSurface,demRaster,droneRaster} from "../terrain/physics-surface";
import type {DashboardSummary,RunManifest} from "./store";
import {latestEnvironment,projectRun,columns,runSummary} from "./store";
import {climateMethod,cubeMethod,dayMs,quarter,type Weather} from "./model";
import {contributedObservations,droneObservations,importedObservation,opticalObservations,sensorObservations,sensorSeries,sourceDigest,stationFor} from "./sources";
import type {Dataset} from "../terrain/jobs";
import type {PhysicsManifest} from "../terrain/physics-model";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/environment(?:\/(climate|cube|observation)(?:\/([a-f0-9]{32}))?)?$/;
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const inputs=z.object({geometry:hash,cutoff:z.iso.datetime({offset:true}).optional()});
const climateInput=inputs.extend({hours:z.number().int().min(3).max(24).default(12),threshold:z.number().min(-10).max(8).default(0),
  terrain:z.union([z.literal("archive"),z.literal("dem"),z.string().regex(/^[a-f0-9]{32}$/)]).default("archive"),
  rehearsal:z.enum(["frost","hail"]).optional()}).strict();
const cubeInput=inputs.extend({days:z.number().int().min(1).max(14).default(7),
  sources:z.array(z.enum(["optical","sar","drone","sensor"])).min(1).max(4).default(["optical","sar","drone","sensor"])}).strict();
const fail=(message:string,status=422)=>new DomainError("ENVIRONMENT",message,status);
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private,no-store"}});
const number=(v:unknown,min:number,max:number)=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max?v:null;
const inFlight=new Set<string>();

export async function environmentRoutes({path,method,body,context,options}:WorkspaceRequest){
  const match=route.exec(path);
  if(!match)return;
  const field=match[1]!,kind=match[2],id=match[3],write=method==="POST";
  if((method!=="GET"&&!write)||write&&(!kind||id)||method==="GET"&&kind==="observation")throw fail("İşlem desteklenmiyor.",405);
  if(context.actor.authentication==="legacy-session"||context.actor.guest&&write)throw fail("İşletme hesabı gerekli.",403);
  const localArchive=canReadDesktopDemoArchive(context.actor,"GET");
  requirePermission(context,write?(kind==="observation"||localArchive?"record.write":"calculate"):"read");
  const org=context.organization.id,actor=context.actor.id,store=options.store,scope={org,field,actor,legacy:false};
  const clock=new Date();
  if(write&&kind==="observation"){
    const input=importedObservation.parse(body),digest=sourceDigest(input);
    return scoped(store,org,async tx=>{
      const parcel=await verifyScope(tx,scope,input.geometry,true),shape=validateGeometry(parcel.geometry).geometry;
      if(parcel.demo)throw fail("Arşiv kanıtı içe aktarmak için kayıtlı işletme parseli seç.");
      if(Date.parse(input.observedAt)>clock.valueOf()||input.point&&!containsPoint(shape,input.point))
        throw fail("Gözlem zamanı ileride veya nokta parsel dışında.");
      await tx.query("select id from organizations where id=$1 for no key update",[org]);
      const items=(await tx.query("select id,digest from field_learning.environment_observations where org_id=$1 and field_id=$2 and (digest=$3 or available_at>clock_timestamp()-interval '1 day') limit 301",[org,field,digest])).rows;
      const prior=items.find(item=>item.digest===digest);
      if(prior)return reply({id:prior.id,replayed:true});
      if(items.length>=300)throw fail("Günlük gözlem sınırı doldu.",429);
      const key=uid();
      await tx.query(`insert into field_learning.environment_observations(org_id,field_id,id,geometry,captured_at,payload,digest,actor_id,available_at)
        values($1,$2,$3,$4,$5,$6::jsonb,$7,$8,date_trunc('milliseconds',clock_timestamp()))`,[org,field,key,input.geometry,input.observedAt,JSON.stringify(input),digest,actor]);
      return reply({id:key,replayed:false},201);
    });
  }
  if(!write)return scoped(store,org,async tx=>{
    const parcel=await verifyScope(tx,scope);
    if(!parcel.geometry)throw fail("Kayıtlı parsel sınırı gerekli.");
    if(id){
      const [record]=(await tx.query(`select ${columns},manifest from field_learning.environment_runs
        where org_id=$1 and field_id=$2 and kind=$3 and id=$4`,[org,field,kind,id])).rows;
      if(!record)throw fail("Çalışma bulunamadı.",404);
      const manifest=record.manifest as RunManifest;
      if(fingerprint(manifest)!==record.digest)throw fail("Girdi özeti doğrulanamadı.",409);
      const result=projectRun(manifest);
      if(fingerprint(result)!==record.resultDigest)throw fail("Sonuç özeti doğrulanamadı.",409);
      return reply({record,current:record.geometry===parcel.geometryVersion,result});
    }
    const params=[org,field,parcel.geometryVersion];
    const archive=(await tx.query(`select ${columns} from field_learning.environment_runs
      where org_id=$1 and field_id=$2 and ($3::text is null or kind=$3) order by created_at desc,id desc limit 16`,[org,field,kind??null])).rows;
    const surfaces=(await tx.query(`select id,data->>'source' label,data->>'capturedOn' as date
      from domain_records where organization_id=$1 and field_id=$2 and kind='terrain_dataset' and deleted_at is null
      and data->>'geometryVersion'=$3 and data->>'state'='ready' and data->'layers'->'dtm'->>'sha256' is not null
      order by created_at desc limit 12`,params)).rows;
    return reply({archive,surfaces,geometry:parcel.geometryVersion,sample:!!parcel.demo,canRun:!context.actor.guest&&context.role!=="viewer"&&(context.actor.emailVerified||localArchive&&parcel.demo===true),
      latest:await latestEnvironment(tx,org,field,parcel.geometryVersion)});
  },true);

  const input=kind==="climate"?climateInput.parse(body):cubeInput.parse(body);
  const cutoff=input.cutoff?new Date(input.cutoff):clock;
  if(cutoff>clock||cutoff.valueOf()<clock.valueOf()-180*dayMs)throw fail("Kesit zamanı izinli aralığın dışında.");
  const asOf=new Date(Math.floor(cutoff.valueOf()/quarter)*quarter).toISOString();
  if(inFlight.has(org)||inFlight.size>=4)throw fail("Başka bir çevre çalışması sürüyor.",429);
  inFlight.add(org);
  try{
    const frozen=await scoped(store,org,async tx=>{
      const parcel=await verifyScope(tx,scope,input.geometry),shape=validateGeometry(parcel.geometry).geometry;
      if(localArchive&&!parcel.demo)requirePermission(context,"calculate");
      const params:[string,string,string]=[org,field,input.geometry];
      const [old]=(await tx.query(`select id,digest,manifest from field_learning.physics_twin_runs
        where org_id=$1 and field_id=$2 and geometry=$3 and created_at<=$4 order by created_at desc,id desc limit 1`,
        [...params,cutoff.toISOString()])).rows;
      const saved=old?.manifest as PhysicsManifest|undefined;
      const archived=saved&&fingerprint(saved)===old?.digest?saved.surface:null;
      const from=new Date(cutoff.valueOf()-21*dayMs).toISOString();
      const sensors=await sensorSeries(tx,params,from,cutoff.toISOString());
      if(kind==="cube"){
        const optical=await opticalObservations(tx,params,cutoff.toISOString());
        const imagery=await droneObservations(tx,params,cutoff.toISOString());
        const contributions=await contributedObservations(tx,params,from,cutoff.toISOString(),shape,archived);
        return {shape,archived,sensors,observations:[...optical,...sensorObservations(sensors),...imagery,...contributions],demo:!!parcel.demo,terrain:null};
      }
      const climate=climateInput.parse(input);
      if(parcel.demo&&!climate.rehearsal)throw fail("Örnek parsel için don veya dolu provasını seç.");
      const [row]=!["archive","dem"].includes(climate.terrain)?(await tx.query(`select data from domain_records
        where organization_id=$1 and field_id=$2 and kind='terrain_dataset' and id=$4 and deleted_at is null
        and data->>'geometryVersion'=$3 and data->>'state'='ready'`,[...params,climate.terrain])).rows:[];
      if(!row&&!["archive","dem"].includes(climate.terrain))throw fail("Güncel sınır için drone DTM bulunamadı.",404);
      return {shape,archived,sensors,observations:[],demo:!!parcel.demo,terrain:row?.data as Dataset|undefined};
    },true);
    let manifest:RunManifest;
    if(kind==="cube"){
      const x=cubeInput.parse(input);
      const unique=Array.from(new Map(frozen.observations.filter(o=>frozen.demo||!o.synthetic)
        .map(o=>[o.channel+"/"+o.id+"/"+o.source,o])).values()).sort((a,b)=>a.id.localeCompare(b.id)||a.channel.localeCompare(b.channel));
      manifest={kind,method:cubeMethod,geometry:input.geometry,shape:frozen.shape,surface:frozen.archived,observations:unique,
        days:x.days,asOf:cutoff.toISOString(),sources:[...new Set(x.sources)].sort(),synthetic:frozen.demo};
    }else{
      const x=climateInput.parse(input);
      const surface=frozen.terrain?buildSurface(frozen.shape,await droneRaster(frozen.shape,org,field,x.terrain,frozen.terrain)):
        x.terrain==="archive"&&frozen.archived?frozen.archived:buildSurface(frozen.shape,await demRaster(frozen.shape));
      let forecast:Weather[],source:string,version:string,elevation:number|null=null;
      let hail:{from:string;until:string;source:string}|null=null;
      let start=asOf;
      if(x.rehearsal){
        const at=new Date(asOf);at.setUTCHours(1,0,0,0);start=at.toISOString();
        forecast=Array.from({length:x.hours+2},(_,i)=>({at:new Date(at.valueOf()+i*3600_000).toISOString(),
          temp:x.rehearsal==="frost"?2-4*Math.sin(Math.PI*Math.min(1,i/Math.max(6,x.hours))):15,
          humidity:92,wind:1.3,cloud:x.rehearsal==="hail"?95:14,rain:x.rehearsal==="hail"&&i===1?6:0}));
        source="AgroMax · İşaretli prova";version=x.rehearsal;
        if(x.rehearsal==="hail")hail={from:forecast[1]!.at,until:forecast[2]!.at,source};
      }else{
        if(x.cutoff&&clock.valueOf()-cutoff.valueOf()>quarter)throw fail("Geçmiş koşular için kayıtlı raporu aç. Bu adaptör güncel tahmin sunar.");
        if(!options.parcelForecast)throw fail("Hava tahmini servisi hazır değil.",503);
        const live=await options.parcelForecast(field);
        if(!Number.isFinite(Date.parse(live.updatedAt))||Date.parse(live.updatedAt)>clock.valueOf()+300_000)throw fail("Hava tahmini zaman bilgisi geçersiz.");
        source=live.source;version=live.method+" / "+live.updatedAt;
        elevation=number(live.modelElevationM,-500,9000);
        forecast=live.points.filter(row=>Math.abs(Date.parse(row.time)-Date.parse(start))<= (x.hours+4)*3600_000)
          .map(row=>({at:row.time,temp:number(row.values.air_temperature,-90,80),humidity:number(row.values.relative_humidity,0,100),
            wind:number(row.values.wind_speed,0,100),cloud:number(row.values.cloud_area_fraction,0,100),
            rain:number(row.periods.find(p=>p.hours===1)?.values.precipitation_amount,0,500)}));
        const alerts=live.points.flatMap(row=>row.periods.filter(p=>p.hours===1&&/^(hail|heavysleetandthunder_hail)$/.test(p.symbol??""))
          .map(p=>({from:row.time,until:new Date(Date.parse(row.time)+p.hours*3600_000).toISOString(),source})));
        hail=alerts.find(alert=>Date.parse(alert.until)>Date.parse(start))??null;
      }
      manifest={kind:"climate",method:climateMethod,geometry:input.geometry,shape:frozen.shape,source,version,synthetic:!!x.rehearsal,
        input:{surface,weather:forecast,station:x.rehearsal?null:stationFor(frozen.sensors,start,false),
          start,hours:x.hours,threshold:x.threshold,hail,forecastElevation:elevation}};
    }
    const result=projectRun(manifest),digest=fingerprint(manifest),resultDigest=fingerprint(result);
    const summary:DashboardSummary=runSummary(manifest,result);
    return await scoped(store,org,async tx=>{
      await verifyScope(tx,scope,input.geometry,true);
      const [saved]=(await tx.query(`insert into field_learning.environment_runs(org_id,field_id,id,geometry,kind,digest,result_digest,manifest,summary,actor_id)
        values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10) on conflict(org_id,field_id,kind,digest) do nothing returning ${columns}`,
        [org,field,uid(),input.geometry,kind,digest,resultDigest,JSON.stringify(manifest),JSON.stringify(summary),actor])).rows;
      const record=saved??(await tx.query(`select ${columns} from field_learning.environment_runs where org_id=$1 and field_id=$2 and kind=$3 and digest=$4`,[org,field,kind,digest])).rows[0];
      return reply({record:{...record,manifest},current:true,result,replayed:!saved},saved?201:200);
    });
  }finally{inFlight.delete(org);}
}

