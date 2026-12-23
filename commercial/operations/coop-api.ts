import {checkPriorities} from "../field-learning/health-watch";
import {frostPriorities} from "../microclimate/store";
import { z } from "zod";
import { regionalTriage } from "../field-learning/regional-intelligence-store";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import type { Store } from "../db/store";
import { businessDay } from "./farm-planner";
import { accountId, coopId, rankFarms, readTriage, riskLevels } from "./coop-triage";
import { assignInput, assignTask, changeTask, coopScope, engineerRoster, hidden, hubLock,
  ruleInput, runDispatch, taskChange, taskDetail, taskPage } from "./coop-tasks";
import { coopReply, createConnector, integrationOverview, newConnector, revokeConnector } from "./coop-integrations";

const base="/api/v1/cooperative";
const guid="([a-f0-9]{32})";
const taskRoute=new RegExp("^/tasks/"+guid+"$");
const connectorRoute=new RegExp("^/connectors/"+guid+"/revoke$");
const grant=z.object({hub:coopId,scope:z.enum(["monitor","dispatch","revoke"])}).strict();
const engineer=z.object({account:accountId,capacity:z.number().int().min(1).max(50),active:z.boolean()}).strict();
const noParams=z.object({}).strict();
const offset=z.coerce.number().int().min(0).max(25000).default(0);
const page=z.object({view:z.enum(["parcels","farms"]).default("parcels"),farm:coopId.optional(),risk:z.enum(riskLevels).optional(),q:z.string().trim().max(100).optional(),offset}).strict();
const tasks=z.object({state:z.enum(["open","overdue","closed","all"]).default("open"),offset}).strict();

export async function cooperativeRoutes({path,method,context,options,body,url}:WorkspaceRequest) {
  if (path!==base&&!path.startsWith(base+"/")) return;
  if (context.actor.guest) throw new DomainError("COOP_ACCOUNT_REQUIRED","Kooperatif merkezi için kendi hesabınla giriş yap.",403);
  const route=path.slice(base.length)||"/",org=context.organization.id,actor=context.actor.id;
  const query=Object.fromEntries(url.searchParams),isGet=method==="GET";
  if (!isGet&&method!=="POST") throw new DomainError("METHOD_NOT_ALLOWED","Bu işlem desteklenmiyor.",405);
  return coopScope(options.store,org,actor,async tx=>{
    const [member]=(await tx.query(`select role from memberships where organization_id=$1 and user_id=$2
      ${isGet?"":"for share"}`,[org,actor])).rows;
    if (!member) throw hidden();
    const manage=member.role==="owner"||member.role==="manager";
    const needManager=()=>{if(!manage) throw new DomainError("FORBIDDEN","İşletme yöneticisi yetkisi gerekli.",403);};
    if (isGet&&route==="/") {
      noParams.parse(query);
      const links=manage?(await tx.query(`select g.hub_id as hub,g.farm_id as farm,h.name as "hubName",f.name as "farmName",
        g.scope,g.granted_at as "grantedAt" from field_learning.coop_grants g
        join organizations h on h.id=g.hub_id join organizations f on f.id=g.farm_id
        where (g.hub_id=$1 or g.farm_id=$1) and g.revoked_at is null
        order by lower(f.name),g.farm_id,g.hub_id`,[org])).rows:[];
      const [rule]=manage?(await tx.query(`select enabled,min_risk as "minRisk",sla_hours as "slaHours",next_scan as "nextScan"
        from field_learning.coop_dispatch_rules where hub_id=$1`,[org])).rows:[];
      return coopReply({org,actor,manage,name:context.organization.name,links,rule:rule??null,
        engineers:manage?await engineerRoster(tx,org):[]});
    }
    if (isGet&&route==="/triage") {
      needManager();
      const input=page.parse(query);
      const result=await readTriage(tx,org,businessDay(new Date()),input.farm??null);
      const membership=(await tx.query("select organization_id from memberships where user_id=$1",[actor])).rows;
      const signals=await regionalTriage(tx,result.rows,membership.map(row=>String(row.organization_id)),new Date());
      result.rows=result.rows.map(row=>signals.has(row.field)?{...row,regional:true,localRisk:row.risk,
        risk:row.risk==="monitor"||row.risk==="needs_data"?"inspect" as const:row.risk}:row);
      const health=await checkPriorities(tx,result.rows,membership.map(row=>String(row.organization_id)));
      result.rows=result.rows.map(row=>health.has(row.farm+"/"+row.field)?{...row,health:true,
        risk:row.risk==="monitor"||row.risk==="needs_data"?"inspect" as const:row.risk}:row);
      const extreme=await frostPriorities(tx,result.rows,new Date());
      result.rows=result.rows.map(row=>{
        const hazard=extreme.get(row.field);
        return hazard?{...row,hazard,risk:"urgent" as const}:row;
      });
      if(signals.size||extreme.size||health.size)result.rows.sort((a,b)=>riskLevels.indexOf(a.risk)-riskLevels.indexOf(b.risk));
      const q=input.q?.toLocaleLowerCase("tr");
      const filtered=q?result.rows.filter(row=>[row.name,row.farmName,row.crop].some(item=>item?.toLocaleLowerCase("tr").includes(q))):result.rows;
      const counts=Object.fromEntries(riskLevels.map(level=>[level,filtered.filter(row=>row.risk===level).length]));
      const rows=input.risk?filtered.filter(row=>row.risk===input.risk):filtered;
      const ranked=input.view==="farms"?rankFarms(rows):rows;
      return coopReply({view:input.view,rows:ranked.slice(input.offset,input.offset+40),counts,total:ranked.length,
        next:ranked.length>input.offset+40?input.offset+40:null,truncated:result.truncated});
    }
    if (!isGet) noParams.parse(query);
    if (!isGet&&route==="/grants") {
      needManager();
      const input=grant.parse(body);
      if(input.hub===org) throw new DomainError("COOP_SELF_GRANT","Kendi işletmen merkezde zaten görünür.",422);
      await hubLock(tx,input.hub);
      if (input.scope==="revoke") {
        const [row]=(await tx.query(`update field_learning.coop_grants set revoked_at=coalesce(revoked_at,clock_timestamp())
          where hub_id=$1 and farm_id=$2 returning hub_id`,[input.hub,org])).rows;
        if (!row) throw hidden();
      } else {
        const [hub]=(await tx.query("select id from organizations where id=$1",[input.hub])).rows;
        if (!hub) throw hidden();
        const [count]=(await tx.query(`select count(*)::int as n from field_learning.coop_grants
          where farm_id=$1 and revoked_at is null and hub_id<>$2`,[org,input.hub])).rows;
        if (Number(count?.n)>=20) throw new DomainError("COOP_GRANT_LIMIT","İşletmenin etkin merkez sınırı doldu.",429);
        await tx.query(`insert into field_learning.coop_grants(hub_id,farm_id,scope,granted_by) values($1,$2,$3,$4)
          on conflict(hub_id,farm_id) do update set scope=excluded.scope,granted_by=excluded.granted_by,
            granted_at=clock_timestamp(),revoked_at=null`,[input.hub,org,input.scope,actor]);
      }
      return coopReply({hub:input.hub,scope:input.scope});
    }
    if (!isGet&&route==="/engineers") {
      needManager();
      const input=engineer.parse(body);
      const [user]=(await tx.query("select id,email from auth_users where id=$1",[input.account])).rows;
      if (!user||String(user.email).endsWith("@guest.agromax.invalid")) throw hidden();
      await hubLock(tx,org);
      const [count]=(await tx.query(`select count(*)::int as n from field_learning.coop_engineers where hub_id=$1 and user_id<>$2`,[org,input.account])).rows;
      if (Number(count?.n)>=249) throw new DomainError("COOP_ENGINEER_LIMIT","Merkezin ekip sınırı doldu.",429);
      await tx.query(`insert into field_learning.coop_engineers(hub_id,user_id,active,capacity) values($1,$2,$3,$4)
        on conflict(hub_id,user_id) do update set active=excluded.active,capacity=excluded.capacity`,
        [org,input.account,input.active,input.capacity]);
      return coopReply({engineers:await engineerRoster(tx,org)});
    }
    if (!isGet&&route==="/rule") {
      needManager();
      const input=ruleInput.parse(body);
      await hubLock(tx,org);
      await tx.query(`insert into field_learning.coop_dispatch_rules(hub_id,enabled,min_risk,sla_hours)
        values($1,$2,$3,$4) on conflict(hub_id) do update set enabled=excluded.enabled,min_risk=excluded.min_risk,
          sla_hours=excluded.sla_hours,next_scan=clock_timestamp()`,[org,input.enabled,input.minRisk,input.slaHours]);
      return coopReply({rule:input});
    }
    if (!isGet&&route==="/dispatch") {
      needManager();noParams.parse(body);
      return coopReply(await runDispatch(tx,org,true));
    }
    if (route==="/tasks") {
      if (isGet) {
        const input=tasks.parse(query);
        return coopReply(await taskPage(tx,org,actor,manage,input.state,input.offset));
      }
      needManager();
      const result=await assignTask(tx,org,actor,assignInput.parse(body));
      return coopReply(result,result.replayed?200:201);
    }
    const task=route.match(taskRoute)?.[1];
    if (task) {
      if (isGet) {
        noParams.parse(query);
        return coopReply({events:await taskDetail(tx,org,actor,manage,task)});
      }
      return coopReply(await changeTask(tx,org,actor,manage,task,taskChange.parse(body)));
    }
    if (route==="/connectors") {
      needManager();
      if (isGet) {
        noParams.parse(query);
        return coopReply(await integrationOverview(tx,org));
      }
      return coopReply(await createConnector(tx,options.secret,org,actor,newConnector.parse(body)),201);
    }
    const connector=route.match(connectorRoute)?.[1];
    if (connector&&!isGet) {
      needManager();noParams.parse(body);
      return coopReply(await revokeConnector(tx,org,connector));
    }
    throw hidden();
  });
}

export async function workCooperative(store:Store,org:string) {
  return coopScope(store,org,"",async tx=>(await runDispatch(tx,org)).assigned>0);
}
