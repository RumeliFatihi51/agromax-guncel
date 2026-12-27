import {lockTradeResources} from "./trade-market-engine";
import {syncCapacity} from "./automation";
import {readInsights} from "./insight-read";
import {canReadDesktopDemoArchive} from "../desktop-demo-archive.js";
import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import type { SqlClient } from "../db/store";
import { requirePermission,uid } from "../organizations/service";
import { fingerprint } from "../terra-brain/kernel";
import { scoped,verifyScope } from "../terra-brain/service";
import { geometryBounds,containsPoint } from "../../shared/spatial.js";
import { validateGeometry } from "../../shared/geometry.js";
import { physicsRun,replayPhysics } from "../terrain/physics-api";
import type { ApplicationRow } from "./application-api";
import type { Batch } from "./live-scout-evidence";
import { assetInput,compileFleet,fid,fleetMethod,incidentInput,intentInput,type Asset,type Incident,type Manifest,type Schedule,type Target } from "./fleet-compiler";

const route=/^\/api\/v1\/fleet(?:\/(assets|fields|plans)(?:\/([a-f0-9]{32})(?:\/(export|replan))?)?)?$/;
const bad=(message:string,status=422)=>new DomainError("FLEET_COMPILER",message,status);
const missing=()=>bad("Bu işletmede filo kaydı veya kaynak bulunamadı.",404);
const send=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const assetCommand=z.object({id:fid.optional(),expected:z.number().int().positive().optional(),data:assetInput}).strict()
  .refine(x=>!!x.id===!!x.expected);
const createCommand=z.object({intent:intentInput,assets:z.array(fid).min(1).max(16).refine(ids=>new Set(ids).size===ids.length)}).strict();
const header="id,parent_id as parent,digest,result_digest as \"resultDigest\",created_at as \"createdAt\"";
type Archive={id:string;parent:string|null;digest:string;resultDigest:string;createdAt:Date;
  manifest:Manifest&{prior:string|null;event:Incident|null};result:Schedule};
type Parcel=Awaited<ReturnType<typeof verifyScope>>;
const scopeFor=(org:string,actor:string,field:string)=>({org,actor,field,legacy:false});

function expand(shape:Parameters<typeof geometryBounds>[0]){
  const [w,s,e,n]=geometryBounds(shape);
  const lat=(s+n)/2*Math.PI/180,px=.0005/Math.max(.1,Math.cos(lat)),py=.0005;
  return [w-px,s-py,e+px,n+py];
}
async function catalog(tx:SqlClient,org:string,field:string,parcel:Parcel){
  const args=[org,field,parcel.geometryVersion];
  const recipes=(await tx.query(`select id,version,plan from field_learning.application_plans
    where org_id=$1 and field_id=$2 and geometry=$3 and state='approved'
    order by updated_at desc,id desc limit 12`,args)).rows as unknown as ApplicationRow[];
  const scout=(await tx.query(`select b.mutation as id,b.payload->'batch' as batch,r.payload->>'feature' as feature,
    r.mutation as revision,s.mode
    from field_learning.live_scout_events r join field_learning.live_scout_sessions s
      on (r.org_id,r.field_id,r.session_id)=(s.org_id,s.field_id,s.id)
    join field_learning.live_scout_events b on (r.org_id,r.field_id,r.session_id,r.payload->>'batchId')=(b.org_id,b.field_id,b.session_id,b.mutation)
    where r.org_id=$1 and r.field_id=$2 and s.geometry=$3 and r.payload->>'kind'='rehearsed'
    order by r.created_at desc limit 24`,args)).rows;
  const studies=(await tx.query(`select id from field_learning.physics_twin_runs
    where org_id=$1 and field_id=$2 and geometry=$3 order by created_at desc,id desc limit 3`,args)).rows;
  const areaHa=validateGeometry(parcel.geometry).area/10;
  const items: {source:string;reference:string;entry:string;operation:string;name:string;areaHa:number;
    waterM3:number|null;revision:string;day:string|null;shape:Target["shape"];point:Target["point"]}[]=recipes.flatMap(row=>{
    const op=row.plan.kind==="irrigation"?"water":row.plan.kind==="protection"?"protect":
      row.plan.kind==="scouting"?"inspect":null;
    if(!op)return [];
    return row.plan.zones.map(zone=>({source:"recipe",reference:row.id,entry:zone.zone,operation:op,
      name:row.plan.name+" · "+zone.region.name,areaHa:zone.region.areaM2/10000,waterM3:zone.quantity,revision:String(row.version),day:row.plan.day,
      shape:zone.region.geometry,point:null as [number,number]|null}));
  });
  for(const row of scout){
    const batch=row.batch as Batch|undefined,point=batch?.findings?.[Number(row.feature)]?.point;
    if(!point||!containsPoint(parcel.geometry,point))continue;
    items.push({source:"scout",reference:String(row.id),entry:String(row.feature),operation:"inspect",
      name:(row.mode==="rehearsal"?"Keşif provası":"İncelenmiş keşif bulgusu")+" · "+(Number(row.feature)+1),
      areaHa:Math.min(.1,areaHa),waterM3:null,revision:String(row.revision),day:null,shape:parcel.geometry as never,point});
  }
  for(const row of studies){
    const record=await physicsRun(tx,org,field,String(row.id));
    if(!record)continue;
    // Verified archive is joined before looking at its mapped depressions or surface water.
    const result=replayPhysics(record);
    const cells=record.manifest.surface.cells;
    const depth=cells.map((cell,index)=>cell?Math.max(result.topology[index]?.depressionMm??0,
      ...result.runs.flatMap(run=>run.frames.map(frame=>frame.pond[index]??0))):0);
    const hot=depth.flatMap((mm,i)=>mm>1?[{i,mm}]:[]).sort((a,b)=>b.mm-a.mm||a.i-b.i).slice(0,6);
    for(const {i} of hot){
      const cell=cells[i]!,point:[number,number]=[cell.lon,cell.lat];
      if(!containsPoint(parcel.geometry,point))continue;
      items.push({source:"physics",reference:record.id,entry:String(i),operation:"inspect",name:"4D su birikimi · #"+(i+1),
        areaHa:Math.min(cell.area/10000,.1),waterM3:null,revision:record.resultDigest,day:null,shape:parcel.geometry as never,point});
    }
  }
  return items;
}
async function freeze(tx:SqlClient,org:string,actor:string,command:z.infer<typeof createCommand>):Promise<Manifest>{
  const rows=(await tx.query("select id,version,data from field_learning.fleet_assets where org_id=$1 and id=any($2::text[]) order by id",
    [org,command.assets])).rows;
  if(rows.length!==command.assets.length)throw missing();
  const through=new Date(Date.parse(command.intent.start)+command.intent.minutes*60000);
  const [listed]=(await tx.query(`select 1 from field_learning.clearing_entries e
    where e.org_id=$1 and e.data->>'asset'=any($2::text[]) and
    (e.state='open' and e.opens<$4::timestamptz and e.closes>$3::timestamptz or exists(
      select 1 from field_learning.clearing_bookings b where b.offer_id=e.id and b.state='confirmed'
      and b.starts<$4::timestamptz and b.ends>$3::timestamptz))
    limit 1`,[org,command.assets,command.intent.start,through])).rows;
  if(listed)throw bad("Seçili filo aracı bu pencerede Bölgesel Kaynak Takas’a ayrılmış.",409);
  const assets=rows.map(row=>({...assetInput.parse(row.data),id:String(row.id),version:Number(row.version)}));
  const targets:Target[]=[];
  const options=new Map<string,Awaited<ReturnType<typeof catalog>>>();
  for(const [i,x] of command.intent.targets.entries()){
    const parcel=await verifyScope(tx,scopeFor(org,actor,x.field),undefined,true);
    if(!parcel.geometry||parcel.demo)throw missing();
    const full=validateGeometry(parcel.geometry).area/10;
    const key=x.field+"/"+x.source+"/"+(x.reference??x.operation)+"/"+(x.entry??"");
    if(targets.some(t=>t.id===key))throw bad("Aynı hedef iki kez kullanılamaz.");
    let shape=parcel.geometry as Target["shape"],name=parcel.name,revision=parcel.geometryVersion;
    let areaHa=x.areaHa??full,waterM3=x.waterM3,point:Target["point"]=null;
    let window:Pick<Target,"earliest"|"latest">={};
    if(x.source!=="field"){
      if(!options.has(x.field))options.set(x.field,await catalog(tx,org,x.field,parcel));
      const item=options.get(x.field)!.find(y=>y.source===x.source&&y.reference===x.reference&&y.entry===x.entry);
      if(!item)throw missing();
      if(x.operation!==item.operation)throw bad("Kaynak bu iş türüyle kullanılamaz.");
      [shape,name,revision,point]=[item.shape,item.name,item.revision,item.point];
      areaHa=item.areaHa;
      if(item.day){
        const offset=(Date.parse(item.day+"T00:00:00+03:00")-Date.parse(command.intent.start))/60000;
        window={earliest:Math.ceil(offset),latest:Math.floor(offset+1440)};
      }
      if(x.operation==="water"){
        if(item.waterM3===null)throw bad("2A onaylı su miktarı gerekli.");
        waterM3=item.waterM3;
      }
    }
    if(areaHa<=0||areaHa>full*1.001||x.operation!=="water"&&waterM3>0||x.operation!=="protect"&&x.liquidL>0||
       x.operation==="water"&&waterM3<=0||x.operation==="protect"&&x.liquidL<=0)
      throw bad("Hedef alanını, iş türünü ve operatörce girilen miktarları kontrol et.");
    const t:Target={id:key,field:x.field,name,geometry:parcel.geometryVersion,shape,point,bounds:expand(shape as never),
      areaHa,waterM3,liquidL:x.liquidL,operation:x.operation,priority:x.priority,source:x.source,revision,...window,
      ...(x.reference?{reference:x.reference}:{})};
    targets.push(t);
  }
  return {method:fleetMethod,intent:command.intent,targets,assets};
}
async function load(tx:SqlClient,org:string,id:string):Promise<Archive>{
  const [row]=(await tx.query(`select ${header},manifest,result from field_learning.fleet_plans where org_id=$1 and id=$2`,[org,id])).rows;
  if(!row)throw missing();
  const record=row as unknown as Archive;
  if(fingerprint(record.manifest)!==record.digest||fingerprint(record.result)!==record.resultDigest)throw bad("Filo arşivi doğrulanamadı.",409);
  return record;
}
export async function fleetRoutes({path,method,context,options,body}:WorkspaceRequest) {
  const m=path.match(route);if(!m)return;
  const section=m[1],id=m[2],action=m[3],post=method==="POST";
  if(context.actor.guest||context.actor.authentication==="legacy-session")throw missing();
  const org=context.organization.id,actor=context.actor.id;
  if(method!=="GET"&&!post||post&&!(section==="assets"&&!id||section==="plans"&&(!id||action==="replan"))||
     method==="GET"&&(section==="fields"&&!id||section==="assets"||action==="replan"||action==="export"&&section!=="plans"))
    throw bad("Bu filo işlemi desteklenmiyor.",405);
  requirePermission(context,post?(section==="assets"?"organization.manage":"calculate"):"read");
  return scoped(options.store,org,async tx=>{
    if(post&&section==="assets"&&body.id){
      // Same ordering as market-to-clearing mutations, so a reservation and a maintenance edit cannot deadlock.
      await lockTradeResources(tx,["org:"+org]);
      await tx.query("select id from field_learning.clearing_gate where id=1 for update");
    }
    if(post)await tx.query("select id from organizations where id=$1 for no key update",[org]);
    if(!section||section==="plans"&&!id&&!post){
      const items=(await tx.query(`select ${header},manifest #>> '{intent,title}' as title,result->>'state' as state
        from field_learning.fleet_plans where org_id=$1 order by created_at desc,id desc limit 36`,[org])).rows;
      const assets=(await tx.query("select id,version,data from field_learning.fleet_assets where org_id=$1 order by updated_at desc,id",[org])).rows;
      return send({items,assets:assets.map(r=>({...assetInput.parse(r.data),id:r.id,version:r.version})),
        canManage:["owner","manager"].includes(context.role),canPlan:context.actor.emailVerified&&["owner","manager","worker"].includes(context.role)});
    }
    if(section==="assets"){
      const command=assetCommand.parse(body);
      for(const field of command.data.fields)await verifyScope(tx,scopeFor(org,actor,field));
      const data=JSON.stringify(command.data);
      if(command.id){
        const out=await tx.query("update field_learning.fleet_assets set data=$4::jsonb,version=version+1,updated_at=clock_timestamp() where org_id=$1 and id=$2 and version=$3 returning id",
          [org,command.id,command.expected,data]);
        if(!out.rows.length)throw bad("Araç kaydı değişti. Filo envanterini yenile.",409);
        const capacity=await syncCapacity(tx,org,command.id,command.expected!+1,command.data.enabled);
        return send({id:command.id,capacity});
      }
      const [limit]=(await tx.query("select count(*)::int as n from field_learning.fleet_assets where org_id=$1",[org])).rows;
      if(Number(limit?.n)>=80)throw bad("Toplam 80 filo aracı sınırına ulaşıldı.",409);
      const asset=uid();
      await tx.query("insert into field_learning.fleet_assets(org_id,id,data) values($1,$2,$3::jsonb)",[org,asset,data]);
      return send({id:asset},201);
    }
    if(section==="fields"){
      const parcel=await verifyScope(tx,scopeFor(org,actor,id!));
      if(!parcel.geometry||parcel.demo&&!canReadDesktopDemoArchive(context.actor,method))throw missing();
      const items=await catalog(tx,org,id!,parcel);
      return send({advisories:await readInsights(tx,org,id!,parcel.geometryVersion,["station-mesh","microclimate","clearing"]),items:items.map(({shape:_,...item})=>item)});
    }
    if(id&&!post){
      const row=await load(tx,org,id);
      for(const target of row.manifest.targets)await verifyScope(tx,scopeFor(org,actor,target.field));
      if(action==="export"){
        if(row.result.state!=="scheduled")throw bad("Engelli niyet görev dosyası oluşturamaz.",409);
        return new Response(JSON.stringify({schema:"agromax.fleet-review.v1",purpose:"simulation_review",...row},null,2),{
          headers:{"Cache-Control":"private, no-store","Content-Type":"application/json",
            "Content-Disposition":`attachment; filename="agromax-fleet-review-${id}.json"`}});
      }
      return send(row);
    }
    const parent=id?await load(tx,org,id):null;
    const incident=parent?incidentInput.parse(body):null;
    if(parent){
      for(const target of parent.manifest.targets)await verifyScope(tx,scopeFor(org,actor,target.field),target.geometry,true);
      if(parent.result.state!=="scheduled"&&parent.result.events.length===0||parent.result.events.length>=20||incident!.at<parent.result.minute||
         incident!.at>=parent.manifest.intent.minutes)throw bad("Bu anda yeniden planlama yapılamıyor.",409);
      if(incident!.kind==="weather"&&(incident!.until<=incident!.at||incident!.until>parent.manifest.intent.minutes))throw bad("Yeni hava penceresi plan sınırında olmalı.");
      if(incident!.kind!=="weather"){
        const change=incident!,asset=parent.manifest.assets.find(a=>a.id===change.asset);
        if(!asset||change.kind==="battery"&&change.remaining>asset.energyCapacity)throw bad("Araç veya kalan enerji geçersiz.");
      }
    }
    let frozen=parent?.manifest??await freeze(tx,org,actor,createCommand.parse(body));
    if(parent){
      const start=new Date(Date.parse(frozen.intent.start)+(incident?.at??0)*60000);
      const end=new Date(Date.parse(frozen.intent.start)+frozen.intent.minutes*60000);
      const reserved=(await tx.query(`select distinct e.data->>'asset' as asset from field_learning.clearing_entries e
        where e.org_id=$1 and e.data->>'asset' is not null and
        (e.state='open' and e.opens<$3 and e.closes>$2 or exists(select 1 from field_learning.clearing_bookings b
          where b.offer_id=e.id and b.state='confirmed' and b.starts<$3 and b.ends>$2))`,[org,start,end])).rows;
      const unavailable=new Set(reserved.map(row=>row.asset));
      frozen={...frozen,assets:frozen.assets.map(a=>unavailable.has(a.id)?{...a,enabled:false}:a)};
    }
    const manifest={...frozen,prior:parent?.digest??null,event:incident};
    const digest=fingerprint(manifest);
    const [prior]=(await tx.query(`select ${header},manifest,result from field_learning.fleet_plans where org_id=$1 and digest=$2`,[org,digest])).rows;
    if(prior)return send({...prior,replayed:true});
    const result=compileFleet(manifest,parent?.result??null,incident??undefined);
    const resultDigest=fingerprint(result);
    const [saved]=(await tx.query(`insert into field_learning.fleet_plans(org_id,id,parent_id,digest,result_digest,manifest,result,actor_id)
      values($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8) returning ${header}`,
      [org,uid(),parent?.id??null,digest,resultDigest,JSON.stringify(manifest),JSON.stringify(result),actor])).rows;
    return send({...saved,manifest,result},201);
  });
}
