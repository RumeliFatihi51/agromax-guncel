import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { fingerprint } from "../terra-brain/kernel";
import type { MemoryScope, Track } from "./memory-events";

export async function bindMemoryTransition(tx: SqlClient, reason: string, event?: string) {
  await tx.query(`select set_config('agromax.memory_reason',$1,true),set_config('agromax.memory_event',$2,true)`,
    [reason, event ?? ""]);
}

type Transition = {
  id: string;
  trackId: string;
  runId: string;
  geometry: string;
  state: Track["state"];
  title: string;
  kind: Track["kind"];
  transition: string;
  cause: string | null;
  causeEvent: string | null;
  recordedAt: string;
};

const columns = `h.id,h.track_id as "trackId",h.run_id as "runId",h.geometry,h.state,h.title,t.kind,h.transition,h.cause,
  h.cause_event as "causeEvent",to_char(h.recorded_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "recordedAt"`;

export async function fieldAt(tx: SqlClient, scope: MemoryScope, asOf: string, now: string, track?: string) {
  if (Date.parse(asOf) > Date.parse(now))
    throw new DomainError("MEMORY_FUTURE_CUTOFF", "Gelecek tarih için kayıt geçmişi açılamaz.", 422);
  const args = [scope.org, scope.field, asOf, track ?? null];
  const states = (await tx.query(`select ${columns} from field_learning.decision_tracks t
    join lateral (select * from field_learning.decision_state_history d
      where (d.org_id,d.field_id,d.track_id)=(t.org_id,t.field_id,t.id)
      and d.recorded_at<=$3::timestamptz order by d.recorded_at desc,d.id desc limit 1) h on true
    where (t.org_id,t.field_id)=($1,$2) and ($4::text is null or t.id=$4)
    order by (h.state in ('watching','review')) desc,h.recorded_at desc,t.id limit 61`, args)).rows as unknown as Transition[];
  const transitions = (await tx.query(`select ${columns}
    from field_learning.decision_state_history h join field_learning.decision_tracks t
      on (t.org_id,t.field_id,t.id)=(h.org_id,h.field_id,h.track_id)
    where (h.org_id,h.field_id)=($1,$2) and h.recorded_at<=$3::timestamptz and ($4::text is null or h.track_id=$4)
    order by h.recorded_at desc,h.id desc limit 81`, args)).rows as unknown as Transition[];
  const queue = (await tx.query(`select id,kind,source,geometry,
    case when finished_at <= $3::timestamptz then state else 'queued' end as state,
    case when finished_at <= $3::timestamptz then attempts else null end as attempts,
    to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt",
    case when finished_at <= $3::timestamptz then
      to_char(finished_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') else null end as "finishedAt"
    from field_learning.platform_events p
    where (p.org_id,p.field_id)=($1,$2) and p.created_at <= $3::timestamptz
      and ($4::text is null or p.payload->>'track'=$4 or exists(select 1
        from field_learning.decision_effects e where (e.org_id,e.field_id,e.event_id)=(p.org_id,p.field_id,p.id)
        and e.track_id=$4 and e.created_at <= $3::timestamptz)
        or exists(select 1 from field_learning.decision_event_assessments a where
          (a.org_id,a.field_id,a.event_id,a.track_id)=(p.org_id,p.field_id,p.id,$4)
          and a.evaluated_at <= $3::timestamptz and a.action<>'skip'))
    order by p.created_at desc,p.id desc limit 81`, args)).rows;
  const reviews = (await tx.query(`select c.id,c.track_id as "trackId",c.blocker,
    e.state_after->>'run' as "runId",e.state_after->>'state' as state,
    e.state_after->>'required' as required,e.state_after->>'due' as due,
    e.state_after->>'event' as "sourceEvent",e.revision,
    to_char(e.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "recordedAt"
    from field_learning.decision_review_cases c
    join lateral (select revision,state_after,created_at from field_learning.decision_review_entries h
      where (h.org_id,h.field_id,h.case_id)=(c.org_id,c.field_id,c.id) and h.created_at<=$3::timestamptz
      order by h.revision desc limit 1) e on true
    where (c.org_id,c.field_id)=($1,$2) and ($4::text is null or c.track_id=$4)
    order by e.created_at desc,c.id desc limit 61`, args)).rows;
  const [coverage] = (await tx.query(`select
    to_char(min(h.recorded_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "firstStored",
    count(*) filter(where h.treatment='missing')::int as "unknownTracks"
    from (select t.id,min(d.recorded_at) as recorded_at,
      case when min(d.recorded_at) is null or min(d.recorded_at)>$3::timestamptz then 'missing' else 'known' end as treatment
      from field_learning.decision_tracks t left join field_learning.decision_state_history d
        on (t.org_id,t.field_id,t.id)=(d.org_id,d.field_id,d.track_id)
      where (t.org_id,t.field_id)=($1,$2) and ($4::text is null or t.id=$4) and t.created_at <= $3::timestamptz
      group by t.id) h`, args)).rows;
  const snapshot = {
    method: "agromax-recorded-decision-state-v2",
    field: scope.field,
    track: track ?? null,
    cutoff: new Date(asOf).toISOString(),
    states: states.slice(0, 60),
    transitions: transitions.slice(0, 80),
    events: queue.slice(0, 80),
    reviews: reviews.slice(0, 60),
    coverage: {
      firstStored: coverage?.firstStored ?? null,
      unknownTracks: Number(coverage?.unknownTracks ?? 0),
      truncated: { states: states.length > 60, transitions: transitions.length > 80, events: queue.length > 80, reviews: reviews.length > 60 },
    },
  };
  return { ...snapshot, digest: fingerprint(snapshot) };
}
