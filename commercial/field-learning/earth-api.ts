import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { scoped, verifyScope } from "../terra-brain/service";
import { identifier } from "../../shared/contracts/commercial";
import { earthProtocolInput, getEarthProtocol, recordEarthProtocol } from "./earth-protocol";
import { earthQuestion } from "./earth-engine";
import { changeConsent, prepareEarthStudy, readConsent, readEarthStudy, readSharedSummary, saveEarthStudy } from "./earth-store";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/earth-network(?:\/(consent|protocol|runs)(?:\/([a-f0-9]{32}))?)?$/;
const optionsInput=z.object({question:earthQuestion}).strict();
const consentInput=z.object({allowed:z.boolean(),version:z.number().int().nonnegative()}).strict();
const response=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});

export async function earthRoutes({context,options,path,url,method,body}:WorkspaceRequest) {
  const match=path.match(route);
  if(!match)return;
  const field=identifier.parse(match[1]), section=match[2], id=match[3];
  const saving=method==="POST"&&section==="runs"&&!id;
  const permission=method==="POST"&&(section==="consent"||section==="protocol")&&!id;
  const reading=method==="GET"&&(!section||section==="runs");
  if(!saving&&!permission&&!reading)throw new DomainError("METHOD_NOT_ALLOWED","İşlem desteklenmiyor.",405);
  requirePermission(context,permission?"organization.manage":saving?"record.write":"read");
  const owner={org:context.organization.id,actor:context.actor.id,legacy:context.actor.authentication==="legacy-session",field};
  const now=new Date();
  return scoped(options.store,owner.org,async tx=>{
    const parcel=await verifyScope(tx,owner,undefined,permission);
    if(!parcel.geometry)throw new DomainError("GEOMETRY_REQUIRED","Güncel parsel sınırı gerekli.",422);
    const scope={...owner,geometry:parcel.geometryVersion};
    if(permission) {
      if(section==="protocol"){
        if(parcel.demo||owner.legacy)throw new DomainError("EARTH_PROTOCOL_UNAVAILABLE","Protokol gerçek işletme parselinde kaydedilir.",422);
        return response({protocol:await recordEarthProtocol(tx,scope,owner.actor,earthProtocolInput.parse(body))},201);
      }
      const input=consentInput.parse(body);
      if(input.allowed&&(parcel.demo||owner.legacy))
        throw new DomainError("EARTH_SHARE_UNAVAILABLE","Paylaşım için işletme parseli ve gerçek kayıt gerekiyor.",422);
      return response({consent:await changeConsent(tx,scope,owner.actor,input.allowed,input.version)});
    }
    if(id)return response(await readEarthStudy(tx,scope,id));
    if(section==="runs"&&reading) {
      const {rows}=await tx.query(`select id,question,geometry,created_at as "createdAt",receipt->>'state' as state
        from field_learning.earth_runs where org_id=$1 and field_id=$2 order by created_at desc,id desc limit 30`,[owner.org,field]);
      return response({history:rows});
    }
    const question=saving?optionsInput.parse(body).question:earthQuestion.parse(url.searchParams.get("question")??"water");
    const study=await prepareEarthStudy(tx,scope,question,now.toISOString());
    if(saving)return response({id:await saveEarthStudy(tx,scope,owner.actor,study),study},201);
    const consent=await readConsent(tx,scope);
    const aggregate=study.target&&question==="water"?await readSharedSummary(tx,now):null;
    return response({study,consent,aggregate,protocol:await getEarthProtocol(tx,scope),
      canShare:!parcel.demo&&!owner.legacy&&["owner","manager"].includes(context.role),
      field:{id:field,name:parcel.name}});
  },!permission);
}
