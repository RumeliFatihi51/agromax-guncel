import type { SqlClient } from "../db/store";
import { uid } from "../organizations/service";
import { DomainError } from "../core/errors";
import { dayNumber, localDay } from "./engine";
import type { Manifest, evaluateParcel } from "./engine";
import type { Outcome } from "./engine";
import { experimentMethod, heldOut, legacyExperimentMethod, scoreCandidate } from "./training";
import { independentSite, supportsGeography } from "./geography";
import { compareTrial, prospectiveMethod, prospectiveSpatialMethod, reportingGraceDays, requestAudit, reviewDeadline } from "./trial-metrics";
import type { TrialPrediction } from "./trial-metrics";

type ActiveTrial = {
  id:string; experimentId:string; startedAt:string|Date; method:string; modelMethod:string; geography:unknown;
  report:{weights?:number[];lastHoldoutDay?:string;eligibleCrops?:string[]};
};
export async function activeTrial(tx:SqlClient,org:string) {
  const [row]=(await tx.query(`select t.id,t.experiment_id as "experimentId",t.started_at as "startedAt",t.method,e.method as "modelMethod",e.manifest->'geography' as geography,e.report
    from field_learning.trials t join field_learning.experiments e on e.org_id=t.org_id and e.id=t.experiment_id
    where t.org_id=$1 and t.state='active' limit 1`,[org])).rows;
  return row as ActiveTrial|undefined;
}
export async function startTrial(tx:SqlClient,org:string,actor:string,experiment:string,reason:string) {
  const existing=await activeTrial(tx,org);
  if (existing?.experimentId===experiment) return {id:existing.id,experimentId:experiment,state:"active"};
  const [model]=(await tx.query(`select id,status,method,manifest->'geography' as geography
    from field_learning.experiments where org_id=$1 and id=$2`,[org,experiment])).rows;
  if (!model) throw new DomainError("NOT_FOUND","Model deneyi bulunamadı.",404);
  if (model.status!=="review_ready" || model.method!==experimentMethod || !supportsGeography(model.geography))
    throw new DomainError("TRIAL_PREREQUISITE","Yalnızca bağımsız geçmiş sınamasını geçen güncel yöntem denemeye alınabilir.",422);
  const [trial]=(await tx.query(`insert into field_learning.trials (id,org_id,experiment_id,actor_id,method,reason)
    values($1,$2,$3,$4,$5,$6) on conflict (org_id) where state='active' do nothing
    returning id,experiment_id as "experimentId",state`,[uid(),org,experiment,actor,prospectiveSpatialMethod,reason])).rows;
  if (!trial) {
    const active=await activeTrial(tx,org);
    if (active?.experimentId===experiment) return {id:active.id,experimentId:experiment,state:"active"};
    throw new DomainError("TRIAL_ACTIVE","Bu işletmede etkin bir ileriye dönük izleme zaten var.",409);
  }
  return trial;
}
export async function stopTrial(tx:SqlClient,org:string,id:string) {
  const [trial]=(await tx.query(`update field_learning.trials set state='stopped',stopped_at=coalesce(stopped_at,now())
    where org_id=$1 and id=$2 returning id,state,stopped_at as "stoppedAt"`,[org,id])).rows;
  if (!trial) throw new DomainError("NOT_FOUND","İzleme bulunamadı.",404);
  return trial;
}

export async function recordTrialPrediction(tx:SqlClient,org:string,field:string,run:string,manifest:Manifest,
  result:ReturnType<typeof evaluateParcel>,trial:ActiveTrial) {
  const latest=result.indices.NDVI.latest;
  const eligible=manifest.seasons.filter(s=>s.start<=manifest.day && (!s.end || s.end>=manifest.day));
  const season=eligible[0];
  const model=trial.report;
  const started=new Date(trial.startedAt).toISOString();
  if (!latest || result.synthetic || result.rating==="needs_data" || !season ||
    eligible.length!==1 || !model.eligibleCrops?.includes(season.crop) || !model.lastHoldoutDay ||
    latest.day<=model.lastHoldoutDay || latest.day<localDay(started)! || latest.day<season.start ||
    !model.weights) return;
  const independent=trial.method===prospectiveSpatialMethod ?
    trial.modelMethod===experimentMethod && supportsGeography(trial.geography) &&
      independentSite(field,manifest.footprint,trial.geography,true) :
    trial.method===prospectiveMethod && trial.modelMethod===legacyExperimentMethod && heldOut(field);
  if (!independent) return;
  const prediction=scoreCandidate(model.weights,result);
  if (!prediction) return;
  const now=(await tx.query(`select to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as now`)).rows[0]?.now;
  if (typeof now!=="string" || localDay(now)!==manifest.day) return;
  const block=Math.floor(dayNumber(latest.day)/14);
  await tx.query(`insert into field_learning.trial_predictions
    (id,org_id,trial_id,field_id,run_id,geometry,scene_day,crop,season,current_action,candidate_action,requested,audit_block,issued_at,review_through)
    select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
      $12 and not exists(select 1 from field_learning.trial_predictions p where p.org_id=$2 and p.trial_id=$3 and p.field_id=$4 and p.audit_block=$13 and p.requested),
      $13,$14::timestamptz,$15
    where exists(select 1 from field_learning.trials where org_id=$2 and id=$3 and state='active' for share)
      and not exists(select 1 from field_learning.feedback f join field_learning.runs r on r.org_id=f.org_id and r.field_id=f.field_id and r.id=f.run_id
        where f.org_id=$2 and f.field_id=$4 and r.geometry=$6 and r.result #>> '{indices,NDVI,latest,day}'=$7)
    on conflict (org_id,trial_id,field_id,geometry,scene_day) do nothing`,
  [uid(),org,trial.id,field,run,manifest.geometry,latest.day,season.crop,season.start.slice(0,4),result.rating,
    prediction.assessment,requestAudit(trial.id,field,latest.day),block,now,reviewDeadline(now)]);
}

export async function listAudits(tx:SqlClient,org:string,field:string,geometry:string,actor:string) {
  return (await tx.query(`select p.id,p.scene_day as "sceneDay",
      ((p.issued_at at time zone 'UTC')::date+1)::text as "reviewFrom",p.review_through as "reviewThrough",
      exists(select 1 from field_learning.trial_visits v where v.org_id=p.org_id and v.prediction_id=p.id and v.actor_id=$4) as "reported"
    from field_learning.trial_predictions p
    where p.org_id=$1 and p.field_id=$2 and p.geometry=$3 and p.requested
      and (p.review_through::date+$5::int)>=(now() at time zone 'UTC')::date
    order by p.issued_at desc limit 8`,[org,field,geometry,actor,reportingGraceDays])).rows;
}
export async function recordTrialVisit(tx:SqlClient,owner:{org:string;field:string;geometry:string;actor:string},
  input:{predictionId:string;day:string;outcome:Outcome;note:string}) {
  const [prediction]=(await tx.query(`select id,geometry,requested,(issued_at at time zone 'UTC')::date::text as issued,
      review_through from field_learning.trial_predictions where org_id=$1 and field_id=$2 and id=$3 for share`,
    [owner.org,owner.field,input.predictionId])).rows;
  if (!prediction || !prediction.requested) throw new DomainError("NOT_FOUND","Açık saha doğrulaması bulunamadı.",404);
  if (prediction.geometry!==owner.geometry) throw new DomainError("GEOMETRY_CHANGED","Parsel sınırı değişti.",409);
  const prior=(await tx.query(`select id,observed_on,outcome,note from field_learning.trial_visits where org_id=$1 and prediction_id=$2 and actor_id=$3`,
    [owner.org,input.predictionId,owner.actor])).rows[0];
  if (prior) {
    if (prior.observed_on===input.day && prior.outcome===input.outcome && prior.note===input.note) return {id:prior.id};
    throw new DomainError("TRIAL_VISIT_EXISTS","Bu kontrol için saha sonucunuz daha önce kaydedildi.",409);
  }
  const today=new Date().toISOString().slice(0,10);
  if (input.day<=String(prediction.issued) || input.day>today || input.day>String(prediction.review_through) ||
    dayNumber(today)-dayNumber(String(prediction.review_through))>reportingGraceDays)
    throw new DomainError("TRIAL_OBSERVATION_WINDOW","Gözlem, kontrol isteğinden sonraki 14 gün içinde yapılmış olmalı.",422);
  const [saved]=(await tx.query(`insert into field_learning.trial_visits(id,org_id,field_id,prediction_id,actor_id,observed_on,outcome,note)
    values($1,$2,$3,$4,$5,$6,$7,$8) on conflict(org_id,prediction_id,actor_id) do nothing returning id`,
    [uid(),owner.org,owner.field,input.predictionId,owner.actor,input.day,input.outcome,input.note])).rows;
  if (saved) return saved;
  const [raced]=(await tx.query(`select id,observed_on,outcome,note from field_learning.trial_visits where org_id=$1 and prediction_id=$2 and actor_id=$3`,
    [owner.org,input.predictionId,owner.actor])).rows;
  if (raced?.observed_on===input.day && raced.outcome===input.outcome && raced.note===input.note) return {id:raced.id};
  throw new DomainError("TRIAL_VISIT_EXISTS","Bu kontrol için saha sonucunuz daha önce kaydedildi.",409);
}
const capacity=2200;
export async function trialReport(tx:SqlClient,org:string,id?:string,asOf?:string) {
  const today=new Date().toISOString().slice(0,10);
  const cutoff=asOf??today;
  if (cutoff>today) throw new DomainError("TRIAL_CUTOFF","Gelecek tarihli izleme raporu açılamaz.",422);
  const [trial]=(await tx.query(`select id,experiment_id as "experimentId",method,state,reason,started_at as "startedAt",stopped_at as "stoppedAt"
    from field_learning.trials where org_id=$1 and ($2::text is null or id=$2)
      and started_at<($3::date+1)::timestamp at time zone 'UTC'
    order by (stopped_at is null or stopped_at>=($3::date+1)::timestamp at time zone 'UTC') desc,
      started_at desc,id desc limit 1`,[org,id??null,cutoff])).rows;
  if (!trial) return null;
  const predictions=(await tx.query(`with selected as (
      select * from field_learning.trial_predictions
      where org_id=$1 and trial_id=$2 and requested and issued_at<($4::date+1)::timestamp at time zone 'UTC'
      order by issued_at desc,id desc limit $3
    )
    select p.id,p.field_id as field,p.crop,p.season,r.manifest->'footprint' as footprint,
      to_char(p.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "issuedAt",
      p.review_through as "reviewThrough",p.current_action as "currentAction",p.candidate_action as "candidateAction",p.requested,
      case when p.requested then coalesce((select jsonb_agg(a.value order by a.at,a.id) from (
        select jsonb_build_object('id',f.id,'observedOn',f.observed_on,'receivedAt',
          to_char(f.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'state',f.outcome) as value,
          f.id, f.created_at as at
        from field_learning.trial_visits f where f.org_id=$1 and f.field_id=p.field_id and f.prediction_id=p.id
          and f.created_at<($4::date+1)::timestamp at time zone 'UTC'
        order by f.created_at,f.id limit 51
      ) a),'[]'::jsonb) else '[]'::jsonb end as observations
    from selected p join field_learning.runs r on r.org_id=p.org_id and r.field_id=p.field_id and r.id=p.run_id
    order by p.issued_at,p.id`,[org,trial.id,capacity+1,cutoff])).rows as unknown as TrialPrediction[];
  const [totals]=(await tx.query(`select
    count(*) as issued,count(*) filter(where requested) as requested
    from field_learning.trial_predictions where org_id=$1 and trial_id=$2
      and issued_at<($3::date+1)::timestamp at time zone 'UTC'`,[org,trial.id,cutoff])).rows;
  const truncated=predictions.length>capacity || predictions.some(prediction=>prediction.observations.length>50);
  const {matches:_privateMatches,...metrics}=compareTrial(predictions.slice(0,capacity),cutoff,truncated,Number(totals?.issued),String(trial.method));
  const stoppedByCutoff=trial.stoppedAt && new Date(String(trial.stoppedAt)).toISOString().slice(0,10)<=cutoff;
  return {...trial,state:stoppedByCutoff?"stopped":"active",stoppedAt:stoppedByCutoff?trial.stoppedAt:null,
    metrics:{...metrics,counts:{...metrics.counts,requested:Number(totals?.requested)}}};
}
