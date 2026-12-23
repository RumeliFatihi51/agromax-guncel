import {latestEnvironment} from "../microclimate/store";
import { decisionRoutes } from "./decision-api";
import { discoveryRoutes } from "./discovery-api";
import { dynamicTwinRoutes } from "./dynamic-twin-api";
import { seasonTwinRoutes } from "./season-twin-api";
import { farmPortfolioRoutes } from "./farm-portfolio-api";
import { fieldEvidenceRoutes } from "./field-evidence/api";
import { sharedCropDecisionRoutes } from "./crop-decisions/api";
import { memoryRoutes } from "./memory-api";
import { architectRoutes } from "./architect-context";
import { readRegionStudy } from "./region-study-store";
import { regionRegistryRoutes } from "./region-registry-api";
import { currentRegionalVisit } from "./region-audit";
import { pairedSurveyRoutes } from "./paired-survey-api";
import { fieldworkRoutes } from "./fieldwork-api";
import { readReassessmentStatus } from "./reassessment-queue";
import { backtestDiagnosticsRoutes } from "./backtest-diagnostics-api";
import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { geometryHash } from "../../server/analysis-jobs.js";
import { scoped } from "../terra-brain/service";
import { assess, fieldForLearning, learnFeedback, learningEnabled } from "./service";
import { localDay } from "./engine";
import { experimentDetail, latestExperiment } from "./experiments";
import { spatialStatus } from "./spatial-service";
import type { evaluateParcel } from "./engine";
import { measurementInput, saveSpatialMeasurement } from "./spatial-measurements";
import { readAttributions } from "./attribution-store";
import { queueRegionArchive } from "./region-archive";
import { readRegionMemory } from "./region-memory-store";
import { waterPilotRoutes } from "./water-pilot-api";
import { zoneTwinRoutes } from "./zone-twin/api";
import { zoneReasonRoutes } from "./zone-reason/api";
import { cropIntelligenceRoutes } from "./crop-intelligence/api";
import { zoneEconomyRoutes } from "./zone-economics/api";
import { readWaterPilot, waterPilotEnabled } from "./water-pilot-store";
import { listAudits, recordTrialVisit, startTrial, stopTrial, trialReport } from "./trials";

const route = /^\/api\/v1\/fields\/([a-f0-9]{32})\/learning(?:\/(assess|feedback|spatial-measurements|trial-visits|runs\/([a-f0-9]{32})))?$/;
const outcome = z.object({
  runId: z.string().regex(/^[a-f0-9]{32}$/),
  day: z.string().refine(value=>localDay(value)===value),
  outcome: z.enum(["confirmed","not_observed","inconclusive"]),
  note: z.string().trim().min(8).max(1200),
}).strict();
const headers = { "Cache-Control": "private, no-store" };
const trialVisit=outcome.omit({runId:true}).extend({predictionId:z.string().regex(/^[a-f0-9]{32}$/)}).strict();
const trialSetup=z.object({experimentId:z.string().regex(/^[a-f0-9]{32}$/),reason:z.string().trim().min(8).max(500)}).strict();
export async function learningRoutes(request: WorkspaceRequest) {
  const {context,path,method,body,options,url}=request;
  if (path.startsWith("/api/v1/farm-planning")) return farmPortfolioRoutes(request);
  if (path.includes("/learning/field-evidence")) return fieldEvidenceRoutes(request);
  if (path.includes("/learning/decision-chain")) return sharedCropDecisionRoutes(request);
  if (path.includes("/learning/architect")) return architectRoutes(request);
  if (path.includes("/learning/dynamic-twin")) return dynamicTwinRoutes(request);
  if (path.includes("/learning/season-twin")) return seasonTwinRoutes(request);
  if (path.includes("/learning/decision-memory")) return memoryRoutes(request);
  if (path.includes("/learning/discovery")) return discoveryRoutes(request);
  if (path.startsWith("/api/v1/collaboration/")) return decisionRoutes(request);
  if (path.includes("/crop-intelligence")) return cropIntelligenceRoutes(request);
  if (path.includes("/learning/zone-twins") && path.includes("/economics")) return zoneEconomyRoutes(request);
  if (path.includes("/learning/zone-twins") && path.includes("/reasoning")) return zoneReasonRoutes(request);
  if (path.includes("/learning/zone-twins")) return zoneTwinRoutes(request);
  if (path.includes("/learning/pilot")) return waterPilotRoutes(request);
  if (path.includes("/learning/region-surveys")) return pairedSurveyRoutes(request);
  if (path.startsWith("/api/v1/field-learning/water-validation/")) return backtestDiagnosticsRoutes(request);
  if (path.startsWith("/api/v1/field-learning/fieldwork")) return fieldworkRoutes(request);
  if (path.startsWith("/api/v1/field-learning/region-models")) return regionRegistryRoutes(request);
  const experiments=path.match(/^\/api\/v1\/field-learning\/experiments(?:\/([a-f0-9]{32}))?$/);
  const org=context.organization.id;
  if (path==="/api/v1/field-learning/region-study" && method==="GET") {
    requirePermission(context,"organization.manage");
    if (!learningEnabled()) return Response.json({enabled:false},{headers});
    return scoped(options.store,org,async tx=>Response.json({enabled:true,report:await readRegionStudy(tx,org,new Date().toISOString())},{headers}));
  }
  const trial=path.match(/^\/api\/v1\/field-learning\/trials(?:\/([a-f0-9]{32})(\/stop)?)?$/);
  if (trial && (method==="GET" && !trial[2] || method==="POST" && (!trial[1] || !!trial[2]))) {
    requirePermission(context,"organization.manage");
    if (!learningEnabled()) return Response.json({enabled:false},{headers});
    return scoped(options.store,org,async tx=>{
      if (method==="POST") {
        const input=trial[2] ? null : trialSetup.parse(body);
        const value=input ? await startTrial(tx,org,context.actor.id,input.experimentId,input.reason) : await stopTrial(tx,org,trial[1]!);
        return Response.json({enabled:true,trial:value},{headers,status:input?201:200});
      }
      const rawCutoff=url.searchParams.get("asOf");
      const cutoff=rawCutoff===null ? undefined : z.string().refine(value=>localDay(value)===value).parse(rawCutoff);
      const value=await trialReport(tx,org,trial[1],cutoff);
      if (trial[1] && !value) throw new DomainError("NOT_FOUND","İzleme bulunamadı.",404);
      return Response.json({enabled:true,trial:value},{headers});
    });
  }
  const archive=path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/region-archive$/);
  if (archive && method==="POST") {
    requirePermission(context,"record.write");
    if (!learningEnabled()) return Response.json({enabled:false},{headers});
    const input=z.object({geometry:z.string().regex(/^[a-f0-9]{64}$/),
      limit:z.number().int().min(1).max(6).default(4)}).strict().parse(body);
    return scoped(options.store,org,async tx=>{
      const field=await fieldForLearning(tx,org,archive[1]!,true);
      const result=await queueRegionArchive(tx,org,field,input.geometry,input.limit,new Date());
      return Response.json({enabled:true,...result},{headers,status:result.queued.length?202:200});
    });
  }
  const regionMemory=path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/region-memory\/([a-f0-9]{32})$/);
  if (regionMemory && method==="GET") {
    requirePermission(context,"read");
    if (!learningEnabled()) return Response.json({enabled:false},{headers});
    return scoped(options.store,org,async tx=>{
      const field=await fieldForLearning(tx,org,regionMemory[1]!);
      const geometry=geometryHash(JSON.parse(field.body).geometry);
      const report=await readRegionMemory(tx,org,field.id,geometry,regionMemory[2]!,new Date(),true);
      if (!report) throw new DomainError("NOT_FOUND","Bu parsel sınırı için bölge geçmişi bulunamadı.",404);
      return Response.json({enabled:true,report},{headers});
    });
  }
  const attribution=path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/attributions\/([a-f0-9]{32})\/([1-9]\d{0,7})$/);
  if (attribution && method==="GET") {
    requirePermission(context,"read");
    if (!learningEnabled()) return Response.json({enabled:false},{headers});
    return scoped(options.store,org,async tx=>{
      const [,fieldId,job,version]=attribution;
      const field=await fieldForLearning(tx,org,fieldId!);
      const result=await readAttributions(tx,org,fieldId!,job!,Number(version));
      if (!result) throw new DomainError("NOT_FOUND","Kanıt sürümü bulunamadı.",404);
      return Response.json({enabled:true,geometry:geometryHash(JSON.parse(field.body).geometry),report:result},{headers});
    });
  }
  if (experiments && method==="GET") {
    requirePermission(context,"organization.manage");
    if (!learningEnabled()) return Response.json({enabled:false},{headers});
    return scoped(options.store,org,async tx=>{
      const id=experiments[1];
      const result=id ? await experimentDetail(tx,org,id) : await latestExperiment(tx,org);
      if (id && !result) throw new DomainError("NOT_FOUND","Model deneyi bulunamadı.",404);
      return Response.json({enabled:true,experiment:result},{headers});
    });
  }
  const match=path.match(route);
  if (!match) return;
  const [,id,command,runId]=match;
  const write=command==="assess" || command==="feedback" || command==="spatial-measurements" || command==="trial-visits";
  if (method !== (write ? "POST" : "GET")) return;
  requirePermission(context,write ? "record.write" : "read");
  if (!learningEnabled()) return Response.json({ enabled:false }, { headers });
  return scoped(options.store,org,async tx=>{
    const field=await fieldForLearning(tx,org,id!,write);
    const geometry=geometryHash(JSON.parse(field.body).geometry);
    if (command==="trial-visits") {
      const saved=await recordTrialVisit(tx,{org,field:id!,geometry,actor:context.actor.id},trialVisit.parse(body));
      return Response.json(saved,{headers,status:201});
    }
    if (command==="spatial-measurements") {
      const saved=await saveSpatialMeasurement(tx,{org,field:id!,geometry,actor:context.actor.id},measurementInput.parse(body));
      return Response.json(saved,{headers,status:201});
    }
    if (write) {
      const run=command==="assess" ? await assess(tx,org,field) :
        await learnFeedback(tx,org,field,context.actor.id,outcome.parse(body));
      return Response.json({enabled:true,run},{headers});
    }
    if (runId) {
      const [run]=(await tx.query(`select id,geometry,method,created_at as "createdAt",manifest,result from field_learning.runs
        where org_id=$1 and field_id=$2 and id=$3`,[org,id,runId])).rows;
      if (!run) throw new DomainError("NOT_FOUND","Değerlendirme bulunamadı.",404);
      return Response.json({enabled:true,currentGeometry:geometry,run},{headers});
    }
    const [work]=(await tx.query(`select q.last_checked as "lastChecked",q.last_error is not null as interrupted,r.id,r.geometry,r.created_at as "createdAt",
      r.manifest->>'day' as day,r.result from field_learning.work q left join field_learning.runs r
      on q.org_id=r.org_id and q.field_id=r.field_id and q.latest_run=r.id
      where q.org_id=$1 and q.field_id=$2`,[org,id])).rows;
    const history=(await tx.query(`select id,geometry,method,created_at as "createdAt",result->>'rating' as rating
      from field_learning.runs where org_id=$1 and field_id=$2 and manifest->>'archival' is distinct from 'true'
      order by created_at desc,id desc limit 12`,[org,id])).rows;
    const result=work?.geometry===geometry ? work.result as ReturnType<typeof evaluateParcel>|null : null;
    const spatial=result && result.indices.NDVI.status!=="stale"
      ? await spatialStatus(tx,org,id!,geometry,result.indices.NDVI.latest)
      : null;
    const audits=await listAudits(tx,org,id!,geometry,context.actor.id);
    const alreadyReported = work?.id && work.geometry===geometry && (await tx.query(`select 1
      from field_learning.feedback f
      join field_learning.runs report on report.org_id=f.org_id and report.field_id=f.field_id and report.id=f.run_id
      join field_learning.runs active on active.org_id=f.org_id and active.field_id=f.field_id and active.id=$5
      where f.org_id=$1 and f.field_id=$2 and f.actor_id=$3 and report.geometry=$4
        and report.result #>> '{indices,NDVI,latest,day}' = active.result #>> '{indices,NDVI,latest,day}' limit 1`,
    [org,id,context.actor.id,geometry,work.id])).rows.length>0;
    const pilot=waterPilotEnabled(org) ? (await readWaterPilot(tx,{org,field:id!,geometry})).report : undefined;
    return Response.json({enabled:true,pilot,environment:await latestEnvironment(tx,org,id!,geometry),run:work?.geometry===geometry ? work : null,lastChecked:work?.lastChecked ?? null,interrupted: work?.interrupted === true,history,
      alreadyReported: Boolean(alreadyReported),canReviewModels:["owner","manager"].includes(context.role),
      currentGeometry:geometry,spatial,audits,regionalVisit:await currentRegionalVisit(tx,org,id!,geometry),
      reassessment:await readReassessmentStatus(tx,{org,field:id!,geometry})},{headers});
  });
}
