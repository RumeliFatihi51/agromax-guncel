import type { SqlClient } from "../../db/store";
import { addDays } from "../water-pilot";
import { dateOf,spanDays } from "../zone-reason/context";
import type { ReasonScope } from "../zone-reason/context";
import { activeReceipts,buildCoverage } from "../zone-twin/coverage";
import { receiptsAt } from "../zone-twin/receipts";
import { fieldClock } from "./clock";
import { slotById } from "./plan-store";

export async function priorIrrigationSources(tx:SqlClient,key:ReasonScope,plan:string,slotId:string,requested:string,now:string) {
  const slot=await slotById(tx,key,plan,slotId);
  const latest=[fieldClock(now).date,dateOf(now),addDays(slot.date,14),addDays(key.season.sowing,365)].sort()[0]!;
  if(requested<slot.date||requested>latest||spanDays(slot.date,requested)>14)return {date:requested,state:"outside_range",options:[]};
  const receipts=activeReceipts(await receiptsAt(tx,key,now),now);
  const observed=buildCoverage(receipts,dateOf(now)).day(requested).irrigation;
  if(observed.state!=="present")return {date:requested,state:observed.state,options:[]};
  return {date:requested,state:"present",options:observed.sources.map(row=>({
    id:row.id,digest:row.digest,source:row.name,method:row.method,recordedAt:row.importedAt,
    grossMm:observed.value.grossMm,scope:row.scope,
  }))};
}
