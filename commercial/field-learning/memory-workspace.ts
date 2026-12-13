import { z } from "zod";
import type { SqlClient } from "../db/store";

export const workspaceMemoryQuery = z.object({
  mode: z.enum(["watching", "review", "queue", "all"]).default("all"),
  search: z.string().trim().min(1).max(90).optional(),
  limit: z.coerce.number().int().min(1).max(60).default(24),
}).strict();

type FieldPulse = {
  id: string;
  name: string;
  tracks: number;
  review: number;
  conflicts: number;
  latestCheck: string | null;
  failed: number;
  queued: number;
  oldestQueued: string | null;
  leadingTrack: string | null;
};

export async function workspaceMemory(tx: SqlClient, org: string, query: z.infer<typeof workspaceMemoryQuery>) {
  const result = (await tx.query(`with fields as (
    select id,body::jsonb->>'name' as name from farm_records
    where user_id=$1 and kind='field' and body::jsonb->>'deletedAt' is null and body::jsonb->>'geometry' is not null
      and ($2::text is null or position(lower($2) in lower(coalesce(body::jsonb->>'name',''))) > 0)
  ), active as (
    select t.field_id,t.id,t.current_run,t.state,t.kind,
      latest.state as availability,latest.created_at as checked,t.changed_at
    from field_learning.decision_tracks t join fields f on f.id=t.field_id
    left join lateral (select c.state,c.created_at from field_learning.decision_resource_checks c
      where (c.org_id,c.field_id,c.track_id,c.run_id)=(t.org_id,t.field_id,t.id,t.current_run)
      order by c.created_at desc,c.event_id desc limit 1) latest on t.kind='season'
    where t.org_id=$1 and t.state in ('watching','review')
  ), tracking as (
    select field_id,count(*)::int as tracks,count(*) filter(where state='review')::int as review,
      count(*) filter(where availability='conflict')::int as conflicts,max(checked) as "latestCheck",
      (array_agg(id order by (state='review') desc,(availability='conflict') desc nulls last,changed_at desc,id))[1] as "leadingTrack"
    from active group by field_id
  ), queue as (
    select p.field_id,count(*) filter(where p.state='queued')::int as queued,
      min(p.created_at) filter (where p.state='queued') as "oldestQueued",
      count(*) filter(where p.state='failed' and not exists(select 1 from field_learning.decision_memory_actions a
        where (a.org_id,a.field_id,a.event_id)=(p.org_id,p.field_id,p.id) and a.action='retry'))::int as failed
    from field_learning.platform_events p join fields f on f.id=p.field_id
    where p.org_id=$1 and (p.state='queued' or p.state='failed' and p.finished_at>=clock_timestamp()-interval '30 days')
    group by p.field_id
  ), summary as (
    select f.id,coalesce(f.name,f.id) as name,coalesce(t.tracks,0) as tracks,coalesce(t.review,0) as review,
      coalesce(t.conflicts,0) as conflicts,t."latestCheck",t."leadingTrack",coalesce(q.failed,0) as failed,
      coalesce(q.queued,0) as queued,q."oldestQueued"
    from fields f left join tracking t on t.field_id=f.id left join queue q on q.field_id=f.id
  )
  select *,count(*) over()::int as total from summary
  where $3='all' or $3='watching' and tracks>0 or $3='review' and (review>0 or conflicts>0 or failed>0)
    or $3='queue' and queued>0
  order by (review>0 or conflicts>0 or failed>0) desc,failed desc,review desc,conflicts desc,queued desc,
    "oldestQueued" asc nulls last,lower(name),id
  limit $4`, [org, query.search ?? null, query.mode, query.limit])).rows as unknown as (FieldPulse & { total: number })[];
  return {
    fields: result.map(({ total, ...row }) => row),
    total: result[0]?.total ?? 0,
    truncated: (result[0]?.total ?? 0) > result.length,
    window: { failureLookbackDays: 30 },
    mode: query.mode,
  };
}
