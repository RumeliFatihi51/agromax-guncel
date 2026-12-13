import type { SqlClient } from "../db/store";
import { z } from "zod";
import { DomainError } from "../core/errors";
import { fingerprint } from "../terra-brain/kernel";
import type { MemoryScope, PlatformEvent, Track } from "./memory-events";
import type { OutcomeComparison } from "./memory-outcome";
import { projectRun, type ProjectedSource } from "./memory-provenance";
import { decideImpact, decisionEventInput, impactActions, sourceCoordinates, type DecisionEvidence, type SourceMatch, type ImpactDecision } from "./memory-impact-policy";

type Basis = {
  trackId: string;
  start: string;
  through: string;
  synthetic: boolean;
  links: SourceMatch[];
  hasLinkedWater?: boolean;
};

export async function impactBasis(tx: SqlClient, scope: MemoryScope, tracks: Track[], event: PlatformEvent) {
  if (!tracks.length) return new Map<string, Basis>();
  const wanted = tracks.map(({ id, currentRun }) => ({ track: id, run: currentRun }));
  const coords = sourceCoordinates(event);
  const result = await tx.query(`with picked as (
    select track,run from jsonb_to_recordset($3::jsonb) as j(track text,run text)
  ), coords as (
    select type,id from jsonb_to_recordset($4::jsonb) as j(type text,id text)
  )
  select r.track_id as "trackId",r.window_start::text as start,r.window_end::text as through,r.synthetic,
    coalesce(link.rows,'[]'::jsonb) as links,
    exists(select 1 from field_learning.decision_run_sources parent where
      (parent.org_id,parent.field_id,parent.track_id,parent.run_id)=(r.org_id,r.field_id,r.track_id,r.run_id)
      and parent.source_type='water_run') as "hasLinkedWater"
  from picked p join field_learning.decision_run_receipts r
    on (r.org_id,r.field_id,r.track_id,r.run_id)=($1,$2,p.track,p.run)
  left join lateral (
    select jsonb_agg(jsonb_build_object('type',s.source_type,'id',s.source_id,'role',s.role,'revision',s.revision,
      'viaWater',coalesce(s.detail->'paths' @> '[[{"type":"water_run"}]]'::jsonb,false))
      order by s.source_type,s.source_id) as rows
    from coords c join field_learning.decision_run_sources s on s.source_type=c.type and s.source_id=c.id
    where (s.org_id,s.field_id,s.track_id,s.run_id)=(r.org_id,r.field_id,r.track_id,r.run_id)
  ) link on true`, [scope.org, scope.field, JSON.stringify(wanted), JSON.stringify(coords)]);
  return new Map((result.rows as unknown as Basis[]).map(row => [row.trackId, row]));
}

const outcomeTargets: Record<string, { field: string; source?: string }> = {
  water_outcome: { field: "run" },
  harvest: { field: "run" },
  pilot_outcome: { field: "run", source: "pilot" },
  operation: { field: "seasonRun" },
};

function selectMatches(sources: ProjectedSource[], keys: ReturnType<typeof sourceCoordinates>): SourceMatch[] {
  return sources.filter(row => keys.some(key => row.type === key.type && row.id === key.id)).map(row => ({
    id: row.id, type: row.type, role: row.role, revision: row.revision,
    viaWater: row.detail.paths?.some(path => path.some(step => step.type === "water_run")) ?? false,
  }));
}

export async function restoreLegacyImpactBasis(tx: SqlClient, scope: MemoryScope, tracks: Track[], event: PlatformEvent,
  base: Map<string, Basis>, now: string, currentGeometry: string | null) {
  const coordinates = sourceCoordinates(event);
  if (!coordinates.length || !currentGeometry || event.geometry && event.geometry !== currentGeometry) return;
  for (const track of tracks) {
    if (track.geometry !== currentGeometry || !["watching", "review"].includes(track.state)) continue;
    const known = base.get(track.id);
    const possibleIndirectCorrection = event.kind === "correction" && known?.hasLinkedWater &&
      !known.links.some(source => source.viaWater && source.id === event.payload.before);
    if (known && !possibleIndirectCorrection) continue;
    try {
      const projection = await projectRun(tx, scope, track, track.currentRun, now);
      base.set(track.id, {
        trackId: track.id, start: projection.start, through: projection.through, synthetic: projection.synthetic,
        links: selectMatches(projection.sources, coordinates),
      });
    } catch (error) {
      if (!(error instanceof DomainError) || ![404, 409, 422].includes(error.status)) throw error;
      // Keep the archived receipt and leave unavailable relationships unconfirmed.
    }
  }
}

export async function findOutcomeTracks(tx: SqlClient, scope: MemoryScope, event: PlatformEvent) {
  const target = outcomeTargets[event.kind];
  if (!target) return new Map<string, string>();
  const pointer = event.payload[target.field];
  if (typeof pointer !== "string" || !/^[a-f0-9]{32}$/.test(pointer)) return new Map<string, string>();
  // The stored computation version is selected independently from the current track pointer.
  const rows = (await tx.query(`select distinct on (r.track_id) r.track_id as track,r.run_id as run
    from field_learning.decision_run_receipts r join field_learning.decision_tracks t
      on (t.org_id,t.field_id,t.id)=(r.org_id,r.field_id,r.track_id)
    where (r.org_id,r.field_id)=($1,$2) and ($5::text is null or r.geometry=$5)
      and ($4::text is null and r.run_id=$3 or $4::text is not null and exists (
        select 1 from field_learning.decision_run_sources s
        where (s.org_id,s.field_id,s.track_id,s.run_id,s.source_type,s.source_id)
        =(r.org_id,r.field_id,r.track_id,r.run_id,$4,$3)))
    order by r.track_id,(r.run_id=t.current_run) desc,r.evidence_cutoff desc nulls last,r.run_id
    limit 96`, [scope.org, scope.field, pointer, target.source ?? null, event.geometry])).rows;
  return new Map(rows.map(row => [String(row.track), String(row.run)]));
}

export function decisionEvidence(track: Track, latestGeometry: string | null, sample: boolean | null, basis?: Basis): DecisionEvidence {
  return {
    geometry: track.geometry,
    latestGeometry,
    run: track.currentRun,
    anchor: track.anchor,
    kind: track.kind,
    dates: basis ? { start: basis.start, through: basis.through } : null,
    sample: basis?.synthetic ?? sample,
    hasProvenance: !!basis,
    links: basis?.links ?? [],
  };
}

type ImpactReceipt = ImpactDecision & {
  eventId: string;
  eventKind: string;
  eventTime: string;
  sourceId: string;
  trackId: string;
  inputRun: string;
  geometry: string;
  evaluatedAt: string;
  replay?: { event: ReturnType<typeof decisionEventInput>; evidence: DecisionEvidence };
  outcome?: OutcomeComparison;
};

export async function storeImpact(tx: SqlClient, scope: MemoryScope, track: Track, event: PlatformEvent,
  decision: ImpactDecision, evidence: DecisionEvidence, now: string, outcome?: OutcomeComparison) {
  const receipt: ImpactReceipt = {
    ...decision,
    eventId: event.id,
    eventKind: event.kind,
    eventTime: event.createdAt,
    sourceId: event.source,
    trackId: track.id,
    inputRun: track.currentRun,
    geometry: track.geometry,
    evaluatedAt: now,
    replay: { event: decisionEventInput(event), evidence },
    ...(outcome && { outcome }),
  };
  const digest = fingerprint(receipt);
  await tx.query(`insert into field_learning.decision_event_assessments(
    org_id,field_id,track_id,event_id,run_id,geometry,policy,action,reason,priority,digest,receipt,evaluated_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::timestamptz)
    on conflict(org_id,field_id,track_id,event_id) do nothing`,
  [scope.org, scope.field, track.id, event.id, track.currentRun, track.geometry, decision.policy,
    decision.action, decision.reason, decision.priority, digest, JSON.stringify(receipt), now]);
}

type ImpactRow = { receipt: ImpactReceipt; digest: string; title: string };
const reportColumns = `a.receipt,a.digest,t.title`;
const trackJoin = `join field_learning.decision_tracks t
  on (t.org_id,t.field_id,t.id)=(a.org_id,a.field_id,a.track_id)`;

function verified(row: ImpactRow) {
  if (fingerprint(row.receipt) !== row.digest)
    throw new DomainError("MEMORY_ASSESSMENT_INTEGRITY", "Olay değerlendirmesinin saklanan özeti doğrulanamadı.", 409);
  const { replay, ...result } = row.receipt;
  let replayState: "verified" | "different" | "not_recorded" = "not_recorded";
  if (replay) {
    const recalculated = decideImpact(replay.event, replay.evidence, result.policy);
    const fields = Object.keys(recalculated) as (keyof ImpactDecision)[];
    replayState = fingerprint(recalculated) === fingerprint(Object.fromEntries(fields.map(field => [field, result[field]])))
      ? "verified" : "different";
  }
  return { ...result, digest: row.digest, title: row.title, replayState };
}

export async function eventImpactReports(tx: SqlClient, scope: MemoryScope, events: string[], track?: string) {
  const grouped = new Map<string, ReturnType<typeof verified>[]>();
  if (!events.length) return grouped;
  const rows = (await tx.query(`select ${reportColumns} from field_learning.decision_event_assessments a ${trackJoin}
    where (a.org_id,a.field_id)=($1,$2) and a.event_id=any($3::text[]) and ($4::text is null or a.track_id=$4)
    order by a.event_id,a.track_id`, [scope.org, scope.field, events, track ?? null])).rows as unknown as ImpactRow[];
  for (const row of rows) {
    const report = verified(row);
    const list = grouped.get(report.eventId) ?? [];
    list.push(report);
    grouped.set(report.eventId, list);
  }
  return grouped;
}

export async function latestImpactReport(tx: SqlClient, scope: MemoryScope, track: string) {
  const [row] = (await tx.query(`select ${reportColumns} from field_learning.decision_event_assessments a ${trackJoin}
    where (a.org_id,a.field_id,a.track_id)=($1,$2,$3) and a.action in ('recalculate','request_review','archive')
    order by a.evaluated_at desc,a.event_id desc limit 1`, [scope.org, scope.field, track])).rows as unknown as ImpactRow[];
  return row ? verified(row) : null;
}

const identifier = z.string().regex(/^[a-f0-9]{32}$/);
export const impactHistoryQuery = z.object({
  track: identifier,
  before: identifier.optional(),
  action: z.enum(impactActions).optional(),
}).strict();

export async function impactHistory(tx: SqlClient, scope: MemoryScope, query: z.infer<typeof impactHistoryQuery>) {
  const params = [scope.org, scope.field, query.track, query.before ?? null, query.action ?? null];
  if (query.before && !(await tx.query(`select 1 from field_learning.decision_event_assessments
    where (org_id,field_id,track_id,event_id)=($1,$2,$3,$4)`, params.slice(0, 4))).rows.length)
    throw new DomainError("MEMORY_IMPACT_NOT_FOUND", "Etki geçmişindeki kayıt bulunamadı.", 404);
  const rows = (await tx.query(`select ${reportColumns} from field_learning.decision_event_assessments a ${trackJoin}
    where (a.org_id,a.field_id,a.track_id)=($1,$2,$3) and ($5::text is null or a.action=$5)
      and ($4::text is null or (a.evaluated_at,a.event_id)<(select b.evaluated_at,b.event_id
        from field_learning.decision_event_assessments b where (b.org_id,b.field_id,b.track_id,b.event_id)=($1,$2,$3,$4)))
    order by a.evaluated_at desc,a.event_id desc limit 25`, params)).rows as unknown as ImpactRow[];
  const receipts = rows.slice(0, 24).map(verified);
  return { receipts, next: rows.length > receipts.length ? receipts.at(-1)!.eventId : null };
}
