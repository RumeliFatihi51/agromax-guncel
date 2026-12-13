import { z } from "zod";
import type { SqlClient } from "../db/store";
import { activityCost } from "./season-twin";
import { readSeason, repriceSeason } from "./season-twin-store";
import type { FieldVersion, MemoryScope, PlatformEvent, Track } from "./memory-events";

const identifier = z.string().regex(/^[a-f0-9]{32}$/);
const amount = z.number().int().min(0).max(10_000_000_000);
const expense = z.object({
  field: identifier,
  geometry: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  version: z.number().int().positive(),
  day: z.iso.date(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  amountMinor: amount,
  category: z.string().max(60),
});
const receipt = z.object({ before: expense.nullable(), after: expense.nullable() });
type Season = Awaited<ReturnType<typeof readSeason>>;
type Owner = MemoryScope & { geometry: string; parcel: FieldVersion["parcel"] };
const operation = z.object({
  id: identifier,
  revision: z.number().int().positive(),
  state: z.enum(["draft", "approved", "completed", "cancelled"]),
  plan: z.object({
    title: z.string(),
    day: z.iso.date(),
    minutes: z.number(),
    team: z.string(),
    equipment: z.string(),
    cost: z.number().nullable(),
    seasonTwin: z.object({
      run: identifier,
      option: z.number().int().nonnegative(),
      activity: z.number().int().nonnegative().optional(),
    }),
  }),
});

function changes(before: Season, after: Season, source: string) {
  return before.manifest.input.plans.flatMap((option, optionIndex) =>
    option.activities.flatMap((item, activityIndex) => {
      if (item.costRecord !== source) return [];
      const replacement = after.manifest.input.plans[optionIndex]?.activities[activityIndex];
      if (!replacement || replacement.costRecord !== source) return [];
      const previous = activityCost(item);
      const next = activityCost(replacement);
      if (previous === next) return [];
      return [{ option: optionIndex, activity: activityIndex, title: item.title, day: item.day,
        minutes: item.minutes, team: item.team, equipment: item.equipment, beforeMinor: previous, afterMinor: next }];
    }));
}

async function affectedWork(tx: SqlClient, scope: Owner, track: Track, before: Season, edits: ReturnType<typeof changes>) {
  if (!edits.length) return { items: [], omitted: false };
  const rows = (await tx.query(`select o.id,o.revision,o.state,o.plan from field_learning.farm_operations o
    where (o.org_id,o.field_id,o.geometry)=($1,$2,$3) and o.state in ('draft','approved') and
      (o.plan#>>'{seasonTwin,run}' in ($4,$5) or exists (
        select 1 from field_learning.decision_run_receipts r
        where (r.org_id,r.field_id,r.track_id,r.run_id)=($1,$2,$6,o.plan#>>'{seasonTwin,run}')))
    order by o.id limit 201`,
  [scope.org,scope.field,scope.geometry,before.id,track.anchor,track.id])).rows;
  const items = rows.slice(0,200).flatMap(raw => {
    const parsed = operation.safeParse(raw);
    if (!parsed.success) return [];
    const { id, revision, state, plan } = parsed.data;
    const candidates = edits.filter(change => change.option === plan.seasonTwin.option &&
      (plan.seasonTwin.activity !== undefined ? change.activity === plan.seasonTwin.activity :
        change.title === plan.title && change.day === plan.day && change.minutes === plan.minutes &&
        change.team === plan.team && change.equipment === plan.equipment));
    if (candidates.length !== 1) return [];
    const change = candidates[0]!;
    const originalMinor = plan.cost === null ? null : Math.round(plan.cost * 100);
    if (originalMinor === change.afterMinor) return [];
    return [{ id, revision, state, title: plan.title, day: plan.day,
      originalMinor, replacementMinor: change.afterMinor,
      deltaMinor: originalMinor === null || change.afterMinor === null ? null : change.afterMinor - originalMinor,
      run: plan.seasonTwin.run }];
  });
  return { items, omitted: rows.length > 200 };
}

export async function expenseReplay(tx: SqlClient, scope: Owner, track: Track, event: PlatformEvent) {
  const frozen = receipt.safeParse(event.payload.expense);
  const before = await readSeason(tx,scope,track.currentRun);
  const basis = before.manifest.basis.records.find(row => row.id === event.source && row.current && row.kind === "cost");
  const referenced = before.manifest.input.plans.some(plan => plan.activities.some(item => item.costRecord === event.source));
  if (!referenced || !basis) return { type: "unchanged" as const, reason: "unlinked_expense" };
  if (!frozen.success) return { type: "review" as const, reason: "expense_revision_missing" };
  const after = frozen.data.after;
  if (!after) return { type: "review" as const, reason: "linked_input_removed" };
  if (after.field !== scope.field || after.geometry !== scope.geometry || after.currency !== "TRY" ||
      after.day < before.manifest.input.sowing || after.day > before.manifest.input.through)
    return { type: "review" as const, reason: "expense_scope_changed" };
  if (after.version <= basis.version) return { type: "unchanged" as const, reason: "expense_already_applied" };
  if (frozen.data.before?.version !== basis.version || frozen.data.before.amountMinor !== basis.data.amountMinor ||
      frozen.data.before.geometry !== scope.geometry || frozen.data.before.currency !== basis.data.currency)
    return { type: "review" as const, reason: "expense_revision_gap" };
  const next = await repriceSeason(tx,{...scope,actor:"decision-memory-worker",legacy:false},before,{
    id: basis.id, kind: "cost", version: after.version,
    data: { ...basis.data, date: after.day, currency: after.currency, amountMinor: after.amountMinor, category: after.category },
  });
  const activities = changes(before,next,event.source);
  const review = await affectedWork(tx,scope,track,before,activities);
  return { type: "published" as const, before, next, evidence: {
    expense: { source: event.source, before: frozen.data.before, after, activities },
    workReview: review.items,
    workReviewLimited: review.omitted,
  }};
}
