import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { databaseNow } from "./zone-twin/receipts";
import { learningEnabled } from "./service";
import { portfolioApprove, portfolioCreate, portfolioRetire } from "./farm-portfolio-contract";
import { portfolioParcelHistory } from "./farm-portfolio-sources";
import { approvePortfolio, checkPortfolio, createPortfolio, explainPortfolio, getPortfolio, listPortfolios, retirePortfolio } from "./farm-portfolio-store";

const route=/^\/api\/v1\/farm-planning(?:\/(?:parcels\/([a-f0-9]{32})|([a-f0-9]{32})(?:\/(approve|retire|check|relief))?))?$/;
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private, no-store"}});
const empty=z.object({}).strict();

export async function farmPortfolioRoutes({context,options,method,path,url,body}:WorkspaceRequest){
  const match=path.match(route);
  if(!match)return;
  const [,field,id,action]=match;
  const read=method==="GET"&&(!action||action==="check"||action==="relief");
  const write=method==="POST"&&!field&&(!id||action==="approve"||action==="retire");
  if(!read&&!write)throw new DomainError("METHOD_NOT_ALLOWED","İşlem desteklenmiyor.",405);
  requirePermission(context,read?"read":action?"organization.manage":"record.write");
  if(!learningEnabled())return json({enabled:false});
  const query=Object.fromEntries(url.searchParams);
  const candidate=action==="check"?z.object({candidate:z.string().regex(/^[a-f0-9]{64}$/).optional()}).strict().parse(query).candidate:undefined;
  if(action!=="check")empty.parse(query);
  const owner={org:context.organization.id,actor:context.actor.id,legacy:context.actor.authentication==="legacy-session"};
  return scoped(options.store,owner.org,async tx=>{
    if(read){
      if(field)return json({enabled:true,...await portfolioParcelHistory(tx,owner,field)});
      if(id&&action==="check")return json(await checkPortfolio(tx,owner,id,await databaseNow(tx),candidate));
      if(id&&action==="relief")return json(await explainPortfolio(tx,owner.org,id));
      if(id)return json({enabled:true,plan:await getPortfolio(tx,owner.org,id)});
      return json({enabled:true,plans:await listPortfolios(tx,owner.org)});
    }
    await tx.query("select id from organizations where id=$1 for update",[owner.org]);
    const now=await databaseNow(tx);
    if(action==="approve")return json({plan:await approvePortfolio(tx,owner,id!,portfolioApprove.parse(body),now)});
    if(action==="retire")return json({plan:await retirePortfolio(tx,owner,id!,portfolioRetire.parse(body).expected,now)});
    const input=portfolioCreate.parse(body);
    return json({plan:await createPortfolio(tx,owner,input.mutation,input.input,now)},201);
  },read);
}
