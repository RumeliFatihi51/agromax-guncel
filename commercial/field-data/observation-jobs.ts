import { createHash } from "node:crypto";
import { and, desc, eq, gte, isNull, or, sql } from "drizzle-orm";
import { geometryHash } from "../../server/analysis-jobs.js";
import { observationInput, searchObservations } from "../analyses/observations";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { domainRecords, memberships, organizations, user } from "../db/schema";
import type { CommercialDb } from "../db/store";
import { contentHash, privateObjects, remoteFieldObjects } from "../files/private-store";
import { requirePermission, uid, type Context } from "../organizations/service";
import { ownField } from "../records/service";
import { claimTerrain } from "../terrain/jobs";
import { isGuestEmail } from "../../shared/guest.js";

const kind = "satellite_observation_job";
const route = /^\/api\/v1\/fields\/([a-f0-9]{32})\/observation-jobs(?:\/([a-f0-9]{32}))?$/;
const reply = (body: unknown, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "private, no-store"}});
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
type Row = typeof domainRecords.$inferSelect;
const objectKey = (row: Row, attempt: unknown) => `observations/${row.organizationId}/${row.fieldId}/${row.id}/${attempt}.json`;
const unavailable = () => new DomainError("NOT_FOUND","Uydu indirme işi bulunamadı.",404);

export async function observationJobRoutes({db,context,path,method,body,request}: WorkspaceRequest) {
  const match = path.match(route);
  if (!match) return;
  const field = await ownField(db, context, match[1]!);
  const scope = and(eq(domainRecords.organizationId,context.organization.id),eq(domainRecords.fieldId,field.id),
    eq(domainRecords.kind,kind),isNull(domainRecords.deletedAt));
  if (match[2] && method === "GET") {
    requirePermission(context, "read");
    const [row] = await db.select().from(domainRecords).where(and(scope,eq(domainRecords.id,match[2])));
    if (!row || row.data.geometryVersion !== geometryHash(field.geometry)) throw unavailable();
    const status = {id:row.id, state:row.data.state, attempts:row.data.attempts ?? 0, error:row.data.error};
    if (row.data.state !== "ready") return reply(status);
    const bytes = await privateObjects({remote: remoteFieldObjects()}).get(objectKey(row,row.data.attempt));
    if (contentHash(bytes) !== row.data.checksum) throw new DomainError("INVALID_ARTIFACT","Uydu çıktısının bütünlüğü doğrulanamadı.",502);
    return reply({...status,result: JSON.parse(Buffer.from(bytes).toString("utf8"))});
  }
  if (match[2] || method !== "POST") return;
  requirePermission(context,"calculate");
  if (!field.geometry) throw new DomainError("GEOMETRY_REQUIRED","Önce parsel sınırını çizin.",422);
  const input = observationInput.parse({...body,fieldId:field.id});
  const revision = geometryHash(field.geometry);
  const key = request.headers.get("idempotency-key");
  if (key !== null && !/^[a-zA-Z0-9._-]{8,128}$/.test(key)) throw new DomainError("IDEMPOTENCY_KEY","İstek anahtarı geçersiz.");
  const fingerprint = digest([input,revision]);
  const id = key ? digest([kind,context.organization.id,context.actor.id,key]).slice(0,32) : uid();
  const row = await db.transaction(async tx => {
    await tx.execute(sql`select id from organizations where id=${context.organization.id} for update`);
    const [prior] = await tx.select().from(domainRecords).where(and(eq(domainRecords.organizationId,context.organization.id),
      eq(domainRecords.kind,kind),eq(domainRecords.createdBy,context.actor.id),isNull(domainRecords.deletedAt),
      key ? eq(domainRecords.id,id) : and(eq(domainRecords.fieldId,field.id),sql`${domainRecords.data}->>'fingerprint' = ${fingerprint}`,
        or(sql`${domainRecords.data}->>'state' = 'processing'`,gte(domainRecords.createdAt,new Date(Date.now()-900_000))))))
      .orderBy(desc(domainRecords.createdAt)).limit(1);
    if (prior) {
      if (prior.data.fingerprint !== fingerprint) throw new DomainError("IDEMPOTENCY_CONFLICT","Anahtar farklı bir uydu isteğinde kullanıldı.",409);
      return prior;
    }
    const active = await tx.select({id:domainRecords.id}).from(domainRecords).where(and(eq(domainRecords.organizationId,context.organization.id),
      eq(domainRecords.kind,kind),isNull(domainRecords.deletedAt),sql`${domainRecords.data}->>'state' = 'processing'`)).limit(10);
    if(active.length >= 10) throw new DomainError("OBSERVATION_LIMIT","Bekleyen uydu dosyası işi sınırına ulaşıldı.",429);
    const [created] = await tx.insert(domainRecords).values({id,organizationId:context.organization.id,fieldId:field.id,
      createdBy:context.actor.id,kind,data:{input,fingerprint,geometryVersion:revision,state:"processing",lease:0,attempts:0}}).returning();
    return created!;
  });
  return reply({id:row.id,state:row.data.state},202);
}

async function owner(db: CommercialDb, row: Row, lock = false) {
  const query = db.select({actor:user,organization:organizations,role:memberships.role}).from(memberships)
    .innerJoin(user,eq(user.id,memberships.userId)).innerJoin(organizations,eq(organizations.id,memberships.organizationId))
    .where(and(eq(memberships.userId,row.createdBy),eq(memberships.organizationId,row.organizationId)));
  const [identity] = lock ? await query.for("share", {of:memberships}) : await query;
  if (!identity) throw unavailable();
  const context: Context = {organization: identity.organization, role:identity.role as Context["role"],
    actor: {...identity.actor, guest: isGuestEmail(identity.actor.email)} };
  requirePermission(context,"calculate");
  const field = await ownField(db,context,row.fieldId!,lock);
  if (geometryHash(field.geometry) !== row.data.geometryVersion)
    throw new DomainError("GEOMETRY_CHANGED","Parsel sınırı değişti.",409);
  return context;
}

export async function workObservation(db: CommercialDb, organization?: string,
  search: (db: CommercialDb, context: Context, input: unknown) => Promise<Record<string, unknown>> = searchObservations) {
  const claim = await claimTerrain(db,organization,new Date().valueOf(),kind);
  if (!claim) return false;
  const {row} = claim;
  if (row.data.state === "failed") return true;
  const fence = and(eq(domainRecords.id,row.id),eq(domainRecords.organizationId,row.organizationId),eq(domainRecords.version,row.version));
  try {
    const context = await owner(db,row);
    const result = await search(db,context,row.data.input);
    const bytes = Buffer.from(JSON.stringify(result));
    const store = privateObjects({remote: remoteFieldObjects()});
    await store.put(objectKey(row,row.data.attempt),bytes,"application/json");
    await db.transaction(async tx => {
      await tx.execute(sql`select id from organizations where id=${row.organizationId} for update`);
      await owner(tx,row,true);
      await tx.update(domainRecords).set({data:{...row.data,checksum:contentHash(bytes),state:"ready",lease:0},
        updatedAt:new Date(),version:row.version+1}).where(and(fence,sql`(${domainRecords.data}->>'lease')::bigint > ${Date.now()}`));
    });
  } catch (error) {
    const permanent = error instanceof DomainError && error.status < 500 && error.status !== 429;
    const attempts = Number(row.data.attempts);
    const retry = !permanent && attempts < 3;
    await db.update(domainRecords).set({data:{...row.data,state:retry?"processing":"failed",lease:0,
      available:Date.now()+5000 * 2 ** (attempts-1),
      error:retry ? undefined : permanent ? (error as DomainError).message : "Uydu verisi alınamadı."},
      version:row.version+1,updatedAt:new Date()}).where(fence);
  }
  return true;
}
