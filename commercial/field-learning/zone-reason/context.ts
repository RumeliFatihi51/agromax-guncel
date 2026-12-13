import type { SqlClient } from "../../db/store";
import type { BoundaryVersion,Season } from "../zone-twin/contracts";
import type { ZoneScope } from "../zone-twin/zones";
import { readZoneSatellite } from "../zone-twin/satellite";
import { zoneEvidencePacket } from "../zone-twin/evidence";
import { replayAssessment } from "../zone-twin/assessments";
import type { SavedAssessment } from "../zone-twin/assessments";
import { activeReceipts, soilAt } from "../zone-twin/coverage";
import { receiptsAt } from "../zone-twin/receipts";
import { classifyMoisture } from "../zone-twin/model";
import { DomainError } from "../../core/errors";
import { addDays } from "../water-pilot";
import { fingerprint } from "../../terra-brain/kernel";
import { reasoningMethod } from "./contracts";
import type { Check,Manifest,Reading,Satellite,WaterContext } from "./contracts";
import { interiorSite } from "./interior-site";

export type ReasonScope={scope:ZoneScope;boundary:BoundaryVersion;season:Season};
export const reasonKeys=(key:ReasonScope)=>[key.scope.org,key.scope.field,key.scope.zone,key.boundary.id,key.season.id];
const maxChecks=100;
const validTime=(time:string)=>Number.isFinite(Date.parse(time));
const micros=(stamp:string)=>Number((stamp.match(/\.(\d+)(?:Z|[+-])/i)?.[1]??"").padEnd(6,"0").slice(3,6));
export const chronological=(a:string,b:string)=>Date.parse(a)-Date.parse(b)||micros(a)-micros(b);
export const dateOf=(stamp:string)=>stamp.slice(0,10);
const end=(day:string)=>day+"T23:59:59.999999Z";
export const spanDays=(a:string,b:string)=>Math.round((Date.parse(b)-Date.parse(a))/86400000);
const after=(stamp:string,cutoff:string)=>!validTime(stamp)||chronological(stamp,cutoff)>0;
export const knownAt=(stamp:string,cutoff:string)=>!after(stamp,cutoff);

export function knownReadings(manifest:Manifest) {
  return manifest.readings.filter(row=>knownAt(row.recordedAt,manifest.cutoff)&&row.date<manifest.observedThrough);
}
export const boundedRange=(start:string,preferred:string)=>start>preferred?start:preferred;

export const checkColumns=`id,run_id as run,protocol,target as proposed,control_target as "referencePoint",observed_on::text as day,state,payload,
  to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt",
  to_char(closed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "closedAt"`;

export async function retainedChecks(tx:SqlClient,key:ReasonScope,cutoff:string) {
  const q=await tx.query(`select ${checkColumns} from field_learning.zone_reason_checks
    where org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 and season_id=$5
      and created_at<=$6::timestamptz order by created_at desc,id desc limit $7`,
  [...reasonKeys(key),cutoff,maxChecks+1]);
  const rows=q.rows.slice(0,maxChecks) as unknown as Check[];
  return {checks:rows.map(row=>row.closedAt&&after(row.closedAt,cutoff)?{
    ...row,state:"open" as const,day:null,payload:null,closedAt:null,
  }:row),truncated:q.rows.length>maxChecks};
}

function rootContext(run:SavedAssessment):WaterContext {
  const {result}=run;
  const budget=result.budget?.rows??[];
  const byDate=new Map(budget.map(row=>[row.date,row]));
  return {
    assessment:run.id,asOf:run.asOf,computedDate:result.computed?.date??null,
    depletionMm:result.computed?.mm??null,thresholdMm:result.bounds?.thresholdMm??null,
    capacityMm:result.bounds?.capacityMm??null,depthCm:result.bounds?.rootDepthCm??null,
    anchorId:result.anchor?.id??null,soilId:result.bounds?.reference.id??null,
    sampleCount:result.anchor?.survey?.count??(result.anchor?1:0),
    complete:result.status==="calculated"&&result.computed?.kind==="model"&&result.budget?.verified===true,
    anomaly:result.budget?.verified===false,
    daily:result.waterDays.slice(-35).flatMap(row=>{
      const detail=byDate.get(row.date);
      return detail?[{
        date:row.date,depletionMm:row.depletionMm,effectiveRainMm:detail.effectiveRainMm,grossMm:row.grossIrrigationMm,
        netMm:row.netIrrigationMm,drainageMm:row.drainageMm,stressed:row.stressed,
        weatherIds:detail.refs.weather,irrigationIds:detail.refs.irrigation,
      }]:[];
    }),
  };
}

async function independentReadings(tx:SqlClient,key:ReasonScope,cutoff:string,through:string,water:WaterContext) {
  const all=activeReceipts(await receiptsAt(tx,key,cutoff),cutoff);
  const observations:Reading[]=[];
  for(const receipt of all) {
    const {moisture}=receipt.input;
    const {evidence}=receipt;
    if(receipt.kind!=="moisture"||!moisture||!evidence||moisture.date<addDays(through,-21)||receipt.id===water.anchorId)continue;
    const soil=soilAt(all,moisture.date);
    if(soil.state!=="present"||soil.source.id!==water.soilId)continue;
    const outcome=classifyMoisture(receipt,{source:soil.source,soil:soil.value},key.season.sowing,through);
    if(outcome.state!=="usable")continue;
    const {reading}=outcome;
    observations.push({id:receipt.id,date:moisture.date,point:reading.point,
      depletionMm:reading.mm,depthCm:soil.value.rootDepthCm,sampleCount:reading.survey?.count??1,
      recordedAt:receipt.createdAt,digest:receipt.digest,label:evidence.name});
  }
  return observations.sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id)).slice(-80);
}

export function usableScenes(satellite:Satellite) {
  const used=new Set<string>();
  return satellite.shots.flatMap(shot=>{
    const scene=shot.frames.at(-1);
    const key=scene?.scene??scene?.analysis??null;
    if(!key||!shot.day||used.has(key))return [];
    used.add(key);
    return [{...shot,key,day:shot.day}];
  }).sort((a,b)=>b.day.localeCompare(a.day)||a.key.localeCompare(b.key));
}
function stableCutoff(run:SavedAssessment,requested:boolean,now:string,today:string) {
  if(!requested||run.asOf===today&&run.kind==="current")return now;
  return chronological(run.cutoff,now)>0?now:run.cutoff;
}

export async function makeManifest(tx:SqlClient,key:ReasonScope,run:SavedAssessment,now:string,explicit:boolean) {
  if(!replayAssessment(run).valid)throw new DomainError("REASON_BALANCE_INVALID","Saklanan su hesabının girdileri tekrar doğrulanmalı.",422);
  if(after(run.cutoff,now))throw new DomainError("REASON_BALANCE_TIME","Su hesabı gelecekte kaydedilmiş görünüyor.",422);
  const cutoff=stableCutoff(run,explicit,now,dateOf(now));
  const through=dateOf(cutoff);
  const beginning=boundedRange(key.season.sowing,addDays(through,-35));
  const [satellite,history]=await Promise.all([
    readZoneSatellite(tx,key.scope,key.boundary,beginning,through,cutoff,true),
    retainedChecks(tx,key,cutoff),
  ]);
  const packet=zoneEvidencePacket(key.boundary,run,satellite);
  const water=rootContext(run);
  const profiles=await independentReadings(tx,key,cutoff,addDays(through,-1),water);
  const point=interiorSite(key.boundary.shape);
  const manifest:Manifest={method:reasoningMethod,scope:{field:key.scope.field,zone:key.scope.zone,boundary:key.boundary.id,
    season:key.season.id,fieldRevision:key.boundary.fieldRevision,areaM2:key.boundary.areaM2,cropProfile:key.season.profile,name:key.boundary.name},
    observedThrough:through,cutoff,assessment:run.id,assessmentDigest:run.resultDigest,
    boundary:{shape:key.boundary.shape,shapeDigest:key.boundary.shapeDigest,areaM2:key.boundary.areaM2,origin:key.boundary.origin},season:key.season,
    packet,satellite,water,readings:profiles,checks:history.checks,nextPoint:point,
    truncated:{checks:history.truncated,satellite:satellite.truncated}};
  return manifest;
}

export function reasonIdentity(manifest:Manifest) {
  const {cutoff,packet,satellite,checks,...rest}=manifest;
  const {cutoff:scanClock,...satelliteData}=satellite;
  // Opening the same site's work order changes availability, while evidence changes on closure.
  return fingerprint({...rest,checks:checks.filter(row=>row.state!=="open"),packet,satellite:satelliteData});
}

export function observationWindow(check:Check,day:string,now:string,season:Season) {
  const today=dateOf(now);
  const lower=boundedRange(season.sowing,dateOf(check.createdAt));
  if(day<lower||day>today||spanDays(dateOf(check.createdAt),day)>14||today>addDays(dateOf(check.createdAt),21))
    throw new DomainError("REASON_OBSERVATION_DATE","Saha kaydı, açılışı izleyen 14 gün içinde olmalı ve 21 gün içinde girilmeli.",422);
}

export function earlierWindow(runDate:string,now:string) {
  return spanDays(runDate,dateOf(now))>=0&&spanDays(runDate,dateOf(now))<=2;
}
