import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { scoped, verifyScope } from "../terra-brain/service";
import { databaseNow } from "./zone-twin/receipts";
import { evaluateParcel, localDay } from "./engine";
import { fieldForLearning, learningEnabled, loadManifest } from "./service";
import { discoveryDetail, discoveryIndex, refreshDiscovery, saveDiscoveryCheck } from "./discovery-store";

const route = /^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/discovery(?:\/([a-f0-9]{32})(?:\/(check|export))?)?$/;
const id = z.string().regex(/^[a-f0-9]{32}$/);
const check = z.object({
  day: z.string().refine(value => localDay(value) === value),
  finding: z.enum(["visible_difference","no_visible_difference","water_delivery_issue","no_delivery_issue","inconclusive"]),
  note: z.string().trim().min(8).max(750),
}).strict();
const headers = { "Cache-Control": "private, no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { headers, status });

export async function discoveryRoutes({ context, options, method, path, url, body }: WorkspaceRequest) {
  const match = path.match(route);
  if (!match) return null;
  const [, field, caseId, action] = match;
  const writing = method === "POST" && action === "check";
  if (!writing && !(method === "GET" && action !== "check")) return null;
  requirePermission(context, writing ? "record.write" : "read");
  if (!learningEnabled()) return json({ enabled: false });
  const owner = { org: context.organization.id, field: field!, actor: context.actor.id, legacy: false };
  return scoped(options.store, owner.org, async tx => {
    const record = await fieldForLearning(tx, owner.org, owner.field, writing);
    const parcel = await verifyScope(tx, owner, undefined, writing);
    if (!parcel.geometry) throw new DomainError("GEOMETRY_REQUIRED", "Güncel parsel sınırı gerekli.", 422);
    const scope = { ...owner, geometry: parcel.geometryVersion };
    const now = await databaseNow(tx);
    const version = url.searchParams.has("version") ? id.parse(url.searchParams.get("version")) : undefined;
    if (!caseId) return json({ enabled: true, cases: await discoveryIndex(tx, scope, now) });
    if (writing) {
      await saveDiscoveryCheck(tx, scope, caseId, check.parse(body), now);
      const cutoff = await databaseNow(tx);
      const manifest = await loadManifest(tx, scope.org, record, cutoff.slice(0, 10), cutoff);
      await refreshDiscovery(tx, scope, manifest, evaluateParcel(manifest), cutoff);
      return json(await discoveryDetail(tx, scope, caseId, cutoff), 201);
    }
    const report = await discoveryDetail(tx, scope, caseId, now, version);
    if (action === "export") return Response.json(report, { headers: {
      ...headers, "Content-Disposition": `attachment; filename="agromax-discovery-${caseId}.json"`,
    } });
    return json(report);
  }, !writing);
}
