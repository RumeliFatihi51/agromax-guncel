import { z } from "zod";
import { DomainError } from "../core/errors";
import type { SqlClient, Store } from "../db/store";
import { uid } from "../organizations/service";
import { fingerprint } from "../terra-brain/kernel";
import { businessDay } from "./farm-planner";
import { geometryHash } from "../../server/analysis-jobs.js";
import { accountId, coopId, readTriage, type TriageParcel } from "./coop-triage";

export const assignInput=z.object({
  farm:coopId,field:coopId,mutation:coopId,engineer:accountId.nullable(),
  title:z.string().trim().min(2).max(140),notes:z.string().trim().max(1500),slaHours:z.number().int().min(1).max(168),
}).strict();
export const ruleInput=z.object({
  enabled:z.boolean(),minRisk:z.enum(["urgent","inspect"]),slaHours:z.number().int().min(1).max(168),
}).strict();
export const taskChange=z.discriminatedUnion("action",[
  z.object({revision:z.number().int().positive(),action:z.enum(["start","done","cancel"]),note:z.string().trim().max(1500)}).strict(),
  z.object({revision:z.number().int().positive(),action:z.literal("reassign"),engineer:accountId,note:z.string().trim().max(1500)}).strict(),
]);
const openStates=["assigned","in_progress"];
const active="t.state in ('assigned','in_progress')";
const missing=()=>new DomainError("COOP_NOT_FOUND","Görev, işletme veya parsel bulunamadı.",404);
export const hidden=missing;
const changed=(message:string)=>new DomainError("COOP_CONFLICT",message,409);
const unavailable=()=>new DomainError("COOP_CAPACITY","Atamaya uygun ve kapasitesi bulunan mühendis yok.",409);

export async function coopScope<T>(store:Store,org:string,actor:string,run:(tx:SqlClient)=>Promise<T>) {
  return store.transaction(async tx=>{
    await tx.query("select set_config('agromax.coop_org',$1,true),set_config('agromax.coop_actor',$2,true)",[org,actor]);
    return run(tx);
  });
}
export async function hubLock(tx:SqlClient,hub:string) {
  await tx.query("select pg_advisory_xact_lock(hashtext($1))",["coop-dispatch:"+hub]);
}
export async function dispatchConsent(tx:SqlClient,hub:string,farm:string) {
  if (hub===farm) return;
  const [link]=(await tx.query(`select scope from field_learning.coop_grants where hub_id=$1 and farm_id=$2
    and revoked_at is null`,[hub,farm])).rows;
  if (link?.scope!=="dispatch") throw missing();
}
export async function engineerRoster(tx:SqlClient,hub:string) {
  return (await tx.query(`select e.user_id as id,u.name,e.capacity,e.active,
    (select count(*)::int from field_learning.coop_tasks t where t.hub_id=e.hub_id and t.assigned_to=e.user_id
      and ${active} and (t.farm_id=t.hub_id or exists(select 1 from field_learning.coop_grants g
        where g.hub_id=t.hub_id and g.farm_id=t.farm_id and g.revoked_at is null and g.scope='dispatch'))) as "open"
    from field_learning.coop_engineers e join auth_users u on u.id=e.user_id where e.hub_id=$1
    order by e.active desc,lower(u.name),e.user_id limit 250`,[hub])).rows;
}
async function chooseEngineer(tx:SqlClient,hub:string,requested:string|null) {
  const rows=await engineerRoster(tx,hub);
  const eligible=rows.filter(row=>row.active && Number(row.open)<Number(row.capacity))
    .sort((a,b)=>Number(a.open)/Number(a.capacity)-Number(b.open)/Number(b.capacity)||
      Number(a.open)-Number(b.open)||String(a.id).localeCompare(String(b.id)));
  const result=requested ? eligible.find(row=>row.id===requested) : eligible[0];
  if (!result) throw unavailable();
  return String(result.id);
}
type Assignment = z.infer<typeof assignInput>;
async function createTask(tx:SqlClient,hub:string,actor:string,input:Assignment,parcel:TriageParcel,signal:string|null) {
  const assigned=await chooseEngineer(tx,hub,input.engineer);
  const id=uid();
  const result=await tx.query(`insert into field_learning.coop_tasks
    (hub_id,farm_id,field_id,id,created_by,mutation,request_digest,assigned_to,mode,title,notes,evidence,signal,state,due_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,'assigned',clock_timestamp()+$14::int*interval '1 hour')
    on conflict do nothing returning id,due_at as "dueAt"`,
    [hub,input.farm,input.field,id,actor,input.mutation,fingerprint(input),assigned,signal?"auto":"manual",
      input.title,input.notes,JSON.stringify(parcel),signal,input.slaHours]);
  if (!result.rows[0]) return null;
  await tx.query(`insert into field_learning.coop_task_history(hub_id,task_id,revision,actor_id,action,details)
    values($1,$2,1,$3,'assigned',jsonb_build_object('engineer',$4::text,'mode',$5::text,'slaHours',$6::int))`,
    [hub,id,actor,assigned,signal?"auto":"manual",input.slaHours]);
  return {id,assigned,dueAt:result.rows[0].dueAt,replayed:false};
}
export async function assignTask(tx:SqlClient,hub:string,actor:string,input:Assignment) {
  await hubLock(tx,hub);
  await dispatchConsent(tx,hub,input.farm);
  const [prior]=(await tx.query(`select id,request_digest,assigned_to as assigned,due_at as "dueAt" from field_learning.coop_tasks
    where hub_id=$1 and created_by=$2 and mutation=$3`,[hub,actor,input.mutation])).rows;
  if (prior) {
    if (prior.request_digest!==fingerprint(input)) throw changed("İşlem anahtarı farklı bir görevde kullanılmış.");
    return {id:prior.id,assigned:prior.assigned,dueAt:prior.dueAt,replayed:true};
  }
  const [locked]=(await tx.query("select id from farm_records where user_id=$1 and id=$2 and kind='field' for share",
    [input.farm,input.field])).rows;
  if (!locked) throw missing();
  const parcel=(await readTriage(tx,hub,businessDay(new Date()),input.farm,input.field)).rows[0];
  if (!parcel?.canDispatch) throw missing();
  const task=await createTask(tx,hub,actor,input,parcel,null);
  if (!task) throw changed("Bu parselde zaten açık bir saha görevi var.");
  return task;
}
export async function runDispatch(tx:SqlClient,hub:string,force=false) {
  await hubLock(tx,hub);
  const [rule]=(await tx.query(`select enabled,min_risk,sla_hours from field_learning.coop_dispatch_rules
    where hub_id=$1 and enabled and ($2::boolean or next_scan<=now())`,[hub,force])).rows;
  if (!rule) return {enabled:false,assigned:0};
  await tx.query("update field_learning.coop_dispatch_rules set next_scan=now()+interval '5 minutes' where hub_id=$1",[hub]);
  const pool=await engineerRoster(tx,hub);
  if (!pool.some(row=>row.active&&Number(row.open)<Number(row.capacity))) return {enabled:true,assigned:0};
  const {rows,truncated}=await readTriage(tx,hub,businessDay(new Date()));
  const candidates=rows.filter(row=>row.canDispatch&&(row.risk==="urgent"||rule.min_risk==="inspect"&&row.risk==="inspect"));
  const signals=(await tx.query(`select farm_id,field_id,signal,state from field_learning.coop_tasks
    where hub_id=$1 and (state in ('assigned','in_progress') or signal is not null)`,[hub])).rows;
  const open=new Set(signals.filter(row=>openStates.includes(String(row.state))).map(row=>row.farm_id+"/"+row.field_id));
  const used=new Set(signals.flatMap(row=>row.signal?[row.signal]:[]));
  let assigned=0;
  for(const parcel of candidates) {
    if (assigned>=20) break;
    const signal=fingerprint([parcel.farm,parcel.field,parcel.geometry,parcel.latest,parcel.reason,parcel.provider,parcel.method,parcel.indices]);
    if (used.has(signal)||open.has(parcel.farm+"/"+parcel.field)) continue;
    // Grant updates take the same hub lock as dispatch.
    if (parcel.farm!==hub && !(await tx.query(`select 1 from field_learning.coop_grants
      where hub_id=$1 and farm_id=$2 and revoked_at is null and scope='dispatch'`,[hub,parcel.farm])).rows.length) continue;
    const [field]=(await tx.query(`select body from farm_records
      where user_id=$1 and id=$2 and body::jsonb->>'deletedAt' is null for share`,[parcel.farm,parcel.field])).rows;
    if (!field || geometryHash(JSON.parse(String(field.body)).geometry)!==parcel.geometry) continue;
    try {
      const task=await createTask(tx,hub,"coop-dispatch",{
        farm:parcel.farm,field:parcel.field,mutation:uid(),engineer:null,slaHours:Number(rule.sla_hours),
        title:"Uydu sinyalini sahada kontrol et",
        notes:"Parseldeki örtü veya nem indeksi değişimini saha gözlemiyle doğrula.",
      },parcel,signal);
      if (task) assigned++;
    } catch(error){
      if (!(error instanceof DomainError) || error.code!=="COOP_CAPACITY") throw error;
      break;
    }
  }
  return {enabled:true,assigned,truncated};
}

const permitted=`(
  ($3::boolean and (t.hub_id=$1 or t.farm_id=$1)) or
  (t.assigned_to=$2 and exists(select 1 from field_learning.coop_engineers e
    where e.hub_id=t.hub_id and e.user_id=$2 and e.active))
) and (t.farm_id=t.hub_id or exists(select 1 from field_learning.coop_grants g
  where g.hub_id=t.hub_id and g.farm_id=t.farm_id and g.revoked_at is null
    and g.scope='dispatch'))`;

export async function taskPage(tx:SqlClient,org:string,actor:string,manage:boolean,state:string,offset:number) {
  const page=(await tx.query(`select t.id,t.hub_id as hub,t.farm_id as farm,t.field_id as field,
    o.name as "farmName",u.name as "engineerName",t.assigned_to as engineer,t.title,t.notes,t.state,t.mode,t.revision,t.evidence,
    t.due_at as "dueAt",t.closed_at as "closedAt",t.created_at as "createdAt",
    case when t.state='cancelled' then 'cancelled'
      when t.state='done' then case when t.closed_at>t.due_at then 'late' else 'met' end
      when t.due_at<=now() then 'overdue' when t.due_at<=now()+interval '4 hours' then 'due_soon' else 'on_track' end as sla
    from field_learning.coop_tasks t join organizations o on o.id=t.farm_id join auth_users u on u.id=t.assigned_to
    where ${permitted} and ($4='all' or $4='open' and ${active} or $4='overdue' and ${active} and t.due_at<=now()
      or $4='closed' and not (${active}))
    order by (${active}) desc,t.due_at,t.id limit 41 offset $5`,[org,actor,manage,state,offset])).rows;
  const [counts]=(await tx.query(`select count(*) filter(where ${active})::int as "open",
    count(*) filter(where ${active} and t.due_at<=now())::int as overdue,
    count(*) filter(where t.state='done' and t.closed_at<=t.due_at)::int as "onTime",
    count(*) filter(where t.state='done' and t.closed_at>t.due_at)::int as late
    from field_learning.coop_tasks t where ${permitted}`,[org,actor,manage])).rows;
  return {rows:page.slice(0,40),next:page.length>40?offset+40:null,counts};
}
export async function taskDetail(tx:SqlClient,org:string,actor:string,manage:boolean,id:string) {
  const [task]=(await tx.query(`select t.hub_id as hub,t.id from field_learning.coop_tasks t where ${permitted} and t.id=$4`,
    [org,actor,manage,id])).rows;
  if (!task) throw missing();
  return (await tx.query(`select h.revision,h.action,h.details,h.at
    from field_learning.coop_task_history h where h.hub_id=$1 and h.task_id=$2 order by h.revision desc limit 100`,
    [task.hub,id])).rows;
}
export async function changeTask(tx:SqlClient,org:string,actor:string,manage:boolean,id:string,input:z.infer<typeof taskChange>) {
  const [found]=(await tx.query(`select t.hub_id from field_learning.coop_tasks t where ${permitted} and t.id=$4`,
    [org,actor,manage,id])).rows;
  if (!found) throw missing();
  const hub=String(found.hub_id);
  await hubLock(tx,hub);
  const [task]=(await tx.query(`select t.* from field_learning.coop_tasks t where ${permitted} and t.id=$4 for update of t`,
    [org,actor,manage,id])).rows;
  if (!task) throw missing();
  const manager=manage&&hub===org;
  const engineer=task.assigned_to===actor && (await tx.query(`select 1 from field_learning.coop_engineers
    where hub_id=$1 and user_id=$2 and active`,[hub,actor])).rows.length>0;
  if (!openStates.includes(String(task.state)) || task.revision!==input.revision)
    throw changed("Görev değişmiş veya kapanmış. Güncel sürümü aç.");
  const adminAction=input.action==="cancel"||input.action==="reassign";
  if (adminAction?!manager:!engineer)
    throw new DomainError("FORBIDDEN","Bu görevi değiştirme yetkiniz yok.",403);
  if (input.action==="start"&&task.state!=="assigned" || input.action==="done"&&(task.state!=="in_progress"||!input.note))
    throw changed("Görevi önce başlat, tamamlamak için saha sonucunu yaz.");
  let assigned=String(task.assigned_to);
  if (input.action==="reassign") {
    if (input.engineer===assigned) throw changed("Görev zaten bu mühendiste.");
    assigned=await chooseEngineer(tx,hub,input.engineer);
  }
  const state={start:"in_progress",done:"done",cancel:"cancelled",reassign:"assigned"}[input.action];
  const closed=state==="done"||state==="cancelled";
  const revised=(await tx.query(`update field_learning.coop_tasks set state=$3,assigned_to=$4,
    revision=revision+1,closed_at=case when $5::boolean then clock_timestamp() else null end
    where hub_id=$1 and id=$2 returning revision`,[hub,id,state,assigned,closed])).rows[0]!;
  await tx.query(`insert into field_learning.coop_task_history(hub_id,task_id,revision,actor_id,action,details)
    values($1,$2,$3,$4,$5,jsonb_build_object('note',$6::text,'engineer',$7::text))`,
    [hub,id,revised.revision,actor,input.action,input.note,assigned]);
  return {id,state,revision:revised.revision};
}
