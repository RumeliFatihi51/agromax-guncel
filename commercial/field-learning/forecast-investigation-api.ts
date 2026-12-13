import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { geometryHash } from "../../server/analysis-jobs.js";
import { fieldForLearning,learningEnabled } from "./service";
import { waterPilotEnabled } from "./water-pilot-store";
import { createForecastInvestigation,investigationRequest,listForecastInvestigations,readForecastInvestigation } from "./forecast-investigation-store";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/pilot\/investigations(?:\/([a-f0-9]{32}))?$/;
const headers={"Cache-Control":"private, no-store"};
export async function forecastInvestigationRoutes({context,path,method,url,options,body}:WorkspaceRequest) {
  const match=path.match(route);
  if(!match)return;
  const [,fieldId,id]=match;
  const write=method==="POST"&&!id;
  if(!write&&method!=="GET")throw new DomainError("METHOD_NOT_ALLOWED","Varsayım incelemesi bu yöntemle çağrılamaz.",405);
  requirePermission(context,write?"record.write":"read");
  const org=context.organization.id;
  if(!learningEnabled()||!waterPilotEnabled(org))return Response.json({enabled:false},{headers});
  return scoped(options.store,org,async tx=>{
    const field=await fieldForLearning(tx,org,fieldId!,write);
    const parcel=JSON.parse(field.body);
    if(!parcel.geometry)throw new DomainError("GEOMETRY_REQUIRED","Güncel parsel sınırı gerekli.",422);
    const scope={org,field:field.id,geometry:geometryHash(parcel.geometry)};
    if(write) {
      const request=investigationRequest.parse(body);
      const result=await createForecastInvestigation(tx,scope,context.actor.id,request);
      return Response.json({enabled:true,...result},{headers,status:request.action==="save"?201:200});
    }
    if(id) {
      const replay=z.enum(["true","false"]).parse(url.searchParams.get("replay")??"false")==="true";
      return Response.json({enabled:true,record:await readForecastInvestigation(tx,scope,id,replay)},{headers});
    }
    const report=z.string().regex(/^[a-f0-9]{32}$/).parse(url.searchParams.get("report"));
    return Response.json({enabled:true,list:await listForecastInvestigations(tx,scope,report)},{headers});
  });
}
