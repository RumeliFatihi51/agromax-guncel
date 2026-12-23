import {canReadDesktopDemoArchive} from "../desktop-demo-archive.js";
import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { scoped, verifyScope } from "../terra-brain/service";
import { regionalMethod, regionalPolicy, textures } from "./regional-intelligence-engine";
import { changeRegionalConsent, consent, enrollRegional, regionalField, regionalNotFound, regionalOverview, reviewRegional } from "./regional-intelligence-store";

const fieldRoute=/^\/api\/v1\/fields\/([a-f0-9]{32})\/regional-intelligence(?:\/(enroll|review))?$/;
const overviewPath="/api/v1/regional-intelligence";
const consentPath="/api/v1/regional-intelligence/consent";
const rule=z.object({allowed:z.boolean(),expected:z.number().int().nonnegative()}).strict();
const enroll=z.object({soil:z.enum(textures),soilSource:z.string().trim().min(4).max(160)}).strict();
const review=z.object({id:z.string().regex(/^[a-f0-9]{32}$/),reviewer:z.string().trim().min(3).max(120),
  note:z.string().trim().min(5).max(1000),accepted:z.literal(true)}).strict();
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private, no-store"}});

export async function regionalIntelligenceRoutes({context,options,path,url,method,body}:WorkspaceRequest){
  const match=path.match(fieldRoute);
  if(path!==consentPath&&path!==overviewPath&&!match)return;
  if(context.actor.guest)throw regionalNotFound();
  const org=context.organization.id,actor=context.actor.id;
  const manage=["owner","manager"].includes(context.role);
  const write=method==="POST";
  if(url.search||write&&path===overviewPath||(!write&&method!=="GET")||(match&&write!==!!match[2]))
    throw new DomainError("REGIONAL_METHOD","İstek desteklenmiyor.",405);
  requirePermission(context,write?"organization.manage":"read");
  return scoped(options.store,org,async tx=>{
    if(path===consentPath){
      const input=write?rule.parse(body):null;
      return json({consent:input?await changeRegionalConsent(tx,org,actor,input.allowed,input.expected):await consent(tx,org),
        manage,method:regionalMethod,policy:regionalPolicy});
    }
    if(path===overviewPath)return json(await regionalOverview(tx,org,new Date()));
    const field=match![1]!;
    const parcel=await verifyScope(tx,{org,field,actor,legacy:context.actor.authentication==="legacy-session"},undefined,write);
    if(!parcel.geometry||(parcel.demo&&!canReadDesktopDemoArchive(context.actor,method)))throw regionalNotFound();
    const now=new Date();
    if(match![2]==="enroll"){
      const data=enroll.parse(body);
      return json({id:await enrollRegional(tx,org,field,parcel.geometryVersion,data.soil,data.soilSource,now)},201);
    }
    if(match![2]==="review"){
      const data=review.parse(body);
      return json(await reviewRegional(tx,org,field,parcel.geometryVersion,data.id,actor,data.reviewer,data.note,now));
    }
    return json({manage,method:regionalMethod,policy:regionalPolicy,...await regionalField(tx,org,field,parcel.geometryVersion,now)});
  });
}
