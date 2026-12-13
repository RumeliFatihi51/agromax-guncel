import type { SqlClient,Store } from "../db/store";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { geometryHash } from "../../server/analysis-jobs.js";
import { databaseNow } from "./zone-twin/receipts";
import { refreshAffectedCropDecisions } from "./crop-decisions/worker";

type SignalKind="measurement"|"spatial_analysis"|"research_import"|"water_balance"|"platform_event";
type Signal={org:string;field:string;geometry:string;source:string;kind:SignalKind};
type Field={id:string;body:string};
type Work=(tx:SqlClient,org:string,field:Field)=>Promise<{id:string;geometry:string}>;
export const maxReassessmentAttempts=3;
const failureDelaySeconds=[20,75,240];
const batchSize=64;

export async function notifyFieldLearning(tx:SqlClient,signal:Signal) {
  if (process.env.AGROMAX_FIELD_LEARNING_ENABLED!=="true") return;
  // Producers publish the data and the signal in the same transaction.
  // Stored identifiers deduplicate retries even after an event has been applied.
  await tx.query(`insert into field_learning.reassessment_signals(id,org_id,field_id,geometry,source_kind,source_id)
    values($1,$2,$3,$4,$5,$6) on conflict(org_id,field_id,geometry,source_kind,source_id) do nothing`,
  [uid(),signal.org,signal.field,signal.geometry,signal.kind,signal.source]);
}

async function dueField(tx:SqlClient,org:string) {
  const [candidate]=(await tx.query(`select f.id,f.body
    from farm_records f
    where f.user_id=$1 and f.kind='field' and exists (
      select 1 from field_learning.reassessment_signals s where s.org_id=f.user_id and s.field_id=f.id
        and s.state='queued' and s.eligible_at<=clock_timestamp()
    ) order by (
      select min(s.eligible_at) from field_learning.reassessment_signals s
      where s.org_id=f.user_id and s.field_id=f.id and s.state='queued' and s.eligible_at<=clock_timestamp()
    ),f.id limit 1 for update of f skip locked`,[org])).rows;
  return candidate as Field|undefined;
}

async function closeObsolete(tx:SqlClient,org:string,field:string,geometry:string|null) {
  await tx.query(`update field_learning.reassessment_signals
    set state='superseded',finished_at=clock_timestamp(),error_code='GEOMETRY_CHANGED'
    where org_id=$1 and field_id=$2 and state='queued' and ($3::text is null or geometry<>$3)`,[org,field,geometry]);
}

function safeFailure(error:unknown) {
  const value=error as {code?:unknown;status?:unknown};
  const code=typeof value?.code==="string"&&/^[a-zA-Z0-9_]{1,80}$/.test(value.code)?value.code:"ASSESSMENT_FAILED";
  const status=typeof value?.status==="number"?value.status:null;
  return {code,retry:status===null || status===429 || status>=500};
}

export async function workTriggeredAssessments(store:Store,org:string,work:Work) {
  if (process.env.AGROMAX_FIELD_LEARNING_ENABLED!=="true") return false;
  return scoped(store,org,async tx=>{
    // Publish under the current field lock. A worker that loses its transaction cannot acknowledge a signal.
    const field=await dueField(tx,org);
    if (!field) return false;
    const parcel=JSON.parse(field.body);
    const geometry=parcel.geometry&&!parcel.deletedAt?geometryHash(parcel.geometry):null;
    await closeObsolete(tx,org,field.id,geometry);
    if (!geometry) return true;
    const batch=(await tx.query(`select id,attempts from field_learning.reassessment_signals
      where org_id=$1 and field_id=$2 and geometry=$3 and state='queued' and eligible_at<=clock_timestamp()
      order by eligible_at,id limit $4 for update skip locked`,[org,field.id,geometry,batchSize])).rows;
    if(!batch.length)return true;
    const ids=batch.map(item=>String(item.id));
    await tx.query("savepoint triggered_assessment");
    try {
      const run=await work(tx,org,field);
      if(run.geometry!==geometry)throw Object.assign(new Error("Field boundary changed"),{code:"GEOMETRY_CHANGED",status:409});
      await refreshAffectedCropDecisions(tx,org,field,await databaseNow(tx));
      await tx.query(`update field_learning.reassessment_signals set state='applied',run_id=$4,
        attempts=attempts+1,finished_at=clock_timestamp(),error_code=null
        where org_id=$1 and field_id=$2 and id=any($3::text[]) and state='queued'`,[org,field.id,ids,run.id]);
      await tx.query("release savepoint triggered_assessment");
    } catch(error) {
      await tx.query("rollback to savepoint triggered_assessment");
      const {code,retry}=safeFailure(error);
      await tx.query(`update field_learning.reassessment_signals set attempts=attempts+1,
        error_code=$4,state=case when $5::boolean and attempts+1<$6 then 'queued' else 'failed' end,
        eligible_at=clock_timestamp()+($7::int[])[attempts+1]*interval '1 second',
        finished_at=case when $5::boolean and attempts+1<$6 then null else clock_timestamp() end
        where org_id=$1 and field_id=$2 and id=any($3::text[]) and state='queued'`,
      [org,field.id,ids,code,retry,maxReassessmentAttempts,failureDelaySeconds]);
      await tx.query(`insert into field_learning.work(org_id,field_id,last_checked,last_error) values($1,$2,clock_timestamp(),$3)
        on conflict(org_id,field_id) do update set last_checked=excluded.last_checked,last_error=excluded.last_error`,[org,field.id,code]);
      await tx.query("release savepoint triggered_assessment");
      console.warn(JSON.stringify({event:"field_learning.signal_attempt_failed",fieldId:field.id,code,signals:ids.length}));
    }
    return true;
  });
}

export async function readReassessmentStatus(tx:SqlClient,scope:{org:string;field:string;geometry:string}) {
  const args=[scope.org,scope.field,scope.geometry];
  const [status]=(await tx.query(`select count(*) filter(where state='queued')::int as queued,
      count(*) filter(where state='failed' and finished_at>clock_timestamp()-interval '30 days')::int as failed,
      min(created_at) filter(where state='queued') as "oldestQueued",
      max(finished_at) filter(where state='applied') as "lastApplied"
    from field_learning.reassessment_signals where org_id=$1 and field_id=$2 and geometry=$3`,args)).rows;
  const results=(await tx.query(`select id,source_kind as kind,source_id as source,state,attempts,
      created_at as "receivedAt",finished_at as "finishedAt",run_id as "runId"
    from field_learning.reassessment_signals where org_id=$1 and field_id=$2 and geometry=$3
    order by created_at desc,id desc limit 12`,args)).rows;
  return {queued:Number(status?.queued??0),failed:Number(status?.failed??0),
    oldestQueued:status?.oldestQueued??null,lastApplied:status?.lastApplied??null,results};
}
