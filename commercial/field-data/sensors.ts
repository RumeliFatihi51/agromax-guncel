import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { boundedRequest } from "../core/request";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { farmRecords, sensorDevices, sensorReadings } from "../db/schema";
import type { CommercialDb } from "../db/store";
import { requirePermission, uid } from "../organizations/service";
import { ownField } from "../records/service";
import { geometryHash } from "../../server/analysis-jobs.js";

export const sensorIngestPath = "/api/v1/sensor-readings";
const route = /^\/api\/v1\/fields\/([a-f0-9]{32})\/sensors(?:\/([a-f0-9]{32})\/revoke)?$/;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const reply = (body: unknown, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "private, no-store"}});
const variables = z.object({
  soilMoistureVwc: z.number().min(0).max(1),
  soilEcDsM: z.number().min(0).max(60),
  soilPh: z.number().min(0).max(14),
  airTemperatureC: z.number().min(-90).max(80),
  airHumidityPercent: z.number().min(0).max(100),
  rainMm: z.number().min(0).max(2000),
}).strict().partial().refine(value => Object.keys(value).length > 0);
const batch = z.object({ readings: z.array(z.object({
  id: z.string().regex(/^[a-zA-Z0-9_.-]{1,96}$/),
  measuredAt: z.iso.datetime({ offset: true }),
  values: variables,
}).strict()).min(1).max(200) }).strict();

export async function ingestSensor(db: CommercialDb, request: Request) {
  if (request.method !== "POST") return reply({error: "POST gerekli."},405);
  const match = request.headers.get("authorization")?.match(/^Bearer (agmx_sensor_[a-f0-9]{64})$/);
  const denied = () => new DomainError("SENSOR_TOKEN", "Sensör anahtarı geçersiz veya bağlantı kapalı.", 401);
  if (!match) throw denied();
  const safe = await boundedRequest(request, 64_000);
  const input = batch.parse(await safe.json().catch(() => null));
  const receivedAt = new Date();
  const distinct = new Map<string, {eventId: string; measuredAt: Date; values: Record<string, number>; checksum: string}>();
  for (const reading of input.readings) {
    const measuredAt = new Date(reading.measuredAt);
    if (!Number.isFinite(measuredAt.valueOf()) || measuredAt.valueOf() > receivedAt.valueOf() + 5 * 60_000)
      throw new DomainError("SENSOR_TIMESTAMP", "Ölçüm zamanı geçersiz veya ileride.", 422);
    const values = Object.fromEntries(Object.entries(reading.values).sort(([a],[b]) => a.localeCompare(b)));
    const checksum = hash(JSON.stringify([measuredAt.toISOString(),values]));
    const previous = distinct.get(reading.id);
    if (previous && previous.checksum !== checksum) throw duplicate();
    distinct.set(reading.id, {eventId: reading.id, measuredAt, values, checksum});
  }
  return db.transaction(async tx => {
    const [device] = await tx.select().from(sensorDevices)
      .where(and(eq(sensorDevices.keyHash, hash(match[1]!)), isNull(sensorDevices.revokedAt))).for("update");
    if (!device) throw denied();
    const [field] = await tx.select({body: farmRecords.body}).from(farmRecords)
      .where(and(eq(farmRecords.id, device.fieldId), eq(farmRecords.organizationId, device.organizationId), eq(farmRecords.kind,"field")))
      .for("share");
    if (!field || JSON.parse(field.body).deletedAt) throw denied();
    const prior = await tx.select({eventId: sensorReadings.eventId, checksum: sensorReadings.checksum}).from(sensorReadings)
      .where(and(eq(sensorReadings.deviceId, device.id), inArray(sensorReadings.eventId, [...distinct.keys()])));
    for (const entry of prior) {
      if (distinct.get(entry.eventId)?.checksum !== entry.checksum) throw duplicate();
      distinct.delete(entry.eventId);
    }
    if (distinct.size) await tx.insert(sensorReadings).values([...distinct.values()].map(reading => ({
      ...reading, deviceId: device.id, fieldId: device.fieldId, organizationId: device.organizationId, receivedAt,
    })));
    return reply({ accepted: distinct.size, duplicates: input.readings.length-distinct.size }, distinct.size ? 201 : 200);
  });
}

function duplicate() {
  return new DomainError("SENSOR_EVENT_CONFLICT", "Ölçüm kimliği farklı veriyle tekrar kullanıldı.", 409);
}

export async function sensorRoutes({ db, context, path, method, body }: WorkspaceRequest) {
  const match = route.exec(path);
  if (!match) return;
  const [, fieldId, id] = match;
  if (!(method === "POST" || method === "GET" && !id)) return;
  requirePermission(context, method === "GET" ? "read" : "field.write");
  const field = await ownField(db, context, fieldId!);
  const organizationId = context.organization.id;
  const scope = and(eq(sensorDevices.organizationId, organizationId), eq(sensorDevices.fieldId, fieldId!));
  if (method === "GET") {
    const [devices, readings] = await Promise.all([
      db.select({id: sensorDevices.id, name: sensorDevices.name, revokedAt: sensorDevices.revokedAt}).from(sensorDevices)
        .where(scope).orderBy(desc(sensorDevices.createdAt)).limit(50),
      db.select({deviceId: sensorReadings.deviceId, eventId: sensorReadings.eventId, measuredAt: sensorReadings.measuredAt,
        receivedAt: sensorReadings.receivedAt, values: sensorReadings.values}).from(sensorReadings)
        .where(and(eq(sensorReadings.organizationId,organizationId),eq(sensorReadings.fieldId,fieldId!)))
        .orderBy(desc(sensorReadings.measuredAt),desc(sensorReadings.deviceId),desc(sensorReadings.eventId)).limit(100),
    ]);
    return reply({devices, readings});
  }
  if (id) {
    const [row] = await db.update(sensorDevices).set({revokedAt: new Date()})
      .where(and(scope, eq(sensorDevices.id,id),isNull(sensorDevices.revokedAt))).returning({id: sensorDevices.id});
    if (!row) throw new DomainError("NOT_FOUND","Etkin sensör bulunamadı.",404);
    return reply({id: row.id, revoked: true});
  }
  const {name} = z.object({name: z.string().trim().min(1).max(120)}).strict().parse(body);
  const token = "agmx_sensor_" + randomBytes(32).toString("hex");
  const device = {id: uid(), organizationId, fieldId: fieldId!, name,
    geometryVersion: field.geometry ? geometryHash(field.geometry) : null};
  await db.insert(sensorDevices).values({...device,keyHash: hash(token)});
  return reply({id: device.id, name, token, ingestPath: sensorIngestPath},201);
}
