import type { SqlClient } from "../db/store";
import { fingerprint } from "../terra-brain/kernel";
import { geometryHash } from "../../server/analysis-jobs.js";
import { DomainError } from "../core/errors";
import { captureRun } from "./memory-provenance";
import { databaseNow } from "./zone-twin/receipts";
import { queueResourceCheck } from "./memory-resource-checks";
import { bindMemoryTransition } from "./memory-as-of";
import { recordModelReview } from "./memory-review-store";

export type MemoryScope={org:string; field:string};
export type TrackKind="water"|"season";
export type Track={
  id:string;kind:TrackKind;anchor:string;currentRun:string;geometry:string;state:"watching"|"review"|"archived"|"paused";title:string;
  createdAt:string;changedAt:string;
};
export type FieldVersion={geometry:string|null;parcel:{
  name:string;geometry:unknown;geometryVersion:string;demo?:boolean;area?:number;crop?:string;sowingDate?:string;location?:string;
}};
export type PlatformEvent={
  id:string;geometry:string|null;kind:string;source:string;payload:Record<string,unknown>;
  attempts:number;createdAt:string;state:"queued"|"completed"|"failed";errorCode:string|null;
};
export const trackColumns=`id,kind,anchor,current_run as "currentRun",geometry,state,title,
  created_at as "createdAt",changed_at as "changedAt"`;
export const eventColumns=`id,geometry,kind,source,payload,attempts,
  to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt",state,error_code as "errorCode"`;
export const enabled = () => process.env.AGROMAX_FIELD_LEARNING_ENABLED==="true";

export async function fieldVersion(tx:SqlClient,scope:MemoryScope,lock=false) {
  const [row]=(await tx.query(`select body from farm_records where user_id=$1 and id=$2 and kind='field'${lock?" for share":""}`,
    [scope.org,scope.field])).rows;
  if(!row)return null;
  const parcel=JSON.parse(String(row.body));
  const geometry=parcel.geometry&&!parcel.deletedAt?geometryHash(parcel.geometry):null;
  return {geometry,parcel:{...parcel,geometryVersion:geometry??geometryHash(null)}} as FieldVersion;
}

export async function emitReview(tx:SqlClient,scope:MemoryScope,geometry:string,source:string,mutation:string) {
  const id=fingerprint(["memory-review-v1",scope,source,mutation]).slice(0,32);
  await tx.query(`insert into field_learning.platform_events(org_id,field_id,id,geometry,kind,source,payload)
    values($1,$2,$3,$4,'review',$5,jsonb_build_object('track',$5::text)) on conflict(org_id,field_id,id) do nothing`,
  [scope.org,scope.field,id,geometry,source]);
  return id;
}

async function emitManualRevision(tx: SqlClient, scope: MemoryScope, track: Track, run: string, now: string) {
  const id = fingerprint(["manual-decision-revision-v1", scope.org, scope.field, track.id, track.currentRun, run]).slice(0,32);
  const payload = { track: track.id, before: track.currentRun, after: run, run };
  const result = await tx.query(`insert into field_learning.platform_events(org_id,field_id,id,geometry,kind,source,payload,state,
    created_at,available_at,finished_at,attempts)
    values($1,$2,$3,$4,'manual_run',$5,$6::jsonb,'completed',$7::timestamptz,$7::timestamptz,$7::timestamptz,1)
    on conflict(org_id,field_id,id) do nothing returning id`,
  [scope.org,scope.field,id,track.geometry,run,JSON.stringify(payload),now]);
  if(result.rows.length)await recordModelReview(tx,scope,track,{
    id,geometry:track.geometry,kind:"manual_run",source:run,payload,state:"completed",createdAt:now,attempts:1,errorCode:null,
  },{state:"recomputed",reason:"manual_new_run",after:run},now);
  return id;
}

export async function watchPlan(tx:SqlClient,scope:MemoryScope,geometry:string,kind:TrackKind,run:string,title:string,
  parent?:string|null, optional=false) {
  const now=await databaseNow(tx);
  await bindMemoryTransition(tx,parent?"manual_new_run":"watch_started");
  const parents=parent ? (await tx.query(`select ${trackColumns} from field_learning.decision_tracks
    where org_id=$1 and field_id=$2 and geometry=$3 and kind=$4
    and current_run=$5 and state in ('watching','review') order by id for update`,
  [scope.org,scope.field,geometry,kind,parent])).rows as unknown as Track[] : [];
  for(const track of parents) {
    if(track.currentRun===run)continue;
    await captureRun(tx,scope,track,track.currentRun,now);
    await captureRun(tx,scope,track,run,now);
    const event=await emitManualRevision(tx,scope,track,run,now);
    await bindMemoryTransition(tx,"manual_new_run",event);
    await tx.query(`update field_learning.decision_tracks set current_run=$4,state='watching',
      changed_at=clock_timestamp(),title=$5 where (org_id,field_id,id)=($1,$2,$3)`,[scope.org,scope.field,track.id,run,title]);
    await queueResourceCheck(tx,scope,track,run);
  }
  if(parents.length)return true;
  const id=fingerprint(["decision-track",scope.org,scope.field,kind,run]).slice(0,32);
  const [known]=(await tx.query(`select ${trackColumns} from field_learning.decision_tracks where org_id=$1 and field_id=$2
    and kind=$3 and (current_run=$4 or anchor=$4)
    order by (current_run=$4) desc,created_at desc,id limit 1`,[scope.org,scope.field,kind,run])).rows as unknown as Track[];
  if(known){
    await captureRun(tx,scope,known,run,now);
    await queueResourceCheck(tx,scope,known,known.currentRun);
    return true;
  }
  const [count]=(await tx.query(`select count(*)::int as n from field_learning.decision_tracks where org_id=$1 and field_id=$2
    and geometry=$3 and state in ('watching','review')`,[scope.org,scope.field,geometry])).rows;
  if(Number(count?.n)>=24) {
    if(optional)return false;
    throw new DomainError("MEMORY_CAPACITY","Bu parselde 24 karar izleniyor. Bir izlemeyi duraklatıp yeniden dene.",422);
  }
  const [created]=(await tx.query(`insert into field_learning.decision_tracks(org_id,field_id,id,anchor,current_run,geometry,kind,title)
    values($1,$2,$3,$4,$4,$5,$6,$7) on conflict(org_id,field_id,kind,anchor) do nothing returning ${trackColumns}`,
  [scope.org,scope.field,id,run,geometry,kind,title])).rows as unknown as Track[];
  if(created){
    await captureRun(tx,scope,created,run,now);
    await queueResourceCheck(tx,scope,created,run);
  }
  return true;
}
