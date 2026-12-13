import type { SqlClient } from "../../db/store";
import { DomainError } from "../../core/errors";
import { uid } from "../../organizations/service";
import { fingerprint } from "../../terra-brain/kernel";
import { readAssessment, saveAssessment } from "../zone-twin/assessments";
import { databaseNow, latestInputSequence } from "../zone-twin/receipts";
import { chronological,dateOf,makeManifest,reasonIdentity,reasonKeys } from "./context";
import type { ReasonScope } from "./context";
import { reasoningMethod } from "./contracts";
import type { Manifest } from "./contracts";
import { freezeReasoning } from "./engine";
import type { ReasonResult } from "./engine";

export type StoredRun={
  id:string;method:string;day:string;cutoff:string;digest:string;resultDigest:string;assessment:string;createdAt:string;
  manifest:Manifest;result:ReasonResult;
};
const time=(column:string)=>`to_char(${column} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const base=`id,method,as_of_day::text as day, ${time("cutoff_at")} as cutoff,digest,
  result_digest as "resultDigest",assessment_id as assessment,${time("created_at")} as "createdAt"`;
const columns=`${base},manifest,result`;
const where="org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 and season_id=$5";
const fail=(code:string,message:string,status=422)=>new DomainError(code,message,status);
const stored=(value:Record<string,unknown>)=>value as unknown as StoredRun;

export async function getReason(tx:SqlClient,key:ReasonScope,id:string) {
  const [record]=(await tx.query(`select ${columns} from field_learning.zone_reason_runs where ${where} and id=$6`,
    [...reasonKeys(key),id])).rows;
  if(!record)throw fail("REASON_NOT_FOUND","Bölge nedeni incelemesi bulunamadı.",404);
  return stored(record);
}

export async function saveReason(tx:SqlClient,key:ReasonScope,now:string,id?:string) {
  let assessment=await readAssessment(tx,key,id);
  if(!assessment)throw fail("REASON_ASSESSMENT_REQUIRED","İncelemeye başlamadan önce bu bölgenin su hesabını kaydet.");
  let cutoff=now;
  if(!id&&(assessment.asOf!==dateOf(now)||assessment.sequence!==await latestInputSequence(tx,key))) {
    assessment=await saveAssessment(tx,key,dateOf(now));
    cutoff=await databaseNow(tx);
  }
  const manifest=await makeManifest(tx,key,assessment,cutoff,Boolean(id));
  const digest=reasonIdentity(manifest);
  const params=reasonKeys(key);
  const {result,resultDigest}=freezeReasoning(manifest);
  const [inserted]=(await tx.query(`insert into field_learning.zone_reason_runs
    (id,org_id,field_id,zone_id,boundary_id,season_id,assessment_id,method,as_of_day,cutoff_at,digest,result_digest,manifest,result,created_by)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15) on conflict(season_id,digest) do nothing
    returning ${columns}`,
  [uid(),...params,assessment.id,reasoningMethod,manifest.observedThrough,manifest.cutoff,digest,resultDigest,
    JSON.stringify(manifest),JSON.stringify(result),key.scope.actor])).rows;
  if(inserted)return stored(inserted);
  const [existing]=(await tx.query(`select ${columns} from field_learning.zone_reason_runs where ${where} and digest=$6`,
    [...params,digest])).rows;
  return stored(existing!);
}

export async function listReasons(tx:SqlClient,key:ReasonScope,limit:number,offset:number) {
  const records=(await tx.query(`select ${base},result->'summary' as summary,
       result #>> '{planning,mode}' as "planningMode"
    from field_learning.zone_reason_runs where ${where}
    order by created_at desc,id desc limit $6 offset $7`,[...reasonKeys(key),limit+1,offset])).rows;
  return {items:records.slice(0,limit),next:records.length>limit?offset+limit:null};
}

export async function firstReason(tx:SqlClient,key:ReasonScope) {
  const records=(await tx.query(`select ${columns} from field_learning.zone_reason_runs
    where ${where} order by cutoff_at desc,id desc limit 1`,reasonKeys(key))).rows;
  return records[0]?stored(records[0]):null;
}

export async function liveReason(tx:SqlClient,key:ReasonScope,now:string) {
  const candidate=await firstReason(tx,key);
  const current=await readAssessment(tx,key);
  const sameDay=Boolean(candidate&&current&&candidate.assessment===current.id&&candidate.day===dateOf(now)&&current.asOf===dateOf(now));
  const active=Boolean(sameDay&&current!.sequence===await latestInputSequence(tx,key)&&
    reasonIdentity(await makeManifest(tx,key,current!,now,false))===candidate!.digest);
  return {run:candidate,currentAssessment:current?.id??null,active};
}

export function verifyReason(run:StoredRun) {
  const available=run.method===reasoningMethod&&run.manifest.method===reasoningMethod;
  if(!available)throw fail("REASON_METHOD_UNAVAILABLE","Bu neden modeli sürümü yeniden çalıştırılamıyor.");
  const {resultDigest}=freezeReasoning(run.manifest);
  return {valid:run.digest===reasonIdentity(run.manifest)&&resultDigest===run.resultDigest&&
    run.resultDigest===fingerprint(run.result),digest:run.digest,resultDigest};
}

export function compareReasonRuns(before:StoredRun,after:StoredRun) {
  if(before.id===after.id||chronological(before.cutoff,after.cutoff)>0)
    throw fail("REASON_ORDER","Geçmiş karşılaştırması için önceki bir inceleme seç.");
  const beforeIds=new Map(before.result.signals.map(row=>[row.id,row]));
  const afterIds=new Map(after.result.signals.map(row=>[row.id,row]));
  const fromSources=new Set(before.result.sources.map(row=>row.id));
  const formerGaps=new Set(before.result.gaps.map(row=>row.code+"/"+row.from+"/"+row.through));
  const currentGaps=new Set(after.result.gaps.map(row=>row.code+"/"+row.from+"/"+row.through));
  const changes=after.result.hypotheses.flatMap(row=>{
    const previous=before.result.hypotheses.find(value=>value.key===row.key);
    if(!previous||previous.state===row.state&&JSON.stringify(previous.signalIds)===JSON.stringify(row.signalIds))return [];
    return [{key:row.key,previous:previous.state,current:row.state,
      previousExplanation:previous.explanation,currentExplanation:row.explanation,
      added:row.signalIds.filter(id=>!beforeIds.has(id)),retired:previous.signalIds.filter(id=>!afterIds.has(id))}];
  });
  const payload={before:{id:before.id,cutoff:before.cutoff},after:{id:after.id,cutoff:after.cutoff},changes,
    sourceAdditions:after.result.sources.filter(row=>!fromSources.has(row.id)),
    newGaps:after.result.gaps.filter(row=>!formerGaps.has(row.code+"/"+row.from+"/"+row.through)),
    closedGaps:before.result.gaps.filter(row=>!currentGaps.has(row.code+"/"+row.from+"/"+row.through)),
    priorityBefore:before.result.summary.nextProtocol,priorityAfter:after.result.summary.nextProtocol};
  return {...payload,digest:fingerprint(payload)};
}
