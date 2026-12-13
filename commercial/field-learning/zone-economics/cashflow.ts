import type { SqlClient } from "../../db/store";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import { reasonKeys } from "../zone-reason/context";
import type { ReasonScope } from "../zone-reason/context";
import { dayList } from "../zone-twin/coverage";
import type { ActualRecord } from "./actuals";
import type { StoredSlot } from "./plan-store";
import { economyError } from "./errors";

export const cashflowMethod="zone-calendar-matched-cost-period-v1";
type Line={slot:string;plan:string;scheduled:string;status:StoredSlot["state"];slotDigest:string;appointment:StoredSlot["payload"];
  actualId:string|null;actualDate:string|null;actualDigest:string|null;actual:ActualRecord["payload"]|null};

export async function periodRows(tx:SqlClient,key:ReasonScope,from:string,through:string):Promise<Line[]> {
  const rows=await tx.query(`
    select s.id as slot,s.plan_id as plan,s.work_on::text as scheduled,s.state as status,
      s.digest as "slotDigest",s.payload as appointment,
      a.id as "actualId",a.performed_on::text as "actualDate",a.digest as "actualDigest",a.payload as actual
    from field_learning.zone_economy_slots s
    left join lateral (
      select id,performed_on,digest,payload
      from field_learning.zone_economy_actuals a
      where (a.org_id,a.field_id,a.zone_id,a.boundary_id,a.season_id,a.slot_id)=
        (s.org_id,s.field_id,s.zone_id,s.boundary_id,s.season_id,s.id)
      order by revision desc limit 1
    ) a on true
    where (s.org_id,s.field_id,s.zone_id,s.boundary_id,s.season_id)=($1,$2,$3,$4,$5)
      and (s.work_on between $6::date-14 and $7::date)
      and (s.work_on between $6::date and $7::date or a.performed_on between $6::date and $7::date)
    order by s.work_on,s.start_minute,s.id limit 241`,[...reasonKeys(key),from,through]);
  if(rows.rows.length>240)throw economyError("PERIOD_LIMIT","Bu aralık 240 takvim satırını aşıyor. Daha kısa tarih aralığı seç.",422);
  const result=rows.rows as unknown as Line[];
  if(result.some(row=>fingerprint(row.appointment)!==row.slotDigest||row.actual&&fingerprint(row.actual)!==row.actualDigest))
    throw economyError("PERIOD_INTEGRITY","Bir maliyet kaydı doğrulanamadı.",409);
  return result;
}

type Period={from:string;through:string};
const included=(range:Period,date:string)=>date>=range.from&&date<=range.through;
const initial={water:0,energy:0,labor:0,setup:0,other:0};
type Buckets=typeof initial;

export function rollupCashflow(range:Period,rows:Line[]) {
  const dates=dayList(range.from,range.through,92);
  const series=new Map(dates.map(date=>[date,{date,plannedMinor:0,outstandingMinor:0,recordedMinor:null as number|null,
    fullyMatchedMinor:null as number|null,scheduled:0,performed:0,missingCosts:0,partialCosts:0}]));
  const byCategory:Buckets={...initial};
  const recordedScopes={declared:0,documented:0};
  const coverage={scheduledInPeriod:0,performedInPeriod:0,partialCosts:0,missingCosts:0,fullCosts:0,
    costPairCount:0,scheduledOutsidePeriod:0,performedOutsidePeriod:0,docLines:0,declaredLines:0,skippedExpenses:0};
  const totals={plannedMinor:0,outstandingMinor:0,releasedMinor:0,recordedMinor:null as number|null,
    comparableActualMinor:null as number|null,comparablePlannedMinor:null as number|null,varianceMinor:null as number|null};
  for(const row of rows) {
    const scheduled=series.get(row.scheduled);
    const cost=row.appointment.bill.totalMinor;
    if(scheduled) {
      scheduled.scheduled++;
      coverage.scheduledInPeriod++;
      scheduled.plannedMinor+=cost;
      totals.plannedMinor+=cost;
      if(row.status==="pending") {
        scheduled.outstandingMinor+=cost;
        totals.outstandingMinor+=cost;
      } else if(row.status==="skipped"||row.status==="canceled")totals.releasedMinor+=cost;
    }
    if(row.actual?.kind==="skipped"&&row.actualDate&&row.actual.financial?.known) {
      const day=series.get(row.actualDate);
      if(!day)continue;
      coverage.skippedExpenses++;
      day.recordedMinor=(day.recordedMinor??0)+row.actual.financial.statedMinor;
      totals.recordedMinor=(totals.recordedMinor??0)+row.actual.financial.statedMinor;
      for(const invoice of row.actual.costs??[]) {
        byCategory[invoice.category]+=invoice.minor;
        if(invoice.proof==="declared"){coverage.declaredLines++;recordedScopes.declared+=invoice.minor;}
        else {coverage.docLines++;recordedScopes.documented+=invoice.minor;}
      }
      continue;
    }
    if(row.actual?.kind!=="performed"||!row.actualDate)continue;
    const actual=series.get(row.actualDate);
    if(!actual) {
      if(scheduled)coverage.performedOutsidePeriod++;
      continue;
    }
    if(!scheduled)coverage.scheduledOutsidePeriod++;
    actual.performed++;
    coverage.performedInPeriod++;
    const finance=row.actual.financial;
    if(finance.known) {
      actual.recordedMinor=(actual.recordedMinor??0)+finance.statedMinor;
      totals.recordedMinor=(totals.recordedMinor??0)+finance.statedMinor;
    }
    if(!finance.known){actual.missingCosts++;coverage.missingCosts++;}
    else if(finance.comparableMinor===null){actual.partialCosts++;coverage.partialCosts++;}
    else {
      coverage.fullCosts++;
      if(scheduled) {
        coverage.costPairCount++;
        actual.fullyMatchedMinor=(actual.fullyMatchedMinor??0)+finance.comparableMinor;
        totals.comparableActualMinor=(totals.comparableActualMinor??0)+finance.comparableMinor;
        totals.comparablePlannedMinor=(totals.comparablePlannedMinor??0)+cost;
      }
    }
    for(const invoice of row.actual.costs) {
      byCategory[invoice.category]+=invoice.minor;
      if(invoice.proof==="declared") {
        coverage.declaredLines++;
        recordedScopes.declared+=invoice.minor;
      } else {
        coverage.docLines++;
        recordedScopes.documented+=invoice.minor;
      }
    }
  }
  if(totals.comparableActualMinor!==null)totals.varianceMinor=totals.comparableActualMinor-(totals.comparablePlannedMinor??0);
  let planned=0,recorded:number|null=null;
  const points=[...series.values()].map(value=>{
    planned+=value.plannedMinor;
    if(value.recordedMinor!==null)recorded=(recorded??0)+value.recordedMinor;
    return {...value,cumulativePlannedMinor:planned,cumulativeRecordedMinor:recorded};
  });
  const dayLabels=rows.flatMap(row=>row.actual?.kind==="performed"&&row.actualDate&&included(range,row.actualDate)?[{
    plan:row.plan,slot:row.slot,actualId:row.actualId,actualOn:row.actualDate,scheduledOn:row.scheduled,
    planned:row.appointment.bill.totalMinor,known:row.actual.financial.known?row.actual.financial.statedMinor:null,
    verified:row.actual.financial.comparableMinor,
  }]:[]);
  return {method:cashflowMethod,period:range,coverage,totals,byCategory,proof:recordedScopes,points,receipts:dayLabels};
}

export async function readCashflow(tx:SqlClient,key:ReasonScope,range:Period) {
  if(range.through>addDays(range.from,91))throw economyError("FINANCE_WINDOW","Maliyet geçmişini bir defada en fazla 92 gün aç.");
  const rows=await periodRows(tx,key,range.from,range.through);
  const total=rollupCashflow(range,rows);
  return {scope:{zone:key.scope.zone,boundary:key.boundary.id,season:key.season.id,profile:key.season.profile},
    ...total,digest:fingerprint([key.boundary.id,key.season.id,total])};
}
