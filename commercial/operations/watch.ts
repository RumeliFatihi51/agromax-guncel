import {isGuestEmail} from "../../shared/guest.js";
import type {RuntimeOptions,WorkspaceRequest} from "../core/api";
import {resolveContext} from "../organizations/service";
import {scoped,verifyScope} from "../terra-brain/service";
import {tradeRoutes} from "./trade-api";
import {tradeMarketRoutes} from "./trade-market-api";
import {regionalIntelligenceRoutes} from "../field-learning/regional-intelligence-api";
import {healthRoutes} from "../field-learning/health-watch";
import {visionRoutes} from "../vision/api";
import {prioritize} from "../../shared/active.mjs";

export async function scan(options:RuntimeOptions){
 const {store}=options;
 const targets=await store.raw.query(`select f.id,f.user_id as org,u.id as actor,u.name,u.email,u.email_verified
 from farm_records f join auth_users u on u.id=(select m.user_id from memberships m
 where m.organization_id=f.user_id and m.role='owner' order by m.user_id limit 1)
 where f.kind='field' order by f.user_id,f.id`);
 let processed=0,failed=0,guests=0;
 for(const row of targets.rows){
  const org=String(row.org),id=String(row.id),actor=String(row.actor);
  try{
   if(isGuestEmail(String(row.email))){guests++;continue;}
   const context=await resolveContext(store.db,{id:actor,name:String(row.name),email:String(row.email),guest:isGuestEmail(String(row.email)),emailVerified:!!row.email_verified},org);
   if(context.role!=="owner"||context.organization.id!==org)continue;
   const missing:string[]=[];
   async function read(route:(w:WorkspaceRequest)=>Promise<Response|undefined>,path:string){
    const url=new URL("/api/v1/"+path,options.baseURL);
    try{
     const r=await route({context,options,db:store.db,body:{},path:url.pathname,url,method:"GET",request:new Request(url)});
     if(r?.ok)return await r.json();
    }catch{}
    missing.push(path.split("/").pop()!);
   }
   const s=await read(tradeRoutes,"trade/active/"+id);
   if(!s?.geometry){failed++;continue;}
   const path="fields/"+id+"/";
   const regional=await read(regionalIntelligenceRoutes,path+"regional-intelligence");
   const health=await read(healthRoutes,path+"health-watch");
   const vision=await read(visionRoutes,path+"vision");
   const buy=s.plans.some((x:{plan:{kind:string}})=>["nutrition","protection"].includes(x.plan.kind));
   const market=buy?await read(tradeMarketRoutes,"market?mode=spot"):undefined;
   const catalog=buy?await read(tradeMarketRoutes,"market/catalog"):undefined;
   const topics=prioritize({id},s,regional,health,vision,market,catalog).map(x=>[x.page,x.priority]).sort();
   await scoped(store,org,async tx=>{
    const field=await verifyScope(tx,{org,actor,field:id,legacy:false},s.geometry);
    if(!field.geometry)return;
    const old=(await tx.query("select topics,revision from field_learning.active_watch where org_id=$1 and field_id=$2 and geometry=$3 for update",[org,id,s.geometry])).rows[0];
    const prior=(old?.topics??[]) as [string,number][];
    const changed=topics.filter(([page,level])=>!prior.some(([p,n])=>p===page&&n===level));
    await tx.query(`insert into field_learning.active_watch as w(org_id,field_id,geometry,checked_at,updated_at,revision,topics,missing)
     values($1,$2,$3,now(),now(),1,$4::jsonb,$5::jsonb)
     on conflict(org_id,field_id) do update set checked_at=now(),geometry=excluded.geometry,missing=excluded.missing,topics=excluded.topics,
     updated_at=case when w.geometry<>excluded.geometry or w.topics<>excluded.topics then now() else w.updated_at end,
     revision=w.revision+case when w.geometry<>excluded.geometry or w.topics<>excluded.topics then 1 else 0 end`,
     [org,id,s.geometry,JSON.stringify(topics),JSON.stringify(missing)]);
    for(const [page,level] of changed){
     if(["regional-intelligence","health-watch","trade"].includes(page))continue;
     await tx.query(`insert into field_learning.watch_events(org_id,field_id,geometry,topic,priority,revision)
     select org_id,field_id,geometry,$3,$4,revision from field_learning.active_watch where org_id=$1 and field_id=$2
     on conflict do nothing`,[org,id,page,level]);
    }
    await tx.query("delete from field_learning.watch_events where org_id=$1 and field_id=$2 and (geometry<>$3 or at<now()-interval '7 days')",[org,id,s.geometry]);
   });
   processed++;
  }catch{failed++;}
 }
 return {processed,failed,guests};
}
export function watch(options:RuntimeOptions){
 async function tick(){
  try{console.info("active-watch",await scan(options));}
  catch{console.error("active-watch: retry scheduled");}
  finally{setTimeout(tick,60000).unref();}
 }
 setTimeout(tick,5000).unref();
}
