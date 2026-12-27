import { timingSafeEqual } from "node:crypto";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { domainRecords } from "../db/schema";
import type { CommercialDb } from "../db/store";
import { visionTasks } from "../../shared/vision-tasks.js";
import { uid } from "../organizations/service";
import { localVisionOrigin } from "../../shared/vision-route.js";
import { boundedRequest } from "../core/request";
import { activeModel, change, digest, fingerprint, identifier, insert, invalid, jobData, kinds, lockOrg, modelMetadata, property,
  recheckGeometry, reply, scope, verifyArtifact, writerStillAllowed, visionTask, type Job, type Row } from "./domain";

const leaseMs = 120_000;
const maxAttempts = 3;
const metrics = z.object({
  tp: z.number().int().nonnegative(), fp: z.number().int().nonnegative(),
  fn: z.number().int().nonnegative(), tn: z.number().int().nonnegative(),
  iou: z.number().min(0).max(1), precision: z.number().min(0).max(1),
  recall: z.number().min(0).max(1), falsePositiveRate: z.number().min(0).max(1),
});
const commonResult = z.object({
  validPixels: z.number().int().positive(), width: z.number().int().positive(), height: z.number().int().positive(),
  crs: z.string().max(200), bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
});
const acceleration = z.object({
  device: z.string(), peakDeviceBytes: z.number().nonnegative().nullable(), peakAllocatedBytes: z.number().nonnegative().nullable(),
}).passthrough();
const objectMetrics = z.object({
  map: z.number().min(0).max(1), map50: z.number().min(0).max(1), mae: z.number().nonnegative(),
  precision: z.number().min(0).max(1), recall: z.number().min(0).max(1), truthCount: z.number().int().nonnegative(),
  falsePositives: z.number().int().nonnegative(), imageCount: z.number().int().positive(),
});
const detectionTrain = z.object({
  architecture: z.literal("rf-detr-small"), modelMetadata, onnxMaxDifference: z.number().min(0).max(.001), threshold: z.number().min(.01).max(.99), candidate: objectMetrics,
  validation: objectMetrics, baseline: objectMetrics, baselineKind: z.enum(["zero-count", "previous-model"]),
  testFields: z.array(z.object({ fieldId: identifier, candidate: objectMetrics })).min(1).max(40),
  accelerator: acceleration, durationMs: z.number().nonnegative(),
});
const results = {
  inspect: commonResult,
  infer: commonResult.extend({
    weedPixels: z.number().int().nonnegative(), reviewPixels: z.number().int().nonnegative(),
    regions: z.number().int().nonnegative(), mappedRegions: z.number().int().nonnegative(),
    modelId: identifier, count: z.number().int().nonnegative().optional(), accelerator: acceleration.optional(), device: z.enum(["CPUExecutionProvider", "DmlExecutionProvider"]), tile: z.number(), durationMs: z.number().nonnegative(),
  }),
  train: z.object({
    architecture: z.enum(["weed-mobilenetv3-small-rgb-v1", "dinov2-large", "dinov2-base"]),
    modelMetadata, encoderIntegrated: z.boolean().optional(),
    trainingMode: z.enum(["frozen", "last-block"]).optional(), bestEpoch: z.number().int().positive().optional(),
    encoderRevision: z.string().regex(/^[a-f0-9]{40}$/).optional(), encoderSha256: digest, accelerator: acceleration.optional(),
    threshold: z.number().min(0.1).max(0.9), loss: z.array(z.number().nonnegative()).min(1).max(20),
    onnxMaxDifference: z.number().min(0).max(0.0001), validation: metrics, candidate: metrics, baseline: metrics,
    baselineKind: z.enum(["previous-model", "excess-green"]),
    testFields: z.array(z.object({ fieldId: identifier, candidate: metrics, baseline: metrics })).min(1).max(40),
    torch: z.string().max(40), onnxruntime: z.string().max(40), durationMs: z.number().nonnegative(),
  }),
};
const outputFiles = { inspect: ["preview.png"], infer: ["mask.tif", "findings.geojson"], train: ["model.safetensors", "model.onnx"] };
const resultInput = z.object({
  id: identifier, attempt: identifier, result: z.unknown().optional(), files: z.record(z.string(), digest).optional(),
  failure: z.string().min(1).max(240).optional(), retry: z.boolean().optional(),
}).strict();
export type TrainResult = z.infer<typeof results.train>;

export function publicationGate(report: TrainResult, track: Job["origin"]) {
  const reasons = [];
  if (report.testFields.length < (track === "field" ? 3 : 1) ||
      report.testFields.some(row => row.candidate.tp + row.candidate.fn < 32 || row.candidate.tn + row.candidate.fp < 32))
    reasons.push("Bağımsız saha örneği yetersiz.");
  if (report.candidate.iou < 0.45 || report.candidate.recall < 0.65 ||
      report.candidate.precision < 0.60 || report.candidate.falsePositiveRate > 0.20)
    reasons.push("IoU, hassasiyet, yakalama veya yanlış alarm eşiği geçilmedi.");
  if (report.candidate.iou < report.baseline.iou + 0.005)
    reasons.push("Aday, karşılaştırma modeline göre istenen iyileşmeyi göstermedi.");
  if (report.testFields.some(row => row.candidate.iou + 0.05 < row.baseline.iou))
    reasons.push("Bağımsız parsellerden birinde anlamlı gerileme var.");
  return { eligible: reasons.length === 0, reasons };
}

function detectionGate(report: z.infer<typeof detectionTrain>, track: Job["origin"]) {
  const reasons = [];
  if (new Set(report.testFields.map(row => row.fieldId)).size < (track === "field" ? 3 : 1) ||
      report.candidate.truthCount < (track === "field" ? 30 : 1)) reasons.push("Bağımsız nesne sayısı veya parsel sayısı yetersiz.");
  if (report.candidate.map < .35 || report.candidate.precision < .60 || report.candidate.recall < .60)
    reasons.push("Nesne doğruluğu yayın eşiklerini geçmedi.");
  if (report.candidate.map < report.baseline.map + .005 || report.candidate.mae > report.baseline.mae)
    reasons.push("mAP iyileşmeli ve sayım hatası yükselmemeli.");
  return { eligible: reasons.length === 0, reasons };
}

export async function enqueue(db: CommercialDb, row: { organizationId: string; fieldId: string; actor: string },
  details: Pick<Job, "kind" | "origin" | "geometryVersion" | "manifest" | "task">, id = uid()) {
  const key = fingerprint(details);
  const [previous] = await db.select().from(domainRecords).where(and(scope(row.organizationId, kinds.job),
    eq(domainRecords.fieldId, row.fieldId), eq(property("fingerprint"), key),
    inArray(property("state"), ["queued", "running", "succeeded"]))).limit(1);
  if (previous) return previous;
  const current = await db.select({ id: domainRecords.id }).from(domainRecords)
    .where(and(scope(row.organizationId, kinds.job), inArray(property("state"), ["queued", "running"]))).limit(12);
  if (current.length >= 12) throw invalid("Bu işletmenin görüntü iş kuyruğu dolu.", 429);
  const job: Job = { ...details, fingerprint: key, state: "queued", attempts: 0, availableAt: Date.now() };
  return insert(db, row.organizationId, row.fieldId, row.actor, kinds.job, id, job);
}
const output = (row: Row, attempt: string) => ["vision", row.organizationId, "attempts", row.id, attempt].join("/");
const roleInput = z.object({ role: z.enum(["inspect", "infer", "train", "both"]) }).strict();

async function claim(db: CommercialDb, body: unknown) {
  const role = roleInput.parse(body).role;
  const allowed = role === "both" ? ["train", "infer", "inspect"] : role === "infer" ? ["infer", "inspect"] : [role];
  return db.transaction(async tx => {
    await tx.execute(sql.raw("select pg_advisory_xact_lock(hashtext('agromax-vision-machine-queue'))"));
    const now = Date.now();
    const running = await tx.select({ data: domainRecords.data }).from(domainRecords)
      .where(and(eq(domainRecords.kind, kinds.job), eq(property("state"), "running")));
    if (running.some(row => Number(row.data.lease) > now)) return reply({ job: null });
    const lease = sql.join([sql.raw("("), property("lease"), sql.raw(")::bigint")]);
    const available = sql.join([sql.raw("("), property("availableAt"), sql.raw(")::bigint")]);
    const [row] = await tx.select().from(domainRecords).where(and(eq(domainRecords.kind, kinds.job), isNull(domainRecords.deletedAt),
      inArray(property("kind"), allowed),
      or(and(eq(property("state"), "queued"), sql.join([available, sql.raw(" <= "), sql.param(now)])),
        and(eq(property("state"), "running"), sql.join([lease, sql.raw(" <= "), sql.param(now)])))))
      .orderBy(asc(domainRecords.createdAt), asc(domainRecords.id)).limit(1).for("update", { skipLocked: true });
    if (!row) return reply({ job: null });
    const before = jobData(row);
    if (before.attempts >= maxAttempts || !row.fieldId ||
      !await writerStillAllowed(tx, row) || !await recheckGeometry(tx, row.organizationId, row.fieldId, before.geometryVersion)) {
      await change(tx, row, { ...before, state: "failed", lease: undefined, failure: "Kaynak kapsamı veya iş deneme süresi doldu." });
      return reply({ job: null });
    }
    const attempt = uid();
    const job: Job = { ...before, state: "running", attempts: before.attempts + 1, attempt, lease: now + leaseMs };
    await change(tx, row, job);
    return reply({ job: { id: row.id, attempt, kind: job.kind, manifest: job.manifest, output: output(row, attempt) } });
  });
}

const stale = () => invalid("İş denemesi sona ermiş veya alındığı sıradan çıkarılmış.", 409);

export async function visionWorkerRoutes(request: Request, db: CommercialDb) {
  const match = /^\/api\/internal\/vision\/(claim|heartbeat|finish)$/.exec(new URL(request.url).pathname);
  if (!match) return;
  const token = process.env.AGROMAX_VISION_WORKER_TOKEN ?? "";
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + token);
  if (!localVisionOrigin(request.url) || token.length < 32 || supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)) throw invalid("İşçi erişimi doğrulanamadı.", 403);
  if (request.method !== "POST") throw invalid("İşçi işlemi desteklenmiyor.", 405);
  const body = await (await boundedRequest(request)).json().catch(() => null);
  if (match[1] === "claim") return claim(db, body);
  const input = resultInput.parse(body);
  return db.transaction(async tx => {
    const [row] = await tx.select().from(domainRecords).where(and(eq(domainRecords.id, input.id),
      eq(domainRecords.kind, kinds.job), isNull(domainRecords.deletedAt))).limit(1).for("update");
    if (!row) throw stale();
    const job = jobData(row);
    if (job.state !== "running" || job.attempt !== input.attempt || (job.lease ?? 0) <= Date.now()) throw stale();
    if (match[1] === "heartbeat") {
      await change(tx, row, { ...job, lease: Date.now() + leaseMs });
      return reply({ ok: true });
    }
    if (input.failure) {
      const retry = input.retry && job.attempts < maxAttempts;
      await change(tx, row, { ...job, state: retry ? "queued" : "failed", failure: input.failure,
        availableAt: Date.now() + 1000 * 2 ** job.attempts, lease: undefined });
      return reply({ ok: true });
    }
    if (!row.fieldId || !await writerStillAllowed(tx, row) ||
        !await recheckGeometry(tx, row.organizationId, row.fieldId, job.geometryVersion)) {
      await change(tx, row, { ...job, state: "failed", lease: undefined, failure: "Parsel sınırı veya yetki değişti." });
      return reply({ ok: false });
    }
    const samples = job.kind === "train" ? (job.manifest.samples as {fieldId: string; geometryVersion: string}[]) : [];
    for (const sample of samples) {
      if (!await recheckGeometry(tx, row.organizationId, sample.fieldId, sample.geometryVersion)) {
        await change(tx, row, { ...job, state: "failed", lease: undefined, failure: "Eğitim parsellerinden birinin sınırı değişti." });
        return reply({ ok: false });
      }
    }
    const isDetection = visionTasks[visionTask(job)].engine === "detect";
    const names = outputFiles[job.kind], supplied = input.files ?? {};
    if (Object.keys(supplied).length !== names.length || names.some(name => !supplied[name]))
      throw invalid("İşçi çıktı manifestosu eksik.");
    const files = Object.fromEntries(await Promise.all(names.map(async name =>
      [name, await verifyArtifact(output(row, input.attempt) + "/" + name, supplied[name]!,
        job.kind === "train" && name === "model.onnx" ? 1_500_000_000 : undefined)])));
    const result = (job.kind === "train" && isDetection ? detectionTrain : results[job.kind]).parse(input.result);
    if (job.kind === "train" && "modelMetadata" in result &&
        (result.modelMetadata.sha256 !== files["model.onnx"]?.sha256 ||
         result.modelMetadata.architecture !== result.architecture))
      throw invalid("Model lisans kaydı veya ağırlık özeti çıktıyla eşleşmiyor.");
    if (job.kind === "infer" && (result as z.infer<typeof results.infer>).modelId !==
        (job.manifest.model as { id: string }).id) throw invalid("Yayımlanan model sürümü uyuşmuyor.");
    const gate = job.kind !== "train" ? undefined : isDetection ?
      detectionGate(result as z.infer<typeof detectionTrain>, job.origin) : publicationGate(result as TrainResult, job.origin);
    await change(tx, row, { ...job, result, files, gate, state: "succeeded", failure: undefined, lease: undefined });
    return reply({ ok: true });
  });
}

export async function activate(db: CommercialDb, row: Row, rollback: boolean) {
  const job = jobData(row);
  if (job.kind !== "train" || job.state !== "succeeded" || !job.gate?.eligible || (rollback && !job.activatedAt))
    throw invalid("Model yayın şartlarını karşılamıyor.");
  const metadata = modelMetadata.safeParse(job.result?.modelMetadata);
  if (!metadata.success || metadata.data.sha256 !== job.files?.["model.onnx"]?.sha256 ||
      metadata.data.architecture !== job.result?.architecture)
    throw invalid("Modelin izinli kaynak ve ağırlık kaydı yok. Yeni eğitim gerekli.");
  const active = await activeModel(db, row.organizationId, job.origin, visionTask(job));
  if (active?.id === row.id) return;
  const base = job.manifest.base as { id?: string } | null;
  if (!rollback && (active?.id ?? null) !== (base?.id ?? null)) throw invalid("Karşılaştırılan etkin model değişti. Yeniden eğit.", 409);
  if (active) await change(db, active, { ...jobData(active), retiredAt: new Date().toISOString() });
  await change(db, row, { ...job, activatedAt: new Date().toISOString(), retiredAt: undefined });
}
