import type { SqlClient } from "../../db/store";
import { uid } from "../../organizations/service";
import { fingerprint } from "../../terra-brain/kernel";
import { reasonKeys } from "../zone-reason/context";
import type { ReasonScope } from "../zone-reason/context";
import { planningInput } from "../zone-reason/planning-input";
import { dayReservations } from "./context";
import type { ConfirmRequest, Cursor } from "./contracts";
import { planVersion } from "./contracts";
import { economyError,scopeWhere,utc } from "./errors";
import { fieldClock } from "./clock";
import { getRun } from "./runs";
import type { StoredRun } from "./runs";
import { assessScenario } from "./scenario";
import type { Candidate } from "./scenario";
import { activeTariff } from "./tariffs";
import type { Appointment } from "./scheduling";
import { verifyResourceSlots } from "./scheduling";

type PlanState="confirmed"|"closed"|"canceled";
export type SlotState="pending"|"performed"|"skipped"|"canceled";
type Event="confirmed"|"canceled"|"actual_recorded"|"actual_revised"|"closed"|"expense_batch";
function freezePlan(run:StoredRun,candidate:Candidate,reason:string) {
  return {version:planVersion,
    scope:run.manifest.planning.scope,method:run.method,profile:run.manifest.profile.id,
    run:run.id,runDigest:run.resultDigest,tariff:run.tariff,tariffDigest:run.manifest.terms.digest,
    handoff:run.handoff,handoffDigest:run.manifest.planning.digest,candidate:candidate.id,label:candidate.label,
    dates:run.result.dates,resource:run.manifest.conditions.limits.resource,timeZone:"Europe/Istanbul",
    budget:{...run.result.waterAndMoney,plannedMinor:candidate.bill.totalMinor,plannedLiters:candidate.bill.volumeLiters},
    intent:reason,calendar:candidate.slots,starting:run.result.starting,
    weatherCases:candidate.traces.map(row=>({name:row.name,conditions:row.conditions,summary:row.summary})),
  } as const;
}
export type StoredPlan={id:string;run:string;candidate:string;state:PlanState;digest:string;createdAt:string;requestDigest:string;
  closedAt:string|null;closeNote:string|null;payload:ReturnType<typeof freezePlan>};
export type StoredSlot={id:string;plan:string;state:SlotState;digest:string;date:string;payload:Appointment;createdAt:string};

const columns=`id,run_id as run,candidate_digest as candidate,request_digest as "requestDigest",state,digest,
  ${utc("created_at")} as "createdAt",${utc("closed_at")} as "closedAt",close_note as "closeNote",payload`;
const slotCols=`id,plan_id as plan,work_on::text as date,state,digest,payload,${utc("created_at")} as "createdAt"`;
export async function planById(tx:SqlClient,key:ReasonScope,id:string) {
  const [row]=(await tx.query(`select ${columns} from field_learning.zone_economy_plans
    where ${scopeWhere} and id=$6`,[...reasonKeys(key),id])).rows;
  if(!row)throw economyError("PLAN_NOT_FOUND","Saha takvimi bu bölge sezonunda bulunamadı.",404);
  const plan=row as unknown as StoredPlan;
  if(plan.payload.version!==planVersion||fingerprint(plan.payload)!==plan.digest)
    throw economyError("PLAN_INTEGRITY","Saha takviminin veri özeti uyuşmuyor.",409);
  return plan;
}

export async function planList(tx:SqlClient,key:ReasonScope,before:Cursor|null) {
  const page=12;
  const result=(await tx.query(`select id, run_id as run,state,digest,${utc("created_at")} as "createdAt",
      payload->>'label' as label,payload->'dates' as dates,payload->'budget'->'plannedMinor' as "plannedMinor",
      payload->'budget'->'plannedLiters' as "plannedLiters"
    from field_learning.zone_economy_plans where ${scopeWhere}
      and ($6::timestamptz is null or (created_at,id)<($6::timestamptz,$7))
    order by created_at desc,id desc limit $8`,[...reasonKeys(key),before?.at??null,before?.id??null,page+1])).rows;
  const items=result.slice(0,page);
  const last=items.at(-1);
  return {items,next:result.length>page&&last?{at:last.createdAt,id:last.id}:null};
}
export async function planSlots(tx:SqlClient,key:ReasonScope,id:string) {
  const data=(await tx.query(`select ${slotCols} from field_learning.zone_economy_slots
    where ${scopeWhere} and plan_id=$6 order by work_on,start_minute,id`,[...reasonKeys(key),id])).rows;
  return data as unknown as StoredSlot[];
}
export async function planEvents(tx:SqlClient,key:ReasonScope,id:string) {
  const result=await tx.query(`select id,slot_id as slot,event,payload,created_by as actor,${utc("created_at")} as "createdAt"
    from field_learning.zone_economy_events where ${scopeWhere} and plan_id=$6 order by created_at,id limit 500`,[...reasonKeys(key),id]);
  return result.rows;
}
export async function slotById(tx:SqlClient,key:ReasonScope,plan:string,id:string) {
  const [row]=(await tx.query(`select ${slotCols} from field_learning.zone_economy_slots where ${scopeWhere} and plan_id=$6 and id=$7`,
    [...reasonKeys(key),plan,id])).rows;
  if(!row)throw economyError("SLOT_NOT_FOUND","Takvim satırı bulunamadı.",404);
  const slot=row as unknown as StoredSlot;
  if(fingerprint(slot.payload)!==slot.digest||slot.payload.date!==slot.date)
    throw economyError("SLOT_INTEGRITY","Takvim satırının veri özeti uyuşmuyor.",409);
  return slot;
}

export async function addPlanEvent(tx:SqlClient,key:ReasonScope,plan:string,slot:string|null,request:string,
  digest:string,event:Event,payload:Record<string,unknown>) {
  await tx.query(`insert into field_learning.zone_economy_events
    (id,org_id,field_id,zone_id,boundary_id,season_id,plan_id,slot_id,request_id,request_digest,event,payload,created_by)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13)`,
  [uid(),...reasonKeys(key),plan,slot,request,digest,event,JSON.stringify(payload),key.scope.actor]);
}

async function currentCandidate(tx:SqlClient,key:ReasonScope,run:StoredRun,input:ConfirmRequest,now:string) {
  if(run.resultDigest!==input.expected)throw economyError("RUN_CHANGED","Karşılaştırma özeti değişti.",409);
  const chosen=run.result.alternatives.find(row=>row.id===input.candidate);
  if(!chosen||chosen.state!=="feasible"||!chosen.slots.length)
    throw economyError("PLAN_RESTRICTED","Yalnız denetimleri geçen ve uygulama içeren seçenekler takvime alınabilir.",409);
  const checks=assessScenario(run.manifest,chosen.applications,chosen.label,chosen.domain);
  if(fingerprint(checks)!==fingerprint(chosen))throw economyError("CANDIDATE_REPLAY","Seçenek yeniden doğrulanamadı.",409);

  const source=await planningInput(tx,key,run.handoff,now);
  if(source.digest!==run.manifest.planning.digest)throw economyError("HANDOFF_CHANGED","Bölge kanıtı değişti. Yeni karşılaştırma oluştur.",409);
  const days=run.manifest.dates;
  const tariff=await activeTariff(tx,key,run.tariff,days[0]!,days.at(-1)!);
  if(tariff.digest!==run.manifest.terms.digest)throw economyError("TARIFF_CHANGED","Tarife değişti. Seçeneği yeniden hesapla.",409);

  const clock=fieldClock(now);
  if(chosen.slots.some(item=>item.date<clock.date||item.date===clock.date&&item.startMinute<=clock.minute))
    throw economyError("SLOT_EXPIRED","Geçmiş uygulama saatleri takvime alınamaz. Saat aralığını güncelle.",409);
  // A physical pump code is shared per organization, including plans for different parcels.
  await tx.query("select id from organizations where id=$1 for update",[key.scope.org]);
  const busy=await dayReservations(tx,key,chosen.slots[0]!.date,chosen.slots.at(-1)!.date,run.manifest.conditions.limits.resource);
  const conflicts=verifyResourceSlots(chosen.slots,busy,key.scope.zone);
  if(conflicts.length)throw economyError("CALENDAR_CONFLICT","Pompa veya bölge takviminde çakışma var.",409,{conflicts});
  return chosen;
}

export async function confirmPlan(tx:SqlClient,key:ReasonScope,input:ConfirmRequest,now:string) {
  const digest=fingerprint(input);
  const scope=reasonKeys(key);
  const [duplicate]=(await tx.query(`select id,request_digest as digest from field_learning.zone_economy_plans
    where ${scopeWhere} and request_id=$6`,[...scope,input.request])).rows;
  if(duplicate) {
    if(digest!==duplicate.digest)throw economyError("REQUEST_REUSED","Takvim onay isteğinin içeriği değişti.",409);
    return planById(tx,key,String(duplicate.id));
  }
  const run=await getRun(tx,key,input.run);
  const candidate=await currentCandidate(tx,key,run,input,now);
  const payload=freezePlan(run,candidate,input.note);
  const id=uid(),planDigest=fingerprint(payload);
  await tx.query(`insert into field_learning.zone_economy_plans
    (id,org_id,field_id,zone_id,boundary_id,season_id,run_id,candidate_digest,request_id,request_digest,digest,payload,created_by)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13)`,
  [id,...scope,run.id,candidate.id,input.request,digest,planDigest,JSON.stringify(payload),key.scope.actor]);
  for(const slot of candidate.slots) {
    await tx.query(`insert into field_learning.zone_economy_slots
      (id,org_id,field_id,zone_id,boundary_id,season_id,plan_id,work_on,resource,start_minute,end_minute,digest,payload,created_by)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14)`,
    [uid(),...scope,id,slot.date,slot.resource,slot.startMinute,slot.endMinute,fingerprint(slot),JSON.stringify(slot),key.scope.actor]);
  }
  await addPlanEvent(tx,key,id,null,input.request,digest,"confirmed",{note:input.note,slots:candidate.slots.length,resultDigest:run.resultDigest});
  return planById(tx,key,id);
}

type CancelRequest={reason:string;expected:string;request:string};
export async function cancelPlan(tx:SqlClient,key:ReasonScope,plan:StoredPlan,input:CancelRequest) {
  const args=reasonKeys(key);
  const digest=fingerprint(input);
  const [past]=(await tx.query(`select request_digest as digest from field_learning.zone_economy_events
    where ${scopeWhere} and plan_id=$6 and request_id=$7 and event='canceled'`,[...args,plan.id,input.request])).rows;
  if(past) {
    if(past.digest!==digest)throw economyError("REQUEST_REUSED","İptal isteğinin içeriği değişti.",409);
    return plan;
  }
  if(plan.digest!==input.expected||plan.state!=="confirmed")
    throw economyError("PLAN_CLOSED","Yalnız açık takvim iptal edilebilir.",409);
  await tx.query(`update field_learning.zone_economy_slots set state='canceled' where ${scopeWhere} and plan_id=$6 and state='pending'`,
    [...args,plan.id]);
  await tx.query(`update field_learning.zone_economy_plans set state='canceled',closed_at=clock_timestamp(),close_note=$7
    where ${scopeWhere} and id=$6 and state='confirmed'`,[...args,plan.id,input.reason]);
  await addPlanEvent(tx,key,plan.id,null,input.request,digest,"canceled",{reason:input.reason});
  return planById(tx,key,plan.id);
}

export async function updateClosing(tx:SqlClient,key:ReasonScope,plan:StoredPlan,request:string,digest:string) {
  if(plan.state!=="confirmed")return;
  const remaining=(await planSlots(tx,key,plan.id)).filter(row=>row.state==="pending");
  if(remaining.length)return;
  await tx.query(`update field_learning.zone_economy_plans set state='closed',closed_at=clock_timestamp()
    where ${scopeWhere} and id=$6`,[...reasonKeys(key),plan.id]);
  await addPlanEvent(tx,key,plan.id,null,request,digest,"closed",{trigger:"no_pending_slots"});
}
