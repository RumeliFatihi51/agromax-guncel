import type { SqlClient } from "../../db/store";
import { DomainError } from "../../core/errors";
import { uid } from "../../organizations/service";
import { fingerprint, weather } from "../../terra-brain/kernel";
import { activeDatasetAt } from "../dataset-correction-store";
import { addDays } from "../water-pilot";
import type { BoundaryVersion, DataReference, ModelInput, Receipt, Season, Settings, ZoneInput } from "./contracts";
import { normalizeZoneInput, verifyReplacement } from "./intake";
import { classifyMoisture, zoneCropProfile } from "./model";
import { activeReceipts, soilAt } from "./coverage";
import type { ZoneScope } from "./zones";

import { makeCropConfiguration, type ResearchSeasonInput } from "../crop-intelligence/catalog";

const maxReceipts=1400;
type Key = {scope:ZoneScope; boundary:BoundaryVersion; season:Season};
const seasonColumns=`id, zone_id as zone, boundary_id as boundary, sowing_day::text as sowing,crop_profile as profile,profile_config as "cropConfiguration"`;
const receiptColumns=`id,sequence,kind,replaces_id as replaces,original_digest as digest,payload,
  to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt"`;
export const scopeKeys=(key:Key)=>[key.scope.org,key.scope.field,key.scope.zone,key.boundary.id,key.season.id];

function fromRow(row:Record<string,unknown>) {
  const {payload,...identity}=row;
  return {...payload as object,...identity} as Receipt;
}
const problem=(code:string,message:string,status=409)=>new DomainError(code,message,status);

function seasonRecord(row:Record<string,unknown>):Season {
  const {cropConfiguration,...stable}=row;
  return {...stable,...(cropConfiguration?{cropConfiguration}:{})} as Season;
}

export async function seasonsFor(tx:SqlClient,scope:ZoneScope,boundary:string) {
  return (await tx.query(`select ${seasonColumns} from field_learning.zone_seasons
    where org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 order by sowing_day desc,id`,
  [scope.org,scope.field,scope.zone,boundary])).rows.map(seasonRecord);
}
export async function seasonById(tx:SqlClient,scope:ZoneScope,boundary:string,id:string) {
  const [row]=(await tx.query(`select ${seasonColumns} from field_learning.zone_seasons
    where org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 and id=$5`,
  [scope.org,scope.field,scope.zone,boundary,id])).rows;
  if(!row)throw problem("ZONE_SEASON_NOT_FOUND","Seçili bölge sürümünde bu sezon bulunamadı.",404);
  return seasonRecord(row);
}

export async function initSeason(tx:SqlClient,scope:ZoneScope,boundary:BoundaryVersion,input:{sowing:string;settings:Settings;research?:ResearchSeasonInput},today:string) {
  const config=input.research?makeCropConfiguration(input.sowing,input.research):null;
  if(input.research&&(!config||scope.researchCrop!==config.id))
    throw problem("ZONE_CROP_CALENDAR","Kayıtlı ürüne uygun profili seç ve ekimden hasada kadar evre tarihlerini sırayla gir.",422);
  if(!scope.eligible&&!config)throw problem("ZONE_PROFILE_UNSUPPORTED","Su dengesi için uygun bir ürün ve sezon profili seç.",422);
  if(input.sowing>today||input.sowing<addDays(today,-730))
    throw problem("ZONE_SEASON_DATE","Ekim günü son iki yıl içerisinde olmalı.",422);
  const seasons=await seasonsFor(tx,scope,boundary.id);
  if(seasons.some(item=>item.sowing===input.sowing))
    throw problem("ZONE_SEASON_EXISTS","Bu ekim tarihi için zaten bir sezon kaydı var.");
  const [row]=(await tx.query(`insert into field_learning.zone_seasons
    (id,org_id,field_id,zone_id,boundary_id,sowing_day,crop_profile,profile_config)
    values($1,$2,$3,$4,$5,$6,$7,$8::jsonb) returning ${seasonColumns}`,
  [uid(),scope.org,scope.field,scope.zone,boundary.id,input.sowing,config?.id??zoneCropProfile,config?JSON.stringify(config):null])).rows;
  const season=seasonRecord(row!);
  await insertInput(tx,{scope,boundary,season},{kind:"settings",reason:"Sezon açılışında kaydedildi.",input:{settings:input.settings}});
  return season;
}

export async function receiptsAt(tx:SqlClient,key:Key,cutoff:string) {
  const rows=await tx.query(`select ${receiptColumns} from field_learning.zone_inputs
    where org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 and season_id=$5
      and created_at<=$6::timestamptz order by sequence`,[...scopeKeys(key),cutoff]);
  return rows.rows.map(fromRow);
}

const allowedReferences = {
  weather:"parcel_weather",forecast_weather:"parcel_forecast",
} as const;
type ReferenceKind = keyof typeof allowedReferences;
function isReferenceKind(value:unknown):value is ReferenceKind {
  return value==="weather"||value==="forecast_weather";
}

type TerraRow={id:string;kind:ReferenceKind;digest:string;metadata:Record<string,unknown>;rows:unknown[]};
function canLink(row:TerraRow,latestDay:string) {
  const {metadata,kind}=row;
  return isReferenceKind(kind)&&metadata.synthetic!==true&&metadata.permissionConfirmed===true&&
    typeof metadata.source==="string"&&typeof metadata.measurementMethod==="string"&&
    typeof metadata.observedOn==="string"&&metadata.observedOn<=latestDay&&
    (kind==="weather"?["provider","measurement"].includes(String(metadata.origin)): metadata.origin==="provider");
}

function details(row:TerraRow) {
  const {metadata,kind}=row;
  const source=String(metadata.source);
  const method=String(metadata.measurementMethod);
  const regional=metadata.origin==="provider";
  const nasa=/NASA POWER/i.test(source);
  return {
    name:source,method,observedOn:String(metadata.observedOn),
    scope:regional?"regional":"parcel",dataKind:regional?"provider":"measured",
    originalId:row.id,...(nasa&&{resolution:"NASA POWER · 0,5° × 0,625° (meteoroloji ızgarası)"}),
    kind:allowedReferences[kind],
  } as const;
}
const yearFor=(sowing:string)=>Number(sowing.slice(0,4));
export async function parcelWeatherChoices(tx:SqlClient,key:Key,cutoff:string,today:string) {
  const args=[key.scope.org,key.scope.field,key.boundary.fieldRevision,yearFor(key.season.sowing),cutoff];
  const results=await tx.query(`select id,kind,digest,metadata from terra_brain.datasets d
    where org_id=$1 and field_id=$2 and geometry_version=$3 and season=$4
      and created_at<=$5::timestamptz and kind in ('weather','forecast_weather') and ${activeDatasetAt("d","$5")}
    order by metadata->>'observedOn' desc,created_at desc limit 42`,args);
  return (results.rows as unknown as TerraRow[]).filter(row=>canLink(row,today)).map(row=>details(row));
}

async function linkParcelWeather(tx:SqlClient,key:Key,request:Extract<ZoneInput,{dataset:string}>,cutoff:string,today:string) {
  const args=[key.scope.org,key.scope.field,key.boundary.fieldRevision,yearFor(key.season.sowing),cutoff,request.dataset,
    request.kind==="parcel_weather"?"weather":"forecast_weather"];
  const [record]=(await tx.query(`select id,kind,digest,metadata,rows from terra_brain.datasets d
    where org_id=$1 and field_id=$2 and geometry_version=$3 and season=$4
      and created_at<=$5::timestamptz and id=$6 and kind=$7 and ${activeDatasetAt("d","$5")}`,args)).rows;
  const row=record as TerraRow|undefined;
  if(!row||!canLink(row,today))throw problem("ZONE_PARCEL_SOURCE","Bu meteoroloji sürümü geçerli parsel veya sezon için kullanılamıyor.",422);
  const reference=details(row);
  const start=key.season.sowing,end=key.season.cropConfiguration?.calendar.end??addDays(start,365);
  const rows=row.rows.flatMap(raw=>{
    const result=weather.safeParse(raw);
    if(!result.success)return [];
    const value=result.data;
    const correctDate=value.date>=start&&value.date<=end&&(row.kind==="weather"?
      value.date<=reference.observedOn:value.date>=reference.observedOn&&value.date<=addDays(reference.observedOn,7));
    if(!correctDate)return [];
    return [{date:value.date,et0Mm:value.et0_mm,effectiveRainMm:value.effective_rain_mm,
      cropCoefficient:value.crop_coefficient,meanTempC:value.temperature_c}];
  }).sort((a,b)=>a.date.localeCompare(b.date));
  if(!rows.length||new Set(rows.map(date=>date.date)).size!==rows.length)
    throw problem("ZONE_PARCEL_DATES","Kaynakta bu sezona ait tekil meteoroloji günleri bulunamadı.",422);
  return {input:{weather:rows},reference,originalDigest:row.digest};
}

export async function databaseNow(tx:SqlClient) {
  const result=await tx.query(`select to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as now`);
  return String(result.rows[0]?.now);
}

type PendingReceipt = {kind:Receipt["kind"];input:ModelInput;reason?:string;replaces?:string;
  originalDigest?:string; reference?:Omit<DataReference,"id"|"digest"|"importedAt">};

export async function insertInput(tx:SqlClient,key:Key,value:PendingReceipt) {
  const base=scopeKeys(key);
  const cutoff=await databaseNow(tx);
  const stored=await receiptsAt(tx,key,cutoff);
  const id=uid();
  const sequence=(stored.at(-1)?.sequence??0)+1;
  const digest=fingerprint({kind:value.kind,input:value.input,replaces:value.replaces,reason:value.reason,
    reference:value.reference,original:value.originalDigest});
  const duplicate=stored.find(row=>row.digest===digest);
  if(duplicate&&!stored.some(row=>row.replaces===duplicate.id))return duplicate;
  if(sequence>maxReceipts)throw problem("ZONE_INPUT_LIMIT","Bu sezonun kayıt sınırına ulaşıldı.");
  if(value.replaces) {
    const previous=stored.find(row=>row.id===value.replaces);
    if(!previous||previous.kind==="withdrawal")
      throw problem("ZONE_INPUT_NOT_FOUND","Düzeltilecek kayıt bu sezon için bulunamadı.",404);
    if(stored.some(row=>row.replaces===previous.id))
      throw problem("ZONE_INPUT_STALE","Bu veri sürümü değişti. Kayıt geçmişini yenile.");
    if(value.kind!=="withdrawal")verifyReplacement(previous,value);
  }
  const payload={
    input:value.input,reason:value.reason,
    ...(value.reference&&{evidence:{...value.reference,id,digest:value.originalDigest??digest,importedAt:cutoff}}),
  };
  const [row]=(await tx.query(`insert into field_learning.zone_inputs
    (id,org_id,field_id,zone_id,boundary_id,season_id,sequence,kind,replaces_id,original_digest,payload,created_by,created_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13) returning ${receiptColumns}`,
  [id,...base,sequence,value.kind,value.replaces??null,digest,JSON.stringify(payload),key.scope.actor,cutoff])).rows;
  return fromRow(row!);
}

export async function saveZoneInput(tx:SqlClient,key:Key,input:ZoneInput,today:string,fileDigest?:string) {
  if(input.kind==="settings"&&input.value.anchorSource) {
    const cutoff=await databaseNow(tx);
    const active=activeReceipts(await receiptsAt(tx,key,cutoff),cutoff);
    const item=active.find(row=>row.id===input.value.anchorSource);
    const soil=item?.input.moisture?soilAt(active,item.input.moisture.date):null;
    if(item?.kind!=="moisture"||soil?.state!=="present"||classifyMoisture(item,{soil:soil.value,source:soil.source},
      key.season.sowing,addDays(today,-1)).state!=="usable") {
      throw problem("ZONE_ANCHOR_INVALID","Başlangıç için tamamlanmış bir günün geçerli kök profili gerekli.",422);
    }
  }
  const normalized = "dataset" in input ? await linkParcelWeather(tx,key,input,await databaseNow(tx),today) :
    normalizeZoneInput(input,key.boundary,key.season,today);
  if(input.replaces&&!input.revisionReason)
    throw problem("ZONE_REVISION_REASON","Ölçüm düzeltmesinin nedenini kaydet.",422);
  return insertInput(tx,key,{...normalized,kind:input.kind,replaces:input.replaces,
    ...(input.revisionReason&&{reason:input.revisionReason}),
    ...(fileDigest&&{originalDigest:fileDigest})});
}
export async function withdrawZoneReceipt(tx:SqlClient,key:Key,target:string,reason:string) {
  return insertInput(tx,key,{kind:"withdrawal",input:{},replaces:target,reason});
}
export async function saveInheritedReceipt(tx:SqlClient,key:Key,previous:Receipt,prior:Key,reason:string) {
  if(!previous.evidence)throw problem("ZONE_CONTINUITY_RECEIPT","Bu kayıt taşınabilir bir kaynak içermiyor.",422);
  const {id,digest,importedAt,...metadata}=previous.evidence;
  return insertInput(tx,key,{kind:previous.kind,input:previous.input,reason,originalDigest:digest,
    reference:{...metadata,inheritedFrom:{boundary:prior.boundary.id,season:prior.season.id,receipt:previous.id}}});
}

export async function latestInputSequence(tx:SqlClient,key:Key) {
  const [row]=(await tx.query(`select max(sequence) as newest from field_learning.zone_inputs
    where org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 and season_id=$5`,scopeKeys(key))).rows;
  return Number(row?.newest??0);
}
