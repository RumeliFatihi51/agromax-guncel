import type { SqlClient, Store } from "../db/store";
import { DomainError } from "../core/errors";
import { fingerprint } from "../terra-brain/kernel";
import { scoped } from "../terra-brain/service";
import { notifyFieldLearning } from "./reassessment-queue";
import { databaseNow } from "./zone-twin/receipts";
import { prepareTwin, readTwin, saveTwin } from "./dynamic-twin-store";
import { decisionsForTwin } from "./decision-api";
import { decisionRecords, preserveSeasonExpenses, readSeason, readSeasonBasis, saveSeason, seasonWater } from "./season-twin-store";
import { addDays } from "../operations/farm-planner";
import { captureRun } from "./memory-provenance";
import { recoveryInput } from "./memory-recovery";
import { checkTrackResources, dispatchResourceChange, queueOverdueResourceCheck } from "./memory-resource-checks";
import { bindMemoryTransition } from "./memory-as-of";
import { decideImpact, decisionEventInput } from "./memory-impact-policy";
import { decisionEvidence, findOutcomeTracks, impactBasis, restoreLegacyImpactBasis, storeImpact } from "./memory-impact-store";
import { recordModelReview } from "./memory-review-store";
import { reconcileOutcome } from "./memory-outcome";
import { recordRegionImpacts } from "./memory-region-store";
import { expenseReplay } from "./memory-expense";
import { enabled, eventColumns, fieldVersion, trackColumns, type FieldVersion,
  type MemoryScope, type PlatformEvent, type Track } from "./memory-events";

export type Effect = {
  state:"unchanged"|"recomputed"|"review"|"archived";
  reason:string;
  after?:string;
  evidence?:Record<string,unknown>;
};
const unchanged=(reason:string):Effect=>({state:"unchanged",reason});
const review=(reason:string,evidence?:Record<string,unknown>):Effect=>({state:"review",reason,evidence});
type Scope = MemoryScope & {geometry:string; parcel:FieldVersion["parcel"]};
const diff=(before:number|null,after:number|null)=>({
  before, after, delta:before!==null&&after!==null?after-before:null,
});
type WaterRun = Awaited<ReturnType<typeof readTwin>>;

export function waterImpact(previous:WaterRun["result"],next:WaterRun["result"]) {
  const sameDates=fingerprint(previous.dates)===fingerprint(next.dates);
  const options=previous.options.flatMap(before=>{
    const after=next.options.find(value=>value.key===before.key);
    if(!after)return [];
    return [{
      key:before.key, feasibleBefore:before.feasible,feasibleAfter:after.feasible,
      water:sameDates?diff(before.volumeM3,after.volumeM3):null,
      cost:sameDates?diff(before.bill?.totalMinor??null,after.bill?.totalMinor??null):null,
      worstStress:sameDates?diff(before.maxStressDays,after.maxStressDays):null,
      common:before.traces[0]!.rows.flatMap(row=>{
        const match=after.traces[0]!.rows.find(value=>value.date===row.date);
        return match?[{date:row.date,depletion:diff(row.depletionMm,match.depletionMm)}]:[];
      }),
    }];
  });
  return {sameDates,options,choiceBefore:previous.advice?.option??null,choiceAfter:next.advice?.option??null};
}

async function refreshWater(tx:SqlClient,scope:Scope,track:Track,now:string):Promise<Effect> {
  const before=await readTwin(tx,scope,track.currentRun,now,false);
  if(!before.verified)return review("run_verification_failed");
  const source=await prepareTwin(tx,scope,now);
  if(source.state!=="ready")return review(source.state);
  if(source.synthetic!==before.manifest.synthetic)return review("origin_changed");
  if(source.season!==before.manifest.season)return review("season_changed");
  if(source.report===before.manifest.input.report)
    return before.active||before.manifest.synthetic?unchanged("same_water_sources"):review("forecast_stale");
  const request={...before.manifest.input,report:source.report};
  const nextWindow=Array.from({length:request.horizon},(_,i)=>addDays(source.forecast.issuedOn,i+1));
  if([...request.manual,...request.baseline??[]].some(item=>!nextWindow.includes(item.date)))
    return review("calendar_outside_window",{previousDates:before.result.dates,nextDates:nextWindow});
  const saved=await saveTwin(tx,{...scope,actor:"decision-memory-worker"},request,now);
  if(saved.state!=="ready")return review(saved.state);
  if(saved.id===before.id)return unchanged("same_water_sources");
  const after=await readTwin(tx,scope,saved.id,now,false);
  if(!after.verified)throw new DomainError("MEMORY_VERIFICATION_FAILED","Yeni su koşumu doğrulanamadı.",500);
  const oldDecision=await decisionsForTwin(tx,scope,before.manifest.input.report);
  const previousWater=oldDecision?.verified?oldDecision.row.result.water:null;
  const measured=source.water?.measurementId ? {id:source.water.measurementId,day:source.water.day,observedMm:source.water.observedMm,
    previous:previousWater?.measurementId??null,
    delta:previousWater?.day===source.water.day&&previousWater.observedMm!==null&&source.water.observedMm!==null
      ? source.water.observedMm-previousWater.observedMm:null} : null;
  return {state:"recomputed",reason:"water_replayed",after:after.id,evidence:{
    ...waterImpact(before.result,after.result), previousReport:before.manifest.input.report, nextReport:source.report,
    previousForecast:before.manifest.forecast.future.id, nextForecast:source.forecast.future.id,
    measured,
  }};
}
type SeasonRun=Awaited<ReturnType<typeof readSeason>>;

export function seasonImpact(before:SeasonRun["result"],after:SeasonRun["result"]) {
  return before.plans.flatMap(row=>{
    const next=after.plans.find(item=>item.title===row.title);
    if(!next)return [];
    return [{title:row.title,water:diff(row.waterM3,next.waterM3),cost:diff(row.costMinor,next.costMinor),
      margin:diff(row.cases?.[1]?.marginMinor??null,next.cases?.[1]?.marginMinor??null),
      thermal:diff(row.thermal.total,next.thermal.total),eligibleBefore:row.eligible,eligibleAfter:next.eligible}];
  });
}

async function refreshSeason(tx:SqlClient,scope:Scope,track:Track,now:string,explicit: boolean):Promise<Effect> {
  const before=await readSeason(tx,scope,track.currentRun);
  const {basis,input}=before.manifest;
  const {variants,...candidate}=await readSeasonBasis(tx,{...scope,actor:"decision-memory-worker",legacy:false},input.sowing,input.through,now);
  const live=explicit?candidate:preserveSeasonExpenses(candidate,before);
  const changedKeys=["records","decision","findings","datasets","thermal","field","analyses","truncated"].filter(key=>key==="records"?
    fingerprint(decisionRecords(basis.records,input))!==fingerprint(decisionRecords(live.records,input)):
    fingerprint(Object(basis)[key]??null)!==fingerprint(Object(live)[key]??null));
  if(live.field.sample!==basis.field.sample)return review("origin_changed");
  if(input.discovery&&!live.findings.some(item=>item.id===input.discovery))return review("finding_not_current");
  const owner={...scope,actor:"decision-memory-worker",legacy:false};
  let waterRun=input.waterRun;
  if(waterRun) {
    const original=await seasonWater(tx,owner,waterRun,now);
    if(!original.active&&!original.synthetic) {
      const refreshed=await refreshWater(tx,scope,{...track,currentRun:waterRun},now);
      if(!refreshed.after)return review("season_water_stale",{changed:changedKeys,waterRun,waterReason:refreshed.reason});
      const replacement=await seasonWater(tx,owner,refreshed.after,now);
      const same=input.plans.every(plan=>{
        const prior=original.options.find(item=>item.key===plan.waterOption);
        const next=replacement.options.find(item=>item.key===plan.waterOption);
        return prior&&next&&prior.from===next.from&&prior.through===next.through&&
          fingerprint(prior.applications)===fingerprint(next.applications);
      });
      if(!same)return review("season_water_schedule_changed",{changed:changedKeys,waterRun,nextWater:refreshed.after});
      waterRun=refreshed.after;
      changedKeys.push("water");
    }
  }
  if(!changedKeys.length&&waterRun===input.waterRun)return unchanged("same_season_sources");
  const next=await saveSeason(tx,owner,{...input,waterRun},candidate.stamp,before.id,now,!explicit);
  return {state:"recomputed",reason:"season_replayed",after:next.id,evidence:{changed:changedKeys,
    beforeStamp:basis.stamp,afterStamp:live.stamp, options:seasonImpact(before.result,next.result)}};
}

async function writeEffect(tx:SqlClient,scope:MemoryScope,track:Track,event:PlatformEvent,effect:Effect) {
  await tx.query(`insert into field_learning.decision_effects(org_id,field_id,event_id,track_id,state,reason,before_run,after_run,evidence)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) on conflict(org_id,field_id,event_id,track_id) do nothing`,
  [scope.org,scope.field,event.id,track.id,effect.state,effect.reason,track.currentRun,effect.after??null,JSON.stringify(effect.evidence??{})]);
  if(effect.state==="unchanged")return;
  await bindMemoryTransition(tx,effect.reason,event.id);
  const state=effect.state==="recomputed"?"watching":effect.state;
  const [row]=(await tx.query(`update field_learning.decision_tracks set current_run=coalesce($4,current_run),state=$5,
    changed_at=clock_timestamp() where org_id=$1 and field_id=$2 and id=$3 and (state<>$5 or ($4::text is not null and current_run<>$4)) returning id`,
  [scope.org,scope.field,track.id,effect.after??null,state])).rows;
  if(row) {
    const notification=fingerprint(["memory-publication-v1",scope,event.id,track.id]).slice(0,32);
    const title=effect.state==="recomputed"?"Tarla Zekâsı · Plan yeniden hesaplandı":"Tarla Zekâsı · Planı incele";
    await tx.query(`insert into farm_notifications(id,user_id,type,title,message,job_id,field_id,created_at)
      values($1,$2,'decision_memory',$3,$4,$5,$6,clock_timestamp()::text) on conflict(id) do nothing`,
    [notification,scope.org,title,track.title,track.id,scope.field]);
  }
}

async function processEvent(tx:SqlClient,scope:MemoryScope,event:PlatformEvent) {
  if(event.kind==="resource_change"){
    await dispatchResourceChange(tx,scope,event);
    return;
  }
  const field=await fieldVersion(tx,scope,true);
  const geometry=field?.geometry??null;
  if(geometry && (!event.geometry||event.geometry===geometry) &&
    (["field","analysis","weather"].includes(event.kind)||
      event.kind==="record"&&["season","irrigation"].includes(String(event.payload.category))||
      event.kind==="observation"&&event.payload.category==="soilMoisture")) {
    await notifyFieldLearning(tx,{...scope,geometry,source:event.id,kind:"platform_event"});
  }
  const now=await databaseNow(tx);
  await recordRegionImpacts(tx,scope,event,geometry,now);
  const outcomeTracks=await findOutcomeTracks(tx,scope,event);
  const rows=(await tx.query(`select ${trackColumns} from field_learning.decision_tracks
    where org_id=$1 and field_id=$2 and (state in ('watching','review') or state='paused' and $5 or id=any($6::text[]))
    and ($3::text is null or id=$3) and created_at<=$4::timestamptz order by kind='season',id for update`,
  [scope.org,scope.field,event.kind==="resource_check"||event.kind==="review"&&event.source!=="field"?event.source:null,event.createdAt,
    !geometry||event.kind==="field",[...outcomeTracks.keys()]])).rows as unknown as Track[];
  if(!rows.length)return;
  const subjects=rows.map(track=>({ ...track, currentRun: outcomeTracks.get(track.id)??track.currentRun }));
  const basis=await impactBasis(tx,scope,subjects,event);
  await restoreLegacyImpactBasis(tx,scope,subjects,event,basis,now,geometry);
  for(const track of rows) {
    const outcomeRun=outcomeTracks.get(track.id);
    if(outcomeRun){
      const subject={...track,currentRun:outcomeRun};
      const input=decisionEvidence(subject,track.geometry,field?!!field.parcel.demo:null,basis.get(track.id));
      const route=decideImpact(decisionEventInput(event),input);
      if(route.action==="verify_outcome"){
        const outcome=await reconcileOutcome(tx,scope,event,subject,now);
        await storeImpact(tx,scope,subject,event,route,input,now,outcome);
      }
      else if(route.action==="record_context")await storeImpact(tx,scope,subject,event,route,input,now);
      continue;
    }
    if(geometry===track.geometry&&track.state==="paused")continue;
    if(geometry===track.geometry&&event.kind==="resource_check"){
      if(track.kind==="season"&&event.geometry===track.geometry&&event.payload.run===track.currentRun)
        await checkTrackResources(tx,scope,track,event.id,now);
      continue;
    }
    const evidence=decisionEvidence(track,geometry,field?!!field.parcel.demo:null,basis.get(track.id));
    const route=decideImpact(decisionEventInput(event),evidence);
    // Store disqualifications for examined inputs without retaining unrelated work against every watch.
    if(route.action!=="skip"||route.links.length||route.sourceQuality||["record_outside_decision_window","event_boundary_mismatch"].includes(route.reason)){
      const outcome=route.action==="verify_outcome"?await reconcileOutcome(tx,scope,event,track,now):undefined;
      await storeImpact(tx,scope,track,event,route,evidence,now,outcome);
    }
    if(["skip","record_context","verify_outcome"].includes(route.action))continue;
    let effect:Effect;
    if(route.action==="archive")effect={state:"archived",reason:route.reason};
    else if(route.action==="request_review")effect=review(route.reason,{links:route.links});
    else {
      const owner={...scope,geometry:track.geometry,parcel:field!.parcel};
      try {
        await captureRun(tx,scope,track,track.currentRun,now);
        if(track.kind==="season"&&event.kind==="record"&&event.payload.category==="cost"){
          const rerun=await expenseReplay(tx,owner,track,event);
          effect=rerun.type==="published"?{state:"recomputed",reason:"season_expense_replayed",after:rerun.next.id,
            evidence:{...rerun.evidence,options:seasonImpact(rerun.before.result,rerun.next.result)}}:
            rerun.type==="review"?review(rerun.reason):unchanged(rerun.reason);
        }else effect=track.kind==="water"?await refreshWater(tx,owner,track,now):await refreshSeason(tx,owner,track,now,event.kind==="review");
        if(effect.after)await captureRun(tx,scope,track,effect.after,now);
      } catch(error) {
        if(!(error instanceof DomainError)||![404,409,422].includes(error.status))throw error;
        effect=review("source_review_required",{code:error.code});
      }
    }
    await writeEffect(tx,scope,track,event,effect);
    await recordModelReview(tx,scope,track,event,effect,now);
    if(effect.after&&Array.isArray(effect.evidence?.workReview)&&effect.evidence.workReview.length)
      await recordModelReview(tx,scope,{...track,currentRun:effect.after},event,review("approved_budget_review"),now);
    if(track.kind==="season"&&effect.state!=="archived"&&(effect.after||event.kind==="review"))
      await checkTrackResources(tx,scope,{...track,currentRun:effect.after??track.currentRun},event.id,now);
  }
}

const retries=[10,45,120,360,900];
export async function workDecisionMemory(store:Store,org:string) {
  if(!enabled())return false;
  return scoped(store,org,async tx=>{
    // Per-field order with skip-locked parallel work across parcels and orphan events.
    const [candidate]=(await tx.query(`select e.field_id as "fieldId",e.id from field_learning.platform_events e
      where e.org_id=$1 and e.state='queued' and e.available_at<=clock_timestamp()
      and not exists (select 1 from field_learning.platform_events p where p.org_id=e.org_id and p.field_id=e.field_id
        and p.state='queued' and (p.created_at,p.id)<(e.created_at,e.id))
      order by e.available_at,e.created_at,e.id limit 1 for update of e skip locked`,[org])).rows;
    if(!candidate)return queueOverdueResourceCheck(tx,org,await databaseNow(tx));
    const scope={org,field:String(candidate.fieldId)};
    const [event]=(await tx.query(`select ${eventColumns} from field_learning.platform_events where org_id=$1 and field_id=$2 and id=$3`,
      [org,scope.field,candidate.id])).rows as unknown as PlatformEvent[];
    if(!event)return false;
    await tx.query("savepoint memory_effects");
    try {
      await processEvent(tx,scope,await recoveryInput(tx,scope,event));
      await tx.query(`update field_learning.platform_events set state='completed',attempts=attempts+1,error_code=null,
        finished_at=clock_timestamp() where org_id=$1 and field_id=$2 and id=$3`,
      [org,scope.field,event.id]);
    } catch(error) {
      await tx.query("rollback to savepoint memory_effects");
      const detail=error as {code?:unknown};
      const code=typeof detail?.code==="string"&&/^[a-zA-Z0-9_]{1,80}$/.test(detail.code)?detail.code:"MEMORY_WORK_FAILED";
      const terminal=event.attempts+1>=retries.length;
      await tx.query(`update field_learning.platform_events set attempts=attempts+1,error_code=$4,
        state=case when $5 then 'failed' else 'queued' end,finished_at=case when $5 then clock_timestamp() else null end,
        available_at=clock_timestamp()+$6::int*interval '1 second'
        where org_id=$1 and field_id=$2 and id=$3`,[org,scope.field,event.id,code,terminal,retries[event.attempts]]);
      console.warn(JSON.stringify({event:"decision_memory.retry",source:event.kind,id:event.id,code,terminal}));
    }
    await tx.query("release savepoint memory_effects");
    return true;
  });
}
