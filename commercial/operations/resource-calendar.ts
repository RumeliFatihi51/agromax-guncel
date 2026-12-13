import { z } from "zod";
import type { SqlClient } from "../db/store";

export type ResourceKind = "team" | "equipment";
export const resourceKinds = ["team", "equipment"] as const;
const minute = z.number().int().min(0).max(1440);
const day = z.iso.date();
const resourceName = z.string().trim().min(1).max(150);
export const resourceKey = (value: string) => value.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("tr-TR");

export const availabilityWindow = z.object({
  kind: z.enum(resourceKinds),
  name: resourceName,
  day,
  start: minute,
  end: minute,
  reason: z.enum(["maintenance", "unavailable", "reserved"]),
}).strict().refine(item => item.start < item.end, { message: "Bitiş başlangıçtan sonra olmalı.", path: ["end"] });
export type AvailabilityInput = z.infer<typeof availabilityWindow>;
export type Availability = AvailabilityInput & { id: string; key: string; createdAt: string; revokedAt: string | null };
export type Reservation = { day: string; start: number; end: number; team: string | null; equipment: string | null };

export function overlaps(first: Pick<Reservation, "day" | "start" | "end">, next: Pick<Reservation, "day" | "start" | "end">) {
  return first.day === next.day && first.start < next.end && next.start < first.end;
}

export function reservation(item: { day: string; start: number; minutes: number; team: string; equipment: string }): Reservation {
  return { day: item.day, start: item.start, end: item.start + item.minutes,
    team: resourceKey(item.team) || null, equipment: resourceKey(item.equipment) || null };
}

export function windowReservation(item: Pick<Availability, "day" | "start" | "end" | "key" | "kind">): Reservation {
  return { day: item.day, start: item.start, end: item.end,
    team: item.kind === "team" ? item.key : null, equipment: item.kind === "equipment" ? item.key : null };
}

export function availabilityBlockers(slot: Reservation, windows: Availability[]) {
  return windows.filter(window => !window.revokedAt && window.key === slot[window.kind] && overlaps(slot, window));
}

export const windowColumns = `id,resource_type as kind,resource_key as key,resource_name as name,day::text,
  start_minute as start,end_minute as end,reason,created_at as "createdAt",revoked_at as "revokedAt"`;

export async function availabilityFor(tx: SqlClient, org: string, days: string[]) {
  if (!days.length) return { windows: [] as Availability[], incomplete: false };
  const rows = (await tx.query(`select ${windowColumns} from field_learning.resource_unavailability
    where org_id=$1 and day=any($2::date[]) and revoked_at is null order by day,start_minute,id limit 2001`,
  [org, [...new Set(days)]])).rows as unknown as Availability[];
  return { windows: rows.slice(0, 2000), incomplete: rows.length > 2000 };
}

export function availabilityMessages(slot: Reservation, windowList: Awaited<ReturnType<typeof availabilityFor>>) {
  if (windowList.incomplete) return ["Kaynak takvimi çok geniş. Denetim için daha kısa bir tarih aralığı seç."];
  return availabilityBlockers(slot, windowList.windows).map(item =>
    (item.kind === "team" ? "Ekip uygun değil · " : "Ekipman uygun değil · ") + item.name);
}
