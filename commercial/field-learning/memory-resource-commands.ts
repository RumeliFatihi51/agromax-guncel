import { z } from "zod";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import { fingerprint } from "../terra-brain/kernel";
import { availabilityWindow, resourceKey, windowColumns, windowReservation, type Availability } from "../operations/resource-calendar";
import { addDays, businessDay, identifier } from "../operations/farm-planner";
import type { MemoryScope } from "./memory-events";

export const resourceCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), mutation: identifier, window: availabilityWindow }).strict(),
  z.object({ action: z.literal("revoke"), mutation: identifier, id: identifier }).strict(),
]);
export const resourceQuery = z.object({
  from: z.iso.date().optional(),
  through: z.iso.date().optional(),
  includeRevoked: z.enum(["true", "false"]).optional(),
}).strict();

export async function listResourceWindows(tx: SqlClient, org: string, query: z.infer<typeof resourceQuery>, now: string) {
  const from = query.from ?? businessDay(new Date(now));
  const through = query.through ?? addDays(from, 30);
  if (through < from || through > addDays(from, 90))
    throw new DomainError("MEMORY_CALENDAR_RANGE", "Kaynak takvimi için en fazla 91 günlük bir aralık seç.", 422);
  const rows = (await tx.query(`select ${windowColumns} from field_learning.resource_unavailability
    where org_id=$1 and day between $2::date and $3::date and ($4 or revoked_at is null)
    order by day,start_minute,id limit 401`, [org, from, through, query.includeRevoked === "true"])).rows;
  return { from, through, windows: rows.slice(0, 400), truncated: rows.length > 400 };
}

async function eventForWindow(tx: SqlClient, scope: MemoryScope, item: Availability, released: boolean) {
  const reservation = windowReservation(item);
  await tx.query(`select field_learning.emit_platform_event($1,$2,null,'resource_change',$3,$4,$5::jsonb)`,
  [scope.org, scope.field, item.id, released ? "released" : "unavailable",
    JSON.stringify({ window: item.id, previous: released ? reservation : null, current: released ? null : reservation })]);
}

export async function changeResourceWindow(tx: SqlClient, scope: MemoryScope & { actor: string },
  command: z.infer<typeof resourceCommand>, now: string) {
  const digest = fingerprint(["resource-calendar-v1", scope.actor, command]);
  const saved = (await tx.query(`select actor,request_digest as digest,response from field_learning.resource_calendar_mutations
    where (org_id,mutation)=($1,$2)`, [scope.org, command.mutation])).rows[0];
  if (saved) {
    if (saved.actor !== scope.actor || saved.digest !== digest)
      throw new DomainError("RESOURCE_COMMAND_REUSED", "İstek kimliği başka bir takvim işlemi için kullanılmış.", 409);
    return saved.response;
  }

  let item: Availability;
  if (command.action === "create") {
    const { window } = command;
    const currentDay = businessDay(new Date(now));
    if (window.day < currentDay || window.day > addDays(currentDay, 550))
      throw new DomainError("RESOURCE_WINDOW_DATE", "Kaynak için bugünden başlayarak en fazla 550 gün ileriye kayıt aç.", 422);
    const key = resourceKey(window.name);
    const count = (await tx.query(`select count(*)::int as n from field_learning.resource_unavailability
      where org_id=$1 and day=$2::date and revoked_at is null`, [scope.org, window.day])).rows[0];
    if (Number(count?.n ?? 0) >= 120)
      throw new DomainError("RESOURCE_WINDOW_CAPACITY", "Bu gün için en fazla 120 kaynak kaydı açılabilir.", 422);
    const duplicate = (await tx.query(`select id from field_learning.resource_unavailability where org_id=$1 and day=$2::date
      and resource_type=$3 and resource_key=$4 and start_minute=$5 and end_minute=$6 and revoked_at is null`,
    [scope.org, window.day, window.kind, key, window.start, window.end])).rows[0];
    if (duplicate) throw new DomainError("RESOURCE_WINDOW_EXISTS", "Bu kaynak ve saat aralığı zaten takvimde kayıtlı.", 409);
    const rows = (await tx.query(`insert into field_learning.resource_unavailability(
      org_id,id,field_id,resource_type,resource_key,resource_name,day,start_minute,end_minute,reason,created_by)
      values($1,$2,$3,$4,$5,$6,$7::date,$8,$9,$10,$11) returning ${windowColumns}`,
    [scope.org, uid(), scope.field, window.kind, key, window.name, window.day, window.start, window.end, window.reason,
      scope.actor])).rows as unknown as Availability[];
    item = rows[0]!;
    await eventForWindow(tx, scope, item, false);
  } else {
    const rows = (await tx.query(`update field_learning.resource_unavailability set revoked_at=clock_timestamp(),revoked_by=$3
      where (org_id,id)=($1,$2) and revoked_at is null returning ${windowColumns}`,
    [scope.org, command.id, scope.actor])).rows as unknown as Availability[];
    if (!rows[0]) throw new DomainError("RESOURCE_WINDOW_NOT_FOUND", "Açık kaynak kaydı bu işletmede bulunamadı.", 404);
    item = rows[0];
    await eventForWindow(tx, scope, item, true);
  }
  const response = { window: item };
  await tx.query(`insert into field_learning.resource_calendar_mutations(org_id,mutation,window_id,actor,request_digest,response)
    values($1,$2,$3,$4,$5,$6::jsonb)`,
  [scope.org, command.mutation, item.id, scope.actor, digest, JSON.stringify(response)]);
  return response;
}
