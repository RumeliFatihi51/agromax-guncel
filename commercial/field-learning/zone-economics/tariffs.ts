import type { SqlClient } from "../../db/store";
import { uid } from "../../organizations/service";
import { fingerprint } from "../../terra-brain/kernel";
import { reasonKeys } from "../zone-reason/context";
import type { ReasonScope } from "../zone-reason/context";
import { tariffVersion } from "./contracts";
import type { TariffRequest, TariffSnapshot } from "./contracts";
import { economyError,scopeWhere,utc } from "./errors";

const columns=`id,previous_id as previous,revision,digest,starts_on::text as "startsOn",ends_on::text as "endsOn",
  ${utc("created_at")} as "createdAt",payload`;
function materialize(row:Record<string,unknown>) {
  const {payload,...identity}=row;
  return {...payload as object,...identity} as TariffSnapshot;
}
async function superseded(tx:SqlClient,key:ReasonScope,id:string) {
  return (await tx.query(`select 1 from field_learning.zone_economy_tariffs where ${scopeWhere} and previous_id=$6 limit 1`,
    [...reasonKeys(key),id])).rows.length>0;
}
export async function tariffById(tx:SqlClient,key:ReasonScope,id:string) {
  const [row]=(await tx.query(`select ${columns} from field_learning.zone_economy_tariffs where ${scopeWhere} and id=$6`,
    [...reasonKeys(key),id])).rows;
  if(!row)throw economyError("TARIFF_NOT_FOUND","Tarife seçili bölge sezonunda bulunamadı.",404);
  const material=materialize(row);
  if(!verifyTariff(material))throw economyError("TARIFF_INTEGRITY","Tarife veri özeti uyuşmuyor.",409);
  return material;
}

function terms(tariff:Pick<TariffSnapshot,"version"|"previous"|"revision"|"currency"|"label"|"source"|"reason"|"startsOn"|"endsOn"|"rates">) {
  const {version,previous,revision,currency,label,source,reason,startsOn,endsOn,rates}=tariff;
  return {version,previous,revision,currency,label,source,reason,startsOn,endsOn,rates};
}
export const verifyTariff=(tariff:TariffSnapshot)=>tariff.version===tariffVersion&&fingerprint(terms(tariff))===tariff.digest;

export async function listTariffs(tx:SqlClient,key:ReasonScope) {
  const result=await tx.query(`select ${columns}, exists(select 1 from field_learning.zone_economy_tariffs revised
    where revised.org_id=t.org_id and revised.field_id=t.field_id and revised.season_id=t.season_id and revised.previous_id=t.id) as revised
    from field_learning.zone_economy_tariffs t where ${scopeWhere} order by created_at desc,id desc limit 60`,reasonKeys(key));
  return result.rows.map(row=>({...materialize(row),revised:row.revised===true}));
}

export async function saveTariff(tx:SqlClient,key:ReasonScope,input:TariffRequest) {
  const old=input.previous?await tariffById(tx,key,input.previous):null;
  const value=terms({version:tariffVersion,previous:old?.id??null,revision:(old?.revision??0)+1,currency:"TRY",
    label:input.label,source:input.source,reason:input.reason,startsOn:input.startsOn,endsOn:input.endsOn,rates:input.rates});
  const digest=fingerprint(value);
  const [duplicate]=(await tx.query(`select ${columns} from field_learning.zone_economy_tariffs
    where ${scopeWhere} and digest=$6`,[...reasonKeys(key),digest])).rows;
  if(duplicate)return materialize(duplicate);
  if(old&&await superseded(tx,key,old.id))throw economyError("TARIFF_REVISED","Tarife değişti. Son sürümü aç.",409);
  const [row]=(await tx.query(`insert into field_learning.zone_economy_tariffs
    (id,org_id,field_id,zone_id,boundary_id,season_id,previous_id,revision,digest,starts_on,ends_on,payload,created_by)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13) returning ${columns}`,
  [uid(),...reasonKeys(key),value.previous,value.revision,digest,value.startsOn,value.endsOn,JSON.stringify(value),key.scope.actor])).rows;
  return materialize(row!);
}

export async function activeTariff(tx:SqlClient,key:ReasonScope,id:string,from:string,through:string) {
  const tariff=await tariffById(tx,key,id);
  if(await superseded(tx,key,id))throw economyError("TARIFF_REVISED","Planlama için tarifenin güncel sürümünü seç.",409);
  if(from<tariff.startsOn||through>tariff.endsOn)
    throw economyError("TARIFF_WINDOW","Tarife planın tüm tarihlerini kapsamıyor.",422,{from,through});
  return tariff;
}
