import type { SqlClient } from "../../db/store";
import { addDays } from "../water-pilot";
import type { FieldScope } from "../zone-twin/zones";
import { fieldClock } from "./clock";
import { economyError } from "./errors";

type Entry={
  id:string;plan:string;name:string;planName:string;zone:string;boundary:string;season:string;
  date:string;resource:string;startMinute:number;endMinute:number;
  state:"pending"|"performed"|"skipped"|"canceled";depthMm:number;liters:number;costMinor:number;
  activeBoundary:boolean;
};
export async function fieldCalendar(tx:SqlClient,scope:FieldScope,from:string,through:string,now:string) {
  if(through>addDays(from,30))throw economyError("BOARD_RANGE","Saha takvimini en fazla 31 gün aralığında aç.");
  const query=await tx.query(`
    select s.id,s.plan_id as plan,b.name,p.payload->>'label' as "planName",s.zone_id as zone,s.boundary_id as boundary,
      s.season_id as season,s.work_on::text as date,s.resource,s.start_minute as "startMinute",s.end_minute as "endMinute",s.state,
      s.payload->'depthMm' as "depthMm",s.payload->'bill'->'volumeLiters' as liters,s.payload->'bill'->'totalMinor' as "costMinor",
      b.state='active' and b.field_revision=$5 and not exists(select 1 from field_learning.zone_boundaries latest where
        (latest.org_id,latest.field_id,latest.zone_id)=(b.org_id,b.field_id,b.zone_id) and latest.version>b.version) as "activeBoundary"
    from field_learning.zone_economy_slots s join field_learning.zone_economy_plans p
      on (p.org_id,p.field_id,p.zone_id,p.boundary_id,p.season_id,p.id)=(s.org_id,s.field_id,s.zone_id,s.boundary_id,s.season_id,s.plan_id)
    join field_learning.zone_boundaries b
      on (b.org_id,b.field_id,b.zone_id,b.id)=(s.org_id,s.field_id,s.zone_id,s.boundary_id)
    where s.org_id=$1 and s.field_id=$2 and s.work_on between $3::date and $4::date
    order by s.work_on,s.start_minute,s.resource,s.id limit 241`,[scope.org,scope.field,from,through,scope.fieldRevision]);
  const selected=(query.rows as unknown as Entry[]).slice(0,240);
  const today=fieldClock(now);
  const isPast=(row:Entry)=>row.date<today.date||row.date===today.date&&row.endMinute<today.minute;
  const rows=selected.map(row=>({...row,overdue:row.state==="pending"&&isPast(row)}));
  const groups=new Map<string,typeof rows>();
  for(const row of rows)groups.set(row.date,[...(groups.get(row.date)??[]),row]);
  const days=[...groups].map(([date,list])=>({date,rows:list,plannedLiters:list.filter(row=>row.state==="pending")
    .reduce((sum,row)=>sum+row.liters,0)}));
  const resources=[...new Set(rows.map(row=>row.resource))].sort();
  return {field:scope.field,timeZone:today.timeZone,from,through,today:today.date,days,resources,
    truncated:query.rows.length>rows.length,counts:{planned:rows.filter(row=>row.state==="pending").length,
      performed:rows.filter(row=>row.state==="performed").length,overdue:rows.filter(row=>row.overdue).length}};
}
