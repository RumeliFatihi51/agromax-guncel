import { z } from "zod";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { fingerprint } from "../terra-brain/kernel";
import { businessDay } from "../operations/farm-planner";
import { activeReview, applyReviewCommand, reviewQuery, type ReviewCase, type ReviewCommand } from "./memory-review-contract";
import { findMemoryEvent } from "./memory-recovery";
import type { MemoryScope, PlatformEvent, Track } from "./memory-events";

const columns = `id,track_id as track,run_id as run,geometry,blocker,state,revision,assignee,
  required_input as required,due_on::text as due,last_event_id as event,
  to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt",
  to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "updatedAt"`;
const key = (scope: MemoryScope) => [scope.org, scope.field];
const missing = () => new DomainError("MEMORY_CASE_NOT_FOUND", "İnceleme kaydı seçili parselde bulunamadı.", 404);

async function getReviewCase(tx: SqlClient, scope: MemoryScope, id: string, lock = false) {
  const [row] = (await tx.query(`select ${columns} from field_learning.decision_review_cases
    where (org_id,field_id,id)=($1,$2,$3)${lock ? " for update" : ""}`, [...key(scope), id])).rows as unknown as ReviewCase[];
  if (!row) throw missing();
  return row;
}

export async function readReviewCases(tx: SqlClient, scope: MemoryScope, query: z.infer<typeof reviewQuery>) {
  if (query.case) {
    const review = await getReviewCase(tx, scope, query.case);
    const entries = (await tx.query(`select id,revision,action,actor,event_id as event,detail,state_after as "stateAfter",created_at as "createdAt"
      from field_learning.decision_review_entries where (org_id,field_id,case_id)=($1,$2,$3)
      order by revision desc limit 65`, [...key(scope), review.id])).rows;
    return { case: review, entries: entries.slice(0, 64), moreEntries: entries.length > 64 };
  }
  if (query.before) await getReviewCase(tx, scope, query.before);
  const cases = (await tx.query(`select ${columns} from field_learning.decision_review_cases c
    where (org_id,field_id)=($1,$2) and ($3::text is null or c.track_id=$3)
      and ($4::text is null or $4='active' and c.state in ('open','in_review','needs_data') or c.state=$4)
      and ($5::text is null or (c.updated_at,c.id)<(select q.updated_at,q.id from field_learning.decision_review_cases q
        where (q.org_id,q.field_id,q.id)=($1,$2,$5)))
    order by c.updated_at desc,c.id desc limit 31`,
  [...key(scope), query.track ?? null, query.state ?? null, query.before ?? null])).rows as unknown as ReviewCase[];
  const items = cases.slice(0, 30);
  return { cases: items, next: cases.length > items.length ? items.at(-1)!.id : null };
}

type Audit = {
  id: string;
  actor: string | null;
  event: string | null;
  action: string;
  detail: Record<string, unknown>;
  digest: string;
};

async function addAudit(tx: SqlClient, scope: MemoryScope, row: ReviewCase, audit: Audit, now: string) {
  await tx.query(`insert into field_learning.decision_review_entries(org_id,field_id,case_id,id,revision,action,actor,event_id,
    request_digest,state_after,detail,created_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::timestamptz)`,
  [...key(scope), row.id, audit.id, row.revision, audit.action, audit.actor, audit.event, audit.digest,
    JSON.stringify(row), JSON.stringify(audit.detail), now]);
}

async function saveUpdate(tx: SqlClient, scope: MemoryScope, row: ReviewCase, now: string) {
  const [saved] = (await tx.query(`update field_learning.decision_review_cases
    set run_id=$4,state=$5,revision=$6,assignee=$7,required_input=$8,due_on=$9::date,last_event_id=$10,updated_at=$11::timestamptz
    where (org_id,field_id,id,revision)=($1,$2,$3,$6::int-1) returning ${columns}`,
  [...key(scope), row.id, row.run, row.state, row.revision, row.assignee, row.required, row.due, row.event, now])).rows as unknown as ReviewCase[];
  if (!saved) throw new DomainError("MEMORY_CASE_CHANGED", "İnceleme sürümü değişti.", 409);
  return saved;
}

export async function submitReviewCommand(tx: SqlClient, scope: MemoryScope & { actor: string; geometry: string },
  cmd: ReviewCommand, now: string) {
  const digest = fingerprint(["decision-review-command-v1", scope.actor, cmd]);
  const [recorded] = (await tx.query(`select actor,request_digest as digest,state_after as "stateAfter"
    from field_learning.decision_review_entries where (org_id,field_id,id)=($1,$2,$3)`, [...key(scope), cmd.mutation])).rows;
  if (recorded) {
    if (recorded.actor !== scope.actor || recorded.digest !== digest)
      throw new DomainError("MEMORY_CASE_MUTATION_REUSED", "İstek anahtarı farklı bir işlemde kullanılmış.", 409);
    return { case: recorded.stateAfter, replayed: true };
  }
  const [member] = (await tx.query(`select role from memberships where (organization_id,user_id)=($1,$2) for share`,
    [scope.org, scope.actor])).rows;
  if (!member || !["owner", "manager", "worker"].includes(String(member.role)))
    throw new DomainError("MEMORY_CASE_WRITE_ACCESS", "İnceleme yazma yetkisi bulunamadı.", 403);
  const initial = await getReviewCase(tx, scope, cmd.id);
  // The worker publishes in track-then-case order. Keep the same lock order for human edits.
  const [track] = (await tx.query(`select state,geometry,current_run as run from field_learning.decision_tracks
    where (org_id,field_id,id)=($1,$2,$3) for update`, [...key(scope), initial.track])).rows;
  if (!track) throw missing();
  const current = await getReviewCase(tx, scope, cmd.id, true);
  if (current.geometry !== scope.geometry || track.geometry !== scope.geometry || track.state === "archived" || track.run !== current.run)
    throw new DomainError("MEMORY_CASE_ARCHIVED", "Bu inceleme önceki parsel sınırı veya koşuma ait.", 409);
  const next = applyReviewCommand(current, cmd, {
    actor: scope.actor, manager: ["owner", "manager"].includes(String(member.role)), today: businessDay(new Date(now)),
  });
  let event: PlatformEvent | null = null;
  if (cmd.action === "attachment") {
    event = await findMemoryEvent(tx, scope, cmd.event);
    if (event.state !== "completed" || event.geometry !== current.geometry)
      throw new DomainError("MEMORY_CASE_EVIDENCE_SCOPE", "Tamamlanmış ve aynı parsel sınırına ait kanıt seç.", 422);
    if ((await tx.query(`select 1 from field_learning.decision_review_entries
      where (org_id,field_id,case_id,event_id)=($1,$2,$3,$4) and action='attachment'`,
    [...key(scope), current.id, cmd.event])).rows.length)
      throw new DomainError("MEMORY_CASE_EVIDENCE_DUPLICATE", "Bu olay incelemeye zaten bağlı.", 409);
  }
  const saved = await saveUpdate(tx, scope, next, now);
  const detail = "note" in cmd && cmd.note ? { note: cmd.note } : {};
  const typed = cmd.action === "request_data" ? { required: cmd.required, due: cmd.due } :
    cmd.action === "resolve" ? { resolution: cmd.resolution } : {};
  await addAudit(tx, scope, saved, {
    id: cmd.mutation, actor: scope.actor, event: event?.id ?? null, action: cmd.action, digest,
    detail: { ...detail, ...typed, ...(event && { kind: event.kind, source: event.source }) },
  }, now);
  return { case: saved, replayed: false };
}

type ModelEffect = { state: string; reason: string; after?: string };

async function machineAudit(tx: SqlClient, scope: MemoryScope, row: ReviewCase, event: PlatformEvent,
  action: string, detail: Record<string, unknown>, now: string) {
  const digest = fingerprint(["decision-review-system-v1", scope, row.id, event.id, action, detail]);
  await addAudit(tx, scope, row, { id: digest.slice(0, 32), actor: null, event: event.id, action, digest, detail }, now);
}

export async function recordModelReview(tx: SqlClient, scope: MemoryScope, track: Track, event: PlatformEvent,
  effect: ModelEffect, now: string) {
  if (effect.state === "review") {
    const id = fingerprint(["decision-review-case-v1", scope, track.id, effect.reason]).slice(0, 32);
    const [created] = (await tx.query(`insert into field_learning.decision_review_cases(org_id,field_id,id,track_id,run_id,geometry,
      blocker,state,revision,last_event_id,created_at,updated_at)
      values($1,$2,$3,$4,$5,$6,$7,'open',1,$8,$9::timestamptz,$9::timestamptz)
      on conflict(org_id,field_id,id) do nothing returning ${columns}`,
    [...key(scope), id, track.id, track.currentRun, track.geometry, effect.reason, event.id, now])).rows as unknown as ReviewCase[];
    if (created) {
      await machineAudit(tx, scope, created, event, "open", { blocker: effect.reason }, now);
      return;
    }
    const prior = await getReviewCase(tx, scope, id, true);
    if (prior.event === event.id || prior.state === "archived") return;
    const sameRun = prior.run === track.currentRun && activeReview(prior.state);
    const saved = await saveUpdate(tx, scope, {
      ...prior, run: track.currentRun, revision: prior.revision + 1, event: event.id,
      ...(!sameRun && { state: "open", assignee: null, required: null, due: null }),
    }, now);
    await machineAudit(tx, scope, saved, event, "refresh", { blocker: effect.reason, sameRun }, now);
    return;
  }
  if (effect.state !== "archived" && !effect.after) return;
  const archival = effect.state === "archived";
  const cases = (await tx.query(`select ${columns} from field_learning.decision_review_cases
    where (org_id,field_id,track_id)=($1,$2,$3) and state in ('open','in_review','needs_data')
      and ($4::text is null or run_id<>$4) order by id for update`,
  [...key(scope), track.id, archival ? null : effect.after])).rows as unknown as ReviewCase[];
  for (const row of cases) {
    if(!archival&&row.blocker==="approved_budget_review"){
      const carried=await saveUpdate(tx,scope,{...row,run:effect.after!,revision:row.revision+1},now);
      await machineAudit(tx,scope,carried,event,"refresh",{replacement:effect.after,carried:true},now);
      continue;
    }
    const saved = await saveUpdate(tx, scope, {
      ...row, revision: row.revision + 1, state: archival ? "archived" : "superseded", required: null, due: null, event: event.id,
    }, now);
    await machineAudit(tx, scope, saved, event, archival ? "archive" : "supersede",
      { geometryChanged: archival, replacement: effect.after ?? null }, now);
  }
}
