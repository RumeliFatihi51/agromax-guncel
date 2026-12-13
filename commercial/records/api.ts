import { z } from "zod";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { domainRecords, observationCache } from "../db/schema";
import { identifier } from "../../shared/contracts/commercial";
import { requirePermission } from "../organizations/service";
import {
  listDomainRecords,
  saveDomainRecord,
  deleteDomainRecord,
  costSummary,
  domainRecordResponse,
  ownField,
} from "./service";
import type { WorkspaceRequest } from "../core/api";
export async function recordRoutes({
  db,
  context,
  body,
  options,
  request,
  url,
  path,
  method,
}: WorkspaceRequest): Promise<Response | undefined> {
  const memory = path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/memory$/);
  if (memory && method === "GET") {
    requirePermission(context, "read");
    const fieldId = identifier.parse(memory[1]);
    await ownField(db, context, fieldId);
    const beforeId = url.searchParams.get("before");
    const before = beforeId ? (await db.select({ id: domainRecords.id, at: sql<string>`${domainRecords.createdAt}::text` }).from(domainRecords).where(and(
      eq(domainRecords.organizationId, context.organization.id), eq(domainRecords.fieldId, fieldId),
      eq(domainRecords.id, identifier.parse(beforeId)),
    )).limit(1))[0] : null;
    if (beforeId && !before) return Response.json({ error: "Kayıt imleci bulunamadı." }, { status: 404 });
    const selection = {
      id: domainRecords.id, version: domainRecords.version, kind: domainRecords.kind, data: domainRecords.data,
    };
    const scope = and(
      eq(domainRecords.organizationId, context.organization.id),
      eq(domainRecords.fieldId, fieldId),
      isNull(domainRecords.deletedAt),
    );
    const rows = await db.select(selection).from(domainRecords).where(and(
      scope,
      inArray(domainRecords.kind, ["irrigation", "nutrition", "protection", "soil", "evaluation"]),
      before ? sql`(${domainRecords.createdAt}, ${domainRecords.id}) < (${before.at}::timestamptz, ${before.id})` : undefined,
    )).orderBy(desc(domainRecords.createdAt), desc(domainRecords.id)).limit(101);
    const seasons = before ? [] : await db.select(selection).from(domainRecords).where(and(scope, eq(domainRecords.kind, "season")));
    const weather = before ? [] : await db.select({
      id: observationCache.key, geometryHash: observationCache.geometryVersion,
      source: sql<string>`${observationCache.body}->>'source'`,
      start: sql<string>`${observationCache.body}->'range'->>'start'`,
      end: sql<string>`${observationCache.body}->'range'->>'end'`,
    }).from(observationCache).where(and(
      eq(observationCache.organizationId, context.organization.id),
      eq(observationCache.fieldId, fieldId), eq(observationCache.provider, "nasa-power"),
    )).orderBy(desc(observationCache.fetchedAt)).limit(30);
    return Response.json({
      fieldId, records: rows.slice(0, 100).map(domainRecordResponse), next: rows.length > 100 ? rows[99]?.id : null,
      seasons: seasons.map(domainRecordResponse), weather,
    }, {
      headers: { "Cache-Control": "no-store" },
    });
  }
  if (path === "/api/v1/costs/summary" && method === "GET")
    return Response.json(
      await costSummary(db, context, url.searchParams.get("fieldId")),
    );
  const recordMatch = path.match(
    /^\/api\/v1\/records\/([a-z]+)(?:\/([a-zA-Z0-9_-]+))?$/,
  );
  if (recordMatch) {
    const kind = recordMatch[1]!,
      id = recordMatch[2];
    if (method === "GET" && !id)
      return Response.json({
        records: await listDomainRecords(
          db,
          context,
          kind,
          url.searchParams.get("fieldId"),
        ),
      });
    if (method === "POST" && !id)
      return Response.json(await saveDomainRecord(db, context, kind, body), {
        status: 201,
      });
    if (method === "PATCH" && id)
      return Response.json(
        await saveDomainRecord(db, context, kind, body.data, {
          id,
          version: z.number().int().positive().parse(body.version),
        }),
      );
    if (method === "DELETE" && id) {
      await deleteDomainRecord(
        db,
        context,
        id,
        z.number().int().positive().parse(body.version),
      );
      return Response.json({ ok: true });
    }
  }

  return undefined;
}
