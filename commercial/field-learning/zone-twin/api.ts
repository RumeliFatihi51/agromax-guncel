import { z } from "zod";
import type { WorkspaceRequest } from "../../core/api";
import { DomainError } from "../../core/errors";
import type { SqlClient } from "../../db/store";
import { requirePermission } from "../../organizations/service";
import { scoped } from "../../terra-brain/service";
import { addDays } from "../water-pilot";
import { fieldForLearning, learningEnabled } from "../service";
import { assessmentList, readAssessment, replayAssessment, saveAssessment } from "./assessments";
import {
  archiveZoneInput,createZoneInput,importZoneInput,openZoneSeason,preflightBoundaryInput,refreshZoneInput,
  reviseZoneInput,withdrawZoneInput,writeZoneInput,zoneDate,zoneId,
} from "./contracts";
import { parseZoneCsv,normalizeZoneInput } from "./intake";
import {
  databaseNow,initSeason,insertInput,latestInputSequence,parcelWeatherChoices,receiptsAt,saveZoneInput,seasonById,seasonsFor,withdrawZoneReceipt,
} from "./receipts";
import { readZoneSatellite } from "./satellite";
import { boundaryVersions,changeZone,editableBoundary,fieldScope,fieldZones,findBoundary,mapSummary,previewShape } from "./zones";
import type { ZoneScope } from "./zones";
import { activeReceipts } from "./coverage";
import { compareZones } from "./comparison-api";
import { continuityInput,previousSeasonChoices,transferZoneReceipts } from "./continuity";
import { zoneEvidencePacket } from "./evidence";
import { readZoneForecastAudit } from "./forecast-audit";
import { inspectProfileSurvey,zoneSurveyInput } from "./profile-survey";

import { compareAssessments } from "./changes";

const comparisonRoute=/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/zone-twins\/compare$/;
const previewRoute=/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/zone-twins\/preview-boundary$/;
const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/zone-twins(?:\/([a-f0-9]{32})(?:\/(revisions|archive|seasons|inputs|import|withdraw|assessments|satellite|continuity|evidence|forecast-audit|profile-survey|changes)(?:\/([a-f0-9]{32})(\/replay)?)?)?)?$/;
const headers={"Cache-Control":"private, no-store"};
const response=(value:unknown,status=200)=>Response.json(value,{headers,status});
const methodError=()=>new DomainError("METHOD_NOT_ALLOWED","Bu bölge işlemi bu yöntemle kullanılamıyor.",405);
const date = (value:string) => value.slice(0,10);
const writeCommands=new Set(["revisions","archive","seasons","inputs","import","withdraw","assessments","continuity","profile-survey"]);
function keyQuery(query:URLSearchParams) {
  return {boundary:zoneId.parse(query.get("boundary")),season:zoneId.parse(query.get("season"))};
}
async function keyFor(tx:SqlClient,scope:ZoneScope,input:{boundary:string;season:string},write:boolean) {
  const boundary=write?await editableBoundary(tx,scope,input.boundary):await findBoundary(tx,scope,input.boundary);
  const season=await seasonById(tx,scope,boundary.id,input.season);
  return {scope,boundary,season};
}

async function getZoneDetail(tx:SqlClient,scope:ZoneScope,query:URLSearchParams,today:string,cutoff:string) {
  const revisions=await boundaryVersions(tx,scope);
  const seasonId=zoneId.optional().parse(query.get("season")??undefined);
  let selected=zoneId.optional().parse(query.get("boundary")??undefined);
  if(!selected&&seasonId) {
    const [row]=(await tx.query("select boundary_id from field_learning.zone_seasons where org_id=$1 and field_id=$2 and zone_id=$3 and id=$4",
      [scope.org,scope.field,scope.zone,seasonId])).rows;
    if(row)selected=String(row.boundary_id);
  }
  const boundary=selected?revisions.find(row=>row.id===selected):revisions[0];
  if(!boundary)throw new DomainError("ZONE_NOT_FOUND","Bölge sürümü bulunamadı.",404);
  const seasons=await seasonsFor(tx,scope,boundary.id);
  const season=seasonId?seasons.find(row=>row.id===seasonId):seasons[0];
  if(seasonId&&!season)throw new DomainError("ZONE_SEASON_NOT_FOUND","Bölge sezonu bulunamadı.",404);
  const editable=boundary.id===revisions[0]?.id&&boundary.state==="active"&&boundary.fieldRevision===scope.fieldRevision;
  const key=season?{scope,boundary,season}:null;
  const assessment=key?await readAssessment(tx,key):null;
  const stale=!!assessment&&(assessment.asOf!==today||assessment.sequence!==await latestInputSequence(tx,key!));
  return response({enabled:true,detail:{revisions,boundary,seasons,season:season??null,assessment,editable,stale,today,
    currentFieldRevision:scope.fieldRevision,eligible:scope.eligible,researchCrop:scope.researchCrop,
    choices:key&&editable?await parcelWeatherChoices(tx,key,cutoff,today):[],
    previousSeasons:key&&editable?await previousSeasonChoices(tx,key):[] }});
}

export async function zoneTwinRoutes(request:WorkspaceRequest) {
  const {context,path,method,body,options,url}=request;
  const preview=previewRoute.exec(path);
  if(preview){
    if(method!=="POST")throw methodError();
    requirePermission(context,"record.write");
    if(!learningEnabled())return response({enabled:false});
    const org=context.organization.id;
    return scoped(options.store,org,async tx=>{
      const field=await fieldForLearning(tx,org,preview[1]!);
      const scope=fieldScope(org,field.id,context.actor.id,field.body);
      return response({enabled:true,preview:await previewShape(tx,scope,preflightBoundaryInput.parse(body))});
    });
  }
  const comparison=comparisonRoute.exec(path);
  if(comparison) {
    if(method!=="GET")throw methodError();
    requirePermission(context,"read");
    if(!learningEnabled())return response({enabled:false});
    const org=context.organization.id;
    return scoped(options.store,org,async tx=>{
      const field=await fieldForLearning(tx,org,comparison[1]!);
      const scope=fieldScope(org,field.id,context.actor.id,field.body);
      if(scope.demo)return response({enabled:true,demo:true});
      return response({enabled:true,report:await compareZones(tx,scope,url.searchParams,date(await databaseNow(tx)))});
    });
  }
  const match=route.exec(path);
  if(!match)return;
  const [,fieldId,zone,command,id,replay]=match;
  const isWrite=method==="POST";
  if(method!=="GET"&&!isWrite)throw methodError();
  if(isWrite&&zone&&(!command||!writeCommands.has(command)||id))throw methodError();
  if(!isWrite&&(command==="archive"||command==="withdraw"||command==="import"||command==="seasons"))throw methodError();
  requirePermission(context,isWrite?"record.write":"read");
  if(!learningEnabled())return response({enabled:false});
  const org=context.organization.id;
  return scoped(options.store,org,async tx=>{
    const field=await fieldForLearning(tx,org,fieldId!,isWrite);
    const fieldContext=fieldScope(org,field.id,context.actor.id,field.body);
    const cutoff=await databaseNow(tx);
    const today=date(cutoff);
    if(fieldContext.demo) {
      if(isWrite)throw new DomainError("ZONE_DEMO","Ölçüm kaydetmek için kendi parselini seç.",422);
      return response({enabled:true,demo:true,zones:[],today});
    }
    if(!zone) {
      if(isWrite) {
        const input=createZoneInput.parse(body);
        return response({enabled:true,boundary:await changeZone(tx,fieldContext,{...input,reason:"İlk bölge sınırı."})},201);
      }
      const zones=await fieldZones(tx,fieldContext);
      return response({enabled:true,zones,eligible:fieldContext.eligible,researchCrop:fieldContext.researchCrop,fieldRevision:fieldContext.fieldRevision,today,
        areaM2:fieldContext.areaM2,coverage:await mapSummary(tx,fieldContext,zones,today)});
    }
    const scope={...fieldContext,zone};
    if(!command)return getZoneDetail(tx,scope,url.searchParams,today,cutoff);
    if(command==="revisions") {
      return isWrite
        ? response({enabled:true,boundary:await changeZone(tx,scope,{zone,...reviseZoneInput.parse(body)})},201)
        : response({enabled:true,revisions:await boundaryVersions(tx,scope)});
    }
    if(command==="archive") {
      return response({enabled:true,boundary:await changeZone(tx,scope,{zone,...archiveZoneInput.parse(body)})});
    }
    if(command==="changes") {
      if(!id||isWrite||replay)throw methodError();
      const key=await keyFor(tx,scope,keyQuery(url.searchParams),false);
      const previous=zoneId.parse(url.searchParams.get("before"));
      const before=await readAssessment(tx,key,previous);
      const after=await readAssessment(tx,key,id);
      return response({enabled:true,change:compareAssessments(before!,after!)});
    }
    if(command==="forecast-audit") {
      if(id||isWrite)throw methodError();
      const key=await keyFor(tx,scope,keyQuery(url.searchParams),false);
      return response({enabled:true,audit:await readZoneForecastAudit(tx,key,cutoff,today)});
    }
    if(command==="evidence") {
      if(id||isWrite)throw methodError();
      const boundary=await findBoundary(tx,scope,zoneId.parse(url.searchParams.get("boundary")));
      const seasonId=zoneId.optional().parse(url.searchParams.get("season")??undefined);
      const assessmentId=zoneId.optional().parse(url.searchParams.get("assessment")??undefined);
      if(assessmentId&&!seasonId)throw new DomainError("ZONE_EVIDENCE_SCOPE","Arşiv hesabının sezonunu seç.",422);
      const season=seasonId?await seasonById(tx,scope,boundary.id,seasonId):null;
      const assessment=season?await readAssessment(tx,{scope,boundary,season},assessmentId):null;
      const through=assessment?.asOf??today;
      const from=addDays(through,-90);
      const satellite=await readZoneSatellite(tx,scope,boundary,from,through,assessment?.cutoff??cutoff);
      return response({enabled:true,evidence:zoneEvidencePacket(boundary,assessment,satellite)});
    }
    if(command==="satellite") {
      const query=z.object({boundary:zoneId,through:zoneDate.optional(),from:zoneDate.optional()}).parse(
        Object.fromEntries(url.searchParams.entries()));
      const through=query.through??today;
      const from=query.from??addDays(through,-90);
      if(through>today||from>through||addDays(from,365)<through)
        throw new DomainError("ZONE_SATELLITE_RANGE","Uydu aralığı 366 güne kadar olmalı ve geleceğe taşmamalı.",422);
      const boundary=await findBoundary(tx,scope,query.boundary);
      return response({enabled:true,history:await readZoneSatellite(tx,scope,boundary,from,through,
        through===today?cutoff:through+"T23:59:59.999999Z")});
    }
    if(command==="seasons") {
      const input=openZoneSeason.parse(body);
      const boundary=await editableBoundary(tx,scope,input.boundary);
      const season=await initSeason(tx,scope,boundary,input,today);
      const assessment=await saveAssessment(tx,{scope,boundary,season},today);
      return response({enabled:true,season,assessment},201);
    }
    if(command==="import") {
      const value=importZoneInput.parse(body);
      const key=await keyFor(tx,scope,value,true);
      const parsed=parseZoneCsv(value);
      const verified=normalizeZoneInput(parsed.request,key.boundary,key.season,today);
      if(!value.previewDigest)
        return response({enabled:true,preview:{digest:parsed.digest,count:parsed.rows,from:parsed.start,to:parsed.end,
          notes:parsed.notes,normalized:verified.input}});
      if(value.previewDigest!==parsed.digest)
        throw new DomainError("ZONE_PREVIEW_STALE","Dosya veya kaynak bilgisi değişti. Yeniden önizle.",409);
      const receipt=await saveZoneInput(tx,key,parsed.request,today,parsed.digest);
      const assessment=await saveAssessment(tx,key,today);
      return response({enabled:true,receipt,assessment},201);
    }
    if(command==="profile-survey") {
      if(!isWrite)throw methodError();
      const input=zoneSurveyInput.parse(body);
      const key=await keyFor(tx,scope,input,true);
      const assessed=inspectProfileSurvey(input,key.boundary,key.season,await receiptsAt(tx,key,cutoff),cutoff,today);
      if(!input.confirm)return response({enabled:true,preview:{...assessed.preview,digest:assessed.digest}});
      if(input.confirm!==assessed.digest)
        throw new DomainError("ZONE_SURVEY_CHANGED","Dosya veya toprak sürümü değişti. Yeniden kontrol et.",409);
      const receipt=await insertInput(tx,key,{kind:"moisture",input:assessed.normalized,reference:assessed.reference,originalDigest:assessed.digest});
      return response({enabled:true,receipt,assessment:await saveAssessment(tx,key,today)},201);
    }
    if(command==="continuity") {
      if(!isWrite)throw methodError();
      const input=continuityInput.parse(body);
      const key=await keyFor(tx,scope,{boundary:input.destinationBoundary,season:input.destinationSeason},true);
      const result=await transferZoneReceipts(tx,key,input);
      return result.transferred.length
        ? response({enabled:true,transferred:result.transferred,assessment:await saveAssessment(tx,key,today)},201)
        : response({enabled:true,preview:result.preview});
    }
    if(command==="withdraw") {
      const value=withdrawZoneInput.parse(body);
      const key=await keyFor(tx,scope,value,true);
      const receipt=await withdrawZoneReceipt(tx,key,value.target,value.reason);
      return response({enabled:true,receipt,assessment:await saveAssessment(tx,key,today)},201);
    }
    if(command==="inputs") {
      if(isWrite) {
        const input=writeZoneInput.parse(body);
        const key=await keyFor(tx,scope,input,true);
        const receipt=await saveZoneInput(tx,key,input,today);
        return response({enabled:true,receipt,assessment:await saveAssessment(tx,key,today)},201);
      }
      const key=await keyFor(tx,scope,keyQuery(url.searchParams),false);
      const all=await receiptsAt(tx,key,cutoff);
      const active=new Set(activeReceipts(all,cutoff).map(row=>row.id));
      const offset=z.coerce.number().int().min(0).max(1500).parse(url.searchParams.get("offset")??0);
      const selected=id?all.find(row=>row.id===id):null;
      if(id&&!selected)throw new DomainError("ZONE_INPUT_NOT_FOUND","Bu bölge ve sezonda kaynak bulunamadı.",404);
      const receipt=selected?{...selected,active:active.has(selected.id)}:null;
      if(id)return response({enabled:true,receipt});
      const rows=all.slice().reverse().slice(offset,offset+31);
      return response({enabled:true,inputs:rows.slice(0,30).map(({input,...row})=>({
        ...row,active:active.has(row.id),
        count:input.weather?.length??input.irrigation?.length??input.moisture?.layers.length??1,
        from:input.soil?.date??input.moisture?.date??input.weather?.[0]?.date??input.irrigation?.[0]?.date??null,
        through:input.soil?.date??input.moisture?.date??input.weather?.at(-1)?.date??input.irrigation?.at(-1)?.date??null,
      })),next:rows.length>30?offset+30:null});
    }
    if(command==="assessments") {
      if(isWrite) {
        const input=refreshZoneInput.parse(body);
        const key=await keyFor(tx,scope,input,true);
        return response({enabled:true,assessment:await saveAssessment(tx,key,today,input.asOf)},201);
      }
      const key=await keyFor(tx,scope,keyQuery(url.searchParams),false);
      if(id) {
        const saved=await readAssessment(tx,key,id);
        return response({enabled:true,...(replay?{replay:replayAssessment(saved!)}:{assessment:saved})});
      }
      const page=z.coerce.number().int().min(0).max(10000).parse(url.searchParams.get("offset")??0);
      return response({enabled:true,...await assessmentList(tx,key,page)});
    }
    throw methodError();
  });
}
