import { z } from "zod";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { fingerprint } from "../terra-brain/kernel";
import { eventColumns, type MemoryScope, type PlatformEvent } from "./memory-events";
import { eventImpactReports } from "./memory-impact-store";

const id = z.string().regex(/^[a-f0-9]{32}$/);
export const dossierQuery = z.object({
  event: id.optional(),
  before: id.optional(),
  track: id.optional(),
  run: id.optional(),
  source: id.optional(),
  kind: z.enum(["expense","operation"]).optional(),
  asOf: z.iso.datetime({ offset:true, precision:3 }).optional(),
}).strict().refine(value=>!value.event||!(value.before||value.track||value.run||value.source||value.kind))
  .refine(value=>Boolean(value.source)===Boolean(value.kind))
  .refine(value=>Boolean(value.event||value.track||value.run||value.source));
type Query = z.infer<typeof dossierQuery>;
type DossierScope = MemoryScope & { geometry: string };

export type EffectRow = {
  eventId:string;trackId:string;state:string;reason:string;before:string;after:string|null;createdAt:string;
  evidence:Record<string,unknown>;kind:"water"|"season";title:string;
};
export const effectColumns=`e.event_id as "eventId",e.track_id as "trackId",e.state,e.reason,e.before_run as before,e.after_run as after,
  e.created_at as "createdAt",e.evidence,t.kind,t.title`;

export async function eventEffects(tx: SqlClient,scope:MemoryScope,ids:string[],track?:string) {
  if(!ids.length)return [];
  return (await tx.query(`select ${effectColumns} from field_learning.decision_effects e join field_learning.decision_tracks t
    on (t.org_id,t.field_id,t.id)=(e.org_id,e.field_id,e.track_id)
    where (e.org_id,e.field_id)=($1,$2) and e.event_id=any($3::text[]) and ($4::text is null or e.track_id=$4)
    order by e.created_at desc,e.track_id`,[scope.org,scope.field,ids,track??null])).rows as unknown as EffectRow[];
}

const missing = () => new DomainError("MEMORY_DOSSIER_NOT_FOUND","Karar zinciri seçili parselde bulunamadı.",404);
const take = 12;

async function validateScope(tx:SqlClient,scope:DossierScope,query:Query) {
  const keys=[scope.org,scope.field];
  if(query.before && !(await tx.query(`select 1 from field_learning.platform_events
    where (org_id,field_id,id)=($1,$2,$3)`,[...keys,query.before])).rows.length)throw missing();
  if(query.track && !(await tx.query(`select 1 from field_learning.decision_tracks
    where (org_id,field_id,id)=($1,$2,$3)`,[...keys,query.track])).rows.length)throw missing();
  if(query.run && !(await tx.query(`select 1 from field_learning.decision_run_receipts
    where (org_id,field_id,run_id)=($1,$2,$3) and ($4::text is null or track_id=$4)
    union all select 1 from field_learning.season_twin_runs where (org_id,field_id,id)=($1,$2,$3) and $4::text is null
    union all select 1 from field_learning.dynamic_twin_runs where (org_id,field_id,id)=($1,$2,$3) and $4::text is null limit 1`,
  [...keys,query.run,query.track??null])).rows.length)throw missing();
}

async function dossierEvents(tx:SqlClient,scope:DossierScope,query:Query) {
  return (await tx.query(`select ${eventColumns},to_char(finished_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "finishedAt"
    from field_learning.platform_events p where (p.org_id,p.field_id)=($1,$2)
    and ($3::text is null or p.id=$3) and ($8::timestamptz is null or p.created_at<=$8)
    and ($4::text is null or p.kind='record' and p.source=$4 and p.payload->>'category'='cost'
      or p.kind='operation' and p.payload->>'operation'=$4 and $5='operation'
      or $5='operation' and exists (select 1 from field_learning.decision_effects e
        where (e.org_id,e.field_id,e.event_id)=(p.org_id,p.field_id,p.id)
          and ($8::timestamptz is null or e.created_at<=$8)
          and e.evidence->'workReview' @> jsonb_build_array(jsonb_build_object('id',$4))))
    and ($5::text is distinct from 'expense' or p.kind='record' and p.source=$4 and p.payload->>'category'='cost')
    and ($6::text is null or p.payload->>'run'=$6 or p.payload->>'seasonRun'=$6 or exists (
      select 1 from field_learning.decision_effects e where (e.org_id,e.field_id,e.event_id)=(p.org_id,p.field_id,p.id)
        and ($8::timestamptz is null or e.created_at<=$8) and (e.before_run=$6 or e.after_run=$6)))
    and ($7::text is null or exists (select 1 from field_learning.decision_event_assessments a
      where (a.org_id,a.field_id,a.event_id,a.track_id)=(p.org_id,p.field_id,p.id,$7)
        and ($8::timestamptz is null or a.evaluated_at<=$8))
      or exists (select 1 from field_learning.decision_effects e
        where (e.org_id,e.field_id,e.event_id,e.track_id)=(p.org_id,p.field_id,p.id,$7)
          and ($8::timestamptz is null or e.created_at<=$8)))
    and ($9::text is null or (p.created_at,p.id)<(select b.created_at,b.id from field_learning.platform_events b
      where (b.org_id,b.field_id,b.id)=($1,$2,$9)))
    order by p.created_at desc,p.id desc limit $10`,
  [scope.org,scope.field,query.event??null,query.source??null,query.kind??null,query.run??null,query.track??null,
    query.asOf??null,query.before??null,take+1])).rows as unknown as (PlatformEvent & { finishedAt:string|null })[];
}

type Review = { event:string; id:string; track:string; run:string; revision:number; state:string; blocker:string; recordedAt:string };
async function reviewTimeline(tx:SqlClient,scope:MemoryScope,ids:string[],cutoff?:string,track?:string) {
  if(!ids.length)return [];
  return (await tx.query(`select distinct on (e.event_id,c.id) e.event_id as event,c.id,c.track_id as track,
    status.state_after->>'run' as run,status.revision,status.state_after->>'state' as state,c.blocker,
    to_char(status.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "recordedAt"
    from field_learning.decision_review_entries e join field_learning.decision_review_cases c
      on (c.org_id,c.field_id,c.id)=(e.org_id,e.field_id,e.case_id)
    join lateral (
      select q.state_after,q.revision,q.created_at from field_learning.decision_review_entries q
      where (q.org_id,q.field_id,q.case_id)=(c.org_id,c.field_id,c.id)
        and ($4::timestamptz is null or q.created_at<=$4)
      order by q.revision desc limit 1
    ) status on true
    where (e.org_id,e.field_id)=($1,$2) and e.event_id=any($3::text[])
      and ($4::timestamptz is null or e.created_at<=$4) and ($5::text is null or c.track_id=$5)
    order by e.event_id,c.id,e.revision desc`,[scope.org,scope.field,ids,cutoff??null,track??null])).rows as unknown as Review[];
}

const groups = <T>(rows:T[],key:(row:T)=>string) => {
  const result=new Map<string,T[]>();
  for(const row of rows){
    const id=key(row),list=result.get(id)??[];
    list.push(row); result.set(id,list);
  }
  return result;
};

export async function readDossier(tx:SqlClient,scope:DossierScope,query:Query,now:string) {
  if(query.asOf&&Date.parse(query.asOf)>Date.parse(now))
    throw new DomainError("MEMORY_FUTURE_CUTOFF","Gelecek tarih için karar zinciri açılamaz.",422);
  await validateScope(tx,scope,query);
  const events=await dossierEvents(tx,scope,query);
  if(query.event&&!events.length)throw missing();
  const page=events.slice(0,take);
  const cutoff=query.asOf ? new Date(query.asOf).toISOString().replace(/Z$/,"000Z") : null;
  const done=page.filter(row=>!!row.finishedAt&&(!cutoff||row.finishedAt<=cutoff));
  const completed=done.map(row=>row.id);
  const [effects,impacts,reviews]=await Promise.all([
    eventEffects(tx,scope,completed,query.track),
    eventImpactReports(tx,scope,completed,query.track),
    reviewTimeline(tx,scope,completed,query.asOf,query.track),
  ]);
  const effectsByEvent=groups(effects,row=>row.eventId);
  const reviewsByEvent=groups(reviews,row=>row.event);
  const finished=new Set(completed);
  const entries=page.map(row=>{
    const visible=finished.has(row.id);
    const event=visible?row:{...row,state:"queued",attempts:0,errorCode:null,finishedAt:null};
    return {
      event, boundary:row.geometry&&!cutoff ? row.geometry===scope.geometry?"current":"historical" : "unknown",
      effects:effectsByEvent.get(row.id)??[], impacts:impacts.get(row.id)??[], reviews:reviewsByEvent.get(row.id)??[],
      sourceCoverage:row.kind==="record"&&row.payload.category==="cost"&&!row.payload.expense?"revision_unavailable":"recorded",
    };
  });
  const result={
    method:"decision-dossier-v1",
    field:scope.field,
    selection:query,
    entries,
    next:events.length>take?page.at(-1)!.id:null,
  };
  return {...result,digest:fingerprint(result)};
}
