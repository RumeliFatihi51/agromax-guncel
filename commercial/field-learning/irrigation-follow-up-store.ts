import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import { fingerprint } from "../terra-brain/kernel";
import { evaluateIrrigationFollowUp, irrigationFollowUpMethod } from "./irrigation-follow-up";
import type { IrrigationExperiment } from "./irrigation-follow-up";
import { irrigationSearchMethod } from "./irrigation-search";
import { activeDatasetAt } from "./dataset-correction-store";
import type { PilotSource } from "./water-pilot";
import { localDay } from "./engine";

type Scope={org:string;field:string;geometry:string};
type Outcome=ReturnType<typeof evaluateIrrigationFollowUp>;
type FrozenSearch={
  id:string;geometry:string;season:number;method:string;savedAt:Date|string;search:IrrigationExperiment["search"];
  forecast:IrrigationExperiment["forecast"];synthetic:boolean;
};
const columns=`s.id,s.geometry,s.method,s.created_at as "savedAt",s.result as search,
  p.result->'forecast' as forecast,p.season,p.synthetic`;
const joins=`from field_learning.irrigation_searches s join field_learning.pilot_reports p
  on (p.org_id,p.field_id,p.id)=(s.org_id,s.field_id,s.report_id)`;

async function record(tx:SqlClient,scope:Scope,experiment:FrozenSearch,sources:PilotSource[],cutoff:string) {
  const result=evaluateIrrigationFollowUp({
    id:experiment.id,forecast:experiment.forecast,search:experiment.search,synthetic:experiment.synthetic,
    savedAt:new Date(experiment.savedAt).toISOString(),
  },sources,cutoff);
  const digest=fingerprint([irrigationFollowUpMethod,experiment.id,result]);
  const [published]=(await tx.query(`insert into field_learning.irrigation_followups(id,org_id,field_id,search_id,geometry,method,digest,cutoff,result)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
    on conflict(org_id,field_id,search_id,digest) do nothing returning id`,
  [uid(),scope.org,scope.field,experiment.id,scope.geometry,irrigationFollowUpMethod,digest,cutoff,JSON.stringify(result)])).rows;
  return {result,digest,published:Boolean(published)};
}

export async function refreshIrrigationFollowUps(tx:SqlClient,scope:Scope,season:number,sources:PilotSource[],cutoff:string) {
  const searches=(await tx.query(`select ${columns} ${joins}
    where s.org_id=$1 and s.field_id=$2 and s.geometry=$3 and p.season=$4
      and not p.synthetic and s.method=$5 and s.created_at<=$6::timestamptz
      and (s.result #>> '{source,issuedOn}')::date between (($6::timestamptz at time zone 'UTC')::date-120)
        and (($6::timestamptz at time zone 'UTC')::date-2)
      and p.result->'forecast' is not null
    order by s.created_at desc,s.id limit 12`,[scope.org,scope.field,scope.geometry,season,irrigationSearchMethod,cutoff])).rows as unknown as FrozenSearch[];
  let count=0;
  for (const search of searches) {
    const result=await record(tx,scope,search,sources,cutoff);
    if (result.published) count++;
  }
  return count;
}

export async function recomputeIrrigationFollowUp(tx:SqlClient,scope:Scope,id:string,cutoff:string) {
  const [search]=(await tx.query(`select ${columns} ${joins}
    where s.org_id=$1 and s.field_id=$2 and s.id=$3 and s.created_at<=$4::timestamptz`,[scope.org,scope.field,id,cutoff])).rows as unknown as FrozenSearch[];
  if (!search) throw new DomainError("SEARCH_NOT_FOUND","Kayıtlı plan araması bulunamadı.",404);
  if (search.geometry!==scope.geometry)
    throw new DomainError("GEOMETRY_CHANGED","Önceki parsel sınırının çalışması arşivden açılabilir.",409);
  if (search.method!==irrigationSearchMethod || !search.forecast)
    throw new DomainError("SEARCH_VERSION_UNAVAILABLE","Bu arşiv sürümü için hesap girdileri bulunamadı.",422);
  const cutoffDay=localDay(cutoff)!;
  const sources=search.synthetic ? [] : (await tx.query(`select id,kind,digest,metadata,rows,
      to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "availableAt"
    from terra_brain.datasets d where org_id=$1 and field_id=$2 and geometry_version=$3 and season=$4
      and ${activeDatasetAt("d","$5")} and created_at<=$5::timestamptz and kind in ('moisture','weather','irrigation')
      and metadata->>'observedOn' between $6 and $7
    order by created_at desc,id limit 250`,[scope.org,scope.field,scope.geometry,search.season,cutoff,search.forecast.issuedOn,cutoffDay])).rows as unknown as PilotSource[];
  return record(tx,scope,search,sources,cutoff);
}

export async function readIrrigationFollowUps(tx:SqlClient,scope:Scope,id:string) {
  const [search]=(await tx.query("select geometry from field_learning.irrigation_searches where org_id=$1 and field_id=$2 and id=$3",
    [scope.org,scope.field,id])).rows;
  if (!search) throw new DomainError("SEARCH_NOT_FOUND","Kayıtlı plan araması bulunamadı.",404);
  const results=(await tx.query(`select id,method,digest,cutoff,result from field_learning.irrigation_followups
    where org_id=$1 and field_id=$2 and search_id=$3 order by cutoff desc,id desc limit 16`,[scope.org,scope.field,id])).rows;
  return {currentGeometry:search.geometry===scope.geometry,
    reports:results as unknown as {id:string;method:string;digest:string;cutoff:string|Date;result:Outcome}[]};
}
