import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { campaignInput,taskDecision } from "./fieldwork-engine";
import { readFieldOpportunities } from "./fieldwork-opportunities";
import { decideFieldworkTask,listFieldCampaigns,listFieldworkEvidence,planFieldCampaign,readFieldCampaign } from "./fieldwork-store";
import { learningEnabled } from "./service";

const route=/^\/api\/v1\/field-learning\/fieldwork(?:\/(campaigns|tasks)(?:\/([a-f0-9]{32}))?)?$/;
const headers={"Cache-Control":"private, no-store"};
const identifier=z.string().regex(/^[a-f0-9]{32}$/);

export async function fieldworkRoutes({context,path,method,options,body,url}:WorkspaceRequest) {
  const match=path.match(route);
  if (!match) return;
  const [,section,id]=match;
  const read=method==="GET" && (section!=="tasks"||!!id);
  const write=method==="POST" && (section==="campaigns"&&!id||section==="tasks"&&!!id);
  if (!read&&!write) throw new DomainError("METHOD_NOT_ALLOWED","Saha işleri bu yöntemle açılamaz.",405);
  requirePermission(context,read?"read":section==="campaigns"?"organization.manage":"record.write");
  if (!learningEnabled()) return Response.json({enabled:false},{headers});
  const org=context.organization.id;
  const scope={org,actor:context.actor.id};
  return scoped(options.store,org,async tx=>{
    if (section==="tasks") {
      if (write) {
        const input=taskDecision.parse(body);
        const decision=await decideFieldworkTask(tx,scope,id!,input);
        return Response.json({enabled:true,decision},{headers});
      }
      return Response.json({enabled:true,evidence:await listFieldworkEvidence(tx,org,id!)},{headers});
    }
    if (section==="campaigns") {
      if (id) return Response.json({enabled:true,...await readFieldCampaign(tx,org,id)},{headers});
      if (write) {
        const input=campaignInput.parse(body);
        const data=await planFieldCampaign(tx,scope,input.setup,new Date().toISOString(),input.action==="save"?input.digest:undefined);
        return Response.json({enabled:true,...data},{headers,status:input.action==="save"?201:200});
      }
      return Response.json({enabled:true,campaigns:await listFieldCampaigns(tx,org)},{headers});
    }
    const after=identifier.optional().parse(url.searchParams.get("after")??undefined);
    const field=identifier.optional().parse(url.searchParams.get("field")??undefined);
    const data=await readFieldOpportunities(tx,org,new Date().toISOString(),{after,fields:field?[field]:undefined});
    return Response.json({enabled:true,...data,manage:["owner","manager"].includes(context.role)},{headers});
  });
}
