import type {WorkspaceRequest} from "../core/api";
import {requirePermission} from "../organizations/service";
import {scoped} from "../terra-brain/service";
import {blocked,checkFactor,isReviewer,issue,missing,readTrade,roles} from "./trade-core";
import {lockTradeResources,marketScope,ms} from "./trade-market-engine";
import {marketDay} from "./trade-market-model";
import {rooms} from "./trade-rooms";
import {settlements} from "./trade-settlement";
import {benchmarks,dealScope} from "./trade-benchmarks";

const path=/^\/api\/v1\/deals\/([a-z-]+)(?:\/([a-f0-9]{32}))?$/;
const roomOps=new Set(["rooms","open-room","open-deal-room","room-file","read-room","message"]);
const priceOps=new Set(["prices","watch"]);
export async function tradeDealRoutes(w:WorkspaceRequest){
  const m=path.exec(w.path);
  if(!m)return;
  const op=m[1]!,id=m[2],{context,options}=w,get=w.method==="GET";
  if(context.actor.guest||context.actor.authentication==="legacy-session")throw missing();
  if(!get&&w.method!=="POST")throw issue("İşlem desteklenmiyor.",405);
  requirePermission(context,"read");
  const org=context.organization.id,actor=context.actor.id;
  return scoped(options.store,org,async tx=>{
    if(!get)await lockTradeResources(tx,["org:"+org,...(id?[((op==="open-room")?"lot:":roomOps.has(op)&&op!=="open-deal-room"?"room:":"deal:")+id]:[])]);
    await marketScope(tx,!get);
    await dealScope(tx,!get);
    const profile=await readTrade(tx,org),staff=await roles(tx,org,actor);
    const reviewer=isReviewer(actor)&&context.actor.emailVerified&&staff.includes("finance");
    await tx.query("select set_config('agromax.trade_actor',$1,true),set_config('agromax.deal_referee',$2,true),set_config('agromax.deal_target',$3,true)",[actor,reviewer?"yes":"no",id??""]);
    const verified=Boolean(profile?.verified&&context.actor.emailVerified&&context.role!=="viewer");
    const manager=["owner","manager"].includes(context.role);
    if(!get&&(!verified||await blocked(tx,org,org)))throw issue("Doğrulanmış kurum ve ticaret yetkisi gerekli.",403);
    const [clock]=(await tx.query("select clock_timestamp() as now")).rows;
    const now=new Date(ms(clock?.now)),today=marketDay(now);
    const negotiate=manager||staff.includes("sales")||staff.includes("purchase");
    if(op==="origins"){
      if(!manager&&!staff.includes("sales"))throw missing();
      return (await import("./origin")).origins(tx,w,id,org,actor);
    }
    if(roomOps.has(op)){
      if(!negotiate&&!staff.includes("finance"))throw missing();
      return rooms(tx,w,op,id,verified,negotiate);
    }
    if(priceOps.has(op))return benchmarks(tx,w,op,today);
    if(!negotiate&&!staff.includes("finance"))throw missing();
    const strong=(code:string)=>checkFactor(tx,org,actor,options.secret,code);
    return settlements(tx,w,op,id,{org,actor,verified,staff,manager,reviewer,today,strong,threshold:profile?.threshold??0});
  });
}
