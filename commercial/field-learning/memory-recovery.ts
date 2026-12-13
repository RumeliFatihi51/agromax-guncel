import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { fingerprint } from "../terra-brain/kernel";
import { eventColumns, type MemoryScope, type PlatformEvent } from "./memory-events";

type Viewer = MemoryScope & { actor: string };
type Action =
  | { action: "pause" | "resume"; track: string; event?: never }
  | { action: "retry"; event: string; track?: never };

export class MemoryAction {
  private readonly digest: string;
  constructor(private readonly scope: Viewer, private readonly mutation: string,
    private readonly input: Action) {
    this.digest = fingerprint(["memory-command-v1", scope.actor, input]);
  }

  async replay(tx: SqlClient): Promise<Record<string, unknown> | null> {
    const [row] = (await tx.query(`select actor,request_digest as digest,response from field_learning.decision_memory_actions
      where (org_id,field_id,mutation)=($1,$2,$3)`, [this.scope.org, this.scope.field, this.mutation])).rows;
    if (!row) return null;
    if (row.actor !== this.scope.actor || row.digest !== this.digest)
      throw new DomainError("MEMORY_COMMAND_REUSED", "İstek kimliği başka bir karar işlemi için kullanılmış.", 409);
    return row.response as Record<string, unknown>;
  }

  async record(tx: SqlClient, response: Record<string, unknown>) {
    await tx.query(`insert into field_learning.decision_memory_actions(
      org_id,field_id,mutation,actor,action,track_id,event_id,request_digest,response)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
    [this.scope.org, this.scope.field, this.mutation, this.scope.actor, this.input.action,
      this.input.track ?? null, this.input.event ?? null, this.digest, JSON.stringify(response)]);
    return response;
  }
}

const replayLimit = 3;
const notFound = () => new DomainError("MEMORY_EVENT_NOT_FOUND", "Olay seçili parselde bulunamadı.", 404);
const exhausted = () => new DomainError("MEMORY_RETRY_LIMIT", "Olay üç kez yeniden sıraya alındı. İşçi kayıtlarını incele.", 409);
const isIdentifier = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);

export async function findMemoryEvent(tx: SqlClient, scope: MemoryScope, id: string, lock = false) {
  const [row] = (await tx.query(`select ${eventColumns} from field_learning.platform_events
    where (org_id,field_id,id)=($1,$2,$3)${lock ? " for update" : ""}`,
  [scope.org, scope.field, id])).rows as unknown as PlatformEvent[];
  if (!row) throw notFound();
  return row;
}

export async function requestRecovery(tx: SqlClient, scope: Viewer, eventId: string, mutation: string) {
  const action = new MemoryAction(scope, mutation, { action: "retry", event: eventId });
  const replayed = await action.replay(tx);
  if (replayed) return replayed;
  const failed = await findMemoryEvent(tx, scope, eventId, true);
  if (failed.state !== "failed")
    throw new DomainError("MEMORY_EVENT_ACTIVE", "Yalnızca başarısız olmuş olay tekrar sıraya alınabilir.", 409);
  const priorRecovery = (await tx.query(`select response from field_learning.decision_memory_actions
    where (org_id,field_id,event_id)=($1,$2,$3) and action='retry'`, [scope.org, scope.field, eventId])).rows[0];
  if (priorRecovery) return priorRecovery.response as Record<string, unknown>;
  const root = failed.kind === "recovery" ? failed.payload.root : failed.id;
  if (!isIdentifier(root)) throw exhausted();
  const original = root === failed.id ? failed : await findMemoryEvent(tx, scope, root);
  if (original.kind === "recovery" || original.state !== "failed") throw exhausted();
  const [count] = (await tx.query(`select count(*)::int as n from field_learning.platform_events
    where (org_id,field_id)=($1,$2) and kind='recovery' and source=$3`, [scope.org, scope.field, root])).rows;
  if (Number(count?.n ?? 0) >= replayLimit) throw exhausted();
  const id = fingerprint(["memory-recovery-v1", scope.org, scope.field, eventId]).slice(0, 32);
  await tx.query(`insert into field_learning.platform_events(org_id,field_id,id,geometry,kind,source,payload)
    values($1,$2,$3,$4,'recovery',$5,$6::jsonb)`, [scope.org, scope.field, id, original.geometry,
    root, JSON.stringify({ root, retryOf: eventId, ...(typeof original.payload.track === "string" && { track: original.payload.track }) })]);
  return action.record(tx, { event: id, originalEvent: root, retryOf: eventId, state: "queued" });
}

export async function recoveryInput(tx: SqlClient, scope: MemoryScope, event: PlatformEvent) {
  if (event.kind !== "recovery") return event;
  if (!isIdentifier(event.payload.root))
    throw new DomainError("MEMORY_RECOVERY_ROOT", "Kurtarma isteğinin asıl olay kaydı eksik.", 422);
  const original = await findMemoryEvent(tx, scope, event.payload.root);
  if (original.kind === "recovery" || original.state !== "failed")
    throw new DomainError("MEMORY_RECOVERY_ROOT", "Kurtarma isteğinin asıl olayı doğrulanamadı.", 422);
  // Keep the original cutoff when selecting tracks while publishing all effects under the recovery event identity.
  return { ...original, id: event.id };
}

export async function actionHistory(tx: SqlClient, scope: MemoryScope, track?: string) {
  return (await tx.query(`select a.mutation as id,a.action,a.track_id as "trackId",a.event_id as "eventId",
    coalesce(a.response->>'event',null) as "queuedEvent",a.created_at as "createdAt",t.title
    from field_learning.decision_memory_actions a left join field_learning.decision_tracks t
      on (t.org_id,t.field_id,t.id)=(a.org_id,a.field_id,a.track_id)
    where (a.org_id,a.field_id)=($1,$2) and ($3::text is null or a.track_id=$3)
    order by a.created_at desc,a.mutation desc limit 24`, [scope.org, scope.field, track ?? null])).rows;
}
