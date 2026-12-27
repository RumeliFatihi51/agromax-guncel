import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { localDate } from "../../shared/contracts/commercial";
import { localVisionOrigin, visionFieldRoute, visionImageMaxBytes } from "../../shared/vision-route.js";
import type { WorkspaceRequest } from "../core/api";
import { visionTasks } from "../../shared/vision-tasks.js";
import { boundedRequest } from "../core/request";
import { domainRecords, auditLog } from "../db/schema";
import { contentHash } from "../files/private-store";
import { requirePermission, uid } from "../organizations/service";
import { ownField } from "../records/service";
import { activeModel, change, digest, disjoint, download, fieldVersion, find, frozenModel, identifier, imageData,
  insert, invalid, jobData, kinds, labelData, labels, localPath, lockOrg, notFound, origin, property, recent, reply,
  recheckGeometry, scope, taskSchema, visionTask, type ImageData, type LabelData, type Row } from "./domain";
import { activate, enqueue } from "./queue";
import { retrainFromCorrections, validatePartitions, type Sample } from "./dataset";

const commandSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("label"), task: taskSchema.default("weed"), imageId: identifier, inferenceId: identifier.optional(),
    geometryVersion: digest, previous: identifier.optional(), features: labels }).strict(),
  z.object({ op: z.literal("review"), labelId: identifier }).strict(),
  z.object({ op: z.literal("train"), task: taskSchema.default("weed"), retrainAfter: z.number().int().min(0).max(10).default(0), epochs: z.number().int().min(1).max(20).default(10),
    samples: z.array(z.object({ labelId: identifier, split: z.enum(["train", "validation", "test"]) }).strict()).min(3).max(30) }).strict(),
  z.object({ op: z.literal("infer"), task: taskSchema.default("weed"), imageId: identifier }).strict(),
  z.object({ op: z.literal("activate"), jobId: identifier, rollback: z.boolean().default(false) }).strict(),
  z.object({ op: z.literal("cancel"), jobId: identifier }).strict(),
]);
const intakeMeta = z.object({ geometryVersion: digest, capturedOn: localDate, origin,
  source: z.string().trim().min(3).max(180), permit: z.literal("yes") }).strict();

function showJob(row: Row) {
  const data = jobData(row);
  const archivedDetector = data.kind === "train" && visionTasks[visionTask(data)].engine === "detect" &&
    data.result?.architecture !== "rf-detr-small" && !!data.result;
  return { id: row.id, fieldId: row.fieldId, task: visionTask(data), kind: data.kind, origin: data.origin, state: data.state, attempts: data.attempts,
    failure: data.failure, result: data.result, files: Object.keys(data.files ?? {}),
    imageId: data.manifest.imageId, baseId: (data.manifest.base as { id?: string } | null)?.id,
    sampleCount: (data.manifest.samples as unknown[] | undefined)?.length, gate: data.gate,
    archivedDetector, active: !!data.activatedAt && !data.retiredAt && !archivedDetector,
    previouslyActive: !!data.activatedAt && !archivedDetector, createdAt: row.createdAt };
}
function showLabel(row: Row, includeFeatures: boolean) {
  const { features, ...metadata } = labelData(row);
  return { ...metadata, task: visionTask(metadata), id: row.id, fieldId: row.fieldId, createdAt: row.createdAt, ...(includeFeatures ? { features } : {}) };
}
const uploads = new Set<string>();

export async function visionRoutes({ db, context, path, method, body, request, url }: WorkspaceRequest) {
  const route = visionFieldRoute.exec(path);
  if (!route) return;
  const [, fieldId, downloadId, fileName] = route;
  if (!localVisionOrigin(url)) {
    if (method === "GET" && !downloadId) return reply({ enabled: false });
    throw notFound();
  }
  requirePermission(context, method === "GET" ? "read" : "field.write");
  const field = await ownField(db, context, fieldId!);
  if (!field.geometry) throw invalid("Önce parsel sınırını kaydet.");
  const geometryVersion = fieldVersion(field), org = context.organization.id, actor = context.actor.id;
  const fixtureEnabled = process.env.AGROMAX_VISION_FIXTURE === "true";

  if (method === "GET" && downloadId) {
    if (fileName === "source.tif") {
      const row = await find(db, org, kinds.image, downloadId);
      if (row.fieldId !== field.id) throw notFound();
      return download(imageData(row), fileName);
    }
    const row = await find(db, org, kinds.job, downloadId);
    const job = jobData(row);
    const file = job.files?.[fileName!];
    if (row.fieldId !== field.id || job.state !== "succeeded" || !file) throw notFound();
    return download(file, fileName!);
  }
  if (method === "GET") {
    const [images, fieldJobs, observed, organizationJobs, trainingLabels] = await Promise.all([
      recent(db, org, kinds.image, field.id), recent(db, org, kinds.job, field.id),
      recent(db, org, kinds.label, field.id), recent(db, org, kinds.job), recent(db, org, kinds.label),
    ]);
    const models = organizationJobs.filter(row => jobData(row).kind === "train");
    return reply({ enabled: true, fixtureEnabled, geometryVersion, images: images.map(row => {
      const { key: _, ...image } = imageData(row);
      return { ...image, id: row.id, historical: image.geometryVersion !== geometryVersion };
    }), jobs: fieldJobs.map(showJob), labels: observed.map(row => showLabel(row, true)),
    models: models.map(showJob), trainingLabels: trainingLabels.filter(row =>
      labelData(row).review === "approved" && !labelData(row).supersededBy).map(row => showLabel(row, false)) });
  }
  if (method !== "POST" || downloadId) throw invalid("Bu istek desteklenmiyor.", 405);

  const related = { organizationId: org, fieldId: field.id, actor };
  if (request.headers.get("content-type")?.startsWith("multipart/form-data;")) {
    if (uploads.size >= 2 || uploads.has(org)) throw invalid("Görüntü yüklemesi devam ediyor.", 409);
    uploads.add(org);
    let staged: string | undefined;
    try {
      const bounded = await boundedRequest(request, visionImageMaxBytes);
      const form = await bounded.formData().catch(() => { throw invalid("Görüntü yüklemesi okunamadı."); });
      const file = form.get("file");
      const metadata = intakeMeta.parse(Object.fromEntries([...form].filter(([key]) => key !== "file")));
      if (metadata.geometryVersion !== geometryVersion) throw invalid("Parsel sınırı değişti.", 409);
      if (metadata.origin === "fixture" && !fixtureEnabled) throw invalid("Sentetik test verisi bu ortamda kapalı.");
      if (!(file instanceof File) || !/\.tiff?$/i.test(file.name) || file.size < 16 || form.getAll("file").length !== 1)
        throw invalid("Koordinatlı bir RGB GeoTIFF dosyası seç.");
      const bytes = Buffer.from(await file.arrayBuffer()), sha256 = contentHash(bytes);
      const head = bytes.subarray(0, 4).toString("hex");
      if (!["49492a00", "4d4d002a", "49492b00", "4d4d002b"].includes(head)) throw invalid("Dosyanın TIFF başlığı geçersiz.");
      const id = uid(), key = "vision/" + org + "/images/" + id + "/source.tif";
      const target = localPath(key);
      await mkdir(dirname(target), { recursive: true });
      staged = target;
      await writeFile(target, bytes, { flag: "wx", mode: 0o600 });
      const result = await db.transaction(async tx => {
        await lockOrg(tx, org);
        const fresh = await ownField(tx, context, field.id);
        if (fieldVersion(fresh) !== geometryVersion) throw invalid("Parsel sınırı değişti.", 409);
        const [duplicate] = await tx.select().from(domainRecords).where(and(scope(org, kinds.image),
          eq(domainRecords.fieldId, field.id), eq(property("sha256"), sha256), eq(property("geometryVersion"), geometryVersion),
          eq(property("origin"), metadata.origin))).limit(1);
        if (duplicate) return { row: duplicate, created: false };
        const inspectJob = uid();
        const image: ImageData = { ...metadata, inspectJob, key, sha256, bytes: bytes.length, name: file.name.slice(0, 180) };
        const row = await insert(tx, org, field.id, actor, kinds.image, id, image);
        await enqueue(tx, related, { kind: "inspect", origin: metadata.origin, geometryVersion,
          manifest: { image, imageId: id, parcel: field.geometry } }, inspectJob);
        return { row, created: true };
      });
      if (result.created) staged = undefined;
      return reply({ imageId: result.row.id, jobId: imageData(result.row).inspectJob, reused: !result.created }, result.created ? 202 : 200);
    } finally {
      try { if (staged) await rm(staged, { force: true }); }
      finally { uploads.delete(org); }
    }
  }

  const command = commandSchema.parse(body);
  return db.transaction(async tx => {
    await lockOrg(tx, org);
    if (fieldVersion(await ownField(tx, context, field.id)) !== geometryVersion)
      throw invalid("Parsel sınırı değişti.", 409);
    async function readyImage(id: string, onField = field.id) {
      const row = await find(tx, org, kinds.image, id);
      const image = imageData(row);
      if (row.fieldId !== onField) throw notFound();
      if (!await recheckGeometry(tx, org, onField, image.geometryVersion)) throw invalid("Görüntü eski parsel sınırına ait.", 409);
      const inspected = jobData(await find(tx, org, kinds.job, image.inspectJob));
      if (inspected.state !== "succeeded") throw invalid("Önce görüntünün kalite kontrolü tamamlanmalı.", 409);
      return image;
    }
    if (command.op === "cancel" || command.op === "activate") {
      const row = await find(tx, org, kinds.job, command.jobId);
      const [locked] = await tx.select().from(domainRecords).where(eq(domainRecords.id, row.id)).for("update");
      const active = locked!, data = jobData(active);
      if (command.op === "cancel") {
        if (!["running", "queued"].includes(data.state)) throw invalid("İş zaten sona erdi.", 409);
        await change(tx, active, { ...data, state: "canceled", lease: undefined });
      } else {
        requirePermission(context, "organization.manage");
        if (data.origin === "fixture" && !fixtureEnabled) throw invalid("Sentetik test modeli bu ortamda kapalı.");
        await activate(tx, active, command.rollback);
      }
      await tx.insert(auditLog).values({ id: uid(), organizationId: org, actorId: actor, resourceId: row.id,
        action: command.op === "activate" && command.rollback ? "vision.rollback" : "vision." + command.op });
      return reply({ ok: true });
    }
    if (command.op === "review") {
      requirePermission(context, "organization.manage");
      const row = await find(tx, org, kinds.label, command.labelId);
      const label = labelData(row);
      if (row.fieldId !== field.id) throw notFound();
      await readyImage(label.imageId);
      const approvedAt = new Date().toISOString();
      if (label.review === "approved") return reply({ labelId: row.id, reused: true });
      if (label.previous) {
        const old = await find(tx, org, kinds.label, label.previous);
        if (labelData(old).supersededBy) throw invalid("Bu etiketin daha güncel onaylı sürümü var.", 409);
        await change(tx, old, { ...labelData(old), supersededBy: row.id });
      }
      await change(tx, row, { ...label, review: "approved", approvedAt });
      await tx.insert(auditLog).values({ id: uid(), organizationId: org, actorId: actor, resourceId: row.id,
        action: "vision.label.approved", details: { imageId: label.imageId } });
      const automatic = await retrainFromCorrections(tx, org, actor, {
        ...row, data: { ...label, review: "approved", approvedAt },
      });
      return reply({ labelId: row.id, trainingJobId: automatic?.id });
    }
    if (command.op === "label") {
      if (command.geometryVersion !== geometryVersion) throw invalid("Parsel sınırı değişti.", 409);
      const image = await readyImage(command.imageId);
      if (command.inferenceId) {
        const row = await find(tx, org, kinds.job, command.inferenceId), run = jobData(row);
        if (row.fieldId !== field.id || run.state !== "succeeded" || run.kind !== "infer" ||
            run.manifest.imageId !== command.imageId || visionTask(run) !== command.task) throw invalid("Düzeltme bu görüntünün analiziyle eşleşmedi.");
      }
      if (command.previous) {
        const old = await find(tx, org, kinds.label, command.previous);
        if (old.fieldId !== field.id || labelData(old).imageId !== command.imageId ||
            visionTask(labelData(old)) !== command.task || labelData(old).review !== "approved" || labelData(old).supersededBy) throw invalid("Önceki etiket sürümü geçersiz.", 409);
      }
      const kind = visionTasks[command.task].engine;
      const allowed = kind === "detect" ? ["reviewed", "object"] : command.task === "weed" ?
        ["reviewed", "weed", "target"] : ["reviewed", "target"];
      if (command.features.some(feature => !allowed.includes(feature.properties.class)))
        throw invalid("Etiket sınıfı seçili analiz göreviyle uyuşmuyor.");
      const id = uid();
      const label: LabelData = { task: command.task, imageId: command.imageId, inferenceId: command.inferenceId,
        previous: command.previous, geometryVersion, origin: image.origin, review: "pending", features: command.features };
      await insert(tx, org, field.id, actor, kinds.label, id, label);
      return reply({ labelId: id }, 201);
    }
    if (command.op === "infer") {
      const image = await readyImage(command.imageId);
      if (image.origin === "fixture" && !fixtureEnabled) throw invalid("Sentetik test verisi bu ortamda kapalı.");
      const model = await activeModel(tx, org, image.origin, command.task);
      if (!model) throw invalid("Bu veri türü için onaylı model yok. Önce bir model eğit ve onayla.", 409);
      const job = await enqueue(tx, related, { kind: "infer", task: command.task, origin: image.origin, geometryVersion,
        manifest: { image, imageId: command.imageId, model: frozenModel(model), task: command.task, engine: visionTasks[command.task].engine, parcel: field.geometry } });
      return reply({ job: showJob(job) }, 202);
    }

    const samples: Sample[] = [];
    for (const pick of command.samples.sort((a, b) => a.labelId.localeCompare(b.labelId))) {
      const row = await find(tx, org, kinds.label, pick.labelId), label = labelData(row);
      if (!row.fieldId || visionTask(label) !== command.task || label.review !== "approved" || label.supersededBy) throw invalid("Yalnızca geçerli ve onaylanmış etiketler eğitime alınır.");
      const source = await ownField(tx, context, row.fieldId);
      const image = await readyImage(label.imageId, row.fieldId);
      if (samples.some(existing => existing.image.sha256 === image.sha256))
        throw invalid("Aynı görüntü veri manifestosuna iki kez eklenemez.");
      if (samples.some(existing => existing.split !== pick.split &&
        (existing.fieldId === row.fieldId || !disjoint(existing.parcel, source.geometry))))
        throw invalid("Birbirine çakışan parseller eğitim, doğrulama ve test arasında bölünemez.");
      samples.push({ labelId: row.id, imageId: label.imageId, fieldId: row.fieldId, geometryVersion: image.geometryVersion,
        split: pick.split, origin: image.origin, image, parcel: source.geometry, inferenceId: label.inferenceId, features: label.features });
    }
    const track = samples[0]!.origin;
    if (samples.some(sample => sample.origin !== track) || (track === "fixture" && !fixtureEnabled))
      throw invalid("Sentetik ve saha verileri aynı modelde kullanılamaz.");
    const counts = ["train", "validation", "test"].map(split =>
      new Set(samples.filter(sample => sample.split === split).map(sample => sample.fieldId)).size);
    const minimum = track === "field" ? [3, 2, 3] : [1, 1, 1];
    if (counts.some((count, index) => count < minimum[index]!)) throw invalid("Eğitim, doğrulama ve bağımsız test için daha fazla ayrı parsel gerekli.");
    await validatePartitions(tx, org, track, samples, command.task);
    const base = await activeModel(tx, org, track, command.task);
    if (base) {
      const previous = jobData(base).manifest.samples as typeof samples;
      const outsideTraining = samples.filter(sample => sample.split !== "train");
      if (outsideTraining.some(sample => previous.some(old => old.split === "train" &&
        (sample.fieldId === old.fieldId || sample.image.sha256 === old.image.sha256 || !disjoint(sample.parcel, old.parcel)))))
        throw invalid("Mevcut model bu doğrulama veya test parselini eğitimde görmüş.");
      const consumed = new Set(previous.filter(row => row.split === "train").map(row => row.labelId));
      if (samples.filter(row => row.split === "train").every(row => consumed.has(row.labelId)))
        throw invalid("Yeni aday için eğitim bölümünde en az bir yeni onaylı örnek gerekli.");
    }
    const manifest = { contract: "vision-task-v2", task: command.task, engine: visionTasks[command.task].engine,
      backbone: track === "fixture" ? "mobilenet" : "dinov2", seed: 20261214, epochs: command.epochs, retrainAfter: command.retrainAfter, samples,
      base: base ? frozenModel(base) : null };
    const job = await enqueue(tx, related, { kind: "train", task: command.task, origin: track, geometryVersion, manifest });
    return reply({ job: showJob(job) }, 202);
  });
}
