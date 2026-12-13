import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { learningEnabled } from "./service";
import { waterPilotEnabled } from "./water-pilot-store";
import { diagnosticsQuery,readCaseDiagnostics } from "./backtest-diagnostics";
import { backtestMethods } from "./water-backtest";
import type { BacktestManifest,runWaterBacktest } from "./water-backtest";

const route=/^\/api\/v1\/field-learning\/water-validation\/([a-f0-9]{32})$/;
const headers={"Cache-Control":"private, no-store"};
export async function backtestDiagnosticsRoutes({context,path,method,options,url}:WorkspaceRequest) {
  const match=path.match(route);
  if(!match)return;
  if(method!=="GET")throw new DomainError("METHOD_NOT_ALLOWED","Model sınaması yalnızca okunabilir.",405);
  requirePermission(context,"organization.manage");
  const org=context.organization.id;
  if(!learningEnabled()||!waterPilotEnabled(org))return Response.json({enabled:false},{headers});
  const get=(name:string,defaultValue?:string)=>url.searchParams.get(name)??defaultValue;
  const cursor=get("after");
  const [day,reportId]=cursor?.split("/")??[];
  const season=get("season");
  const query=diagnosticsQuery.parse({horizon:Number(get("horizon","1")),variant:get("variant","et_multiplier"),
    filter:get("filter","all"),split:get("split","test"),limit:Number(get("limit","25")),
    ...(season&&{season:Number(season)}),...(cursor&&{after:{day,reportId}})});
  return scoped(options.store,org,async tx=>{
    const [row]=(await tx.query(`select manifest,output,ended_at as "endedAt" from terra_brain.jobs
      where org_id=$1 and id=$2 and kind='pilot_backtest' and state='succeeded'`,[org,match[1]])).rows;
    if(!row)throw new DomainError("VALIDATION_STUDY_NOT_FOUND","Su modeli sınaması bulunamadı.",404);
    const manifest=row.manifest as BacktestManifest;
    const output=row.output as ReturnType<typeof runWaterBacktest>&{fixture?:boolean};
    if(!backtestMethods.includes(manifest.method)||!Array.isArray(manifest.cases)||!Array.isArray(output.results))
      throw new DomainError("VALIDATION_METHOD","Bu sınama sürümünün ayrıntıları erişilemiyor.",422);
    const result=output.results.find(item=>item.horizon===query.horizon);
    if(!result)throw new DomainError("VALIDATION_HORIZON","Seçilen süre için sınama sonucu bulunamadı.",404);
    const report=readCaseDiagnostics(manifest,result,query);
    const synthetic=output.fixture===true;
    return Response.json({enabled:true,model:match[1],endedAt:row.endedAt,report:{
      ...report,synthetic,summary:{...report.summary,justified:!synthetic&&report.summary.justified},
    }},{headers});
  });
}
