import { z } from "zod";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { addDays, businessDay } from "../operations/farm-planner";
import { availabilityBlockers, availabilityFor, overlaps, reservation, resourceKinds,
  type Availability, type Reservation } from "../operations/resource-calendar";
import { fingerprint } from "../terra-brain/kernel";
import { captureRun } from "./memory-provenance";
import { readSeason } from "./season-twin-store";
import type { MemoryScope, PlatformEvent, Track } from "./memory-events";

const reservationInput = z.object({
  day: z.iso.date(),
  start: z.number().int().min(0).max(1439),
  end: z.number().int().min(1).max(1440),
  team: z.string().min(1).max(300).nullable(),
  equipment: z.string().min(1).max(300).nullable(),
}).refine(row => row.start < row.end && (row.team || row.equipment));
const operationInput = z.object({
  day: z.iso.date(),
  start: z.number().int().min(0).max(1439),
  minutes: z.number().int().min(1).max(1440),
  team: z.string().max(150),
  equipment: z.string().max(150),
}).refine(row => row.start + row.minutes <= 1440);

type Slot = Reservation & { option: number; index: number; title: string; optionTitle: string };
type Booking = Reservation & { id: string; field: string; title: string; linkedRun: string | null; linkedOption: number | null };

export async function queueResourceCheck(tx: SqlClient, scope: MemoryScope, track: Track, run: string, day?: string) {
  if (track.kind !== "season") return;
  const key = fingerprint(["resource-initial-check", scope.org, scope.field, track.id, run, day ?? null]).slice(0, 32);
  const result = await tx.query(`insert into field_learning.platform_events(org_id,field_id,id,geometry,kind,source,payload)
    values($1,$2,$3,$4,'resource_check',$5,jsonb_build_object('track',$5::text,'run',$6::text,'daily',$7::text))
    on conflict(org_id,field_id,id) do nothing returning id`, [scope.org, scope.field, key, track.geometry, track.id, run, day ?? null]);
  return result.rows.length > 0;
}

export async function queueOverdueResourceCheck(tx: SqlClient, org: string, now: string) {
  const day = businessDay(new Date(now));
  const [track] = (await tx.query(`select t.id,t.field_id as field,t.kind,t.geometry,t.current_run as "currentRun"
    from field_learning.decision_tracks t
    left join lateral (select c.state,c.created_at from field_learning.decision_resource_checks c
      where (c.org_id,c.field_id,c.track_id,c.run_id)=(t.org_id,t.field_id,t.id,t.current_run)
      order by c.created_at desc,c.event_id desc limit 1) last on true
    where t.org_id=$1 and t.kind='season' and t.state in ('watching','review')
      and (last.created_at is null or last.state<>'history' and last.created_at < ($2::date::timestamp at time zone 'Europe/Istanbul'))
      and not exists (select 1 from field_learning.platform_events p
        where (p.org_id,p.field_id,p.source,p.payload->>'run')=(t.org_id,t.field_id,t.id,t.current_run)
        and p.kind='resource_check' and (p.state='queued' or p.created_at >= ($2::date::timestamp at time zone 'Europe/Istanbul')))
    order by t.field_id,t.id limit 1 for update of t skip locked`, [org, day])).rows;
  if (!track) return false;
  return !!await queueResourceCheck(tx, { org, field: String(track.field) }, track as unknown as Track, String(track.currentRun), day);
}

async function storeSlots(tx: SqlClient, scope: MemoryScope, track: Track, now: string) {
  await captureRun(tx, scope, track, track.currentRun, now);
  const run = await readSeason(tx, scope, track.currentRun);
  const slots = run.result.plans.flatMap((plan, option) => plan.calendar.flatMap((row, index) => row.minutes ? [{
    ...reservation(row), option, index, title: row.title, optionTitle: plan.title,
  }] : []));
  if (slots.length) {
    await tx.query(`insert into field_learning.decision_resource_slots(org_id,field_id,track_id,run_id,option_index,
      slot_index,day,start_minute,end_minute,team_key,equipment_key,title,option_title)
      select $1,$2,$3,$4,s.option,s.index,s.day,s.start,s."end",s.team,s.equipment,s.title,s."optionTitle"
      from jsonb_to_recordset($5::jsonb) as s(option integer,index integer,day date,start integer,"end" integer,
        team text,equipment text,title text,"optionTitle" text)
      on conflict(org_id,field_id,track_id,run_id,option_index,slot_index) do nothing`,
    [scope.org, scope.field, track.id, run.id, JSON.stringify(slots)]);
  }
  return slots;
}

export async function dispatchResourceChange(tx: SqlClient, scope: MemoryScope, event: PlatformEvent) {
  const windows = [event.payload.previous, event.payload.current].flatMap(raw => {
    if (raw == null) return [];
    if (event.payload.operation) {
      const plan = operationInput.safeParse(raw);
      return plan.success ? [reservation(plan.data)] : [];
    }
    const plan = reservationInput.safeParse(raw);
    return plan.success ? [plan.data] : [];
  });
  if (!windows.length) throw new DomainError("MEMORY_RESOURCE_FORMAT", "Kaynak değişikliğinin takvim aralığı doğrulanamadı.", 422);
  await tx.query(`with changed as (
    select * from jsonb_to_recordset($4::jsonb) as w(day date,start integer,"end" integer,team text,equipment text)
  ), related as (
    select s.org_id,s.field_id,s.track_id,s.run_id
    from changed w join field_learning.decision_resource_slots s on s.org_id=$1 and s.team_key=w.team and s.day=w.day
      and s.start_minute<w."end" and s.end_minute>w.start
    union
    select s.org_id,s.field_id,s.track_id,s.run_id
    from changed w join field_learning.decision_resource_slots s on s.org_id=$1 and s.equipment_key=w.equipment and s.day=w.day
      and s.start_minute<w."end" and s.end_minute>w.start
  )
  insert into field_learning.platform_events(org_id,field_id,id,geometry,kind,source,payload)
  select t.org_id,t.field_id,md5(jsonb_build_array(t.org_id,t.field_id,t.id,t.current_run,$2::text)::text),
    t.geometry,'resource_check',t.id,jsonb_build_object('track',t.id,'run',t.current_run,'originEvent',$2::text,
      'originField',$3::text,'operation',$5::text,'window',$6::text)
  from related r join field_learning.decision_tracks t on (t.org_id,t.field_id,t.id,t.current_run)
    =(r.org_id,r.field_id,r.track_id,r.run_id)
  where t.state in ('watching','review')
  on conflict(org_id,field_id,id) do nothing`, [scope.org, event.id, scope.field, JSON.stringify(windows),
    event.payload.operation ?? null, event.payload.window ?? null]);
}

async function bookingsFor(tx: SqlClient, org: string, days: string[]) {
  const rows = days.length ? (await tx.query(`select id,field_id as field,plan->>'title' as title,plan as schedule
    from field_learning.farm_operations where org_id=$1 and state in ('approved','completed') and plan->>'day'=any($2::text[])
    order by plan->>'day',id limit 2001`, [org, [...new Set(days)]])).rows : [];
  const bookings: Booking[] = [];
  let incomplete = rows.length > 2000;
  for (const row of rows.slice(0, 2000)) {
    const plan = operationInput.safeParse(row.schedule);
    if (!plan.success) {
      incomplete = true;
      continue;
    }
    const linked = (row.schedule as { seasonTwin?: { run: string; option: number } }).seasonTwin;
    bookings.push({ id: String(row.id), field: String(row.field), title: String(row.title), ...reservation(plan.data),
      linkedRun: linked?.run ?? null, linkedOption: linked?.option ?? null });
  }
  return { bookings, incomplete };
}

type Conflict = {
  key: string;
  kind: "operation" | "window";
  resource: typeof resourceKinds[number];
  slot: Pick<Slot, "day" | "start" | "end" | "title" | "option" | "optionTitle">;
  source: { id: string; field: string | null; title: string; reason: string | null; start: number; end: number };
};

export function evaluateResources(slots: Slot[], bookings: Booking[], windows: Availability[],
  scope: Pick<MemoryScope, "field">, run: string, today: string, incomplete: boolean) {
  const active = slots.filter(slot => slot.day >= today);
  const byDay = new Map<string, Booking[]>();
  for (const booking of bookings) {
    const list = byDay.get(booking.day) ?? [];
    list.push(booking);
    byDay.set(booking.day, list);
  }
  const unavailable = new Map<string, Availability[]>();
  for (const window of windows) {
    const list = unavailable.get(window.day) ?? [];
    list.push(window);
    unavailable.set(window.day, list);
  }
  const assigned = new Set<string>();
  const conflicts: Conflict[] = [];
  const options = new Map<number, { option: number; title: string; slots: number; conflicts: number; booked: number }>();
  let more = 0;
  for (const slot of active) {
    const option = options.get(slot.option) ?? { option: slot.option, title: slot.optionTitle, slots: 0, conflicts: 0, booked: 0 };
    option.slots++;
    options.set(slot.option, option);
    const nearby = byDay.get(slot.day) ?? [];
    const own = nearby.find(item => !assigned.has(item.id) && item.field === scope.field && item.linkedRun === run &&
      item.linkedOption === slot.option && item.title === slot.title && item.start === slot.start && item.end === slot.end &&
      item.team === slot.team && item.equipment === slot.equipment);
    if (own) {
      assigned.add(own.id);
      option.booked++;
    }
    const brief = { day: slot.day, start: slot.start, end: slot.end, title: slot.title, option: slot.option, optionTitle: slot.optionTitle };
    const append = (kind: Conflict["kind"], resource: Conflict["resource"], source: Conflict["source"]) => {
      option.conflicts++;
      if (conflicts.length >= 80) {
        more++;
        return;
      }
      const key = [slot.option, slot.index, kind, resource, source.id].join(":");
      conflicts.push({ key, kind, resource, slot: brief, source });
    };
    for (const booking of nearby) {
      if (booking === own || !overlaps(slot, booking)) continue;
      for (const resource of resourceKinds) {
        if (slot[resource] && slot[resource] === booking[resource])
          append("operation", resource, { id: booking.id, field: booking.field, title: booking.title, reason: null,
            start: booking.start, end: booking.end });
      }
    }
    for (const window of availabilityBlockers(slot, unavailable.get(slot.day) ?? []))
      append("window", window.kind, { id: window.id, field: null, title: window.name, reason: window.reason,
        start: window.start, end: window.end });
  }
  const state = !active.length ? "history" : incomplete ? "incomplete" : conflicts.length ? "conflict" : "clear";
  return { state, options: [...options.values()], conflicts, more, verifiedSlots: active.length, excludedPastSlots: slots.length - active.length };
}

type ReviewRow = {
  state: ReturnType<typeof evaluateResources>["state"];
  digest: string;
  result: ReturnType<typeof evaluateResources>;
  createdAt: string;
  eventId: string;
};

const previousCheck = `select state,digest,result,created_at as "createdAt",event_id as "eventId"
  from field_learning.decision_resource_checks where (org_id,field_id,track_id,run_id)=($1,$2,$3,$4)
  order by created_at desc,event_id desc limit 1`;

export async function checkTrackResources(tx: SqlClient, scope: MemoryScope, track: Track, event: string, now: string) {
  const slots = await storeSlots(tx, scope, track, now);
  const today = businessDay(new Date(now));
  const days = slots.filter(row => row.day >= today).map(row => row.day);
  const [bookings, windows] = await Promise.all([bookingsFor(tx, scope.org, days), availabilityFor(tx, scope.org, days)]);
  const result = evaluateResources(slots, bookings.bookings, windows.windows, scope, track.currentRun, today,
    bookings.incomplete || windows.incomplete);
  const key = [scope.org, scope.field, track.id, track.currentRun];
  const [before] = (await tx.query(previousCheck, key)).rows;
  const digest = fingerprint(result);
  if (before?.digest === digest && businessDay(new Date(String(before.createdAt))) === today) return;
  const write = await tx.query(`insert into field_learning.decision_resource_checks(org_id,field_id,track_id,run_id,event_id,state,digest,result)
    values($1,$2,$3,$4,$5,$6,$7,$8::jsonb) on conflict(org_id,field_id,track_id,event_id) do nothing returning event_id`,
  [...key, event, result.state, digest, JSON.stringify(result)]);
  if (!write.rows.length || before?.digest === digest || (result.state !== "conflict" && before?.state !== "conflict")) return;
  const id = fingerprint(["resource-availability", scope, track.id, track.currentRun, event]).slice(0, 32);
  const title = result.state === "conflict" ? "Tarla Zekâsı · Planın kaynak saatlerini kontrol et" :
    result.state === "clear" ? "Tarla Zekâsı · Kaynak saatleri yeniden uygun" : "Tarla Zekâsı · Kaynak denetimini aç";
  await tx.query(`insert into farm_notifications(id,user_id,type,title,message,job_id,field_id,created_at)
    values($1,$2,'decision_memory',$3,$4,$5,$6,clock_timestamp()::text) on conflict(id) do nothing`,
  [id, scope.org, title, track.title, track.id, scope.field]);
}

export async function resourceHistory(tx: SqlClient, scope: MemoryScope, track: Track, now: string) {
  const recent = (await tx.query(`select state,digest,result,created_at as "createdAt",event_id as "eventId"
    from field_learning.decision_resource_checks where (org_id,field_id,track_id,run_id)=($1,$2,$3,$4)
    order by created_at desc,event_id desc limit 16`, [scope.org, scope.field, track.id, track.currentRun])).rows as unknown as ReviewRow[];
  if (!recent.length) return { latest: null, history: [], nextReview: null };
  const boundary = businessDay(new Date(now));
  const latest = recent[0]!;
  const observed = businessDay(new Date(String(latest.createdAt)));
  const historic = latest.state === "history";
  return { latest, history: recent.slice(1), nextReview: historic ? null : addDays(observed, 1), stale: !historic && observed < boundary };
}
