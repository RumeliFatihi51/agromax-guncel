import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { geometryHash } from "../../server/analysis-jobs.js";
import { scoped } from "../terra-brain/service";
import { packetRequest } from "./study-packet";
import { draftStudyPacket,packetOptions,readStudyPacket,saveStudyPacket } from "./study-packet-store";
import { fieldForLearning,learningEnabled } from "./service";
import { waterPilotEnabled } from "./water-pilot-store";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/pilot\/study-packets(?:\/([a-f0-9]{32}))?$/;
const headers={"Cache-Control":"private, no-store"};
const identifier=z.string().regex(/^[a-f0-9]{32}$/);
export async function studyPacketRoutes({context,path,method,url,body,options}:WorkspaceRequest) {
  const match=path.match(route);
  if(!match)return;
  const [,fieldId,id]=match;
  const write=method==="POST"&&!id;
  if(!write&&method!=="GET")throw new DomainError("METHOD_NOT_ALLOWED","Araştırma paketi bu yöntemle çağrılamaz.",405);
  requirePermission(context,write?"report.create":"read");
  const org=context.organization.id;
  if(!learningEnabled()||!waterPilotEnabled(org)) return Response.json({enabled:false},{headers});
  return scoped(options.store,org,async tx=>{
    const field=await fieldForLearning(tx,org,fieldId!);
    const shape=JSON.parse(field.body).geometry;
    if(!shape)throw new DomainError("GEOMETRY_REQUIRED","Güncel parsel sınırı gerekli.",422);
    const scope={org,field:field.id,geometry:geometryHash(shape)};
    if(write){
      const request=packetRequest.parse(body);
      const now=new Date().toISOString();
      if(request.action==="preview")
        return Response.json({enabled:true,preview:await draftStudyPacket(tx,scope,request.selection,now)},{headers});
      const record=await saveStudyPacket(tx,scope,context.actor.id,request.selection,request.title,request.digest,now);
      return Response.json({enabled:true,record},{headers,status:201});
    }
    if(id)return Response.json({enabled:true,record:await readStudyPacket(tx,scope,id)},{headers});
    const report=identifier.parse(url.searchParams.get("report"));
    return Response.json({enabled:true,...await packetOptions(tx,scope,report)},{headers});
  });
}
