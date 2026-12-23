import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import type { SourceCorrectionManifest } from "./dataset-correction";

type Scope = {org:string;field:string;geometry:string;season:number};
type Publication = Scope&{actor:string;job:string};

// Alias and cutoff position are fixed by the calling SQL statement.
export function activeDatasetAt(alias:"d"|"dm"|"di",cutoff:"$5"|"$4"|"$3") {
  return `not exists(select 1 from field_learning.source_corrections superseded
    where (superseded.org_id,superseded.field_id,superseded.previous_id)=(${alias}.org_id,${alias}.field_id,${alias}.id)
      and superseded.published_at<=${cutoff}::timestamptz)
    and (${alias}.metadata->'correction' is null or exists(select 1 from field_learning.source_corrections accepted
      where (accepted.org_id,accepted.field_id,accepted.replacement_id)=(${alias}.org_id,${alias}.field_id,${alias}.id)
        and accepted.published_at<=${cutoff}::timestamptz))`;
}

export async function lockCorrectionSource(tx:SqlClient,scope:Scope,manifest:SourceCorrectionManifest) {
  const old=manifest.archive.previous;
  const [candidate]=(await tx.query(`select id,digest,kind from terra_brain.datasets
    where org_id=$1 and field_id=$2 and geometry_version=$3 and season=$4 and id=$5 for update`,
    [scope.org,scope.field,scope.geometry,scope.season,old.id])).rows;
  if(!candidate||candidate.digest!==old.digest||candidate.kind!==manifest.datasets[0]?.kind||manifest.datasets.length!==1)
    throw new DomainError("SOURCE_CORRECTION_SCOPE","Düzeltilen dosyanın sınırı, sezonu veya özeti eşleşmiyor.",422);
  const other=(await tx.query(`select id from field_learning.source_corrections
    where org_id=$1 and field_id=$2 and previous_id=$3 limit 1`,[scope.org,scope.field,old.id])).rows;
  if(other.length)throw new DomainError("SOURCE_CORRECTION_STALE","Bu dosyanın yerine başka bir sürüm yayımlandı.",409);
}
export async function publishCorrectionLink(tx:SqlClient,scope:Publication,manifest:SourceCorrectionManifest,replacementId:string) {
  const old=manifest.archive.previous.id;
  const [link]=(await tx.query(`insert into field_learning.source_corrections(
    id,org_id,field_id,geometry,season,kind,previous_id,replacement_id,job_id,actor_id,reason,affected_days
  ) select $1,$2,$3,$4,$5,d.kind,$6,$7,$8,$9,$10,$11::jsonb from terra_brain.datasets d
    where d.org_id=$2 and d.field_id=$3 and d.geometry_version=$4 and d.season=$5 and d.id=$7 and d.digest=$12
    returning id,published_at as "publishedAt"`,[uid(),scope.org,scope.field,scope.geometry,scope.season,old,replacementId,
      scope.job,scope.actor,manifest.archive.reason,JSON.stringify(manifest.archive.affectedDays),manifest.datasets[0]!.digest])).rows;
  if(!link)throw new DomainError("SOURCE_CORRECTION_RESULT","Yeni veri sürümü doğrulanamadı.",422);
  return {...link,previousId:old,replacementId};
}

export async function readCorrectableSources(tx:SqlClient,scope:Scope,cutoff:string) {
  return (await tx.query(`select d.id,d.kind,d.digest,metadata->>'source' as source,
    metadata->>'measurementMethod' as method,metadata->>'observedOn' as "observedOn",
    jsonb_array_length(d.rows) as rows,d.created_at as "createdAt",c.previous_id as "replaces",
    n.replacement_id as "replacedBy"
    from terra_brain.datasets d
    left join field_learning.source_corrections c on (c.org_id,c.field_id,c.replacement_id)=(d.org_id,d.field_id,d.id)
      and c.published_at<=$5::timestamptz
    left join field_learning.source_corrections n on (n.org_id,n.field_id,n.previous_id)=(d.org_id,d.field_id,d.id)
      and n.published_at<=$5::timestamptz
    where d.org_id=$1 and d.field_id=$2 and d.geometry_version=$3 and d.season=$4 and d.created_at<=$5::timestamptz
      and d.kind in ('weather','forecast_weather','irrigation','moisture')
      and metadata->>'normalizationMethod' is null and metadata->>'synthetic' is distinct from 'true'
    order by d.created_at desc,d.id desc limit 45`,[scope.org,scope.field,scope.geometry,scope.season,cutoff])).rows;
}

export async function sourceLineage(tx:SqlClient,scope:Scope,id:string,cutoff:string) {
  const [source]=(await tx.query(`select id,kind,digest,metadata,rows,created_at as "createdAt" from terra_brain.datasets
    where org_id=$1 and field_id=$2 and geometry_version=$3 and season=$4 and id=$5 and created_at<=$6::timestamptz`,
  [scope.org,scope.field,scope.geometry,scope.season,id,cutoff])).rows;
  if(!source)throw new DomainError("SOURCE_CORRECTION_NOT_FOUND","Bu sezon ve parsel sınırı için veri sürümü bulunamadı.",404);
  const links=(await tx.query(`with recursive
    prior(dataset,depth) as (
      select $5::text,0 union all select c.previous_id,p.depth+1
      from prior p join field_learning.source_corrections c on c.replacement_id=p.dataset
      where c.org_id=$1 and c.field_id=$2 and c.geometry=$3 and c.season=$4 and c.published_at<=$6::timestamptz and p.depth<32
    ),
    further(dataset,depth) as (
      select $5::text,0 union all select c.replacement_id,p.depth+1
      from further p join field_learning.source_corrections c on c.previous_id=p.dataset
      where c.org_id=$1 and c.field_id=$2 and c.geometry=$3 and c.season=$4 and c.published_at<=$6::timestamptz and p.depth<32
    ) select c.id,c.previous_id as "previousId",c.replacement_id as "replacementId",
      c.affected_days as "affectedDays",c.published_at as "publishedAt",c.reason,c.job_id as "jobId"
    from field_learning.source_corrections c where c.org_id=$1 and c.field_id=$2 and c.geometry=$3 and c.season=$4
      and c.published_at<=$6::timestamptz and (c.replacement_id in (select dataset from prior) or c.previous_id in (select dataset from further))
    order by c.published_at,c.id`,[scope.org,scope.field,scope.geometry,scope.season,id,cutoff])).rows;
  return {source,links,truncated:links.length>=64};
}
