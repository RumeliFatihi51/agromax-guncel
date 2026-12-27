import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { domainRecords, farmRecords, memberships, organizations } from "../db/schema";
import type { CommercialDb } from "../db/store";
import { DomainError } from "../core/errors";
import { geometryHash } from "../../server/analysis-jobs.js";
import { geometryBounds } from "../../shared/spatial.js";

export const kinds = { image: "vision_image", label: "vision_label", job: "vision_job" };
export const identifier = z.string().regex(/^[a-f0-9]{32}$/);
export const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const taskSchema = z.enum(["weed", "disease", "stress", "frost", "hail", "flood", "emergence", "row_gap"]);
export type Task = z.infer<typeof taskSchema>;
export const visionTask = (value: { task?: Task }) => value.task ?? "weed";
export const origin = z.enum(["field", "fixture"]);
export const noStore = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
export const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: noStore });
export function invalid(message: string, status = 422) { return new DomainError("VISION_INVALID", message, status); }
export const notFound = () => invalid("Görüntü analizi kaydı bulunamadı.", 404);
export type Row = typeof domainRecords.$inferSelect;
export type Origin = z.infer<typeof origin>;
export type JobKind = "inspect" | "infer" | "train";
export type Artifact = { key: string; sha256: string; bytes: number };
export type ImageData = Artifact & { name: string; origin: Origin; source: string; capturedOn: string; geometryVersion: string; inspectJob: string };
export type LabelData = { task?: Task; imageId: string; inferenceId?: string; geometryVersion: string; origin: Origin; previous?: string;
  review: "pending" | "approved"; features: z.infer<typeof labels>; approvedAt?: string; supersededBy?: string };
const modelSources = {
  "rf-detr-small": "https://storage.googleapis.com/rfdetr/small_coco/checkpoint_best_regular.pth",
  "dinov2-large": "https://huggingface.co/timm/vit_large_patch14_dinov2.lvd142m/tree/4741e1cafbf45415e77074bb0cb42dba76c8684a",
  "dinov2-base": "https://huggingface.co/timm/vit_base_patch14_dinov2.lvd142m/tree/4685c99dabffe5affac90bd99dbffd25801ae58d",
  "weed-mobilenetv3-small-rgb-v1": "https://huggingface.co/timm/mobilenetv3_small_100.lamb_in1k/tree/76b303ec28c466e9df37f4745dfb7aef20ab87ae",
} as const;
export const modelMetadata = z.object({
  architecture: z.enum(["rf-detr-small", "dinov2-large", "dinov2-base", "weed-mobilenetv3-small-rgb-v1"]),
  license: z.literal("Apache-2.0"),
  source: z.string(),
  sha256: digest,
  input_size: z.number().int(),
  min_vram_mb: z.number().int().min(0).max(131072),
  directml_supported: z.boolean(),
}).strict().refine(model => model.source === modelSources[model.architecture] &&
  model.input_size === (model.architecture.startsWith("weed-mobilenet") ? 96 : 512) &&
  (!model.directml_supported || model.min_vram_mb > 0), "Model kaynağı veya donanım bilgisi geçersiz.");

export type Model = { id: string; threshold: number; architecture?: string; modelMetadata?: unknown; encoderIntegrated?: boolean; encoderSha256?: string; files: Record<string, Artifact> };
export type Job = { task?: Task; kind: JobKind; origin: Origin; state: "queued" | "running" | "succeeded" | "failed" | "canceled";
  manifest: Record<string, unknown>; fingerprint: string; geometryVersion: string; attempts: number;
  availableAt: number; attempt?: string; lease?: number; files?: Record<string, Artifact>; result?: Record<string, unknown>;
  failure?: string; activatedAt?: string; retiredAt?: string; gate?: { eligible: boolean; reasons: string[] }};
export const polygon = z.object({
  type: z.literal("Polygon"),
  coordinates: z.array(z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]))
    .min(4).max(1024).refine(ring => ring[0]![0] === ring.at(-1)![0] && ring[0]![1] === ring.at(-1)![1]))
    .min(1).max(12),
}).strict();
export const labels = z.array(z.object({
  type: z.literal("Feature"), geometry: polygon,
  properties: z.object({ class: z.enum(["reviewed", "weed", "target", "object"]) }).strict(),
}).strict()).min(1).max(70).refine(entries => entries.some(item => item.properties.class === "reviewed"));

export function scope(org: string, kind: string) {
  return and(eq(domainRecords.organizationId, org), eq(domainRecords.kind, kind), isNull(domainRecords.deletedAt));
}
export const property = (key: string) => sql.join([sql.raw("("), domainRecords.data, sql.raw("->>"), sql.param(key), sql.raw(")")]);
export async function find(db: CommercialDb, org: string, kind: string, id: string) {
  const [row] = await db.select().from(domainRecords).where(and(scope(org, kind), eq(domainRecords.id, id))).limit(1);
  if (!row) throw notFound();
  return row;
}
export async function recent(db: CommercialDb, org: string, kind: string, fieldId?: string) {
  return db.select().from(domainRecords).where(and(scope(org, kind), fieldId ? eq(domainRecords.fieldId, fieldId) : undefined))
    .orderBy(desc(domainRecords.createdAt), desc(domainRecords.id)).limit(100);
}
export const jobData = (row: Row) => row.data as Job;
export const imageData = (row: Row) => row.data as ImageData;
export const labelData = (row: Row) => row.data as LabelData;
export const fieldVersion = (field: { geometry?: unknown }) => geometryHash(field.geometry);
export const fingerprint = (object: unknown) => createHash("sha256").update(JSON.stringify(object)).digest("hex");

export function localPath(key: string) {
  const root = resolve(process.env.AGROMAX_LOCAL_OBJECT_DIR || "data/private-objects");
  const target = resolve(root, key);
  if (!target.startsWith(root + sep) || !/^vision\/[a-zA-Z0-9_./-]+$/.test(key) ||
      key.split("/").some(part => !part || part === ".." || part === ".")) throw invalid("Depolama yolu geçersiz.");
  return target;
}
export async function verifyArtifact(key: string, sha256: string, limit = 150_000_000) {
  const path = localPath(key);
  const file = await stat(path).catch(() => null);
  if (!file?.isFile() || file.size < 1 || file.size > limit) throw invalid("İşçi çıktısı bulunamadı.");
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  if (hash.digest("hex") !== sha256) throw invalid("İşçi çıktısının özeti eşleşmiyor.");
  return { key, sha256, bytes: file.size };
}
export async function download(file: Artifact, name: string) {
  const path = localPath(file.key);
  if (await stat(path).then(item => item.size, () => -1) !== file.bytes) throw notFound();
  const type = name.endsWith(".geojson") ? "application/geo+json" : name.endsWith(".png") ? "image/png" : "image/tiff";
  return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, { headers: {
    ...noStore, "Content-Type": type, "Content-Length": String(file.bytes),
    "Content-Disposition": 'inline; filename="' + name + '"',
  } });
}
export async function lockOrg(db: CommercialDb, id: string) {
  await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, id)).for("update");
}
export async function insert(db: CommercialDb, org: string, field: string, actor: string, kind: string, id: string, data: Record<string, unknown>) {
  const [row] = await db.insert(domainRecords).values({ id, organizationId: org, fieldId: field, createdBy: actor, kind, data }).returning();
  return row!;
}
export async function change(db: CommercialDb, row: Row, data: Record<string, unknown>) {
  await db.update(domainRecords).set({ data, version: row.version + 1, updatedAt: new Date() })
    .where(and(eq(domainRecords.id, row.id), eq(domainRecords.organizationId, row.organizationId)));
}
export async function recheckGeometry(db: CommercialDb, organizationId: string, fieldId: string, revision: string) {
  const [record] = await db.select().from(farmRecords).where(and(eq(farmRecords.organizationId, organizationId),
    eq(farmRecords.id, fieldId), eq(farmRecords.kind, "field"))).limit(1);
  const field = record && JSON.parse(record.body);
  return field && !field.deletedAt && fieldVersion(field) === revision;
}
export async function writerStillAllowed(db: CommercialDb, job: Row) {
  const [member] = await db.select().from(memberships).where(and(
    eq(memberships.organizationId, job.organizationId), eq(memberships.userId, job.createdBy))).limit(1);
  return member?.role === "owner" || member?.role === "manager";
}
export function disjoint(left: unknown, right: unknown) {
  const [aw, as, ae, an] = geometryBounds(left);
  const [bw, bs, be, bn] = geometryBounds(right);
  return ae <= bw || be <= aw || an <= bs || bn <= as;
}
export async function activeModel(db: CommercialDb, org: string, track: Origin, task: Task = "weed") {
  const [row] = await db.select().from(domainRecords).where(and(scope(org, kinds.job),
    eq(property("kind"), "train"), eq(property("origin"), track), taskScope(task),
    task === "emergence" || task === "row_gap" ?
      sql`(${domainRecords.data}->'result'->'modelMetadata'->>'architecture') = 'rf-detr-small'` : undefined,
    sql.join([property("activatedAt"), sql.raw(" is not null")]),
    sql.join([property("retiredAt"), sql.raw(" is null")]))).limit(1);
  return row;
}
export function frozenModel(row: Row): Model {
  const job = jobData(row);
  return { id: row.id, threshold: Number(job.result?.threshold), architecture: job.result?.architecture as string | undefined,
    modelMetadata: job.result?.modelMetadata, encoderIntegrated: job.result?.encoderIntegrated === true, encoderSha256: job.result?.encoderSha256 as string | undefined, files: job.files ?? {} };
}

export function taskScope(task: Task) {
  return eq(sql.join([sql.raw("coalesce("), property("task"), sql.raw(", 'weed')")]), task);
}
