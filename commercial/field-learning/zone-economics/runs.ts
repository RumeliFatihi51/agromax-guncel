import type { SqlClient } from "../../db/store";
import { uid } from "../../organizations/service";
import { fingerprint } from "../../terra-brain/kernel";
import { reasonKeys } from "../zone-reason/context";
import type { ReasonScope } from "../zone-reason/context";
import type { CompareRequest, Cursor } from "./contracts";
import { economicsMethod } from "./contracts";
import { economyError,scopeWhere,utc } from "./errors";
import type { EconomyManifest } from "./context";
import { freezeInputs,manifestDigest } from "./context";
import type { EconomyResult } from "./report";
import { computeEconomics } from "./report";

export type StoredRun={
  id:string;method:string;createdAt:string;digest:string;resultDigest:string;handoff:string;tariff:string;requestDigest:string;
  manifest:EconomyManifest;result:EconomyResult;
};
const columns=`id,method,${utc("created_at")} as "createdAt",digest,result_digest as "resultDigest",
  handoff_id as handoff,tariff_id as tariff, request_digest as "requestDigest",manifest,result`;
const decode=(row:Record<string,unknown>)=>row as unknown as StoredRun;

export function verifiedRun(run:StoredRun) {
  return run.method===economicsMethod&&run.manifest.method===economicsMethod&&run.digest===manifestDigest(run.manifest)&&
    run.resultDigest===fingerprint(run.result);
}

export async function getRun(tx:SqlClient,key:ReasonScope,id:string) {
  const [row]=(await tx.query(`select ${columns} from field_learning.zone_economy_runs where ${scopeWhere} and id=$6`,
    [...reasonKeys(key),id])).rows;
  if(!row)throw economyError("RUN_NOT_FOUND","Karşılaştırma bu bölge sezonunda bulunamadı.",404);
  const run=decode(row);
  if(!verifiedRun(run))throw economyError("RUN_INTEGRITY","Karşılaştırmanın kaynak özeti uyuşmuyor.",409);
  return run;
}

export async function createRun(tx:SqlClient,key:ReasonScope,input:CompareRequest,now:string) {
  const digest=fingerprint(input);
  const scope=reasonKeys(key);
  const [retry]=(await tx.query(`select ${columns} from field_learning.zone_economy_runs
    where ${scopeWhere} and request_id=$6`,[...scope,input.request])).rows;
  if(retry) {
    const stored=decode(retry);
    if(stored.requestDigest!==digest)throw economyError("REQUEST_REUSED","Bu istek kimliği başka karşılaştırma için kullanıldı.",409);
    if(!verifiedRun(stored))throw economyError("RUN_INTEGRITY","Karşılaştırma tekrar doğrulanamadı.",409);
    return stored;
  }
  const manifest=await freezeInputs(tx,key,input,now);
  const computed=computeEconomics(manifest);
  const [row]=(await tx.query(`insert into field_learning.zone_economy_runs
    (id,org_id,field_id,zone_id,boundary_id,season_id,handoff_id,tariff_id,method,request_id,request_digest,digest,result_digest,manifest,result,created_by)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16) returning ${columns}`,
  [uid(),...scope,input.handoff,input.tariff,economicsMethod,input.request,digest,manifestDigest(manifest),computed.resultDigest,
    JSON.stringify(manifest),JSON.stringify(computed.result),key.scope.actor])).rows;
  return decode(row!);
}

export async function runList(tx:SqlClient,key:ReasonScope,before:Cursor|null) {
  const page=12;
  const [time,id]=before?[before.at,before.id]:[null,null];
  const rows=(await tx.query(`select id,${utc("created_at")} as "createdAt",method, handoff_id as handoff,tariff_id as tariff,
      result_digest as "resultDigest",result->'verdict' as verdict,result->'dates' as dates,
      result #>> '{alternatives,0,label}' as "baselineName",result #>> '{search,attempts}' as attempts
    from field_learning.zone_economy_runs where ${scopeWhere} and ($6::timestamptz is null or (created_at,id)<($6::timestamptz,$7))
    order by created_at desc,id desc limit $8`,[...reasonKeys(key),time,id,page+1])).rows;
  const items=rows.slice(0,page);
  const last=items.at(-1);
  return {items,next:rows.length>page&&last?{at:last.createdAt,id:last.id}:null};
}

export function replayEconomics(run:StoredRun) {
  const recalculated=computeEconomics(run.manifest);
  return {valid:verifiedRun(run)&&recalculated.resultDigest===run.resultDigest,method:run.method,
    digest:recalculated.resultDigest,checked:recalculated.result.search.attempts};
}
