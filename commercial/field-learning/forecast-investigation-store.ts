import { z } from "zod";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import { fingerprint } from "../terra-brain/kernel";
import { forecastInvestigationMethod,investigateForecast,investigationInput } from "./forecast-investigation";
import type { InvestigationInput } from "./forecast-investigation";
import type { PilotForecast } from "./water-pilot";

const hex=z.string().regex(/^[a-f0-9]{64}$/);
export const investigationRequest=z.discriminatedUnion("action",[
  z.object({action:z.literal("preview"),input:investigationInput}).strict(),
  z.object({action:z.literal("save"),input:investigationInput,previewDigest:hex,
    title:z.string().trim().min(3).max(140)}).strict(),
]);
type Request=z.infer<typeof investigationRequest>;
type Scope={org:string;field:string;geometry:string};
type Manifest={input:InvestigationInput;synthetic:boolean;sourceDigest:string;previewDigest:string};
const columns=`id,title,method,digest,geometry,created_at as "createdAt"`;
const digestOf=(result:unknown,sourceDigest:unknown,synthetic:boolean)=>fingerprint([result,sourceDigest,synthetic]);

export async function createForecastInvestigation(tx:SqlClient,scope:Scope,actor:string,request:Request) {
  const id=request.input.reportId;
  const [stored]=(await tx.query(`select digest,synthetic,result->'forecast' as forecast
    from field_learning.pilot_reports where org_id=$1 and field_id=$2 and geometry=$3 and id=$4`,
  [scope.org,scope.field,scope.geometry,id])).rows;
  if(!stored?.forecast)throw new DomainError("INVESTIGATION_SOURCE_MISSING","Bu sınır için saklanan tahmin bulunamadı.",404);
  const synthetic=stored.synthetic===true;
  const sourceDigest=String(stored.digest);
  const result=investigateForecast(stored.forecast as PilotForecast,request.input);
  const previewDigest=digestOf(result,sourceDigest,synthetic);
  if(request.action==="preview")return {result,synthetic,previewDigest,record:null};
  if(request.previewDigest!==previewDigest)
    throw new DomainError("INVESTIGATION_CHANGED","Varsayımlar değişti. İncelemeyi yeniden hesapla.",409);
  const manifest={input:request.input,synthetic,sourceDigest,previewDigest} satisfies Manifest;
  const identity=fingerprint([previewDigest,request.title,scope.geometry]);
  const [record]=(await tx.query(`insert into field_learning.forecast_investigations(
    id,org_id,field_id,report_id,geometry,actor_id,title,method,digest,manifest,result
  ) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb)
  on conflict(org_id,field_id,digest) do nothing returning ${columns}`,
  [uid(),scope.org,scope.field,id,scope.geometry,actor,request.title,forecastInvestigationMethod,identity,
    JSON.stringify(manifest),JSON.stringify(result)])).rows;
  const known=record??(await tx.query(`select ${columns} from field_learning.forecast_investigations where org_id=$1 and field_id=$2 and digest=$3`,
    [scope.org,scope.field,identity])).rows[0];
  return {result,synthetic,previewDigest,record:known};
}

export async function listForecastInvestigations(tx:SqlClient,scope:Scope,reportId:string) {
  return (await tx.query(`select ${columns},result->'summary' as summary,result->>'recommendedEvidence' as suggestion
    from field_learning.forecast_investigations where org_id=$1 and field_id=$2 and report_id=$3
    order by created_at desc,id desc limit 20`,[scope.org,scope.field,reportId])).rows;
}

export async function readForecastInvestigation(tx:SqlClient,scope:Scope,id:string,replay:boolean) {
  const [row]=(await tx.query(`select i.id,i.title,i.method,i.digest,i.geometry,i.manifest,i.result,i.created_at as "createdAt",
      p.digest as "sourceDigest",p.result->'forecast' as forecast
    from field_learning.forecast_investigations i join field_learning.pilot_reports p
      on (p.org_id,p.field_id,p.id)=(i.org_id,i.field_id,i.report_id)
    where i.org_id=$1 and i.field_id=$2 and i.id=$3`,[scope.org,scope.field,id])).rows;
  if(!row)throw new DomainError("INVESTIGATION_NOT_FOUND","Bu inceleme bulunamadı.",404);
  const manifest=row.manifest as Manifest;
  const checked=digestOf(row.result,manifest.sourceDigest,manifest.synthetic)===manifest.previewDigest &&
    fingerprint([manifest.previewDigest,row.title,row.geometry])===row.digest;
  if(!checked)throw new DomainError("INVESTIGATION_INTEGRITY","İncelemenin kayıt özeti doğrulanamadı.",409);
  if(replay && (row.method!==forecastInvestigationMethod||row.sourceDigest!==manifest.sourceDigest||!row.forecast))
    throw new DomainError("INVESTIGATION_VERSION","Bu sürümle yeniden hesap için gereken tahmin bulunamadı.",422);
  const replayVerified=replay ? digestOf(investigateForecast(row.forecast as PilotForecast,manifest.input),manifest.sourceDigest,manifest.synthetic)===manifest.previewDigest : null;
  return {id:row.id,title:row.title,method:row.method,createdAt:row.createdAt,digest:row.digest,
    currentGeometry:row.geometry===scope.geometry,manifest,result:row.result,replayVerified};
}
