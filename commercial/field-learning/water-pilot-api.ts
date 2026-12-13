import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { geometryHash } from "../../server/analysis-jobs.js";
import { fingerprint, seasonInput } from "../terra-brain/kernel";
import { enqueue, publicJob, scoped } from "../terra-brain/service";
import { evaluateParcel,localDay } from "./engine";
import { comparePilotScenarios,scenarioRequest } from "./pilot-scenarios";
import type { PilotForecast } from "./water-pilot";
import { ledgerQuery,prepareLedgerWindow } from "./season-ledger";
import { readSeasonLedger } from "./season-ledger-store";
import { probeIntakeRoutes } from "./probe-intake-api";
import { sourceCorrectionRoutes } from "./dataset-correction-api";
import { forecastInvestigationRoutes } from "./forecast-investigation-api";
import { studyPacketRoutes } from "./study-packet-api";
import { readDecisionChange } from "./decision-change-store";
import { readPilotReadiness } from "./pilot-readiness-store";
import { readIrrigationFollowUps,recomputeIrrigationFollowUp } from "./irrigation-follow-up-store";
import { listIrrigationSearches, readIrrigationSearch, runIrrigationSearch, searchRequest, studyId } from "./irrigation-search-store";
import { inspectStudyIntake,intakeInput } from "./study-intake";
import { backtestMethod } from "./water-backtest";
import { listShadowRegistry,saveShadowDecision,shadowDecision } from "./shadow-registry";
import { assess, fieldForLearning, learningEnabled,loadManifest } from "./service";
import { collectBacktest, readPilotReport, readWaterPilot,reconstructWaterStudy, waterPilotEnabled } from "./water-pilot-store";

const headers={"Cache-Control":"private, no-store"};
const cutoffQuery=z.string().refine(value=>value===localDay(value));
const limitsInput=z.object({minimumGainMm:z.number().positive().max(300),
  maximumAbsBiasMm:z.number().positive().max(300),maximumIntervalWidthMm:z.number().positive().max(600),
  minimumCoverage:z.number().min(.5).max(1)}).strict();
const backtestInput=z.object({season:seasonInput,reason:z.string().trim().min(12).max(500),
  cutoff:cutoffQuery,limits:limitsInput}).strict();

export async function waterPilotRoutes(request: WorkspaceRequest) {
  const {context,path,method,body,options,url}=request;
  if (path.includes("/learning/pilot/probe-intake")) return probeIntakeRoutes(request);
  if (path.includes("/learning/pilot/source-corrections")) return sourceCorrectionRoutes(request);
  if (path.includes("/learning/pilot/investigations")) return forecastInvestigationRoutes(request);
  if (path.includes("/learning/pilot/study-packets")) return studyPacketRoutes(request);
  const readiness=path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/pilot\/readiness$/);
  if(readiness) {
    if(method!=="GET")throw new DomainError("METHOD_NOT_ALLOWED","Veri hazırlığı yalnızca okunabilir.",405);
    requirePermission(context,"read");
    const org=context.organization.id;
    if(!learningEnabled()||!waterPilotEnabled(org))return Response.json({enabled:false},{headers});
    const season=z.string().regex(/^\d{4}$/).transform(Number).pipe(seasonInput).parse(url.searchParams.get("season"));
    return scoped(options.store,org,async tx=>{
      const field=await fieldForLearning(tx,org,readiness[1]!);
      const parcel=JSON.parse(field.body);
      if(parcel.demo||!parcel.geometry)throw new DomainError("READINESS_FIELD","Ölçüm hazırlığı için bir gerçek parsel seç.",422);
      const reportId=studyId.optional().parse(url.searchParams.get("report")??undefined);
      const result=await readPilotReadiness(tx,{org,field:field.id,geometry:geometryHash(parcel.geometry),season},new Date().toISOString(),reportId);
      return Response.json({enabled:true,result},{headers});
    });
  }
  const change=path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/pilot\/decision-changes$/);
  if(change) {
    if(method!=="GET")throw new DomainError("METHOD_NOT_ALLOWED","Karar karşılaştırması yalnızca okunabilir.",405);
    requirePermission(context,"read");
    const org=context.organization.id;
    if(!learningEnabled()||!waterPilotEnabled(org))return Response.json({enabled:false},{headers});
    const id=studyId.parse(url.searchParams.get("report"));
    const previous=studyId.optional().parse(url.searchParams.get("previous")??undefined);
    return scoped(options.store,org,async tx=>{
      const field=await fieldForLearning(tx,org,change[1]!);
      return Response.json({enabled:true,comparison:await readDecisionChange(tx,{org,field:field.id},id,previous)},{headers});
    });
  }
  const ledger=path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/pilot\/season-ledger$/);
  if (ledger) {
    if (method!=="GET") throw new DomainError("METHOD_NOT_ALLOWED","Sezon defteri yalnızca okunabilir.",405);
    requirePermission(context,"read");
    const org=context.organization.id;
    if (!learningEnabled() || !waterPilotEnabled(org)) return Response.json({enabled:false},{headers});
    const season=z.string().regex(/^\d{4}$/).parse(url.searchParams.get("season"));
    const request=ledgerQuery.parse({season:Number(season),from:url.searchParams.get("from"),through:url.searchParams.get("through"),
      asOf:url.searchParams.get("asOf")??undefined,geometry:url.searchParams.get("geometry")??undefined});
    return scoped(options.store,org,async tx=>{
      const field=await fieldForLearning(tx,org,ledger[1]!);
      const parcel=JSON.parse(field.body);
      if (parcel.demo) throw new DomainError("DEMO_READ_ONLY","Sezon kaydı için kendi parselini seç.",422);
      const window=prepareLedgerWindow(field.id,geometryHash(parcel.geometry),request,new Date().toISOString());
      return Response.json({enabled:true,ledger:await readSeasonLedger(tx,{org,field:field.id},window)},{headers});
    });
  }
  const search=path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/pilot\/irrigation-searches(?:\/([a-f0-9]{32})(\/follow-ups)?)?$/);
  if (search) {
    const [,fieldId,id,followUps]=search;
    const write=method==="POST" && (!id || Boolean(followUps));
    if (!write && method!=="GET") throw new DomainError("METHOD_NOT_ALLOWED","Arama bu yöntemle çağrılamaz.",405);
    requirePermission(context,write ? "record.write" : "read");
    const org=context.organization.id;
    if (!learningEnabled() || !waterPilotEnabled(org)) return Response.json({enabled:false},{headers});
    return scoped(options.store,org,async tx=>{
      const field=await fieldForLearning(tx,org,fieldId!,write);
      const scope={org,field:field.id,geometry:geometryHash(JSON.parse(field.body).geometry)};
      if (followUps) {
        if (write) await recomputeIrrigationFollowUp(tx,scope,id!,new Date().toISOString());
        return Response.json({enabled:true,...await readIrrigationFollowUps(tx,scope,id!)},{headers});
      }
      if (write) {
        const input=searchRequest.parse(body);
        const data=await runIrrigationSearch(tx,scope,context.actor.id,input);
        return Response.json({enabled:true,...data},{headers,status:input.action==="save"?201:200});
      }
      if (id) {
        const replay=z.enum(["true","false"]).parse(url.searchParams.get("replay")??"false")==="true";
        const record=await readIrrigationSearch(tx,scope,id,replay);
        return Response.json({enabled:true,record},{headers});
      }
      const list=await listIrrigationSearches(tx,scope,studyId.parse(url.searchParams.get("report")));
      return Response.json({enabled:true,list},{headers});
    });
  }
  const route=path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/pilot(?:\/(reports\/([a-f0-9]{32})|backtests|models|intake|replay|scenarios|refresh))?$/);
  if (!route) return;
  const [,fieldId,command,reportId]=route;
  const org=context.organization.id;
  const enabled=learningEnabled() && waterPilotEnabled(org);
  requirePermission(context,(command==="backtests" || command==="models") ? "organization.manage" : method==="POST" ? "record.write":"read");
  if (!enabled) return Response.json({enabled:false},{headers});
  if (command==="backtests" || command==="models" ? !["POST","GET"].includes(method) : method!==(command==="refresh" || command==="intake" || command==="scenarios" ? "POST" : "GET"))
    throw new DomainError("METHOD_NOT_ALLOWED","Pilot isteği bu yöntemle çağrılamaz.",405);
  return scoped(options.store,org,async tx=>{
    const field=await fieldForLearning(tx,org,fieldId!,command==="refresh" || command==="intake");
    const geometry=geometryHash(JSON.parse(field.body).geometry);
    const scope={org,field:fieldId!,geometry};
    if (command==="scenarios") {
      const input=scenarioRequest.parse(body);
      const [row]=(await tx.query(`select result->'forecast' as forecast,synthetic from field_learning.pilot_reports
        where org_id=$1 and field_id=$2 and geometry=$3 and id=$4`,[org,field.id,geometry,input.reportId])).rows;
      if (!row || !row.forecast) throw new DomainError("FORECAST_NOT_FOUND","Bu parsel sınırı için kayıtlı tahmin bulunamadı.",404);
      const result=comparePilotScenarios(row.forecast as PilotForecast,input);
      return Response.json({enabled:true,scenario:{...result,synthetic:!!row.synthetic}},{headers});
    }
    if (command==="replay") {
      const asOf=cutoffQuery.parse(url.searchParams.get("asOf"));
      if (asOf>=new Date().toISOString().slice(0,10))
        throw new DomainError("INVALID_CUTOFF","Geçmiş çalışma için tamamlanmış bir gün seç.",422);
      const cutoff=asOf+"T23:59:59.999Z";
      const parcel=JSON.parse(field.body);
      if (parcel.demo) throw new DomainError("DEMO_READ_ONLY","Tarihli saha hesabı için kendi parselini seç.",422);
      const [confirmed]=(await tx.query(`select
        exists(select 1 from field_learning.pilot_reports where org_id=$1 and field_id=$2 and geometry=$3 and issued_at<=$4::timestamptz)
        or exists(select 1 from terra_brain.datasets where org_id=$1 and field_id=$2 and geometry_version=$3 and created_at<=$4::timestamptz)
        or exists(select 1 from farm_analysis_jobs where user_id=$1 and field_id=$2 and geometry_hash=$3 and state='completed'
          and coalesce(finished_at,created_at)::timestamptz<=$4::timestamptz) as confirmed`,
        [org,field.id,geometry,cutoff])).rows;
      if (!confirmed?.confirmed) throw new DomainError("HISTORICAL_GEOMETRY_UNKNOWN","Bu sınırın seçilen tarihteki kaydı bulunamadı.",422);
      const manifest=await loadManifest(tx,org,field,asOf,cutoff);
      const replay=await reconstructWaterStudy(tx,scope,manifest,evaluateParcel(manifest),parcel.location,cutoff);
      return Response.json({enabled:true,replay},{headers});
    }
    if (command==="intake") {
      const input=intakeInput.parse(body);
      if (input.geometryVersion!==geometry) throw new DomainError("GEOMETRY_CHANGED","Parsel sınırı değişti. Dosyaları yeniden kontrol et.",409);
      if (JSON.parse(field.body).demo) throw new DomainError("DEMO_READ_ONLY","Saha kayıtlarını kendi parseline yükle.",422);
      const {review,manifest}=inspectStudyIntake(input);
      if (input.mode==="check") return Response.json({enabled:true,review},{headers});
      if (!review.ready || input.checkedDigest!==review.digest)
        throw new DomainError("PILOT_INTAKE_CHANGED","Kaydetmeden önce bu dosya sürümlerini kontrol et.",409);
      const digest=fingerprint([fieldId,geometry,input.season,manifest.digest]);
      const job=await enqueue(tx,{org,field:fieldId!,actor:context.actor.id,legacy:false},input.season,geometry,
        "learning-intake:"+digest,digest,{kind:"pilot_intake",manifest});
      return Response.json({enabled:true,review,job:publicJob(job)},{headers,status:202});
    }
    if (command==="models") {
      if (method==="POST") await saveShadowDecision(tx,org,context.actor.id,shadowDecision.parse(body));
      return Response.json({enabled:true,...await listShadowRegistry(tx,org)},{headers});
    }
    if (reportId) {
      const report=await readPilotReport(tx,scope,reportId);
      if (!report) throw new DomainError("NOT_FOUND","Pilot raporu bulunamadı.",404);
      return Response.json({enabled:true,report},{headers});
    }
    if (command==="backtests" && method==="GET") {
      const [protocol]=(await tx.query(`select limits,reason,created_at as "createdAt" from field_learning.pilot_protocols where org_id=$1 and method=$2`,
        [org,backtestMethod])).rows;
      const [job]=(await tx.query(`select id,state,output as result,error,ended_at as "endedAt" from terra_brain.jobs
        where org_id=$1 and kind='pilot_backtest' order by created_at desc,id desc limit 1`,[org])).rows;
      return Response.json({enabled:true,protocol:protocol??null,job:job??null},{headers});
    }
    if (command==="backtests") {
      const input=backtestInput.parse(body);
      const now=new Date().toISOString();
      if (input.cutoff>=now.slice(0,10)) throw new DomainError("INVALID_CUTOFF","Tamamlanmış bir gün seçin.",422);
      if (JSON.parse(field.body).demo) throw new DomainError("DEMO_READ_ONLY","Model sınaması için gerçek parsel seçin.",422);
      await tx.query(`insert into field_learning.pilot_protocols(org_id,method,actor_id,limits,reason)
        values($1,$2,$3,$4::jsonb,$5) on conflict(org_id,method) do nothing`,
        [org,backtestMethod,context.actor.id,JSON.stringify(input.limits),input.reason]);
      const [protocol]=(await tx.query(`select limits,reason from field_learning.pilot_protocols where org_id=$1 and method=$2`,
        [org,backtestMethod])).rows;
      if (!protocol || fingerprint(protocol.limits)!==fingerprint(input.limits) || protocol.reason!==input.reason)
        throw new DomainError("PILOT_PROTOCOL_LOCKED","Kabul ölçütleri bu yöntem sürümü için daha önce kaydedildi.",409);
      const manifest=await collectBacktest(tx,org,input.limits,input.reason,input.cutoff+"T23:59:59.999Z");
      const digest=fingerprint([fieldId,geometry,input.season,manifest]);
      const job=await enqueue(tx,{org,field:fieldId!,actor:context.actor.id,legacy:false},input.season,geometry,
        "learning-water:"+digest,digest,{kind:"pilot_backtest",manifest});
      return Response.json({enabled:true,job:publicJob(job)},{headers,status:202});
    }
    if (command==="refresh") await assess(tx,org,field);
    const seasonValue=url.searchParams.get("season");
    const asOf=cutoffQuery.optional().parse(url.searchParams.get("asOf")??undefined);
    const season=seasonValue===null ? undefined : z.string().regex(/^\d{4}$/).transform(Number).pipe(seasonInput).parse(seasonValue);
    if (asOf && asOf>new Date().toISOString().slice(0,10))
      throw new DomainError("INVALID_CUTOFF","Gelecekteki bir gün için tarihli durum açılamaz.",422);
    return Response.json({enabled:true,...await readWaterPilot(tx,scope,{asOf,season})},{headers});
  });
}
