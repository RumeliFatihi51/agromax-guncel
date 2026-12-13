import { z } from "zod";
import type { WorkspaceRequest } from "../../core/api";
import { requirePermission } from "../../organizations/service";
import { scoped } from "../../terra-brain/service";
import { fieldForLearning,learningEnabled } from "../service";
import { addDays } from "../water-pilot";
import { zoneDate,zoneId } from "../zone-twin/contracts";
import { databaseNow,seasonById } from "../zone-twin/receipts";
import { boundaryVersions,editableBoundary,fieldScope,findBoundary } from "../zone-twin/zones";
import { handoffList } from "../zone-reason/handoff";
import {
  actualInput,cancelInput,compareInput,confirmInput,cursor,dateRange,resourceCode,scopeInput,tariffInput,
} from "./contracts";
import type { ReasonScope } from "../zone-reason/context";
import { economyError } from "./errors";
import { launchContext } from "./context";
import { fieldCalendar } from "./calendar-board";
import { readCashflow } from "./cashflow";
import { profileReview } from "./profile-review";
import { trialMaterial } from "./trial-material";
import { priorIrrigationSources } from "./actual-sources";
import { resourceAvailability } from "./resource-availability";
import { fieldClock } from "./clock";
import { compareStudies } from "./study-changes";
import { createRun,getRun,replayEconomics,runList } from "./runs";
import { cancelPlan,confirmPlan,planById,planList } from "./plan-store";
import { recordActual } from "./actuals";
import { profileOutcome,readLedger } from "./reconciliation";
import { importExpenses, importExpensesInput } from "./cost-import";
import { actualTable,calendarFile,caseTable } from "./export";
import { listTariffs,saveTariff,tariffById } from "./tariffs";

const board=/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/zone-twins\/economics-board$/;
const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/zone-twins\/([a-f0-9]{32})\/economics(?:\/(tariffs|runs|plans|context|cashflow|profile-review|profile-trials|availability)(?:\/([a-f0-9]{32})(?:\/(replay|compare|cancel|profile-outcome|csv|calendar|actuals|expense-import|actual-sources)(?:\/([a-f0-9]{32}))?)?)?)?$/;
const headers={"Cache-Control":"private, no-store"};
const reply=(value:unknown,status=200)=>Response.json(value,{status,headers});
const wrong=()=>economyError("METHOD","Bu yol bu istek için kullanılamıyor.",405);

function pageOf(search:URLSearchParams) {
  const at=search.get("beforeAt"),id=search.get("beforeId");
  if(at===null&&id===null)return null;
  return cursor.parse({at,id});
}
function formatFile(body:string,id:string,extension:string,media:string) {
  return new Response(body,{headers:{...headers,"Content-Type":media,"Content-Disposition":'attachment; filename="agromax-'+id+"."+extension+'"'}});
}
async function status(key:ReasonScope,tx:Parameters<typeof launchContext>[0],now:string) {
  const [tariffs,runs,plans,handoffs,versions]=await Promise.all([
    listTariffs(tx,key),runList(tx,key,null),planList(tx,key,null),handoffList(tx,key),boundaryVersions(tx,key.scope),
  ]);
  const writable=key.scope.eligible&&versions[0]?.id===key.boundary.id&&key.boundary.state==="active"&&
    key.scope.fieldRevision===key.boundary.fieldRevision;
  return {tariffs,runs,plans,handoffs:handoffs.filter(row=>row.action==="compare_water_options"),writable,clock:fieldClock(now)};
}

export async function zoneEconomyRoutes(request:WorkspaceRequest) {
  const {context,path,method,body,options,url}=request;
  const isBoard=board.exec(path);
  const match=route.exec(path);
  if(!isBoard&&!match)return;
  const write=method==="POST";
  if(method!=="GET"&&!write||write&&isBoard)throw wrong();
  requirePermission(context,write?"record.write":"read");
  if(!learningEnabled())return reply({enabled:false});
  const org=context.organization.id;
  const fieldId=isBoard?.[1]??match![1]!;
  return scoped(options.store,org,async tx=>{
    const field=await fieldForLearning(tx,org,fieldId,write);
    const scope=fieldScope(org,field.id,context.actor.id,field.body);
    if(scope.demo)throw economyError("DEMO","Saha ekonomisi için kendi parselini seç.");
    const now=await databaseNow(tx);
    const search=url.searchParams;
    if(isBoard) {
      const today=fieldClock(now).date;
      const from=zoneDate.parse(search.get("from")??today);
      const range=dateRange.parse({from,through:search.get("through")??addDays(from,6)});
      return reply({enabled:true,board:await fieldCalendar(tx,scope,range.from,range.through,now)});
    }
    const [, ,zone,kind,id,action,slot]=match!;
    const releasing=kind==="plans"&&write&&action==="cancel"&&Boolean(id)&&!slot;
    if(write&&!scope.eligible&&!releasing)throw economyError("PROFILE","Planlama, açık olan pilot ürün ve bölge ile sınırlı.");
    const locator=write?scopeInput.strip().parse(body):scopeInput.parse({boundary:search.get("boundary"),season:search.get("season")});
    const zoneScope={...scope,zone:zone!};
    const boundary=write&&!releasing?await editableBoundary(tx,zoneScope,locator.boundary):await findBoundary(tx,zoneScope,locator.boundary);
    const season=await seasonById(tx,zoneScope,boundary.id,locator.season);
    if(season.cropConfiguration)throw economyError("RESEARCH_PROFILE","Bu sezon için ürün araştırmasındaki senaryo karşılaştırmasını kullan.");
    const key={scope:zoneScope,boundary,season};
    if(!kind&&!write)return reply({enabled:true,...await status(key,tx,now)});
    if((kind==="cashflow"||kind==="profile-review"||kind==="profile-trials")&&!write&&!id&&!action) {
      const today=fieldClock(now).date;
      const range=dateRange.parse({from:search.get("from")??addDays(today,-30),through:search.get("through")??today});
      if(kind==="cashflow")return reply({enabled:true,cashflow:await readCashflow(tx,key,range)});
      const reviewed=await profileReview(tx,key,range,now);
      return reply(kind==="profile-trials"?{enabled:true,evidence:trialMaterial(reviewed)}:{enabled:true,profileReport:reviewed});
    }
    if(kind==="availability"&&!write&&!id&&!action) {
      const range=dateRange.parse({from:search.get("from"),through:search.get("through")});
      const minutes=z.coerce.number().int().min(0).max(1440);
      const input={...range,resource:resourceCode.parse(search.get("resource")),
        startMinute:minutes.parse(search.get("start")??0),endMinute:minutes.parse(search.get("end")??1440)};
      return reply({enabled:true,availability:await resourceAvailability(tx,key,input,now)});
    }
    if(kind==="context"&&!write&&!id&&!action)
      return reply({enabled:true,context:await launchContext(tx,key,zoneId.parse(search.get("handoff")),now)});
    if(kind==="tariffs"&&!action) {
      if(write&&!id)return reply({enabled:true,tariff:await saveTariff(tx,key,tariffInput.parse(body))},201);
      if(!write)return reply(id?{enabled:true,tariff:await tariffById(tx,key,id)}:{enabled:true,tariffs:await listTariffs(tx,key)});
    }
    if(kind==="runs") {
      if(write&&!id)return reply({enabled:true,run:await createRun(tx,key,compareInput.parse(body),now)},201);
      if(!write&&!id)return reply({enabled:true,...await runList(tx,key,pageOf(search))});
      if(!write&&id&&!slot) {
        const run=await getRun(tx,key,id);
        if(action==="replay")return reply({enabled:true,replay:replayEconomics(run)});
        if(action==="compare"){
          const previous=await getRun(tx,key,zoneId.parse(search.get("before")));
          return reply({enabled:true,comparison:compareStudies(previous,run)});
        }
        if(action==="csv")return formatFile(caseTable(run),id,"csv","text/csv; charset=utf-8");
        if(!action)return reply({enabled:true,run});
      }
    }
    if(kind==="plans") {
      if(write&&!id)return reply({enabled:true,plan:await confirmPlan(tx,key,confirmInput.parse(body),now)},201);
      if(!write&&!id)return reply({enabled:true,...await planList(tx,key,pageOf(search))});
      if(id&&write) {
        const plan=await planById(tx,key,id);
        if(action==="expense-import"&&!slot) {
          const input=importExpensesInput.parse(body);
          return reply({enabled:true,...await importExpenses(tx,key,plan,input,now)},input.confirm?201:200);
        }
        if(action==="cancel"&&!slot)return reply({enabled:true,plan:await cancelPlan(tx,key,plan,cancelInput.parse(body))});
        if(action==="actuals"&&slot)return reply({enabled:true,actual:await recordActual(tx,key,plan,slot,actualInput.parse(body),now)},201);
      }
      if(!write&&id&&slot&&action==="actual-sources")
        return reply({enabled:true,records:await priorIrrigationSources(tx,key,id,slot,zoneDate.parse(search.get("date")),now)});
      if(!write&&id&&!slot) {
        const value=await readLedger(tx,key,id,now);
        if(action==="profile-outcome")return reply({enabled:true,outcome:await profileOutcome(tx,key,value)});
        if(action==="csv")return formatFile(actualTable(value),id,"csv","text/csv; charset=utf-8");
        if(action==="calendar")return formatFile(calendarFile(value),id,"ics","text/calendar; charset=utf-8");
        if(!action)return reply({enabled:true,ledger:value});
      }
    }
    throw wrong();
  });
}
