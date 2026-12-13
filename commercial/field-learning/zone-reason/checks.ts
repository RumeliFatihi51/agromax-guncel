import type { SqlClient } from "../../db/store";
import { DomainError } from "../../core/errors";
import { uid } from "../../organizations/service";
import { assertSamplePoint } from "../zone-twin/geometry";
import { activeReceipts,soilAt } from "../zone-twin/coverage";
import { classifyMoisture } from "../zone-twin/model";
import { receiptsAt } from "../zone-twin/receipts";
import { readZoneSatellite } from "../zone-twin/satellite";
import { addDays } from "../water-pilot";
import type { Check,Observation,Protocol,ReceiptProof } from "./contracts";
import { recordCheckInput } from "./contracts";
import type { ReasonScope } from "./context";
import { checkColumns,chronological,dateOf,earlierWindow,observationWindow,reasonKeys,retainedChecks,spanDays,usableScenes } from "./context";
import { getReason, liveReason } from "./storage";
import { protocolCatalog } from "./protocols";
import { decisionPolicy } from "./signals";
import type { z } from "zod";

type Intake=z.infer<typeof recordCheckInput>;
const where="org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 and season_id=$5";
const fail=(code:string,message:string,status=422)=>new DomainError(code,message,status);
const fromRecord=(item:Record<string,unknown>)=>item as unknown as Check;

export async function readCheck(tx:SqlClient,key:ReasonScope,id:string) {
  const [row]=(await tx.query(`select ${checkColumns} from field_learning.zone_reason_checks where ${where} and id=$6`,
    [...reasonKeys(key),id])).rows;
  if(!row)throw fail("REASON_CHECK_NOT_FOUND","Saha kontrolü bulunamadı.",404);
  return fromRecord(row);
}
export async function beginCheck(tx:SqlClient,key:ReasonScope,runId:string,protocol:Protocol,cutoff:string) {
  const run=await getReason(tx,key,runId);
  const newest=await liveReason(tx,key,cutoff);
  if(!newest.active||!earlierWindow(run.day,cutoff))
    throw fail("REASON_STALE_RUN","Güncel su hesabıyla yeni bir neden incelemesi oluştur.",409);
  if(newest.run?.id!==runId)throw fail("REASON_STALE_RUN","Saha kontrolünü güncel incelemeden seç.",409);
  const pick=run.result.recommendations.find(item=>item.protocol===protocol);
  if(!pick)throw fail("REASON_PROTOCOL_NOT_OFFERED","Bu incelemenin ölçüm öncelikleri arasında bulunamadı.");
  const recent=(await retainedChecks(tx,key,cutoff)).checks.find(row=>row.protocol===protocol&&row.state==="open"&&
    spanDays(dateOf(row.createdAt),dateOf(cutoff))<=14);
  if(recent)return recent;
  if(protocolCatalog[protocol].scope==="point"&&(!pick.target))
    throw fail("REASON_POINT_REQUIRED","Saha kontrolü için sınır içinde geçerli bir nokta gerekli.");
  const params=reasonKeys(key);
  const [record]=(await tx.query(`insert into field_learning.zone_reason_checks
    (id,org_id,field_id,zone_id,boundary_id,season_id,run_id,protocol,target,control_target,recorded_by)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11) on conflict(run_id,protocol) do nothing returning ${checkColumns}`,
  [uid(),...params,runId,protocol,JSON.stringify(pick.target),
    JSON.stringify(protocol==="paired_cover"?run.result.imagery.site.control:null),key.scope.actor])).rows;
  if(record)return fromRecord(record);
  const [previous]=(await tx.query(`select ${checkColumns} from field_learning.zone_reason_checks
    where ${where} and run_id=$6 and protocol=$7`,[...params,runId,protocol])).rows;
  return fromRecord(previous!);
}

async function receiptProof(tx:SqlClient,key:ReasonScope,check:Check,input:Extract<Intake,{receipt:string}>,cutoff:string):Promise<ReceiptProof> {
  const {receipt:target,type}=input;
  const date=input.type==="application_log"?input.appliedOn:input.date;
  if(date>input.date)throw fail("REASON_RECEIPT_DAY","Sulama günü saha kontrolünden sonra olamaz.");
  const active=activeReceipts(await receiptsAt(tx,key,cutoff),cutoff);
  const row=active.find(item=>item.id===target);
  if(!row?.evidence||chronological(row.createdAt,check.createdAt)<0)
    throw fail("REASON_RECEIPT_SCOPE","Kontrol açıldıktan sonra kaydedilmiş, etkin bir bölge kaydı seç.");
  const trace={id:row.id,name:row.evidence.name,digest:row.digest,kind:type,day:date,recordedAt:row.createdAt};
  if(type==="application_log") {
    const application=row.kind==="irrigation"?row.input.irrigation?.find(item=>item.date===date):null;
    if(!application)throw fail("REASON_RECEIPT_DAY","Uygulama kaydında seçilen sulama günü bulunmuyor.");
    return {...trace,bound:null,location:null,sampleCount:0,depletionMm:null,grossMm:application.grossMm};
  }
  const profile=soilAt(active,date);
  if(row.kind!=="moisture"||row.input.moisture?.date!==date||profile.state!=="present"||date>=dateOf(cutoff))
    throw fail("REASON_RECEIPT_DAY","Tamamlanmış bir güne ait kök profili ve ilgili toprak sürümü gerekli.");
  const measured=classifyMoisture(row,{soil:profile.value,source:profile.source},key.season.sowing,addDays(dateOf(cutoff),-1));
  if(measured.state!=="usable")
    throw fail("REASON_RECEIPT_SHALLOW","Bu ölçüm kayıtlı kök derinliğini ve gün sonu koşulunu karşılamıyor.");
  return {...trace,bound:profile.value.rootDepthCm,depletionMm:measured.reading.mm,
    location:measured.reading.point,sampleCount:measured.reading.survey?.count??1};
}

export function metresBetween(a:[number,number],b:[number,number]) {
  const latitude=(a[1]+b[1])/2*Math.PI/180;
  return Math.hypot((a[0]-b[0])*111320*Math.cos(latitude),(a[1]-b[1])*111130);
}
async function interpretCheck(tx:SqlClient,key:ReasonScope,check:Check,input:Intake,cutoff:string):Promise<Observation> {
  if(input.type==="root_profile"||input.type==="application_log") {
    return {type:input.type,receipt:await receiptProof(tx,key,check,input,cutoff)};
  }
  if(input.type==="clear_image") {
    const issued=await getReason(tx,key,check.run);
    const result=await readZoneSatellite(tx,key.scope,key.boundary,dateOf(check.createdAt),dateOf(cutoff),cutoff);
    const match=usableScenes(result).find(row=>row.id===input.scene&&row.day===input.date);
    const known=match&&usableScenes(issued.manifest.satellite).some(row=>row.key===match.key);
    if(!match||known||!match.observation||match.observation.state==="limited"||
      (match.observation.coverage??0)<decisionPolicy.validCoverage)
      throw fail("REASON_IMAGE_SCOPE","Daha önce kullanılmamış, yeterli ortak kapsamı olan bir görüntü seç.");
    return {type:input.type,scene:input.scene,day:match.day,key:match.key};
  }
  if(input.type==="paired_cover") {
    const {target,control,targetCover,controlCover,method}=input;
    assertSamplePoint(key.boundary.shape,target);
    assertSamplePoint(key.boundary.shape,control);
    if(metresBetween(target,control)<3)throw fail("REASON_SAME_SITE","İki örnek noktası en az 3 metre ayrı olmalı.");
    return {type:input.type,target,control,targetCover,controlCover,method};
  }
  assertSamplePoint(key.boundary.shape,input.point);
  if(input.type==="standing_water") {
    return {type:input.type,point:input.point,result:input.result};
  }
  return {type:input.type,point:input.point,stage:input.stage,documentedExpected:input.documentedExpected,source:input.source};
}

export async function publishCheck(tx:SqlClient,key:ReasonScope,id:string,input:Intake,cutoff:string) {
  const check=await readCheck(tx,key,id);
  if(check.state!=="open")throw fail("REASON_CHECK_CLOSED","Bu saha kontrolü tamamlandı veya kapatıldı.",409);
  if(check.protocol!==input.type)throw fail("REASON_PROTOCOL_MISMATCH","Gözlem, seçilen saha kontrolünün yöntemiyle eşleşmeli.");
  observationWindow(check,input.date,cutoff,key.season);
  const observation=await interpretCheck(tx,key,check,input,cutoff);
  const proof="receipt" in observation?observation.receipt.id:observation.type==="clear_image"?observation.key:null;
  const proofPath="receipt" in observation?"{observation,receipt,id}":"{observation,key}";
  const used=proof&&(await tx.query(`select id from field_learning.zone_reason_checks
    where ${where} and state='observed' and payload #>> $6::text[]=$7 limit 1`,[...reasonKeys(key),proofPath,proof])).rows.length;
  if(used)throw fail("REASON_DUPLICATE_PROOF","Bu kaynak zaten bu bölgedeki bir saha kontrolüne bağlanmış.",409);
  const [record]=(await tx.query(`update field_learning.zone_reason_checks set
    state='observed',observed_on=$7::date,observer_id=$8,closed_at=clock_timestamp(),payload=$9::jsonb
    where ${where} and id=$6 and state='open' returning ${checkColumns}`,
  [...reasonKeys(key),id,input.date,key.scope.actor,JSON.stringify({note:input.note,observation})])).rows;
  if(!record)throw fail("REASON_CHECK_CLOSED","Saha kontrolü başka bir işlemle kapatıldı.",409);
  return fromRecord(record);
}
export async function cancelCheck(tx:SqlClient,key:ReasonScope,id:string,note:string) {
  const params=reasonKeys(key);
  const [record]=(await tx.query(`update field_learning.zone_reason_checks set
    state='canceled',closed_at=clock_timestamp(),observer_id=$7,payload=$8::jsonb
    where ${where} and id=$6 and state='open' returning ${checkColumns}`,
  [...params,id,key.scope.actor,JSON.stringify({note})])).rows;
  if(!record)throw fail("REASON_CHECK_CLOSED","Yalnız açık kontroller iptal edilebilir.",409);
  return fromRecord(record);
}

async function redeemedProof(tx:SqlClient,key:ReasonScope) {
  const results=await tx.query(`select payload #>> '{observation,receipt,id}' as receipt,
    payload #>> '{observation,key}' as scene from field_learning.zone_reason_checks
    where ${where} and state='observed' and protocol in ('clear_image','root_profile','application_log')`,reasonKeys(key));
  return {
    receipts:new Set(results.rows.flatMap(row=>typeof row.receipt==="string"?[row.receipt]:[])),
    scenes:new Set(results.rows.flatMap(row=>typeof row.scene==="string"?[row.scene]:[])),
  };
}

export async function availableProof(tx:SqlClient,key:ReasonScope,check:Check,cutoff:string) {
  if(check.state!=="open"||!["root_profile","application_log","clear_image"].includes(check.protocol))return [];
  const redeemed=await redeemedProof(tx,key);
  if(check.protocol==="clear_image") {
    const issued=await getReason(tx,key,check.run);
    const sources=await readZoneSatellite(tx,key.scope,key.boundary,dateOf(check.createdAt),dateOf(cutoff),cutoff);
    return usableScenes(sources).filter(row=>!redeemed.scenes.has(row.key)&&row.observation&&row.observation.state!=="limited"&&
      (row.observation.coverage??0)>=decisionPolicy.validCoverage&&
      !usableScenes(issued.manifest.satellite).some(old=>old.key===row.key))
      .map(row=>({id:row.id,day:row.day,label:row.provider??"Uydu görüntüsü",through:row.day,
        evidence:{coverage:row.observation!.coverage,pixels:row.observation!.comparablePixels}}));
  }
  if(check.protocol!=="root_profile"&&check.protocol!=="application_log")return [];
  const receipts=activeReceipts(await receiptsAt(tx,key,cutoff),cutoff);
  const firstDay=dateOf(check.createdAt);
  type ProofOption={id:string;day:string;label:string;through:string;
    evidence:{depthCm:number;sampleCount:number;depletionMm:number}|{days:{date:string;grossMm:number}[]}};
  const recentThrough=addDays(dateOf(cutoff),-1);
  const entries=receipts.filter(row=>row.evidence&&!redeemed.receipts.has(row.id)&&
    chronological(row.createdAt,check.createdAt)>=0).flatMap((row):ProofOption[]=>{
    const moisture=row.input.moisture;
    if(check.protocol==="root_profile"&&row.kind==="moisture"&&moisture&&moisture.date>=firstDay) {
      if(spanDays(firstDay,moisture.date)>14)return [];
      const profile=soilAt(receipts,moisture.date);
      if(profile.state!=="present")return [];
      const measured=classifyMoisture(row,{soil:profile.value,source:profile.source},key.season.sowing,recentThrough);
      if(measured.state!=="usable")return [];
      return [{id:row.id,day:moisture.date,label:row.evidence!.name,through:moisture.date,
        evidence:{depthCm:profile.value.rootDepthCm,sampleCount:measured.reading.survey?.count??1,depletionMm:measured.reading.mm}}];
    }
    if(check.protocol==="application_log"&&row.kind==="irrigation"&&row.input.irrigation?.length) {
      const days=row.input.irrigation.filter(value=>value.date<=recentThrough);
      if(days.length)return [{id:row.id,day:days[0]!.date,label:row.evidence!.name,through:days.at(-1)!.date,evidence:{days}}];
    }
    return [];
  });
  return entries.slice(-40).reverse();
}
