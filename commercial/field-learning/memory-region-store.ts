import { z } from "zod";
import { DomainError } from "../core/errors";
import type { SqlClient } from "../db/store";
import { fingerprint } from "../terra-brain/kernel";
import type { MemoryScope, PlatformEvent } from "./memory-events";
import { regionDomains, regionEventSupported, regionImpact, regionStates, type RegionImpact } from "./memory-region-policy";
import { regionSubjects } from "./memory-region-sources";

const id = z.string().regex(/^[a-f0-9]{32}$/);
export const regionImpactQuery = z.object({
  before:id.optional(),
  item:id.optional(),
  event:id.optional(),
  subject:id.optional(),
  domain:z.enum(regionDomains).optional(),
  state:z.enum(regionStates).optional(),
}).strict().refine(value=>!value.item||!(value.before||value.event||value.subject||value.domain||value.state));
type Query = z.infer<typeof regionImpactQuery>;
type Saved = { id: string; receipt: RegionImpact & { limitedSubjects: boolean }; digest: string };
const limit = 16;
const keys = ({org,field}:MemoryScope) => [org,field];
const missing = () => new DomainError("MEMORY_REGION_NOT_FOUND","Bölge kararının olay kaydı bu parselde bulunamadı.",404);

export async function recordRegionImpacts(tx:SqlClient,scope:MemoryScope,event:PlatformEvent,geometry:string|null,now:string) {
  if (!regionEventSupported(event)) return;
  const basisGeometry = event.geometry ?? geometry;
  const batch = await regionSubjects(tx,scope,event,basisGeometry);
  const entries = batch.subjects.flatMap(subject=>{
    const outcome = regionImpact(event,subject,basisGeometry,now);
    if (!outcome) return [];
    const receipt = {...outcome,limitedSubjects:batch.truncated};
    return [{
      id:fingerprint(["region-impact",scope.org,scope.field,event.id,outcome.domain,outcome.subject]).slice(0,32),
      domain:outcome.domain,subject:outcome.subject,before:outcome.before?.id??null,after:outcome.after?.id??null,
      state:outcome.state,digest:fingerprint(receipt),receipt,
    }];
  });
  if (!entries.length) return;
  await tx.query(`insert into field_learning.decision_region_impacts(org_id,field_id,id,event_id,domain,subject,
    before_version,after_version,state,evaluated_at,digest,receipt)
    select $1,$2,x.id,$3,x.domain,x.subject,x.before,x.after,x.state,$4::timestamptz,x.digest,x.receipt
    from jsonb_to_recordset($5::jsonb) as x(id text,domain text,subject text,before text,after text,state text,digest text,receipt jsonb)
    on conflict(org_id,field_id,event_id,domain,subject) do nothing`,
  [...keys(scope),event.id,now,JSON.stringify(entries)]);
}

function decode(row:Saved) {
  if (fingerprint(row.receipt)!==row.digest)
    throw new DomainError("MEMORY_REGION_INTEGRITY","Saklanan bölge etkisinin özeti doğrulanamadı.",409);
  return {id:row.id,digest:row.digest,...row.receipt};
}

async function findImpact(tx:SqlClient,scope:MemoryScope,item:string) {
  const [row]=(await tx.query(`select id,receipt,digest from field_learning.decision_region_impacts
    where (org_id,field_id,id)=($1,$2,$3)`,[...keys(scope),item])).rows as unknown as Saved[];
  if (!row) throw missing();
  return decode(row);
}

async function retiredBoundaries(tx:SqlClient,scope:MemoryScope,items:ReturnType<typeof decode>[]) {
  const boundaries=[...new Set(items.flatMap(item=>{
    const zone=(item.after??item.before)?.zone;
    return zone?[zone.boundary]:[];
  }))];
  if (!boundaries.length) return [];
  const rows=(await tx.query(`select b.id from field_learning.zone_boundaries b
    where (b.org_id,b.field_id)=($1,$2) and b.id=any($3::text[])
      and (b.state<>'active' or exists (select 1 from field_learning.zone_boundaries successor
        where (successor.org_id,successor.field_id,successor.zone_id,successor.version)
          =(b.org_id,b.field_id,b.zone_id,b.version+1)))`,[...keys(scope),boundaries])).rows;
  return rows.map(row=>String(row.id));
}

export async function readRegionImpacts(tx:SqlClient,scope:MemoryScope,query:Query,geometry:string) {
  if (query.item) {
    const item=await findImpact(tx,scope,query.item);
    return {item,geometry,retiredBoundaries:await retiredBoundaries(tx,scope,[item])};
  }
  if (query.before) await findImpact(tx,scope,query.before);
  if (query.event && !(await tx.query(`select 1 from field_learning.platform_events
    where (org_id,field_id,id)=($1,$2,$3)`,[...keys(scope),query.event])).rows.length) throw missing();
  const rows=(await tx.query(`select i.id,i.receipt,i.digest from field_learning.decision_region_impacts i
    where (i.org_id,i.field_id)=($1,$2) and ($3::text is null or i.domain=$3)
      and ($4::text is null or i.state=$4) and ($5::text is null or i.subject=$5)
      and ($6::text is null or i.event_id=$6)
      and ($7::text is null or (i.evaluated_at,i.id)<(select p.evaluated_at,p.id from field_learning.decision_region_impacts p
        where (p.org_id,p.field_id,p.id)=($1,$2,$7)))
    order by i.evaluated_at desc,i.id desc limit $8`,
  [...keys(scope),query.domain??null,query.state??null,query.subject??null,query.event??null,query.before??null,limit+1])).rows as unknown as Saved[];
  const items=rows.slice(0,limit).map(decode);
  return {items,geometry,retiredBoundaries:await retiredBoundaries(tx,scope,items),next:rows.length>limit?items.at(-1)!.id:null};
}
