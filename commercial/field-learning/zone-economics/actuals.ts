import type { SqlClient } from "../../db/store";
import { uid } from "../../organizations/service";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import { dateOf,reasonKeys,spanDays } from "../zone-reason/context";
import type { ReasonScope } from "../zone-reason/context";
import { activeReceipts,buildCoverage } from "../zone-twin/coverage";
import { databaseNow,receiptsAt,saveZoneInput } from "../zone-twin/receipts";
import { saveAssessment } from "../zone-twin/assessments";
import type { Receipt } from "../zone-twin/contracts";
import { economyError,scopeWhere,utc } from "./errors";
import { fieldClock } from "./clock";
import type { ActualRequest } from "./contracts";
import type { StoredPlan,StoredSlot } from "./plan-store";
import { addPlanEvent,slotById,updateClosing } from "./plan-store";
import { actualBill,grossLiters } from "./pricing";

type Performed=Extract<ActualRequest["outcome"],{kind:"performed"}>;
type Proof={id:string;digest:string;source:string;method:string;date:string;recordedAt:string;createdForEntry:boolean};
type PerformedData={kind:"performed";date:string;grossMm:number;liters:number;runMinutes:number|null;
  energyWh:number|null;laborMinutes:number|null;costs:Performed["costs"];note:string;receipt:Proof;financial:ReturnType<typeof actualBill>};
type ActualData=PerformedData|{kind:"skipped";date:string;reason:string;note:string;
  costs?:Performed["costs"];financial?:ReturnType<typeof actualBill>};
export type ActualRecord={id:string;plan:string;slot:string;previous:string|null;receipt:string|null;
  date:string;revision:number;outcome:"performed"|"skipped";digest:string;requestDigest:string;createdAt:string;payload:ActualData};
const columns=`id,plan_id as plan,slot_id as slot,previous_id as previous,receipt_id as receipt,performed_on::text as date,
  revision,outcome,digest,request_digest as "requestDigest",${utc("created_at")} as "createdAt",payload`;
const material=(row:Record<string,unknown>)=>row as unknown as ActualRecord;
const actualIntegrity=(row:ActualRecord)=>fingerprint(row.payload)===row.digest&&row.outcome===row.payload.kind&&row.date===row.payload.date;

export async function actualHistory(tx:SqlClient,key:ReasonScope,plan:string) {
  const rows=await tx.query(`select ${columns} from field_learning.zone_economy_actuals where ${scopeWhere} and plan_id=$6
    order by slot_id,revision desc limit 211`,[...reasonKeys(key),plan]);
  if(rows.rows.length>210)throw economyError("HISTORY_LIMIT","Gerçekleşme arşivi sınırı aşıldı.",409);
  const history=rows.rows.map(material);
  if(history.some(row=>!actualIntegrity(row)))throw economyError("ACTUAL_INTEGRITY","Saha gerçekleşme kaydı doğrulanamadı.",409);
  return history;
}

function usableReceipt(active:Receipt[],id:string,date:string,grossMm:number) {
  const row=active.find(item=>item.id===id&&item.kind==="irrigation");
  if(!row?.evidence)return null;
  const daily=row.input.irrigation?.find(entry=>entry.date===date&&Math.abs(entry.grossMm-grossMm)<=1e-8);
  return daily?row:null;
}
async function verifyUniqueDay(tx:SqlClient,key:ReasonScope,slot:StoredSlot,date:string) {
  const match=await tx.query(`select item.id from field_learning.zone_economy_actuals item
    where ${scopeWhere} and item.performed_on=$6::date and item.slot_id<>$7 and item.outcome='performed'
      and not exists(select 1 from field_learning.zone_economy_actuals next where next.previous_id=item.id) limit 1`,
    [...reasonKeys(key),date,slot.id]);
  if(match.rows.length)throw economyError("ACTUAL_DAY_USED","Bu sulama günü başka bir takvim satırına bağlandı.",409);
}

async function chooseReceipt(tx:SqlClient,key:ReasonScope,outcome:Performed,old:ActualRecord|undefined,now:string) {
  const {actualOn,grossMm,receipt}=outcome;
  const cutoff=await databaseNow(tx);
  const active=activeReceipts(await receiptsAt(tx,key,cutoff),cutoff);
  const covered=buildCoverage(active,dateOf(now)).day(actualOn).irrigation;
  if(receipt) {
    const supplied=usableReceipt(active,receipt,actualOn,grossMm);
    if(supplied&&covered.state==="present")return {row:supplied,inserted:false};
    throw economyError("ACTUAL_RECEIPT","Seçilen sulama kaydı gün, miktar veya etkin kaynakla uyuşmuyor.",409);
  }
  if(covered.state==="conflict")
    throw economyError("ACTUAL_WATER_CONFLICT","Aynı günde çelişen sulama kayıtları var. Bölge veri geçmişinde çöz.",409);
  if(covered.state==="present"&&Math.abs(covered.value.grossMm-grossMm)<=1e-8) {
    const compatible=covered.sources.map(source=>usableReceipt(active,source.id,actualOn,grossMm)).find(Boolean);
    if(compatible)return {row:compatible,inserted:false};
  }
  const owned=old?.payload.kind==="performed"?old.payload.receipt:null;
  const replace=covered.state==="present"&&owned?.createdForEntry?active.find(item=>item.id===owned.id&&
    item.input.irrigation?.length===1&&item.input.irrigation[0]?.date===actualOn&&
    covered.sources.length===1&&covered.sources[0]?.id===item.id):null;
  if(covered.state==="present"&&!replace)
    throw economyError("ACTUAL_WATER_ALREADY_RECORDED","Bu güne farklı bir sulama kaydı bağlı. Bölge kaydını düzeltip tekrar seç.",409);
  const row=await saveZoneInput(tx,key,{
    boundary:key.boundary.id,season:key.season.id,kind:"irrigation",rows:[{date:actualOn,grossMm}],
    source:outcome.source,method:outcome.method,observedOn:actualOn,consent:true,
    ...(replace&&{replaces:replace.id,revisionReason:"Takvim gerçekleşme miktarı düzeltildi."}),
  },dateOf(now));
  return {row,inserted:true};
}

function checkIntake(slot:StoredSlot,plan:StoredPlan,input:ActualRequest,previous:ActualRecord|undefined,now:string) {
  const date=input.outcome.actualOn;
  if(date>dateOf(now)||date>fieldClock(now).date||date<slot.date||spanDays(slot.date,date)>14)
    throw economyError("ACTUAL_DATE","Gerçekleşme gününü plan günü ile onu izleyen 14 gün arasında ve gerçekleşmiş bir tarih olarak gir.");
  if(previous) {
    if(previous.digest!==input.expected||input.outcome.kind!==previous.outcome||date!==previous.date)
      throw economyError("ACTUAL_CHANGED","Düzeltme aynı uygulama günü ve sonuç türünde en son kayıt üzerinden yapılmalı.",409);
    if(previous.revision>=30)throw economyError("ACTUAL_REV_LIMIT","Bu takvim satırında düzeltme sınırına ulaşıldı.",409);
  } else if(plan.state!=="confirmed"||slot.state!=="pending"||slot.digest!==input.expected)
    throw economyError("ACTUAL_CLOSED","Yalnız açık ve doğrulanan takvim satırını kayıt altına alabilirsin.",409);
  if(input.outcome.kind==="performed"&&input.outcome.grossMm===0)
    throw economyError("ACTUAL_ZERO","Sulama yapılmadıysa takvim satırını gerekçeyle gerçekleşmedi olarak kapat.");
}

async function prepareValue(tx:SqlClient,key:ReasonScope,slot:StoredSlot,input:ActualRequest,old:ActualRecord|undefined,now:string) {
  const {outcome,note}=input;
  if(outcome.kind==="skipped") {
    const costs=outcome.costs??[];
    return {data:{kind:"skipped",date:outcome.actualOn,reason:outcome.reason,note,
      ...(costs.length>0&&{costs,financial:actualBill(costs,"partial")})} satisfies ActualData,recorded:false};
  }
  await verifyUniqueDay(tx,key,slot,outcome.actualOn);
  const {row,inserted}=await chooseReceipt(tx,key,outcome,old,now);
  const evidence=row.evidence!;
  const owned=old?.payload.kind==="performed"&&old.payload.receipt.id===row.id&&old.payload.receipt.createdForEntry;
  const proof={id:row.id,digest:evidence.digest,source:evidence.name,method:evidence.method,date:outcome.actualOn,
    recordedAt:row.createdAt,createdForEntry:inserted||Boolean(owned)};
  const data={kind:"performed",date:outcome.actualOn,grossMm:outcome.grossMm,
    liters:grossLiters(outcome.grossMm,key.boundary.areaM2),runMinutes:outcome.runMinutes,energyWh:outcome.energyWh,
    laborMinutes:outcome.laborMinutes,financial:actualBill(outcome.costs,outcome.accounting),costs:outcome.costs,note,receipt:proof} satisfies ActualData;
  return {data,recorded:inserted};
}

export async function recordActual(tx:SqlClient,key:ReasonScope,plan:StoredPlan,slotId:string,input:ActualRequest,now:string) {
  const idempotency=fingerprint(input);
  const scope=reasonKeys(key);
  const [retried]=(await tx.query(`select ${columns} from field_learning.zone_economy_actuals where ${scopeWhere} and request_id=$6`,
    [...scope,input.request])).rows;
  if(retried) {
    const row=material(retried);
    if(row.requestDigest!==idempotency||row.slot!==slotId||row.plan!==plan.id)
      throw economyError("REQUEST_REUSED","Bu gerçekleşme isteği daha önce farklı içerikle kullanıldı.",409);
    if(!actualIntegrity(row))throw economyError("ACTUAL_INTEGRITY","Saha kaydı doğrulanamadı.",409);
    return row;
  }
  const slot=await slotById(tx,key,plan.id,slotId);
  const previous=(await actualHistory(tx,key,plan.id)).find(row=>row.slot===slot.id);
  checkIntake(slot,plan,input,previous,now);
  const date=input.outcome.actualOn;
  if(date<key.season.sowing||date>addDays(key.season.sowing,365))
    throw economyError("ACTUAL_SEASON","Gerçekleşme günü bölge sezonu dışında.");
  const result=await prepareValue(tx,key,slot,input,previous,now);
  const selected=result.data;
  const revision=(previous?.revision??0)+1;
  const [row]=(await tx.query(`insert into field_learning.zone_economy_actuals
    (id,org_id,field_id,zone_id,boundary_id,season_id,plan_id,slot_id,previous_id,receipt_id,performed_on,revision,outcome,
      request_id,request_digest,digest,payload,created_by)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18) returning ${columns}`,
  [uid(),...scope,plan.id,slot.id,previous?.id??null,selected.kind==="performed"?selected.receipt.id:null,date,revision,selected.kind,
    input.request,idempotency,fingerprint(selected),JSON.stringify(selected),key.scope.actor])).rows;
  const item=material(row!);
  await tx.query(`update field_learning.zone_economy_slots set state=$7 where ${scopeWhere} and id=$6`,
    [...scope,slot.id,selected.kind]);
  await addPlanEvent(tx,key,plan.id,slot.id,input.request,idempotency,previous?"actual_revised":"actual_recorded",
    {actual:item.id,previous:previous?.id??null,revision,outcome:item.outcome});
  await updateClosing(tx,key,plan,input.request,idempotency);
  if(result.recorded)await saveAssessment(tx,key,dateOf(now));
  return item;
}
