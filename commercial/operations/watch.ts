import {frostScout} from "./automation";
import {reconcileQueuedVision} from "../lifecycle/cache";
import {collectInsights,saveInsights} from "./ai-insights";
import {isGuestEmail} from "../../shared/guest.js";
import type {RuntimeOptions,WorkspaceRequest} from "../core/api";
import {resolveContext} from "../organizations/service";
import {scoped,verifyScope} from "../terra-brain/service";
import {tradeDealRoutes} from "./trade-deals-api";
import {tradeRoutes} from "./trade-api";
import {tradeMarketRoutes} from "./trade-market-api";
import {regionalIntelligenceRoutes} from "../field-learning/regional-intelligence-api";
import {healthRoutes} from "../field-learning/health-watch";
import {visionRoutes} from "../vision/api";
import {prioritize} from "../../shared/active.mjs";

export async function scan(options:RuntimeOptions,dirtyOnly=false){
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
   const queued=await scoped(store,org,async tx=>(await tx.query("select revision from field_learning.ai_refresh_queue where org_id=$1 and field_id=$2",[org,id])).rows[0]);
   if(dirtyOnly&&!queued)continue;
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
   let market:any=buy?await read(tradeMarketRoutes,"market?mode=spot"):undefined;
   if(market){
    const seen=new Set<number>();
    while(typeof market.next==="number"&&!seen.has(market.next)){
     seen.add(market.next);
     const next=await read(tradeMarketRoutes,"market?mode=spot&offset="+market.next);
     if(!next)break;
     market={...next,lots:[...market.lots,...next.lots]};
    }
   }
   const catalog=buy?await read(tradeMarketRoutes,"market/catalog"):undefined;
   if(vision?.jobs)vision.jobs=vision.jobs.filter((j:any)=>vision.images?.some((i:any)=>i.id===j.imageId&&!i.historical&&i.geometryVersion===s.geometry));
   const own=await read(tradeMarketRoutes,"market?own=1");
   const deals=await read(tradeDealRoutes,"deals/deals");
   const linkedLots=(own?.lots??[]).filter((l:any)=>l.source?.field===id&&l.source.geometry===s.geometry);
   const linkedDeals=(deals?.deals??[]).filter((d:any)=>d.source?.field===id&&d.source.geometry===s.geometry);
   const due=linkedDeals.filter((d:any)=>d.delivery?.to<new Date().toISOString().slice(0,10)&&!["closed","released","deduction"].includes(d.status));
   const disputes=linkedDeals.filter((d:any)=>d.status==="dispute");
   const pendingScale=linkedDeals.reduce((n:number,d:any)=>n+Number(d.pendingScale??0),0);
   const inbox=(own?.inbox??[]).filter((i:any)=>linkedLots.some((l:any)=>l.id===i.lot)&&Date.parse(i.at)>Date.now()-86400000);
   const alerts=prioritize({id},s,regional,health,vision,market,catalog);
   await scoped(store,org,async tx=>{
    const field=await verifyScope(tx,{org,actor,field:id,legacy:false},s.geometry);
    if(!field.geometry)return;
    const keys=[org,id,s.geometry];
    await reconcileQueuedVision(tx,[org,id,s.geometry],!!field.demo);
    const insights=await collectInsights(tx,keys,true);
    const frost=await frostScout(tx,[org,id,s.geometry],actor,!!field.demo);
    if(frost.length){const station=insights.find(x=>x.module==="station-mesh");const reason=frost.map(r=>r.reason).join(" · ");if(station){station.severity=Math.max(70,station.severity);station.summary+=" "+reason;station.metrics={...station.metrics,frost};}else insights.push({module:"station-mesh",severity:70,summary:reason,metrics:{frost},confidence:"review"});}
    if(regional?.alert&&!alerts.some(a=>a.page==="regional-intelligence")){
     insights.push({module:"regional-intelligence",severity:85,summary:"Benzer koşullardaki tarlalarda su stresi uyarısı. Yerel nem ölçümüyle doğrula.",metrics:{combinedWith:"sensors"},confidence:"review"});
    }
    if(linkedLots.length||linkedDeals.length||inbox.length){
     const severity=disputes.length?95:due.length?85:pendingScale?75:inbox.length?60:0;
     const item=insights.find(x=>x.module==="trade");
     const metrics={lots:linkedLots.length,rfq:linkedLots.filter((l:any)=>l.mode==="rfq").length,auctions:linkedLots.filter((l:any)=>l.mode==="auction").length,notices:inbox.map((i:any)=>i.kind),deals:linkedDeals.length,disputes:disputes.length,overdue:due.length,pendingScale};
     const summary="Tarla bağlantılı ticaret kayıtları. Uyuşmazlık, teslim süresi, kantar kabulü ve teklif bildirimlerini kontrol et.";
     if(item){item.metrics={...item.metrics,...metrics};item.severity=severity;item.summary=summary;}
     else insights.push({module:"trade",severity,summary,metrics,confidence:"recorded"});
    }
    const jobs=vision?.jobs?.filter((j:any)=>j.origin==="field"&&j.kind==="infer"&&j.state==="succeeded"&&Number.isFinite(j.result?.regions))??[];
    if(jobs.length){
     const latest=new Map<string,any>();
     for(const j of jobs)if(!latest.has(j.task))latest.set(j.task,j);
     const observations=[...latest.values()].map(j=>({task:j.task,regions:j.result.regions,date:j.createdAt}));
     insights.push({module:"vision",severity:alerts.find(a=>a.page==="vision")?.priority??0,summary:"Görüntü bulguları. Doz önerisi, stres ve sezon riski için saha doğrulaması gerektirir; doğrudan doz hesaplanmadı.",metrics:{observations},confidence:"review"});
    }
    for(const a of alerts){
     const existing=insights.find(x=>x.module===a.page);
     if(existing){existing.severity=Math.max(existing.severity,a.priority);existing.summary+=" "+a.reason;}
     else insights.push({module:a.page,severity:a.priority,summary:a.reason,metrics:{source:a.source},confidence:"review"});
    }
    await saveInsights(tx,keys,insights);
    if(queued)await tx.query("delete from field_learning.ai_refresh_queue where org_id=$1 and field_id=$2 and revision=$3",[org,id,queued.revision]);
    const topics=insights.filter(x=>x.severity>0).map(x=>[x.module,x.severity] as [string,number]).sort();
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
     await tx.query(`insert into field_learning.watch_events(org_id,field_id,geometry,topic,priority,revision)
     select org_id,field_id,geometry,$3,$4,revision from field_learning.active_watch where org_id=$1 and field_id=$2
     on conflict do nothing`,[org,id,page,level]);
    }
    await tx.query("delete from field_learning.watch_events where org_id=$1 and field_id=$2 and (geometry<>$3 or at<now()-interval '7 days')",[org,id,s.geometry]);
   });
   processed++;
  }catch(error){console.error("active watch field failed",error);failed++;}
 }
 return {processed,failed,guests};
}
const wakeups=new WeakMap<object,()=>void>();
export function wakeWatch(store:RuntimeOptions["store"]){wakeups.get(store)?.();}
export function watch(options:RuntimeOptions){
 let timer:ReturnType<typeof setTimeout>,running=false,pending=false,lastFull=0;
 const schedule=(delay:number)=>{clearTimeout(timer);timer=setTimeout(tick,delay);timer.unref();};
 wakeups.set(options.store,()=>{if(running)pending=true;else{lastFull=0;schedule(150);}});
 async function tick(){
  if(running)return;running=true;
  try{
   const full=Date.now()-lastFull>=60000;
   const result=await scan(options,!full);
   if(full)lastFull=Date.now();
   if(full||result.processed||result.failed)console.info("active-watch",result);
  }
  catch{console.error("active-watch: retry scheduled");}
  finally{running=false;const delay=pending?150:5000;if(pending)lastFull=0;pending=false;schedule(delay);}
 }
 schedule(5000);
}

