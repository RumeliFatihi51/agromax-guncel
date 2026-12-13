import { z } from "zod";
import type { WorkspaceRequest } from "../../core/api";
import { DomainError } from "../../core/errors";
import { requirePermission } from "../../organizations/service";
import { scoped } from "../../terra-brain/service";
import { fieldForLearning,learningEnabled } from "../service";
import { zoneId } from "../zone-twin/contracts";
import { databaseNow,seasonById } from "../zone-twin/receipts";
import { boundaryVersions,editableBoundary,fieldScope,findBoundary } from "../zone-twin/zones";
import { retainedChecks } from "./context";
import { availableProof,beginCheck,cancelCheck,publishCheck,readCheck } from "./checks";
import { cancelCheckInput,evaluateInput,openCheckInput,prepareHandoffInput,recordCheckInput,zoneScopeInput } from "./contracts";
import { protocolCatalog } from "./protocols";
import { compareReasonRuns,getReason,listReasons,liveReason,saveReason,verifyReason } from "./storage";
import { handoffList,prepareHandoff,readHandoff } from "./handoff";
import { fieldReasonBoard } from "./board";
import { planningInput } from "./planning-input";
import { lastAutomaticReview } from "./refresh";

const boardRoute=/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/zone-twins\/reasoning-board$/;

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/zone-twins\/([a-f0-9]{32})\/reasoning(?:\/(runs|checks|handoffs)(?:\/([a-f0-9]{32})(?:\/(replay|compare|record|cancel|planning-input))?)?)?$/;
const headers={"Cache-Control":"private, no-store"};
const response=(payload:unknown,status=200)=>Response.json(payload,{status,headers});
const invalid=()=>new DomainError("METHOD_NOT_ALLOWED","İnceleme bu yöntemle kullanılamıyor.",405);
const bodySchema={runs:evaluateInput,checks:openCheckInput,handoffs:prepareHandoffInput} as const;
const pageSchema=z.coerce.number().int().min(0).max(10000);
function defaultScope(search:URLSearchParams) {
  return zoneScopeInput.parse({boundary:search.get("boundary"),season:search.get("season")});
}

export async function zoneReasonRoutes(request:WorkspaceRequest) {
  const {context,path,method,body,options,url}=request;
  const board=boardRoute.exec(path);
  if(board) {
    if(method!=="GET")throw invalid();
    requirePermission(context,"read");
    if(!learningEnabled())return response({enabled:false});
    const org=context.organization.id;
    return scoped(options.store,org,async tx=>{
      const parcel=await fieldForLearning(tx,org,board[1]!);
      const scope=fieldScope(org,parcel.id,context.actor.id,parcel.body);
      if(scope.demo)return response({enabled:true,demo:true});
      return response({enabled:true,board:await fieldReasonBoard(tx,scope,await databaseNow(tx)),protocols:protocolCatalog});
    });
  }
  const matched=route.exec(path);
  if(!matched)return;
  const [,fieldId,zone,collection,id,action]=matched;
  const group=collection as keyof typeof bodySchema|undefined;
  const write=method==="POST";
  if(!write&&method!=="GET")throw invalid();
  if(write&&(!group||id&&!(group==="checks"&&(action==="record"||action==="cancel"))))throw invalid();
  if(!write&&action&&!(group==="runs"&&(action==="replay"||action==="compare"))&&
    !(group==="handoffs"&&action==="planning-input"))throw invalid();
  requirePermission(context,write?"record.write":"read");
  if(!learningEnabled())return response({enabled:false});
  const org=context.organization.id;
  const raw=write?(action==="record"?recordCheckInput.parse(body):action==="cancel"?cancelCheckInput.parse(body):
    bodySchema[group!].parse(body)):defaultScope(url.searchParams);

  return scoped(options.store,org,async tx=>{
    const parcel=await fieldForLearning(tx,org,fieldId!,write);
    const scope={...fieldScope(org,parcel.id,context.actor.id,parcel.body),zone:zone!};
    if(scope.demo)throw new DomainError("REASON_DEMO","Saha incelemesi için kendi parselini seç.",422);
    if(write&&!scope.eligible)throw new DomainError("REASON_PROFILE","Bu inceleme Trakya kışlık buğdayı için açılabilir.",422);
    const boundary=write?await editableBoundary(tx,scope,raw.boundary):await findBoundary(tx,scope,raw.boundary);
    const season=await seasonById(tx,scope,boundary.id,raw.season);
    if(season.cropConfiguration)throw new DomainError("REASON_PROFILE","Bu ürün çalışması için Ürün ve saha doğrulaması sekmesini aç.",422);
    const key={scope,boundary,season};
    const now=await databaseNow(tx);
    if(!group){
      const [current,history,handoffs,versions,automatic]=await Promise.all([
        liveReason(tx,key,now),retainedChecks(tx,key,now),handoffList(tx,key),boundaryVersions(tx,scope),lastAutomaticReview(tx,key),
      ]);
      const liveBoundary=scope.eligible&&versions[0]?.id===boundary.id&&boundary.state==="active"&&boundary.fieldRevision===scope.fieldRevision;
      return response({enabled:true,...current,active:current.active&&liveBoundary,...history,handoffs,automatic,protocols:protocolCatalog,cutoff:now});
    }
    if(group==="runs"){
      if(write){
        const input=evaluateInput.parse(body);
        return response({enabled:true,run:await saveReason(tx,key,now,input.assessment)},201);
      }
      if(!id){
        const offset=pageSchema.parse(url.searchParams.get("offset")??0);
        return response({enabled:true,...await listReasons(tx,key,15,offset)});
      }
      const run=await getReason(tx,key,id);
      if(action==="replay")return response({enabled:true,replay:verifyReason(run)});
      if(action==="compare"){
        const before=await getReason(tx,key,zoneId.parse(url.searchParams.get("before")));
        return response({enabled:true,comparison:compareReasonRuns(before,run)});
      }
      return response({enabled:true,run});
    }
    if(group==="checks"){
      if(!write){
        if(!id)return response({enabled:true,...await retainedChecks(tx,key,now)});
        const check=await readCheck(tx,key,id);
        return response({enabled:true,check,proof:await availableProof(tx,key,check,now)});
      }
      if(action==="record"&&id){
        const check=await publishCheck(tx,key,id,recordCheckInput.parse(body),now);
        const run=await saveReason(tx,key,await databaseNow(tx));
        return response({enabled:true,check,run},201);
      }
      if(action==="cancel"&&id){
        const check=await cancelCheck(tx,key,id,cancelCheckInput.parse(body).reason);
        const run=await saveReason(tx,key,await databaseNow(tx));
        return response({enabled:true,check,run});
      }
      const input=openCheckInput.parse(body);
      const check=await beginCheck(tx,key,input.run,input.protocol,now);
      return response({enabled:true,check},201);
    }
    if(write)return response({enabled:true,handoff:await prepareHandoff(tx,key,prepareHandoffInput.parse(body),now)},201);
    if(!id)return response({enabled:true,handoffs:await handoffList(tx,key)});
    if(action==="planning-input")return response({enabled:true,input:await planningInput(tx,key,id,now)});
    const head=(await boundaryVersions(tx,scope))[0];
    const current=scope.eligible&&head?.id===boundary.id&&boundary.state==="active"&&boundary.fieldRevision===scope.fieldRevision;
    return response({enabled:true,handoff:await readHandoff(tx,key,id,now,current)});
  });
}
