import type { SqlClient } from "../../db/store";
import { DomainError } from "../../core/errors";
import { uid } from "../../organizations/service";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import type { BoundaryVersion, Season } from "./contracts";
import { filterCropSources } from "../crop-intelligence/source-lineage";
import { publishCropDecision } from "../crop-decisions/publisher";
import { activeReceipts } from "./coverage";
import { hybridContext } from "./hybrid-context";
import { freezeZoneAssessment, zoneWaterMethod } from "./model";
import type { ModelManifest, ZoneAssessment } from "./model";
import { databaseNow, receiptsAt, scopeKeys } from "./receipts";
import type { ZoneScope } from "./zones";

type Key={scope:ZoneScope;boundary:BoundaryVersion;season:Season};
const time=(key:string)=>`to_char(${key} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const identity=`id,as_of_day::text as "asOf",digest,method,result_digest as "resultDigest",
  ${time("created_at")} as "createdAt",${time("cutoff_at")} as cutoff,kind`;
type AssessmentEntry = {
  id:string; asOf:string; digest:string; method:string; resultDigest:string; createdAt:string; cutoff:string;
  kind:"current"|"historical";
};
export type SavedAssessment=AssessmentEntry & {manifest:ModelManifest; result:ZoneAssessment; sequence:number};

export async function saveAssessment(tx:SqlClient,key:Key,today:string,requested?:string) {
  const day=requested??today;
  const historical=day!==today;
  const floor=day<key.season.sowing||day<addDays(today,-730);
  if(day>today||(historical&&floor))
    throw new DomainError("ZONE_CUTOFF","Arşiv gününü sezon başlangıcı ile bugün arasında seç.",422);
  const now=await databaseNow(tx);
  const cutoff=historical ? day+"T23:59:59.999999Z" : now;
  if(historical&&(Date.parse(cutoff)<Date.parse(key.boundary.createdAt)))
    throw new DomainError("ZONE_CUTOFF_BOUNDARY","Bu bölge sınırı seçilen gün henüz kaydedilmemişti.",422);
  const all=await receiptsAt(tx,key,cutoff);
  const sources=key.season.cropConfiguration?(await filterCropSources(tx,key,all,cutoff)).receipts:activeReceipts(all,cutoff);
  const manifest:ModelManifest & {sequence:number} = {
    method:zoneWaterMethod,asOf:day,cutoff,season:key.season,
    boundary:{id:key.boundary.id,version:key.boundary.version,shapeDigest:key.boundary.shapeDigest,
      fieldRevision:key.boundary.fieldRevision,areaM2:key.boundary.areaM2},
    receipts:sources,sequence:all.at(-1)?.sequence??0,
    ...(key.season.cropConfiguration && {hybrid:await hybridContext(tx,key,addDays(day,-1),cutoff)}),
  };
  const {result,digest,resultDigest}=freezeZoneAssessment(manifest);
  const kind=historical?"historical":"current";
  const params=scopeKeys(key);
  const [saved]=(await tx.query(`insert into field_learning.zone_assessments
    (id,org_id,field_id,zone_id,boundary_id,season_id,as_of_day,cutoff_at,method,digest,result_digest,kind,manifest,result,created_by)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15)
    on conflict (season_id,kind,digest) do nothing
    returning ${identity},manifest,result`,
  [uid(),...params,day,cutoff,zoneWaterMethod,digest,resultDigest,kind,JSON.stringify(manifest),JSON.stringify(result),key.scope.actor])).rows;
  const [existing]=saved?[]:(await tx.query(`select ${identity},manifest,result from field_learning.zone_assessments
    where org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 and season_id=$5 and kind=$6 and digest=$7`,[...params,kind,digest])).rows;
  const assessment=asSaved((saved??existing)!);
  await publishCropDecision(tx,key,assessment);
  return assessment;
}

function asSaved(row:Record<string,unknown>) {
  const result=row as unknown as SavedAssessment;
  return {...result,sequence:Number((result.manifest as {sequence?:number}).sequence??0)};
}
export async function readAssessment(tx:SqlClient,key:Key,id?:string) {
  const filter=id?"and id=$6":"and kind='current' order by as_of_day desc,created_at desc,id desc limit 1";
  const [row]=(await tx.query(`select ${identity},manifest,result from field_learning.zone_assessments
    where org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 and season_id=$5 ${filter}`,
  [...scopeKeys(key),...(id?[id]:[])])).rows;
  if(!row&&id)throw new DomainError("ZONE_ASSESSMENT_NOT_FOUND","Bu sezon için değerlendirme bulunamadı.",404);
  return row?asSaved(row):null;
}

export async function assessmentList(tx:SqlClient,key:Key,start:number) {
  const limit=20;
  const records=(await tx.query(`select ${identity},result->>'status' as status,
      result #>> '{computed,mm}' as "depletionMm",result #>> '{computed,date}' as "computedDay",
      result #>> '{nextCheck,code}' as "nextCheck"
    from field_learning.zone_assessments
    where org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 and season_id=$5
    order by as_of_day desc,created_at desc,id desc limit $6 offset $7`,[...scopeKeys(key),limit+1,start])).rows;
  return {items:records.slice(0,limit),next:records.length>limit?start+limit:null};
}
export function replayAssessment(run:SavedAssessment) {
  if(run.method!==zoneWaterMethod)
    throw new DomainError("ZONE_METHOD_VERSION","Bu hesap sürümü yeniden çalıştırılamıyor.",422);
  const recalculated=freezeZoneAssessment(run.manifest);
  return {valid:run.digest===recalculated.digest&&run.resultDigest===recalculated.resultDigest&&
    run.resultDigest===fingerprint(run.result),resultDigest:recalculated.resultDigest,method:run.method};
}
