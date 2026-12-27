import {wakeWatch} from "../operations/watch";
import {lifecycleRoutes,invokeLifecycle} from "../lifecycle/api";
import {environmentRoutes} from "../microclimate/api";
import {agronomyRoutes} from "../agronomy/api";
import {warRoutes} from "../agronomy/war-api";
import {guideRoutes} from "../operations/guide-api";
import {macroRoutes} from "../operations/macro-api";
import { earthRoutes } from "../field-learning/earth-api";
import { farmOperationsRoutes } from "../operations/farm-api";
import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { createStore, type Store } from "../db/store";
import { DomainError, errorResponse } from "../core/errors";
import {
  preferencesInput,
  identifier,
} from "../../shared/contracts/commercial";
import { preferences, reports } from "../db/schema";
import { projectWorkspace, publishConfirmedTask } from "./snapshot";
import { accountRequest } from "./account";
import { learningRoutes } from "../field-learning/api";
import { recordRoutes } from "../records/api";
import { reportRoutes } from "../reports/api";
import { assistantRoutes } from "../assistant/api";
import { configuredAssistantModel } from "../assistant/model";
import { historicalWeather } from "../weather/service";
import { searchObservations } from "../analyses/observations";
import { privateObjects, type PrivateObjects } from "../files/private-store";
import { processReport } from "../reports/worker";
import type { Actor } from "../organizations/service";
import { intelligenceRoutes } from "../intelligence/api";
import type { RuntimeOptions } from "../core/api";
import { extendedEvidenceBundle } from "../intelligence/mrv";
import { publishProjectedClaims } from "../intelligence/claims";
import { simulationRoutes } from "../simulation/api";
import { prepareTerraPilot, dispatchTerraPilot } from "../terra-brain/production";
import { terraEnabled, terraRoutes } from "../terra-brain/api";
import { terrainRoutes } from "../terrain/api";
import { flightArchiveRoutes } from "../flight-archive/api";
import { visionRoutes } from "../vision/api";
import { localVisionOrigin, visionFieldRoute } from "../../shared/vision-route.js";
import { flightArchiveUpload } from "../../shared/flight-archive-route.js";
import { plantRoutes } from "../plants/api";
import { isGuestEmail } from "../../shared/guest.js";
import { terrainUpload } from "../../shared/terrain-upload.js";
import { ingestSensor, sensorRoutes } from "../field-data/sensors";
import { startEmbeddedDataWorker } from "../field-data/worker";
import { boundedRequest } from "../core/request";
import { terrainChunkBytes } from "../terrain/storage";
import { observationJobRoutes } from "../field-data/observation-jobs";
import { fieldEvidenceRoutes } from "../field-data/evidence";
import { fieldGuidanceFollowUps } from "../field-data/follow-ups";
import { applicationRoutes } from "../operations/application-api";
import { roiMrvRoutes } from "../operations/roi-mrv/api";
import { scoutRoutes } from "../records/scout";
import { seasonFinanceRoutes } from "../operations/season-finance-api";
import { physicsRoutes } from "../terrain/physics-api";
import { fleetRoutes } from "../operations/fleet-api";
import { tradeMarketRoutes } from "../operations/trade-market-api";
import { tradeDealRoutes } from "../operations/trade-deals-api";
import { tradeRoutes } from "../operations/trade-api";
import { publicTrade } from "../operations/trade-passport";
import { clearingRoutes } from "../operations/clearing-api";
import { liveScoutRoutes } from "../operations/live-scout-api";
import { regionalIntelligenceRoutes } from "../field-learning/regional-intelligence-api";
import { cooperativeRoutes } from "../operations/coop-api";
import { externalCoop } from "../operations/coop-integrations";

export async function createProductionWorkspace(config: {
  store?: Store;
  secret: string;
  objects?: PrivateObjects;
  background?: RuntimeOptions["background"];
}) {
  if (config.secret.length < 32)
    throw new Error("Workspace signing secret is required.");
  if (
    !config.store &&
    (!process.env.AGROMAX_DATABASE_URL ||
      process.env.AGROMAX_DATABASE_URL !== process.env.DATABASE_URL)
  )
    throw new Error(
      "Workspace database must explicitly match the existing account database.",
    );
  const store =
    config.store ||
    (await createStore({ url: process.env.AGROMAX_DATABASE_URL }));
  if (!config.store) startEmbeddedDataWorker(store, false);
  let objects = config.objects;
  const options = {
    store,
    get objects() {
      return (objects ||= privateObjects());
    },
    baseURL: "",
    secret: config.secret,
    background: config.background,
    enforceQuota: false,
    assistantModel: configuredAssistantModel(),
    reportDailyLimit: 10,
    dispatchReport: async (id: string) => {
      objects ||= privateObjects();
      try {
        await processReport(
          store,
          objects,
          id,
          randomBytes(16).toString("hex"),
        );
      } catch {
        await store.db
          .update(reports)
          .set({
            state: "failed",
            error: "Rapor oluşturulamadı. Kaynak kayıtlar korunuyor.",
          })
          .where(
            and(
              eq(reports.id, id),
              sql`${reports.state} in ('queued','running')`,
            ),
          );
        throw new DomainError(
          "REPORT_FAILED",
          "Rapor dosyası hazırlanamadı. Tekrar deneyin.",
          502,
        );
      }
    },
  };
  return {
    async receiveTradePassport(request: Request) {
      try { return (await publicTrade(request, store)) ?? new Response(null,{status:404}); }
      catch (error) { return errorResponse(error); }
    },
    async receiveCooperative(request: Request) {
      try { return (await externalCoop(request, store, config.secret)) ?? new Response(null,{status:404}); }
      catch (error) { return errorResponse(error); }
    },
    async receiveSensor(request: Request) {
      try { const response=await ingestSensor(store.db,request); if(response.ok)wakeWatch(store); return response; }
      catch (error) { return errorResponse(error); }
    },
    async handle(
      request: Request,
      sourceActor: { id: string; name: string; email: string },
      sourceBundle?: (accountId: string, fieldId: string) => Promise<Record<string, unknown>>,
      sourceForecast?: (accountId: string, fieldId: string) => ReturnType<NonNullable<RuntimeOptions["parcelForecast"]>>,
    ): Promise<Response> {
      try {
        const actor: Actor = {
          ...sourceActor,
          emailVerified: false,
          guest: isGuestEmail(sourceActor.email),
          authentication: "legacy-session",
        };
        const ctx = await projectWorkspace(store, actor),
          url = new URL(request.url),
          path = url.pathname,
          method = request.method;
        const selected = request.headers.get("x-organization-id");
        if (selected && selected !== ctx.organization.id)
          throw new DomainError("NOT_FOUND", "İşletme bulunamadı.", 404);
        const visionPackage = method === "POST" && visionFieldRoute.test(path) && localVisionOrigin(url) &&
          request.headers.get("content-type")?.startsWith("multipart/form-data;");
        if (method === "PUT" && terrainUpload.test(path)) request = await boundedRequest(request, terrainChunkBytes);
        const body = visionPackage || ["GET", "HEAD"].includes(method) || method === "PUT" && terrainUpload.test(path)
          || method === "POST" && flightArchiveUpload.test(path) && process.env.AGROMAX_DESKTOP_LOCAL === "1" && !process.env.VERCEL
          ? {}
          : z.record(z.string(), z.unknown()).parse(await request.json());
        // Existing session authentication remains the sole authority for this adapter.
        const account = await accountRequest(
          store,
          actor,
          config.secret,
          request,
          body,
        );
        if (account) return account;
        if (path === "/api/v1/bootstrap" && method === "GET") {
          const [prefs] = await store.db
            .select()
            .from(preferences)
            .where(eq(preferences.userId, actor.id));
          return Response.json({
            user: actor,
            organizations: [{ ...ctx.organization, role: ctx.role }],
            preferences: {
              ...prefs,
              activeOrganizationId: ctx.organization.id,
            },
            emailConfigured: false,
            onboardingRequired: false,
            capabilities: {
              customAnalysis: false,
              claims: true,
              waterBalance: true,
              workspaceMode: "existing-account",
              reportDailyLimit: 10,
            },
          });
        }
        if (path === "/api/v1/preferences" && method === "PATCH") {
          const data = preferencesInput.parse(body);
          const [row] = await store.db
            .update(preferences)
            .set(data)
            .where(eq(preferences.userId, actor.id))
            .returning();
          return Response.json(row);
        }
        if (path === "/api/v1/organizations/select" && method === "POST") {
          if (identifier.parse(body.organizationId) !== ctx.organization.id)
            throw new DomainError("NOT_FOUND", "İşletme bulunamadı.", 404);
          return Response.json({
            organization: ctx.organization,
            role: ctx.role,
          });
        }
        if (path === "/api/v1/organizations/members" && method === "GET")
          return Response.json({
            members: [{ id: actor.id, name: actor.name, role: ctx.role }],
          });
        if (
          path.startsWith("/api/v1/organizations") ||
          path === "/api/v1/invitations/accept"
        )
          throw new DomainError(
            "TEAM_VERIFICATION_REQUIRED",
            "Çok kullanıcılı işletme işlemleri için e-posta doğrulaması henüz etkin değil.",
            503,
          );
        if (path === "/api/v1/billing" && method === "GET")
          return Response.json({
            subscription: null,
            salesEnabled: false,
            checkoutAvailable: false,
            reason:
              "Çalışma alanı mevcut hesabına açık. Ödeme ve ücretli abonelik henüz etkin değil.",
          });
        if (path === "/api/v1/weather/history" && method === "POST") {
          const { fieldId, ...dates } = body;
          return Response.json(
            await historicalWeather(
              store.db,
              ctx,
              identifier.parse(fieldId),
              dates,
            ),
          );
        }
        if (path === "/api/v1/observations/search" && method === "POST")
          return Response.json(await searchObservations(store.db, ctx, body));
        const evidence = path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/evidence-bundle$/);
        if (evidence && method === "GET" && sourceBundle)
          return Response.json(await extendedEvidenceBundle(store.db, ctx, evidence[1]!, async (_, fieldId) => {
            const bundle = await sourceBundle(actor.id, fieldId);
            await publishProjectedClaims(store.db, ctx.organization.id, fieldId);
            return bundle;
          }), { headers: { "Cache-Control": "private, no-store" } });
        const input = {
          db: store.db,
          context: ctx,
          body,
          options: { ...options, parcelForecast: sourceForecast && ((fieldId: string) => sourceForecast(actor.id, fieldId)) },
          request,
          url,
          path,
          method,
        };
        if (path.startsWith("/api/v1/terra-brain/") && terraEnabled(ctx.organization.id, ctx.actor.guest)) await prepareTerraPilot(store);
        return await invokeLifecycle(input,async()=>{
        for (const handler of [lifecycleRoutes,earthRoutes, farmOperationsRoutes, applicationRoutes, roiMrvRoutes, scoutRoutes, seasonFinanceRoutes, environmentRoutes, agronomyRoutes, warRoutes, physicsRoutes, fleetRoutes, clearingRoutes, tradeRoutes, tradeMarketRoutes, tradeDealRoutes, liveScoutRoutes, guideRoutes, macroRoutes, regionalIntelligenceRoutes, cooperativeRoutes, flightArchiveRoutes, visionRoutes, learningRoutes, recordRoutes, reportRoutes, assistantRoutes, intelligenceRoutes, simulationRoutes, terraRoutes, terrainRoutes, sensorRoutes, observationJobRoutes, fieldEvidenceRoutes, fieldGuidanceFollowUps, plantRoutes]) {
          const response = await handler(input);
          if (response) {
            if (process.env.AGROMAX_TERRA_BRAIN_SERVERLESS === "true" && terraEnabled(ctx.organization.id, ctx.actor.guest) && path.startsWith("/api/v1/terra-brain/") && response.ok) {
              const result = await response.clone().json();
              if (result.job && ["queued", "running"].includes(result.job.state)) {
                const work = dispatchTerraPilot(store, ctx.organization.id, result.job.id);
                if (config.background) config.background(work); else await work;
              }
            }
            if (path.endsWith("/confirm") && response.ok) {
              const decision = await response.clone().json();
              if (
                decision.kind === "task" &&
                decision.resultId &&
                decision.state === "confirmed"
              )
                await publishConfirmedTask(store.db, ctx, decision.resultId);
            }
            if(input.method!=="GET"&&response.ok)wakeWatch(input.options.store);
            return response;
          }
        }
        throw new DomainError("NOT_FOUND", "Bulunamadı.", 404);
        });
      } catch (error) {
        return errorResponse(error);
      }
    },
  };
}


