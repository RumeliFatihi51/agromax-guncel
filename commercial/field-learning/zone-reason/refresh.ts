import type { SqlClient } from "../../db/store";
import { databaseNow, seasonById } from "../zone-twin/receipts";
import { fieldZones } from "../zone-twin/zones";
import type { FieldScope } from "../zone-twin/zones";
import { reasonKeys } from "./context";
import type { ReasonScope } from "./context";
import { liveReason, saveReason } from "./storage";

const cadenceMinutes=10;
const perScan=2;
type Subject={zone:string;boundary:string;season:string;run:string};

async function dueRegions(tx:SqlClient,field:FieldScope,ids:string[],now:string) {
  const query=await tx.query(`
    select r.zone_id as zone,s.boundary_id as boundary,s.id as season,r.id as run
    from (select distinct on (boundary_id) org_id,field_id,zone_id,boundary_id,id
      from field_learning.zone_seasons
      where org_id=$1 and field_id=$2 and boundary_id=any($3::text[])
      order by boundary_id,sowing_day desc,id desc) s
    join lateral (
      select id,zone_id,cutoff_at from field_learning.zone_reason_runs r
      where (r.org_id,r.field_id,r.zone_id,r.boundary_id,r.season_id)=
        (s.org_id,s.field_id,s.zone_id,s.boundary_id,s.id)
      order by cutoff_at desc,id desc limit 1
    ) r on true
    left join field_learning.zone_reason_refresh f on
      (f.org_id,f.field_id,f.zone_id,f.boundary_id,f.season_id)=(s.org_id,s.field_id,s.zone_id,s.boundary_id,s.id)
    where f.checked_at is null or f.checked_at<=$4::timestamptz-make_interval(mins=>$5::int)
    order by f.checked_at asc nulls first,r.cutoff_at,s.id
    limit $6`,[field.org,field.field,ids,now,cadenceMinutes,perScan]);
  return query.rows as unknown as Subject[];
}

async function recordCheck(tx:SqlClient,key:ReasonScope,now:string,run:string,status:"current"|"refreshed"|"blocked") {
  await tx.query(`insert into field_learning.zone_reason_refresh
    (org_id,field_id,zone_id,boundary_id,season_id,checked_at,reasoning_id,state)
    values($1,$2,$3,$4,$5,$6,$7,$8)
    on conflict (season_id) do update set checked_at=excluded.checked_at,reasoning_id=excluded.reasoning_id,state=excluded.state`,
  [...reasonKeys(key),now,run,status]);
}

/** The field-learning worker already holds the parcel row lock before calling this function. */
export async function refreshZoneReasoning(tx:SqlClient,field:FieldScope) {
  if(field.demo||!field.eligible)return {checked:0,refreshed:0,blocked:0};
  const now=await databaseNow(tx);
  const boundaries=(await fieldZones(tx,field)).filter(item=>item.state==="active"&&item.fieldRevision===field.fieldRevision);
  if(!boundaries.length)return {checked:0,refreshed:0,blocked:0};
  const byId=new Map(boundaries.map(row=>[row.id,row]));
  const tasks=await dueRegions(tx,field,Array.from(byId.keys()),now);
  let refreshed=0,blocked=0;
  for(const task of tasks) {
    const boundary=byId.get(task.boundary)!;
    const scope={...field,zone:boundary.zone};
    const key={scope,boundary,season:await seasonById(tx,scope,boundary.id,task.season)};
    await tx.query("savepoint refresh_zone_reason");
    try {
      const cutoff=await databaseNow(tx);
      const current=await liveReason(tx,key,cutoff);
      const next=current.active?current.run!:await saveReason(tx,key,cutoff);
      const changed=next.id!==task.run;
      await recordCheck(tx,key,cutoff,next.id,changed?"refreshed":"current");
      if(changed)refreshed++;
    } catch(error) {
      await tx.query("rollback to savepoint refresh_zone_reason");
      await recordCheck(tx,key,now,task.run,"blocked");
      blocked++;
      console.warn(JSON.stringify({event:"field_learning.zone_reason_refresh_blocked",fieldId:field.field,
        zoneId:boundary.zone,code:(error as {code?:string}).code??"REASON_REFRESH_ERROR"}));
    } finally {
      await tx.query("release savepoint refresh_zone_reason");
    }
  }
  return {checked:tasks.length,refreshed,blocked};
}

export async function lastAutomaticReview(tx:SqlClient,key:ReasonScope) {
  const [item]=(await tx.query(`select reasoning_id as reasoning,state,
    to_char(checked_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "checkedAt"
    from field_learning.zone_reason_refresh
    where org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 and season_id=$5`,reasonKeys(key))).rows;
  return item??null;
}
