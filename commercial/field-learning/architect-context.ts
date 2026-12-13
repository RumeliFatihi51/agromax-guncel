import type { SqlClient } from "../db/store";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { scoped, verifyScope } from "../terra-brain/service";
import { discoveryDetail, discoveryIndex } from "./discovery-store";
import type { screenSpatialDecline } from "./spatial-engine";
import { databaseNow } from "./zone-twin/receipts";
import { learningEnabled } from "./service";

type Scope={org:string;field:string;geometry:string};
export async function architectDiscovery(tx:SqlClient,scope:Scope,now:string,reference?:string) {
  const history=await discoveryIndex(tx,scope,now);
  const current=reference ? history.filter(row=>row.id===reference) : history.filter(row=>row.current).slice(0,4);
  const items=[];
  for(const row of current) {
    if(row.geometry!==scope.geometry) continue;
    const detail=await discoveryDetail(tx,scope,row.id,now);
    if(!detail.reproducible) continue;
    const {signal}=detail.review.manifest;
    const region=signal.region;
    const [job]=region?(await tx.query(`select result,manifest->'frames' as frames from field_learning.spatial_jobs
      where org_id=$1 and field_id=$2 and geometry=$3 and id=$4 and state='ready' and available_at<=$5::timestamptz`,
    [scope.org,scope.field,scope.geometry,region.job,now])).rows:[];
    const result=job?.result as ReturnType<typeof screenSpatialDecline>|undefined;
    const focal=result?.state==="ready" ? result.regions.find(item=>item.id===region?.id) : null;
    items.push({id:row.id,review:detail.review.id,day:signal.day,analysis:signal.analysis,synthetic:row.synthetic,
      current:detail.current,method:detail.review.method,status:detail.review.result.status,
      hypotheses:detail.review.result.hypotheses.map(({title,status,evidence})=>({title,status,
        support:evidence.filter(item=>item.relation==="supports").length,opposing:evidence.filter(item=>item.relation==="weakens").length,
        missing:evidence.filter(item=>item.relation==="missing").length})),
      control:detail.review.result.controls[0]??null,
      region:region&&focal&&result?.state==="ready" ? {...region,grid:result.grid,runs:focal.cellRuns,frames:job?.frames,
        commonCoverage:result.commonCoverage} : null});
  }
  return items;
}
export async function architectRoutes({context,options,method,path,url}:WorkspaceRequest) {
  const match=path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/architect$/);
  if(!match) return;
  if(method!=="GET") throw new DomainError("METHOD_NOT_ALLOWED","İşlem desteklenmiyor.",405);
  requirePermission(context,"read");
  const json=(value:unknown)=>Response.json(value,{headers:{"Cache-Control":"private, no-store"}});
  if(!learningEnabled()) return json({enabled:false});
  const study=url.searchParams.get("study") || undefined;
  if (study && !/^[a-f0-9]{32}$/i.test(study)) throw new DomainError("INVALID_REQUEST","Araştırma kimliği geçersiz.",422);
  const owner={org:context.organization.id,field:match[1]!,actor:context.actor.id,legacy:context.actor.authentication==="legacy-session"};
  return scoped(options.store,owner.org,async tx=>{
    const parcel=await verifyScope(tx,owner);
    if(!parcel.geometry) throw new DomainError("GEOMETRY_REQUIRED","Güncel parsel sınırı gerekli.",422);
    return json({enabled:true,geometry:parcel.geometryVersion,
      findings:await architectDiscovery(tx,{...owner,geometry:parcel.geometryVersion},await databaseNow(tx),study)});
  },true);
}
