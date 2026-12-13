import { z } from "zod";
import { localDate } from "../../shared/contracts/commercial";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { scoped, verifyScope } from "../terra-brain/service";
import { addDays, businessDay } from "../operations/farm-planner";
import { databaseNow } from "./zone-twin/receipts";
import { learningEnabled } from "./service";
import { harvestActual, id, seasonInput } from "./season-twin";
import { handoff, history, readSeason, readSeasonBasis, recordHarvest, saveSeason, scheduleReview, seasonDetail, seasonWater } from "./season-twin-store";
import { watchPlan } from "./memory-events";

const timeWindow = z.object({start:localDate,through:localDate}).refine(row=>row.through>=row.start&&row.through<=addDays(row.start,550));
const choice = z.number().int().min(0).max(3);
const portfolio = z.object({
  inputs:z.array(z.object({field:id,run:id,choice}).strict()).min(2).max(10),
  dailyWaterM3:z.number().min(0).max(100_000_000).nullable(),
  dailyWorkMinutes:z.number().int().min(0).max(100_000).nullable(),
  budgetMinor:z.number().int().min(0).max(100_000_000_000).nullable(),
}).strict().refine(value=>new Set(value.inputs.map(row=>row.field)).size===value.inputs.length);

export async function seasonTwinRoutes({context,options,method,path,url,body}: WorkspaceRequest) {
  const match=path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/season-twin(?:\/(water|portfolio|[a-f0-9]{32})(?:\/(harvest|handoff))?)?$/);
  if(!match)return;
  const [,field,section,action]=match;
  const reading=method==="GET"&&!action&&section!=="portfolio";
  const reviewing=method==="POST"&&section==="portfolio"&&!action;
  const writing=method==="POST"&&(!section||!!action&&id.safeParse(section).success);
  if(!reading&&!reviewing&&!writing)throw new DomainError("METHOD_NOT_ALLOWED","İşlem desteklenmiyor.",405);
  requirePermission(context,writing?"record.write":"read");
  const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private, no-store"}});
  if(!learningEnabled())return json({enabled:false});
  const scope={org:context.organization.id,field:field!,actor:context.actor.id,legacy:context.actor.authentication==="legacy-session"};
  return scoped(options.store,scope.org,async tx=>{
    if(writing)await tx.query("select id from organizations where id=$1 for update",[scope.org]);
    const parcel=await verifyScope(tx,scope,undefined,writing);
    if(!parcel.geometry)throw new DomainError("GEOMETRY_REQUIRED","Analiz için parsel sınırı gerekli.",422);
    const owner={...scope,geometry:parcel.geometryVersion,parcel};
    const now=await databaseNow(tx);
    if(reviewing){
      const input=portfolio.parse(body);
      const items=[];
      for(const pick of input.inputs) {
        const selectedScope={...scope,field:pick.field};
        const selected=await verifyScope(tx,selectedScope);
        const result=await seasonDetail(tx,{...selectedScope,geometry:selected.geometryVersion,parcel:selected},pick.run,now);
        const selectedPlan=result.run.result.plans[pick.choice];
        if(!selectedPlan)throw new DomainError("OPTION_NOT_FOUND","Seçili sezon seçeneği bulunamadı.",404);
        items.push({field:pick.field,row:selectedPlan,title:selected.name,stale:result.changed||result.run.manifest.basis.field.sample});
      }
      return json({...(await scheduleReview(tx,scope.org,items,input,businessDay(new Date(now)))),
        fields:items.map(({field,row,title,stale})=>({field,title,option:row.title,stale,eligible:row.eligible}))});
    }
    if(section==="water")return json(await seasonWater(tx,owner,id.parse(url.searchParams.get("run")),now));
    if (action) {
      if(action==="harvest") {
        await recordHarvest(tx,owner,id.parse(section),harvestActual.parse(body),now);
        return json(await seasonDetail(tx,owner,section!,now),201);
      }
      const input=z.object({choice}).strict().parse(body);
      return json({operations:await handoff(tx,owner,id.parse(section),input.choice,now)},201);
    }
    if(section)return json(await seasonDetail(tx,owner,section,now));
    if(writing) {
      const input=z.object({input:seasonInput,stamp:z.string().regex(/^[a-f0-9]{64}$/),previous:id.nullable()}).strict().parse(body);
      const run=await saveSeason(tx,owner,input.input,input.stamp,input.previous,now);
      await watchPlan(tx,owner,owner.geometry,"season",run.id,run.manifest.input.title,input.previous,true);
      return json(await seasonDetail(tx,owner,run.id,now),201);
    }
    if(!url.searchParams.has("start")&&!url.searchParams.has("through"))
      return json({enabled:true,history:await history(tx,owner)});
    const date=timeWindow.parse({start:url.searchParams.get("start"),through:url.searchParams.get("through")});
    return json({enabled:true,basis:await readSeasonBasis(tx,owner,date.start,date.through,now),history:await history(tx,owner)});
  },!writing);
}
