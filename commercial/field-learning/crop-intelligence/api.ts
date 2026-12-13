import { z } from "zod";
import type { WorkspaceRequest } from "../../core/api";
import { requirePermission } from "../../organizations/service";
import { scoped } from "../../terra-brain/service";
import { fieldForLearning, learningEnabled } from "../service";
import { databaseNow } from "../zone-twin/receipts";
import { fieldScope } from "../zone-twin/zones";
import { zoneDate } from "../zone-twin/contracts";
import { listCropProfiles } from "./catalog";
import { cropError, decisionInput, enrollInput, fieldCheckInput, fitInput, issueInput, locator, protocolInput,
  reportInput, saveScenarioInput, scenarioInput, withdrawInput } from "./contracts";
import { cropOverview, cropZoneView } from "./field-view";
import { createProtocol, deactivateSite, enrollmentById, enrolledSites, loadSite, protocolById,
  studiesForOrg, utcDay } from "./repository";
import { fitAttempts } from "./fit-audit";
import { freezeCalibration } from "./fit-store";
import { enrollSite } from "./repository";
import { forecastById } from "./forecast-store";
import { scoreHistory } from "./score-store";
import { collectReport, decisionsFor, latestReports, recordDecision, reportById, reviewCropStudy } from "./report-store";
import { refreshCropSite } from "./runner";
import { cropScenarioById, savedScenarios, storeCropScenario } from "./scenario-store";
import { compareCropScenarios, prepareCropScenarios } from "./outlook";
import { reportCsv } from "./exports";
import { readCropPortfolio } from "./portfolio";
import { stageCropCheck } from "./field-task";
import { calibrationEvidence, trialEvidencePage } from "./research-evidence";
import { wheatEvidence } from "./legacy-bridge";
import { linkScenarioToSourceDecision } from "../crop-decisions/store";

const library = /^\/api\/v1\/field-learning\/crop-intelligence(?:\/([a-f0-9]{32})(?:\/(fit|fit-evidence|reports|decisions)(?:\/([a-f0-9]{32})(\/(?:csv|evidence))?)?)?)?$/;
const overview = /^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/crop-intelligence$/;
const zones = /^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/crop-intelligence\/([a-f0-9]{32})(?:\/(enroll|refresh|withdraw|scenarios|save-scenario|check-task|forecasts|wheat-evidence)(?:\/([a-f0-9]{32}))?)?$/;
const headers = { "Cache-Control": "private, no-store" };
const reply = (value: unknown, status = 200) => Response.json(value, { headers, status });
const wrongMethod = () => cropError("METHOD", "Bu işlem bu istek yöntemiyle kullanılamıyor.", 405);

export async function cropIntelligenceRoutes(request: WorkspaceRequest) {
  const { path, context, method, url, body, options } = request;
  const summary = overview.exec(path);
  const zone = zones.exec(path);
  const org = context.organization.id;
  const actor = context.actor.id;
  if (summary) {
    if (method !== "GET") throw wrongMethod();
    requirePermission(context, "read");
    if (!learningEnabled()) return reply({ enabled: false });
    return scoped(options.store, org, async tx => {
      const parcel = await fieldForLearning(tx, org, summary[1]!);
      const record = JSON.parse(parcel.body);
      if (record.demo || !record.geometry) return reply({ enabled: true, overview: null });
      const scope = fieldScope(org, parcel.id, actor, parcel.body);
      const now=await databaseNow(tx);
      const overview=await cropOverview(tx,org,parcel.id,scope.fieldRevision,scope.researchCrop??null,now);
      return reply({enabled:true,overview,sharedDecision:overview.sharedDecision});
    });
  }
  if (zone) {
    const [, field, selected, action, id] = zone;
    const write = method === "POST";
    if (!["GET", "POST"].includes(method) || write && !["enroll", "refresh", "withdraw", "scenarios", "save-scenario", "check-task"].includes(action ?? "") ||
      !write && ["enroll", "refresh", "withdraw", "save-scenario", "check-task"].includes(action ?? ""))
      throw wrongMethod();
    if (id && (write || !["scenarios", "forecasts"].includes(action ?? "")) || action === "forecasts" && !id) throw wrongMethod();
    requirePermission(context, action === "enroll" || action === "withdraw" ? "organization.manage" :
      write && action !== "scenarios" ? "record.write" : "read");
    if (!learningEnabled()) return reply({ enabled: false });
    const locate = write ? locator.strip().parse(body) : locator.parse({ boundary: url.searchParams.get("boundary"),
      season: url.searchParams.get("season") });
    return scoped(options.store, org, async tx => {
      let enrollment;
      let protocol;
      if (action === "enroll") {
        const input = enrollInput.parse(body);
        protocol = await protocolById(tx, org, input.protocol, true);
      }
      if (action === "refresh" || action === "withdraw") {
        const command = action === "refresh" ? issueInput.parse(body) :
          withdrawInput.extend(locator.shape).parse(body);
        enrollment = await enrollmentById(tx, org, command.enrollment);
        if (enrollment.field !== field || enrollment.manifest.zone !== selected ||
          enrollment.manifest.boundary !== locate.boundary || enrollment.manifest.season !== locate.season)
          throw cropError("SITE_MISSING", "Araştırma parseli bulunamadı.", 404);
        protocol = await protocolById(tx, org, enrollment.protocol, true);
      }
      const key = await loadSite(tx, { org, actor, field: field!, zone: selected!, ...locate }, write && action !== "scenarios" && action !== "withdraw");
      const now = await databaseNow(tx);
      if (action === "enroll") {
        const input = enrollInput.parse(body);
        return reply({ enabled: true, enrollment: await enrollSite(tx, key, protocol!, input.arm, input.expected, now) }, 201);
      }
      if (action === "withdraw") {
        const input = withdrawInput.extend(locator.shape).parse(body);
        const current = await enrollmentById(tx, org, enrollment!.id, true);
        return reply({ enabled: true, enrollment: await deactivateSite(tx, org, current, input.expected, input.reason, actor) });
      }
      if (action === "refresh") {
        const input = issueInput.parse(body);
        const current = await enrollmentById(tx, org, enrollment!.id, true);
        if (current.digest !== input.expected) throw cropError("STALE_SITE", "Güncel parsel araştırma kaydını aç.");
        return reply({ enabled: true, ...await refreshCropSite(tx, key, protocol!, current, now) });
      }
      if (action === "scenarios" && write)
        return reply({ enabled: true, options: await compareCropScenarios(tx, key, now, scenarioInput.parse(body)) });
      if (action === "scenarios")
        return reply({ enabled: true, ...(id ? { saved: await cropScenarioById(tx, key, id) } : { items: await savedScenarios(tx, key) }) });
      if (action === "save-scenario") {
        const { expected, ...input } = saveScenarioInput.parse(body);
        const manifest = await prepareCropScenarios(tx, key, now, input);
        const saved=await storeCropScenario(tx,key,manifest,expected);
        const decision=await linkScenarioToSourceDecision(tx,key.scope,saved,now);
        return reply({enabled:true,saved,decision},201);
      }
      if (action === "check-task") {
        const input = fieldCheckInput.parse(body);
        return reply({ enabled: true, task: await stageCropCheck(tx, key, now, input.assessment, input.date) }, 201);
      }
      if (action === "wheat-evidence") return reply({ enabled: true, wheat: await wheatEvidence(tx, key,
        zoneDate.parse(url.searchParams.get("from")), zoneDate.parse(url.searchParams.get("through")), now) });
      const view = await cropZoneView(tx, key, now);
      if (id) {
        const requested = url.searchParams.get("enrollment");
        const selectedSite = requested ? await enrollmentById(tx, org, z.string().regex(/^[a-f0-9]{32}$/).parse(requested)) : view.enrollment;
        if (!selectedSite || selectedSite.field !== key.scope.field || selectedSite.manifest.zone !== key.scope.zone ||
          selectedSite.manifest.boundary !== key.boundary.id || selectedSite.manifest.season !== key.season.id)
          throw cropError("SITE_MISSING", "Bu bölgede kayıt bulunamadı.", 404);
        const forecast = await forecastById(tx, org, selectedSite.id, id);
        return reply({ enabled: true, forecast, scores: await scoreHistory(tx, org, forecast), replayed: true });
      }
      return reply({ enabled: true, day: utcDay(now), view });
    });
  }
  if (path === "/api/v1/field-learning/crop-intelligence/portfolio") {
    if (method !== "GET") throw wrongMethod();
    requirePermission(context, "read");
    if (!learningEnabled()) return reply({ enabled: false });
    const after = z.string().regex(/^[a-f0-9]{32}$/).nullable().parse(url.searchParams.get("after"));
    return scoped(options.store, org, async tx => reply({ enabled: true,
      portfolio: await readCropPortfolio(tx, org, after, await databaseNow(tx)) }));
  }
  const match = library.exec(path);
  if (!match) return;
  const [, id, action, object, csv] = match;
  const write = method === "POST";
  if (!["GET", "POST"].includes(method) || write && (object || id && !action || action === "fit-evidence") || !write && action === "fit" ||
    csv && action !== "reports" || object && action !== "reports") throw wrongMethod();
  requirePermission(context, write || id ? "organization.manage" : "read");
  if (!learningEnabled()) return reply({ enabled: false });
  return scoped(options.store, org, async tx => {
    const now = await databaseNow(tx);
    if (!id) {
      if (write) {
        const created = await createProtocol(tx, org, actor, protocolInput.parse(body), now);
        return reply({ enabled: true, protocol: created }, 201);
      }
      return reply({ enabled: true, profiles: listCropProfiles(), studies: await studiesForOrg(tx, org), today: utcDay(now) });
    }
    const offset = () => z.coerce.number().int().min(0).max(1500).parse(url.searchParams.get("offset") ?? 0);
    if (action === "fit-evidence") return reply({ enabled: true, evidence: await calibrationEvidence(tx, org, id, offset()) });
    if (action === "fit") return reply({ enabled: true, ...await freezeCalibration(tx, org, id, actor, fitInput.parse(body).expected, now) });
    if (action === "decisions") {
      return write ? reply({ enabled: true, decision: await recordDecision(tx, org, id, actor, now, decisionInput.parse(body)) }, 201) :
        reply({ enabled: true, decisions: await decisionsFor(tx, org, id) });
    }
    if (action === "reports" && write) {
      const input = reportInput.parse(body);
      return reply({ enabled: true, saved: await collectReport(tx, org, id, actor, now, input.expected, input.through) }, 201);
    }
    if (action === "reports" && object) {
      if (csv === "/evidence") return reply({ enabled: true, evidence: await trialEvidencePage(tx, org, id, object, offset()) });
      const saved = await reportById(tx, org, id, object);
      if (!csv) return reply({ enabled: true, saved });
      const study = await protocolById(tx, org, id);
      return new Response(reportCsv(study.design, saved.report.summary), {
        headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="agromax-crop-${object}.csv"` },
      });
    }
    if (action === "reports") {
      const through = zoneDate.optional().parse(url.searchParams.get("through") ?? undefined);
      return reply({ enabled: true, review: await reviewCropStudy(tx, org, id, actor, now, through) });
    }
    const [study, sites, reports, decisions, attempts] = await Promise.all([
      protocolById(tx, org, id), enrolledSites(tx, org, id), latestReports(tx, org, id), decisionsFor(tx, org, id), fitAttempts(tx,org,id),
    ]);
    const fit = study.fit ? (() => { const { pairs: _pairs, ...summary } = study.fit; return summary; })() : null;
    return reply({ enabled: true, study: { ...study, fit }, sites, reports, decisions, attempts });
  });
}
