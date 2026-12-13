import { z } from "zod";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import { fingerprint } from "../terra-brain/kernel";
import { canonicalIrrigationInput, irrigationSearchInput, irrigationSearchMethod, searchPilotIrrigation } from "./irrigation-search";
import type { PilotForecast } from "./water-pilot";

const standard = irrigationSearchInput.shape;
export const studyId = standard.reportId;
export const searchRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("simulate"), input: irrigationSearchInput }).strict(),
  z.object({ action: z.literal("save"), input: irrigationSearchInput,
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/), name: z.string().trim().min(3).max(100) }).strict(),
]);
type Request = z.infer<typeof searchRequest>;
type Scope = { org: string; field: string; geometry: string };

function verifiedDigest(result: unknown, synthetic: boolean) {
  return fingerprint([irrigationSearchMethod, synthetic, result]);
}

export async function runIrrigationSearch(tx: SqlClient, scope: Scope, actor: string, request: Request) {
  const input = canonicalIrrigationInput(request.input);
  const [job] = (await tx.query(`select result->'forecast' as forecast,synthetic,season,digest from field_learning.pilot_reports
    where org_id=$1 and field_id=$2 and geometry=$3 and id=$4`, [scope.org, scope.field, scope.geometry, input.reportId])).rows;
  if (!job?.forecast) throw new DomainError("FORECAST_NOT_FOUND", "Bu parsel sınırı için kayıtlı tahmin bulunamadı.", 404);
  const synthetic = job.synthetic === true;
  const result = searchPilotIrrigation(job.forecast as PilotForecast, input);
  const digest = verifiedDigest(result, synthetic);
  if (request.action === "simulate") return { result, synthetic, fingerprint: digest };
  if (request.fingerprint !== digest)
    throw new DomainError("SEARCH_INPUT_CHANGED", "Kaydetmeden önce değişen takvimi yeniden hesapla.", 409);
  const identity = fingerprint([digest, scope.geometry, request.name]);
  const [record] = (await tx.query(`insert into field_learning.irrigation_searches
    (id,org_id,field_id,geometry,report_id,actor_id,method,digest,name,input,result)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb)
    on conflict(org_id,field_id,digest) do nothing returning id,name,created_at as "createdAt"`, [
    uid(), scope.org,scope.field,scope.geometry,input.reportId,actor,irrigationSearchMethod,identity,request.name,
    JSON.stringify({ request:input, forecastDigest:job.digest, season:job.season, fingerprint:digest, synthetic }), JSON.stringify(result),
  ])).rows;
  const saved = record ?? (await tx.query(`select id,name,created_at as "createdAt" from field_learning.irrigation_searches
    where org_id=$1 and field_id=$2 and digest=$3`, [scope.org,scope.field,identity])).rows[0];
  return { result, synthetic, fingerprint:digest, saved };
}

export async function listIrrigationSearches(tx: SqlClient, scope: Scope, parent: string) {
  return (await tx.query(`select id,name,method,report_id as "reportId",geometry,created_at as "createdAt",
      input->'request'->'horizon' as horizon,input->'synthetic' as synthetic,result #> '{scan,truncated}' as truncated
    from field_learning.irrigation_searches where org_id=$1 and field_id=$2 and report_id=$3
    order by created_at desc,id desc limit 20`, [scope.org,scope.field,parent])).rows;
}

export async function readIrrigationSearch(tx: SqlClient, scope: Scope, id: string, replay: boolean) {
  const [row] = (await tx.query(`select s.id,s.name,s.geometry,s.method,s.digest,s.created_at as "createdAt",s.input,s.result,
      p.digest as "sourceDigest",p.result->'forecast' as forecast
    from field_learning.irrigation_searches s join field_learning.pilot_reports p
      on (p.org_id,p.field_id,p.id)=(s.org_id,s.field_id,s.report_id)
    where s.org_id=$1 and s.field_id=$2 and s.id=$3`, [scope.org,scope.field,id])).rows;
  if (!row) throw new DomainError("SEARCH_NOT_FOUND", "Kayıtlı plan araması bulunamadı.", 404);
  const input = row.input as { request: z.infer<typeof irrigationSearchInput>; forecastDigest:string; fingerprint:string; synthetic:boolean };
  if (row.method === irrigationSearchMethod && (verifiedDigest(row.result,input.synthetic) !== input.fingerprint ||
      fingerprint([input.fingerprint,row.geometry,row.name]) !== row.digest))
    throw new DomainError("SEARCH_INTEGRITY", "Kayıtlı sonucun özeti doğrulanamadı.", 409);
  if (replay && (row.method !== irrigationSearchMethod || !row.forecast || row.sourceDigest !== input.forecastDigest))
    throw new DomainError("SEARCH_REPLAY_UNAVAILABLE", "Bu sürüm için yeniden hesaplama girdileri erişilemiyor.", 422);
  const replayVerified = replay ? verifiedDigest(searchPilotIrrigation(row.forecast as PilotForecast,input.request),input.synthetic) === input.fingerprint : null;
  return { id:row.id,name:row.name,geometry:row.geometry,method:row.method,createdAt:row.createdAt,
    currentGeometry:row.geometry===scope.geometry,input,result:row.result,replayVerified };
}
