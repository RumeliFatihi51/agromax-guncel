import { z } from "zod";
import { DomainError } from "../core/errors";
import { addDays } from "../operations/farm-planner";

const id = z.string().regex(/^[a-f0-9]{32}$/);
export const reviewStates = ["open", "in_review", "needs_data", "closed", "superseded", "archived"] as const;
export const reviewInputs = ["soil_profile", "field_measurement", "irrigation_log", "weather_source", "cost_record", "field_check", "other"] as const;
const input = z.enum(reviewInputs);
const note = z.string().trim().min(8).max(600);
const base = { id, revision: z.number().int().positive().max(999999), mutation: id };
export const reviewCommand = z.discriminatedUnion("action", [
  z.object({ ...base, action: z.literal("claim") }).strict(),
  z.object({ ...base, action: z.literal("request_data"), required: input, due: z.iso.date().nullable(), note }).strict(),
  z.object({ ...base, action: z.literal("attachment"), event: id, note: note.optional() }).strict(),
  z.object({ ...base, action: z.literal("resolve"), resolution: z.enum(["reviewed", "needs_new_plan", "duplicate"]), note }).strict(),
  z.object({ ...base, action: z.literal("reopen"), note }).strict(),
  z.object({ ...base, action: z.literal("note"), note }).strict(),
]);
export const reviewQuery = z.object({
  track: id.optional(),
  case: id.optional(),
  before: id.optional(),
  state: z.enum(["active", ...reviewStates]).optional(),
}).strict().refine(query => !query.case || (!query.track && !query.before && !query.state));
export type ReviewCommand = z.infer<typeof reviewCommand>;
export type ReviewState = typeof reviewStates[number];
export type ReviewCase = {
  id: string;
  track: string;
  run: string;
  geometry: string;
  blocker: string;
  state: ReviewState;
  revision: number;
  assignee: string | null;
  required: z.infer<typeof input> | null;
  due: string | null;
  event: string | null;
  createdAt: string;
  updatedAt: string;
};

export const activeReview = (state: ReviewState) => ["open", "in_review", "needs_data"].includes(state);
const deny = () => new DomainError("MEMORY_CASE_ASSIGNEE", "Bu inceleme başka bir ekip üyesine atanmış.", 403);
const changed = () => new DomainError("MEMORY_CASE_CHANGED", "İnceleme değişti. Güncel kaydı açıp işlemi yeniden değerlendir.", 409);
const inactive = () => new DomainError("MEMORY_CASE_INACTIVE", "Bu durumdaki inceleme için işlem kullanılamıyor.", 409);
type Reviewer = { actor: string; manager: boolean; today: string };

export function applyReviewCommand(previous: ReviewCase, command: ReviewCommand, user: Reviewer) {
  if (previous.revision !== command.revision) throw changed();
  const next = { ...previous, revision: previous.revision + 1 };
  if (command.action === "reopen") {
    if (previous.state !== "closed") throw inactive();
    if (!user.manager && previous.assignee !== user.actor) throw deny();
    return { ...next, state: "open", assignee: null, required: null, due: null } satisfies ReviewCase;
  }
  if (!activeReview(previous.state)) throw inactive();
  if (command.action === "note" || command.action === "attachment") return next;
  if (previous.assignee && previous.assignee !== user.actor && !(command.action === "claim" && user.manager)) throw deny();
  if (command.action === "claim") {
    if (previous.state === "in_review" && previous.assignee === user.actor) throw inactive();
    return { ...next, state: "in_review", assignee: user.actor, required: null, due: null } satisfies ReviewCase;
  }
  if (previous.state !== "in_review" || previous.assignee !== user.actor) throw inactive();
  if (command.action === "resolve")
    return { ...next, state: "closed", required: null, due: null } satisfies ReviewCase;
  if (command.due && (command.due < user.today || command.due > addDays(user.today, 90)))
    throw new DomainError("MEMORY_CASE_DUE", "Ölçüm son tarihini bugün ile 90 gün arası seç.", 422);
  return { ...next, state: "needs_data", required: command.required, due: command.due } satisfies ReviewCase;
}
