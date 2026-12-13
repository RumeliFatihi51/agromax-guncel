import type { WorkspaceRequest } from "../core/api";
import { requirePermission } from "../organizations/service";
import { scoped, verifyScope } from "../terra-brain/service";
import { DomainError } from "../core/errors";
import { learningEnabled } from "./service";
import { databaseNow } from "./zone-twin/receipts";
import { listTwins, prepareTwin, readTwin, saveTwin } from "./dynamic-twin-store";
import { twinInput } from "./dynamic-twin";
import { watchPlan } from "./memory-events";

export async function dynamicTwinRoutes({context, options, method, path, body}:WorkspaceRequest) {
  const match=path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/dynamic-twin(?:\/([a-f0-9]{32}))?$/);
  if (!match) return;
  const [,field,id]=match;
  const write=method==="POST"&&!id;
  if (!write&&method!=="GET") throw new DomainError("METHOD_NOT_ALLOWED","İşlem desteklenmiyor.",405);
  requirePermission(context,write?"record.write":"read");
  const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private, no-store"}});
  if (!learningEnabled()) return json({enabled:false});
  const owner={org:context.organization.id,field:field!,actor:context.actor.id,legacy:context.actor.authentication==="legacy-session"};
  return scoped(options.store,owner.org,async tx=>{
    if(write)await tx.query("select id from organizations where id=$1 for update",[owner.org]);
    const parcel=await verifyScope(tx,owner,undefined,write);
    if (!parcel.geometry) throw new DomainError("GEOMETRY_REQUIRED","Güncel parsel sınırı gerekli.",422);
    const scope={...owner,geometry:parcel.geometryVersion};
    const now=await databaseNow(tx);
    if (write) {
      const saved=await saveTwin(tx,scope,twinInput.parse(body),now);
      if(saved.state!=="ready")return json(saved);
      const run=await readTwin(tx,scope,saved.id,now);
      const tracked=await watchPlan(tx,scope,scope.geometry,"water",saved.id,"Su karşılaştırması · "+run.result.dates[0],null,true);
      return json({...saved,run,tracked});
    }
    if (id) return json({run:await readTwin(tx,scope,id,now)});
    const source=await prepareTwin(tx,scope,now);
    const available=source.state==="ready"?{
      ...source,forecast:undefined,issuedOn:source.forecast.issuedOn,efficiency:source.forecast.balance.input.systemEfficiency,
      initialMm:source.forecast.initialMm,weatherId:source.forecast.future.id,
      soil:source.forecast.balance.input.soil,weatherDigest:source.forecast.future.digest,
    }:source;
    return json({enabled:true,source:available,history:await listTwins(tx,scope)});
  },!write);
}
