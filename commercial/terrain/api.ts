import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";
import { geometryHash } from "../../server/analysis-jobs.js";
import { localDate } from "../../shared/contracts/commercial";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { domainRecords } from "../db/schema";
import { contentHash } from "../files/private-store";
import { requirePermission, uid } from "../organizations/service";
import { ownField } from "../records/service";
import type { TerrainLayerKind } from "./raster";
import { maxTerrainBytes, terrainStorage, uploadExpiryMs } from "./storage";
import { terrainKind, terrainRoot, terrainLayers, type Dataset } from "./jobs";

const kind = terrainKind;
const route = /^\/api\/v1\/fields\/([a-f0-9]{32})\/terrain-datasets(?:\/([a-f0-9]{32})(?:\/(finish|(?:layers|upload)\/(?:ortho|dtm)))?)?$/;
const fileInput = z.object({ name: z.string().trim().min(1).max(180), bytes: z.number().int().min(16).max(maxTerrainBytes),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
const startInput = z.object({
  geometryVersion: z.string().regex(/^[a-f0-9]{64}$/),
  capturedOn: localDate,
  source: z.string().trim().min(1).max(160),
  ortho: fileInput,
  dtm: fileInput.optional(),
}).strict();
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const noStore = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: noStore });
const notFound = () => new DomainError("NOT_FOUND", "Drone veri seti bulunamadı.", 404);
const changed = () => new DomainError("GEOMETRY_CHANGED", "Parsel sınırı değişti. Yeniden yükleyip tekrar deneyin.", 409);
const publicDataset = (row: typeof domainRecords.$inferSelect) => {
  const { state, geometryVersion, capturedOn, source, layers, error, expires, lease, attempts, ortho, dtm } = row.data as Dataset;
  return { id: row.id, version: row.version, state, geometryVersion, capturedOn, source, layers, error, expires,
    phase: state === "processing" ? Number(lease) > Date.now() ? "running" : "queued" : state,
    attempts: attempts ?? 0, ortho, dtm };
};

export async function terrainRoutes({ db, context, body, request, path, method }: WorkspaceRequest) {
  const matched = path.match(route);
  if (!matched) return;
  const [, fieldId, id, action] = matched as [string, string, string | undefined, string | undefined];
  const list = !id && !action;
  const upload = action?.startsWith("upload/");
  const readLayer = action?.startsWith("layers/");
  const finish = action === "finish";
  if (!(method === "GET" && (!action || readLayer) || method === "POST" && (list || finish) || method === "PUT" && upload)) return;
  requirePermission(context, method === "GET" ? "read" : "field.write");
  const field = await ownField(db, context, fieldId);
  const revision = geometryHash(field.geometry);
  const organizationId = context.organization.id;
  const scope = and(eq(domainRecords.organizationId, organizationId), eq(domainRecords.fieldId, fieldId),
    eq(domainRecords.kind, kind), isNull(domainRecords.deletedAt));
  const storage = terrainStorage();
  if (list && method === "GET") {
    const current = and(scope, sql`${domainRecords.data}->>'geometryVersion' = ${revision}`);
    const [ready, other] = await Promise.all([true, false].map(isReady =>
      db.select().from(domainRecords).where(and(current, isReady
        ? sql`${domainRecords.data}->>'state' = 'ready'`
        : sql`${domainRecords.data}->>'state' <> 'ready'`))
        .orderBy(desc(domainRecords.createdAt), desc(domainRecords.id)).limit(isReady ? 30 : 8)));
    return reply({ available: !!storage, datasets: [...ready!, ...other!].map(publicDataset) });
  }
  if (!storage) throw new DomainError("TERRAIN_STORAGE_UNAVAILABLE", "Özel drone dosya depolaması hazır değil.", 503);
  const root = (dataset: string) => terrainRoot(organizationId, fieldId, dataset);
  if (list) {
    if (!field.geometry) throw new DomainError("GEOMETRY_REQUIRED", "Önce parsel sınırını çizin.", 422);
    const input = startInput.parse(body);
    if (input.geometryVersion !== revision) throw changed();
    const requestKey = request.headers.get("idempotency-key");
    if (requestKey !== null && !/^[a-zA-Z0-9._-]{8,128}$/.test(requestKey))
      throw new DomainError("IDEMPOTENCY_KEY", "Yükleme istek anahtarı geçersiz.");
    const datasetId = requestKey ? digest(["terrain-start", organizationId, context.actor.id, requestKey]).slice(0,32) : uid();
    const fingerprint = digest([fieldId, input]);
    const data: Dataset = { ...input, state: "uploading", expires: Date.now() + uploadExpiryMs, fingerprint };
    const { row, expired, replay } = await db.transaction(async tx => {
      await tx.execute(sql`select id from organizations where id=${organizationId} for update`);
      if (geometryHash((await ownField(tx, context, fieldId)).geometry) !== revision) throw changed();
      const [prior] = await tx.select().from(domainRecords).where(and(eq(domainRecords.id, datasetId),
        eq(domainRecords.organizationId, organizationId), eq(domainRecords.createdBy, context.actor.id)));
      if (prior) {
        if (prior.data.fingerprint !== fingerprint)
          throw new DomainError("IDEMPOTENCY_CONFLICT", "Anahtar farklı bir raster yüklemesinde kullanıldı.", 409);
        return { row: prior, expired: [], replay: true };
      }
      const old = await tx.select().from(domainRecords).where(and(scope,
        sql`${domainRecords.data}->>'state' = 'uploading' and
          ${domainRecords.data}->>'expires' < ${String(Date.now() - 60_000)}`)).limit(20);
      for (const pending of old) {
        await tx.update(domainRecords).set({ data: { ...pending.data, state: "failed", error: "Dosya yükleme süresi doldu." },
          updatedAt: new Date(), version: pending.version + 1 }).where(and(scope, eq(domainRecords.id, pending.id),
          eq(domainRecords.version, pending.version)));
      }
      const active = await tx.select({ id: domainRecords.id }).from(domainRecords).where(and(eq(domainRecords.organizationId, organizationId),
        eq(domainRecords.kind, kind), isNull(domainRecords.deletedAt),
        sql`((${domainRecords.data}->>'state' = 'uploading' and ${domainRecords.data}->>'expires' >= ${String(Date.now() - 60_000)})
          or ${domainRecords.data}->>'state' = 'processing')`)).limit(4);
      if (active.length === 4) throw new DomainError("TERRAIN_UPLOAD_LIMIT", "İşletmede dört raster yüklemesi veya işi devam ediyor.", 429);
      const [created] = await tx.insert(domainRecords).values({
        id: datasetId, organizationId, fieldId, kind, data, createdBy: context.actor.id,
      }).returning();
      return { row: created!, expired: old, replay: false };
    });
    await Promise.allSettled(expired.flatMap(pending => (["ortho", "dtm"] as const).filter(layer => pending.data[layer])
      .map(layer => storage.remove(root(pending.id) + "/upload/" + layer))));
    const current = row.data as Dataset;
    const uploads = current.state === "uploading" && current.expires > Date.now()
      ? await Promise.all(terrainLayers.filter(layer => input[layer]).map(async layer => ({
        layer, url: storage.direct ? await storage.sign(root(datasetId) + "/upload/" + layer, input[layer]!.bytes,
          Math.max(1, Math.floor((current.expires - Date.now()) / 1000))) : path + "/" + datasetId + "/upload/" + layer,
      }))) : [];
    return reply({ dataset: publicDataset(row), uploads }, replay ? 200 : 201);
  }

  const datasetScope = and(scope, eq(domainRecords.id, id!));
  const [row] = await db.select().from(domainRecords).where(datasetScope).limit(1);
  if (!row) throw notFound();
  const data = row.data as Dataset;
  if (data.geometryVersion !== revision) throw changed();
  const key = root(row.id);
  if (method === "GET" && !action) return reply({ dataset: publicDataset(row) });
  if (readLayer) {
    const layer = action!.split("/")[1] as TerrainLayerKind;
    if (data.state !== "ready" || !data.layers?.[layer] || !data.attempt) throw notFound();
    const bytes = await storage.derived.get(key + "/" + data.attempt + "/" + layer + ".png");
    if (data.layers[layer].sha256 && contentHash(bytes) !== data.layers[layer].sha256)
      throw new DomainError("INVALID_ARTIFACT", "Raster önizlemesinin bütünlüğü doğrulanamadı.", 502);
    return new Response(Buffer.from(bytes), { headers: { ...noStore, "Content-Type": "image/png" } });
  }
  return db.transaction(async tx => {
    const [current] = await tx.select().from(domainRecords).where(datasetScope).for("update");
    if (!current || current.createdBy !== context.actor.id) throw notFound();
    const pending = current.data as Dataset;
    if (geometryHash((await ownField(tx, context, fieldId)).geometry) !== pending.geometryVersion) throw changed();
    if (upload) {
      if (pending.state !== "uploading" || Date.now() > pending.expires) throw notFound();
      const layer = action!.split("/")[1] as TerrainLayerKind;
      if (!pending[layer]) throw notFound();
      await storage.putLocal(key + "/upload/" + layer, pending[layer].bytes, request);
      return reply({ ok: true });
    }
    if (pending.state !== "uploading")
      return reply({ dataset: publicDataset(current) }, pending.state === "processing" ? 202 : 200);
    if (Date.now() > pending.expires + 60_000)
      throw new DomainError("TERRAIN_UPLOAD_EXPIRED", "Yükleme süresi doldu. Dosyaları yeniden seçin.", 409);
    for (const layer of terrainLayers)
      if (pending[layer]) await storage.checkUpload(key + "/upload/" + layer, pending[layer].bytes);
    const [queued] = await tx.update(domainRecords).set({ data: { ...pending, state: "processing", lease: 0, attempts: 0 },
      updatedAt: new Date(), version: current.version + 1 }).where(datasetScope).returning();
    return reply({ dataset: publicDataset(queued!) }, 202);
  });
}
