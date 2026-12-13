import type { SqlClient } from "../../db/store";
import { DomainError } from "../../core/errors";
import { uid } from "../../organizations/service";
import { fingerprint } from "../../terra-brain/kernel";
import { readAssessment } from "../zone-twin/assessments";
import { handoffVersion } from "./contracts";
import { scenarioContext } from "./scenario-context";
import { dateOf,reasonKeys } from "./context";
import type { ReasonScope } from "./context";
import { getReason,liveReason,verifyReason } from "./storage";
import type { StoredRun } from "./storage";

type Choice="inspect"|"compare_water_options";
type Handoff=ReturnType<typeof handoffDocument>;
type Stored={id:string;digest:string;createdAt:string;payload:Handoff};
const columns=`id,digest,payload,to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt"`;
const where="org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 and season_id=$5";
const fail=(code:string,message:string,status=409)=>new DomainError(code,message,status);

function handoffDocument(key:ReasonScope,run:StoredRun,choice:Choice,reason:string,actor:string,scenario:ReturnType<typeof scenarioContext>) {
  const {result,manifest}=run;
  // Stage 3 can resolve these references in the same tenant and apply its own cost assumptions.
  const signalIds=result.hypotheses.filter(row=>row.state==="supported").flatMap(row=>row.signalIds);
  const support=new Set(signalIds);
  const evidenceIds=[...new Set(result.signals.filter(item=>support.has(item.id)&&item.side==="supports")
    .flatMap(item=>item.referenceIds))].sort();
  return {version:handoffVersion,
    scope:{field:key.scope.field,zone:key.scope.zone,boundary:key.boundary.id,season:key.season.id,
      fieldRevision:key.scope.fieldRevision,areaM2:key.boundary.areaM2,profile:key.season.profile,shapeDigest:key.boundary.shapeDigest},
    study:{reasoningId:run.id,reasoningDigest:run.resultDigest,assessmentId:run.assessment,assessmentDigest:manifest.assessmentDigest,
      cutoff:run.cutoff,asOf:run.day,packetDigest:manifest.packet.digest},
    decision:{action:choice,reason,actor,mode:result.planning.mode,limitations:result.planning.blocks,leading:result.summary.leading,
      proposedProtocol:result.summary.nextProtocol,proposedPoint:result.recommendations[0]?.target??null},
    water:{depletionMm:manifest.water.depletionMm,thresholdMm:manifest.water.thresholdMm,capacityMm:manifest.water.capacityMm,
      rootDepthCm:manifest.water.depthCm,referenceDate:manifest.water.computedDate},
    scenario,
    facts:{evidenceIds,signals:signalIds,missing:result.gaps.map(row=>({code:row.code,from:row.from,through:row.through}))},
  } as const;
}

async function confirmedLatest(tx:SqlClient,key:ReasonScope,run:StoredRun,now:string) {
  const current=await liveReason(tx,key,now);
  return current.active&&current.run?.id===run.id&&verifyReason(run).valid;
}

export async function prepareHandoff(tx:SqlClient,key:ReasonScope,
  request:{run:string;action:Choice;reason:string;expected:string},now:string) {
  const run=await getReason(tx,key,request.run);
  if(request.expected!==run.resultDigest||!await confirmedLatest(tx,key,run,now))
    throw fail("REASON_HANDOFF_STALE","Bölge verisi veya inceleme sürümü değişti. Neden analizini yenile.");
  if(request.action==="compare_water_options"&&run.result.planning.mode!=="scenario_ready")
    throw fail("REASON_HANDOFF_NEEDS_DATA","Maliyetli sulama seçenekleri için saha kanıtını tamamla.",422);
  if(request.action==="inspect"&&!run.result.summary.nextProtocol)
    throw fail("REASON_HANDOFF_NO_ACTION","Bu incelemede açık bir saha kontrolü bulunamadı.",422);
  const assessment=await readAssessment(tx,key,run.assessment);
  if(!assessment)throw fail("REASON_HANDOFF_ASSESSMENT","Bağlı su hesabı bulunamadı.",404);
  const payload=handoffDocument(key,run,request.action,request.reason,key.scope.actor,scenarioContext(run,assessment,key.boundary.areaM2));
  const digest=fingerprint(payload);
  const args=reasonKeys(key);
  const [item]=(await tx.query(`insert into field_learning.zone_reason_handoffs
    (id,org_id,field_id,zone_id,boundary_id,season_id,reasoning_id,digest,payload,created_by)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10) on conflict(season_id,digest) do nothing returning ${columns}`,
  [uid(),...args,run.id,digest,JSON.stringify(payload),key.scope.actor])).rows;
  if(item)return item as unknown as Stored;
  const [existing]=(await tx.query(`select ${columns} from field_learning.zone_reason_handoffs where ${where} and digest=$6`,[...args,digest])).rows;
  return existing as unknown as Stored;
}

export async function handoffList(tx:SqlClient,key:ReasonScope) {
  const results=await tx.query(`select id,digest,payload #>> '{decision,action}' as action,
    payload #>> '{study,reasoningId}' as run,payload #>> '{decision,mode}' as mode,created_at as "createdAt"
    from field_learning.zone_reason_handoffs where ${where} order by created_at desc,id desc limit 30`,reasonKeys(key));
  return results.rows;
}

export async function readHandoff(tx:SqlClient,key:ReasonScope,id:string,now:string,live:boolean) {
  const [item]=(await tx.query(`select ${columns} from field_learning.zone_reason_handoffs where ${where} and id=$6`,[...reasonKeys(key),id])).rows;
  if(!item)throw fail("REASON_HANDOFF_NOT_FOUND","Karar paketi bulunamadı.",404);
  const state=item as unknown as Stored;
  const verified=fingerprint(state.payload)===state.digest;
  const {study,scope}=state.payload;
  const correctVersion=state.payload.version===handoffVersion&&scope.boundary===key.boundary.id&&scope.shapeDigest===key.boundary.shapeDigest;
  const run=await getReason(tx,key,study.reasoningId);
  const active=Boolean(verified&&correctVersion&&live&&run.day===dateOf(now)&&study.reasoningDigest===run.resultDigest&&
    await confirmedLatest(tx,key,run,now));
  return {...state,verified,active,eligibleForPlanning:active&&state.payload.decision.action==="compare_water_options"};
}
