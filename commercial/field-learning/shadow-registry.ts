import { z } from "zod";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import { backtestMethod,backtestMethods } from "./water-backtest";

const target=z.string().regex(/^[a-f0-9]{32}$/);
export const shadowVariants=["et_multiplier","adaptive_residual"] as const;
export type ShadowVariant=(typeof shadowVariants)[number];
const variant=z.enum(shadowVariants).default("et_multiplier");
const audit=z.object({revision:z.number().int().nonnegative(),reason:z.string().trim().min(12).max(500)});
export const shadowDecision=z.discriminatedUnion("action",[
  audit.extend({action:z.literal("activate"),jobId:target,variant}).strict(),
  audit.extend({action:z.literal("rollback"),jobId:target,variant}).strict(),
  audit.extend({action:z.literal("pause")}).strict(),
]);
export type ShadowDecision=z.infer<typeof shadowDecision>;

export async function activeShadowDecision(tx:SqlClient,org:string,cutoff:string) {
  const [row]=(await tx.query(`select id,revision,action,job_id as "jobId",variant from field_learning.shadow_decisions
    where org_id=$1 and created_at<=$2::timestamptz order by revision desc limit 1`,[org,cutoff])).rows;
  return row??null;
}

const supportedJob=`kind='pilot_backtest' and state='succeeded' and manifest->>'method'=any($2::text[])
  and coalesce((manifest->>'truncated')::boolean,false)=false
  and (output->'results' @> '[{"status":"review_ready"}]'::jsonb
    or output->'results' @> '[{"adaptive":{"status":"review_ready"}}]'::jsonb)`;

export async function listShadowRegistry(tx:SqlClient,org:string) {
  const candidates=(await tx.query(`select id,ended_at as "endedAt",output->'results' as horizons
    from terra_brain.jobs where org_id=$1 and ${supportedJob} order by ended_at desc,id desc limit 25`,[org,backtestMethods])).rows;
  const history=(await tx.query(`select id,revision,action,job_id as "jobId",actor_id as actor,reason,variant,created_at as "createdAt"
    from field_learning.shadow_decisions where org_id=$1 order by revision desc limit 30`,[org])).rows;
  const current=history[0]??null;
  return {method:backtestMethod,mode:"shadow_only",revision:Number(current?.revision??0),
    current,candidates,history,performance:current?.jobId ? await shadowPerformance(tx,org,String(current.jobId),String(current.variant)) : []};
}

export async function saveShadowDecision(tx:SqlClient,org:string,actor:string,input:ShadowDecision) {
  await tx.query("select id from organizations where id=$1 for update",[org]);
  const [prior]=(await tx.query(`select id,revision,action,job_id as "jobId",reason,variant from field_learning.shadow_decisions
    where org_id=$1 order by revision desc limit 1`,[org])).rows;
  const revision=Number(prior?.revision??0);
  const model=input.action==="pause" ? null : input.jobId;
  const selectedVariant=input.action==="pause"?"et_multiplier":input.variant;
  if (revision===input.revision+1 && prior?.action===input.action && prior.jobId===model &&
      prior.reason===input.reason && prior.variant===selectedVariant) return prior;
  if (revision!==input.revision)
    throw new DomainError("STALE_SHADOW_REGISTRY","Model seçimi değişti. Güncel sürümü yeniden aç.",409);
  if (model) {
    const accepted=selectedVariant==="adaptive_residual"?[{adaptive:{status:"review_ready"}}]:[{status:"review_ready"}];
    const [candidate]=(await tx.query(`select id from terra_brain.jobs where org_id=$1 and id=$3 and ${supportedJob}
      and output->'results' @> $4::jsonb`,[org,backtestMethods,model,JSON.stringify(accepted)])).rows;
    if (!candidate) throw new DomainError("NO_ELIGIBLE_SHADOW","Bağımsız sınamayı geçen model sürümü bulunamadı.",422);
    if (input.action==="rollback") {
      const used=await tx.query("select 1 from field_learning.shadow_decisions where org_id=$1 and job_id=$2 and variant=$3 limit 1",[org,model,selectedVariant]);
      if (!used.rows.length || prior?.jobId===model && prior.variant===selectedVariant)
        throw new DomainError("NO_PRIOR_SHADOW","Dönülecek model daha önce seçilmiş bir sürüm olmalıdır.",422);
    }
  }
  const [saved]=(await tx.query(`insert into field_learning.shadow_decisions(id,org_id,revision,action,job_id,actor_id,reason,variant)
    values($1,$2,$3,$4,$5,$6,$7,$8) returning id,revision,action,job_id as "jobId",reason,variant,created_at as "createdAt"`,
    [uid(),org,revision+1,input.action,model,actor,input.reason,selectedVariant])).rows;
  return saved;
}

export async function shadowPerformance(tx:SqlClient,org:string,model:string,variant="et_multiplier") {
  return (await tx.query(`with latest as (
    select distinct on (field_id,geometry,horizon,result->>'targetDay')
      field_id, horizon,(result->>'observedMm')::float8 as actual,
      (result->>'physicalMm')::float8 as physical,(result #>> '{shadow,estimateMm}')::float8 as candidate,
      result->>'targetDay' as day
    from field_learning.pilot_matches where org_id=$1 and result #>> '{shadow,modelId}'=$2
      and coalesce(result #>> '{shadow,variant}','et_multiplier')=$3
      and jsonb_typeof(result #> '{shadow,estimateMm}')='number'
    order by field_id,geometry,horizon,result->>'targetDay',created_at desc,id desc

  ), windows as (
    select *,max(day::date) over(partition by horizon) as newest from latest
  ), comparison as (
    select *,day::date>newest-28 as recent from windows where day::date>newest-120
  ), by_field as (
    select horizon,field_id,avg(abs(candidate-actual)-abs(physical-actual)) as gap
    from comparison where recent group by horizon,field_id having count(*)>=3
  ), support as (
    select horizon,count(*) as comparable_fields,count(*) filter(where gap>=3) as worse_fields
    from by_field group by horizon
  ), indicators as (
    select horizon,count(*)::int as matches,count(distinct field_id)::int as fields,min(day) as first,max(day) as last,
      avg(abs(physical-actual)) as "physicalMaeMm",avg(abs(candidate-actual)) as "candidateMaeMm",
      avg(candidate-actual) as "candidateBiasMm",count(*) filter(where recent)::int as "recentCount",
      count(distinct field_id) filter(where not recent)::int as "referenceFields",
      count(*) filter(where not recent)::int as "referenceCount",
      avg(abs(candidate-actual)) filter(where recent) as "recentCandidateMaeMm",
      avg(abs(candidate-actual)) filter(where not recent) as "referenceCandidateMaeMm",
      avg(abs(physical-actual)) filter(where recent) as "recentPhysicalMaeMm"
    from comparison group by horizon
  ) select indicators.*,
      case when "recentCount"<12 or "referenceCount"<12 or "referenceFields"<3 or coalesce(comparable_fields,0)<3
            or (now() at time zone 'UTC')::date-last::date>21 then 'collecting'
        when "recentCandidateMaeMm">="referenceCandidateMaeMm"+5
          and "recentCandidateMaeMm">="recentPhysicalMaeMm"+3 and worse_fields*3>=comparable_fields*2 then 'review'
        else 'watching' end as "monitoringStatus"
    from indicators left join support using(horizon) order by horizon`,[org,model,variant])).rows;
}
