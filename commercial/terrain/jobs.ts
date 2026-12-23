import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { auditLog, domainRecords, farmRecords, memberships } from "../db/schema";
import type { CommercialDb } from "../db/store";
import { DomainError } from "../core/errors";
import { geometryHash } from "../../server/analysis-jobs.js";
import { uid } from "../organizations/service";
import { contentHash } from "../files/private-store";
import { prepareTerrainLayer, type TerrainLayerKind } from "./raster";
import { terrainStorage } from "./storage";

export const terrainKind = "terrain_dataset";
export const terrainLayers = ["ortho", "dtm"] as const;
type File = {name: string; bytes: number; sha256?: string};
type Layer = Awaited<ReturnType<typeof prepareTerrainLayer>>["metadata"] & { sha256?: string; sourceSha256?: string };
export type Dataset = {
  geometryVersion: string; capturedOn: string; source: string; ortho: File; dtm?: File;
  state: "uploading" | "processing" | "ready" | "failed";
  expires: number; attempt?: string; attempts?: number; lease?: number; available?: number;
  fingerprint?: string; layers?: Partial<Record<TerrainLayerKind, Layer>>; error?: string;
};
type Row = typeof domainRecords.$inferSelect;
export const terrainRoot = (organization: string, field: string, dataset: string) =>
  ["terrain", organization, field, dataset].join("/");
const maxAttempts = 3;
const guard = (row: Row) => and(eq(domainRecords.id, row.id), eq(domainRecords.organizationId, row.organizationId),
  eq(domainRecords.version, row.version), isNull(domainRecords.deletedAt));

export async function claimTerrain(db: CommercialDb, organization?: string, now = Date.now(), kind = terrainKind) {
  return db.transaction(async tx => {
    const [row] = await tx.select().from(domainRecords).where(and(
      eq(domainRecords.kind, kind), isNull(domainRecords.deletedAt),
      organization ? eq(domainRecords.organizationId, organization) : undefined,
      sql`${domainRecords.data}->>'state' = 'processing'
        and coalesce((${domainRecords.data}->>'lease')::bigint,0) <= ${now}
        and coalesce((${domainRecords.data}->>'available')::bigint,0) <= ${now}`,
    )).orderBy(asc(domainRecords.updatedAt), asc(domainRecords.id)).limit(1).for("update", { skipLocked: true });
    if (!row) return null;
    const data = row.data as Dataset;
    const attempts = (data.attempts ?? 0) + 1;
    const next: Dataset = attempts > maxAttempts
      ? { ...data, state: "failed", lease: 0, error: "İşçi denemeleri tükendi." }
      : { ...data, attempt: uid(), attempts, lease: now + 330_000 };
    const [claimed] = await tx.update(domainRecords).set({data: next, updatedAt: new Date(now), version: row.version + 1})
      .where(guard(row)).returning();
    return claimed ? { row: claimed, previousAttempt: data.attempt } : null;
  });
}

async function checkedField(db: CommercialDb, row: Row, data: Dataset, lock = false) {
  const query = db.select({body: farmRecords.body}).from(farmRecords)
    .innerJoin(memberships, and(eq(memberships.organizationId, farmRecords.organizationId), eq(memberships.userId, row.createdBy)))
    .where(and(eq(farmRecords.id, row.fieldId!), eq(farmRecords.organizationId, row.organizationId),
      eq(farmRecords.kind, "field"), sql`${memberships.role} in ('owner','manager')`));
  const [record] = lock ? await query.for("update") : await query;
  const field = record && JSON.parse(record.body);
  if (!field || field.deletedAt || geometryHash(field.geometry) !== data.geometryVersion)
    throw new DomainError("STALE_DATASET", "Parsel sınırı veya yükleyen kullanıcının yetkisi değişti.", 409);
  return field;
}

export async function workTerrain(db: CommercialDb, organization?: string) {
  const storage = terrainStorage();
  if (!storage) return false;
  const claim = await claimTerrain(db, organization);
  if (!claim) return false;
  const { row, previousAttempt } = claim;
  const data = row.data as Dataset;
  const root = terrainRoot(row.organizationId, row.fieldId!, row.id);
  const signal = AbortSignal.timeout(300_000);
  const output = (attempt: string, name: string) => `${root}/${attempt}/${name}`;
  const removeAttempt = (attempt: string) => Promise.allSettled(terrainLayers.flatMap(layer =>
    ["tif", "png"].map(extension => storage.remove(output(attempt, `${layer}.${extension}`)))));
  if (previousAttempt) await removeAttempt(previousAttempt);
  if (data.state === "failed") return true;
  const attempt = data.attempt!;
  let layers: Dataset["layers"] = {};
  let failure: unknown;
  try {
    const field = await checkedField(db, row, data);
    for (const layer of terrainLayers) {
      const file = data[layer];
      if (!file) continue;
      const source = output(attempt, layer + ".tif");
      await storage.stage(root + "/upload/" + layer, source, file.bytes, signal);
      const sourceSha256 = await storage.digest(source, file.bytes, signal);
      if (file.sha256 && file.sha256 !== sourceSha256)
        throw new DomainError("DIGEST_MISMATCH", "Dosyanın SHA-256 özeti eşleşmedi.", 422);
      const tiff = await storage.open(source, signal);
      try {
        const preview = await prepareTerrainLayer(tiff, layer, field.geometry, signal);
        await storage.derived.put(output(attempt, layer + ".png"), preview.bytes, "image/png");
        layers[layer] = { ...preview.metadata, sourceSha256, sha256: contentHash(preview.bytes) };
      } finally {
        await tiff.close();
      }
    }
    signal.throwIfAborted();
    const published = await db.transaction(async tx => {
      await checkedField(tx, row, data, true);
      const [updated] = await tx.update(domainRecords).set({data: {...data, layers, state: "ready", lease: 0},
        updatedAt: new Date(), version: row.version + 1})
        .where(and(guard(row), sql`(${domainRecords.data}->>'lease')::bigint > ${Date.now()}`)).returning();
      if (updated) await tx.insert(auditLog).values({ id: uid(), organizationId: row.organizationId,
        actorId: row.createdBy, resourceId: row.id, action: "terrain_dataset.ready" });
      return !!updated;
    });
    if (!published) await removeAttempt(attempt);
    else await Promise.allSettled(terrainLayers.filter(layer => data[layer]).map(layer => storage.remove(root + "/upload/" + layer)));
    return true;
  } catch (error) {
    failure = error;
    layers = {};
  }
  const permanent = failure instanceof DomainError && failure.status < 500;
  const retry = !permanent && (data.attempts ?? 0) < maxAttempts;
  const [reset] = await db.update(domainRecords).set({ data: { ...data, layers, lease: 0, state: retry ? "processing" : "failed",
    available: Date.now() + 1000 * 2 ** (data.attempts ?? 1),
    error: retry ? undefined : permanent ? (failure as DomainError).message : "Raster işlenemedi. Yüklemeyi yeniden deneyin." },
    updatedAt: new Date(), version: row.version + 1 }).where(guard(row)).returning();
  if (reset) await removeAttempt(attempt);
  return true;
}
