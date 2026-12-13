
import type { SqlClient, Store } from "../../db/store";
import { scoped } from "../../terra-brain/service";
import { fieldScope } from "../zone-twin/zones";
import { loadSite, utcDay } from "../crop-intelligence/repository";
import { profileForCrop } from "../crop-intelligence/catalog";
import { databaseNow } from "../zone-twin/receipts";
import { saveAssessment } from "../zone-twin/assessments";

const zonesForField = `
  select b.zone_id as zone,b.id as boundary,s.id as season
  from field_learning.zone_boundaries b
  join lateral (
    select active.* from field_learning.zone_seasons active
    where active.org_id=b.org_id and active.boundary_id=b.id and active.crop_profile=$4
      and active.sowing_day<=$5::date and active.profile_config#>>'{calendar,end}'>=$5::text
    order by active.sowing_day desc,active.id desc limit 1
  ) s on true
  left join lateral (
    select snapshot,created_at from field_learning.crop_decision_chains where
      (org_id,field_id,boundary_id,season_id)=(b.org_id,b.field_id,b.id,s.id) order by revision desc limit 1
  ) prior on true
  left join lateral (select coalesce(max(sequence),0) as sequence from field_learning.zone_inputs where
    org_id=b.org_id and season_id=s.id) i on true
  where (b.org_id,b.field_id,b.field_revision)=($1,$2,$3) and b.state='active'
    and not exists(select 1 from field_learning.zone_boundaries newer
      where newer.org_id=b.org_id and newer.zone_id=b.zone_id and newer.version>b.version)
    and (prior.snapshot is null or prior.snapshot->>'day'<$5::text or
      prior.snapshot#>>'{assessment,sequence}' is distinct from i.sequence::text or exists(
      select 1 from field_learning.source_corrections c
      join field_learning.zone_inputs r on (r.org_id,r.field_id,r.season_id)=(b.org_id,b.field_id,s.id)
        and r.payload#>>'{evidence,originalId}'=c.previous_id
      where (c.org_id,c.field_id,c.geometry)=(b.org_id,b.field_id,b.field_revision) and c.published_at>prior.created_at
    ))
  order by b.id limit 24
`;

export async function refreshAffectedCropDecisions(tx:SqlClient,org:string,field:{id:string;body:string},now:string) {
  const parcel=JSON.parse(field.body);
  if(!parcel.geometry||parcel.demo||parcel.deletedAt||!profileForCrop(parcel.crop))return 0;
  const [spatial]=(await tx.query("select 1 from field_learning.zone_boundaries where org_id=$1 and field_id=$2 limit 1",
    [org,field.id])).rows;
  if(!spatial)return 0;
  const scope=fieldScope(org,field.id,"agromax-crop-worker",field.body);
  if(!scope.researchCrop)return 0;
  const candidates=(await tx.query(zonesForField,[org,field.id,scope.fieldRevision,scope.researchCrop,utcDay(now)])).rows;
  for(const row of candidates) {
    const key=await loadSite(tx,{...scope,zone:String(row.zone),season:String(row.season),boundary:String(row.boundary)},false);
    await saveAssessment(tx,key,utcDay(now));
  }
  return candidates.length;
}

const dailyCursors=new Map<string,string>();
export async function workDailyCropDecisions(store:Store,org:string,clock=databaseNow) {
  if(process.env.AGROMAX_FIELD_LEARNING_ENABLED!=="true")return false;
  return scoped(store,org,async tx=>{
    const now=await clock(tx);
    // Include fields with a recorded season that predates shared decisions.
    const rows=(await tx.query(`
      select f.id,f.body
      from farm_records f
      where f.user_id=$1 and f.kind='field' and f.id>$3 and f.body::jsonb->>'deletedAt' is null
        and exists (
          select 1 from field_learning.zone_boundaries b
          join lateral (
            select id, crop_profile from field_learning.zone_seasons s
            where (s.org_id,s.boundary_id)=(b.org_id,b.id)
              and s.sowing_day<=$2::date and s.profile_config#>>'{calendar,end}'>=$2::text
            order by s.sowing_day desc,s.id desc limit 1
          ) s on true
          where (b.org_id,b.field_id)=(f.user_id,f.id) and b.state='active'
            and not exists(select 1 from field_learning.zone_boundaries newer
              where newer.org_id=b.org_id and newer.zone_id=b.zone_id and newer.version>b.version)
            and not exists(select 1 from field_learning.crop_decision_chains recent
              where (recent.org_id,recent.field_id,recent.season_id)=(b.org_id,b.field_id,s.id)
                and recent.snapshot->>'day'>=$2::text)
        )
      order by f.id limit 12 for update of f skip locked
    `,[org,utcDay(now),dailyCursors.get(org)??""])).rows as unknown as {id:string;body:string}[];
    let processed=false;
    for(const field of rows)if(await refreshAffectedCropDecisions(tx,org,field,now))processed=true;
    if(rows.length===12)dailyCursors.set(org,rows[11]!.id);
    else dailyCursors.delete(org);
    return processed;
  });
}
