
import { z } from "zod";
import { DomainError } from "../../core/errors";
import type { WorkspaceRequest } from "../../core/api";
import { identifier } from "../../operations/farm-planner";
import { requirePermission } from "../../organizations/service";
import { scoped } from "../../terra-brain/service";
import { learningEnabled } from "../service";
import { databaseNow } from "../zone-twin/receipts";
import { attachDecisionScenario, decisionScope, fieldDecisionIndex, readDecisionDetail, stageDecisionCheck } from "./store";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/decision-chain(?:\/([a-f0-9]{32})(?:\/(scenario|check))?)?$/;
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const scenario=z.object({expected:digest,scenario:identifier}).strict();
const check=z.object({
  expected:digest,day:z.iso.date(),start:z.number().int().min(360).max(1140),
  minutes:z.number().int().min(15).max(60),team:z.string().trim().min(1).max(120),
}).strict();

export async function sharedCropDecisionRoutes({context,options,method,path,body,url}:WorkspaceRequest) {
  const match=path.match(route);
  if(!match)return;
  const [,field,id,action]=match;
  const read=method==="GET"&&!action;
  if(!read&&(method!=="POST"||!action))throw new DomainError("METHOD_NOT_ALLOWED","İstek yöntemi desteklenmiyor.",405);
  requirePermission(context,read?"read":"record.write");
  if(!learningEnabled())return json({enabled:false});
  z.object({}).strict().parse(Object.fromEntries(url.searchParams));
  const owner={org:context.organization.id,field:field!,actor:context.actor.id};
  return scoped(options.store,owner.org,async tx=>{
    if(!read)await tx.query("select id from organizations where id=$1 for no key update",[owner.org]);
    const scope=await decisionScope(tx,owner,!read);
    if(!scope) {
      if(id)throw new DomainError("CROP_CHAIN_NOT_FOUND","Parsel kararı bulunamadı.",404);
      return json({enabled:true,supported:false,priority:null,decisions:[]});
    }
    const now=await databaseNow(tx);
    if(!id)return json({enabled:true,...await fieldDecisionIndex(tx,scope,now)});
    if(action==="scenario"){
      const input=scenario.parse(body);
      return json({enabled:true,scenario:await attachDecisionScenario(tx,scope,id,input.expected,input.scenario,now)},201);
    }
    if(action==="check")return json({enabled:true,job:await stageDecisionCheck(tx,scope,id,check.parse(body),now)},201);
    return json({enabled:true,...await readDecisionDetail(tx,scope,id,now)});
  },read);
}
