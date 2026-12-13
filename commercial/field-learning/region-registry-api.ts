import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { learningEnabled } from "./service";
import { readRegionStudy } from "./region-study-store";
import { freezeRegionModel, listRegionRegistry, regionRegistryInput, replayRegionModel, saveRegionDecision } from "./region-model-registry";
import { regionMonitoring } from "./region-monitoring";

const headers = { "Cache-Control": "private, no-store" };
const registryPath = /^\/api\/v1\/field-learning\/region-models(?:\/([a-f0-9]{32}))?$/;
const timestamp = z.string().datetime({ offset: false });

export async function regionRegistryRoutes({ path, method, context, options, body, url }: WorkspaceRequest) {
  const match = path.match(registryPath);
  if (!match || method !== "GET" && (method !== "POST" || match[1])) return;
  requirePermission(context, "organization.manage");
  if (!learningEnabled()) return Response.json({ enabled: false }, { headers });
  const org = context.organization.id;
  return scoped(options.store, org, async tx => {
    if (method === "POST") {
      const input = regionRegistryInput.parse(body);
      const value = input.action === "freeze" ? await freezeRegionModel(tx, org, context.actor.id) :
        await saveRegionDecision(tx, org, context.actor.id, input);
      return Response.json({ enabled: true, value }, { headers, status: input.action === "freeze" ? 201 : 200 });
    }
    const now = new Date().toISOString();
    if (match[1]) {
      const model = await replayRegionModel(tx, org, match[1]);
      if (!model) throw new DomainError("NOT_FOUND", "Bölge modeli bulunamadı.", 404);
      const requested = url.searchParams.get("asOf");
      const cutoff = requested ? new Date(timestamp.parse(requested)).toISOString() : now;
      if (cutoff > now)
        throw new DomainError("FUTURE_CUTOFF", "İzleme kesim zamanı gelecekte olamaz.", 422);
      return Response.json({ enabled: true, model, monitoring: await regionMonitoring(tx, org, match[1], cutoff) }, { headers });
    }
    const registry = await listRegionRegistry(tx, org);
    const report = await readRegionStudy(tx, org, now);
    const monitoring = registry.monitoringModelId ?
      await regionMonitoring(tx, org, String(registry.monitoringModelId), now) : null;
    return Response.json({ enabled: true, registry, report, monitoring }, { headers });
  });
}
