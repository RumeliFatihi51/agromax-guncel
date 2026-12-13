import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { discoveryDetail } from "./discovery-store";
import { discoveryPolicy } from "./discovery-engine";
import type { MemoryScope, PlatformEvent } from "./memory-events";
import type { RegionLink, RegionSubject, RegionVersion } from "./memory-region-policy";
import { verifyReason, type StoredRun } from "./zone-reason/storage";
import { protocolCatalog } from "./zone-reason/protocols";

export const maximumRegionSubjects = 96;
const local = (value: string) => value.slice(0,10);
const publication = (event: PlatformEvent) => event.kind === "discovery" && event.payload.category === "assessment";
const studyEvent = (event: PlatformEvent) => event.kind === "discovery" ? String(event.payload.study ?? "") : null;
const zoneEvent = (event: PlatformEvent) => ["zone_reason_publication","zone_boundary","zone_input","zone_check"].includes(event.kind);
const temporalDay = (value: string, days: number) =>
  new Date(Date.parse(local(value) + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0,10);
const byIdentity = (rows: RegionLink[]) => [...new Map(rows.map(row => [row.type + ":" + row.id,row])).values()]
  .sort((a,b) => (a.type + a.id).localeCompare(b.type + b.id));

function link(type: RegionLink["type"], id: string | null | undefined, revision: string | null = null): RegionLink[] {
  return id ? [{type,id,revision}] : [];
}

type DiscoveryKey = { subject: string; geometry: string; before: string | null; after: string | null };
type ZoneRow = StoredRun & { active: boolean };
type ZoneKey = { subject: string; before: ZoneRow | null; after: ZoneRow | null };

async function discoveryKeys(tx: SqlClient, scope: MemoryScope, event: PlatformEvent, geometry: string | null) {
  if (zoneEvent(event)) return [] as DiscoveryKey[];
  const isBoundary = event.kind === "field" && (event.payload.boundary === true || event.payload.removed === true);
  const since = temporalDay(event.createdAt,-discoveryPolicy.followUpDays);
  const rows = (await tx.query(`select c.id as subject,c.geometry,old.id as before,new.id as after
    from field_learning.discovery_cases c
    left join field_learning.discovery_reviews new on (new.org_id,new.field_id,new.case_id,new.id)
      =(c.org_id,c.field_id,c.id,$6)
    left join lateral (
      select r.id,r.manifest from field_learning.discovery_reviews r
      where (r.org_id,r.field_id,r.case_id)=(c.org_id,c.field_id,c.id)
        and r.cutoff_at<=$3::timestamptz and (new.id is null or (r.cutoff_at,r.id)<(new.cutoff_at,new.id))
      order by r.cutoff_at desc,r.id desc limit 1
    ) old on true
    where (c.org_id,c.field_id)=($1,$2) and c.created_at<=$3::timestamptz
      and ($4::text is null or c.id=$4)
      and ($6::text is null or new.id is not null)
      and (old.id is not null or new.id is not null)
      and ($6::text is not null or $7 and c.geometry is distinct from $5
        or c.geometry=$5 and c.signal_day between $8::date and ($3::timestamptz at time zone 'UTC')::date)
      and ($9::text is null or old.manifest#>>'{signal,region,job}'=$9 and old.manifest#>>'{signal,region,id}'=$10)
    order by c.signal_day desc,c.id limit $11`,
  [scope.org,scope.field,event.createdAt,studyEvent(event),geometry,publication(event)?event.source:null,isBoundary,since,
    event.kind==="region_measurement"?event.payload.job:null,event.kind==="region_measurement"?event.payload.region:null,maximumRegionSubjects+1])).rows;
  return rows as unknown as DiscoveryKey[];
}

function zoneRowColumns(alias: "old"|"new", key: "before"|"after") {
  return `case when ${alias}.id is not null then jsonb_build_object('id',${alias}.id,'method',${alias}.method,
    'day',${alias}.as_of_day::text,'cutoff',to_char(${alias}.cutoff_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'digest',${alias}.digest,'resultDigest',${alias}.result_digest,'assessment',${alias}.assessment_id,
    'createdAt',to_char(${alias}.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'manifest',${alias}.manifest,'result',${alias}.result,'active',boundary_state.active) end as ${key}`;
}

async function zoneKeys(tx: SqlClient, scope: MemoryScope, event: PlatformEvent, geometry: string | null) {
  if (event.kind === "discovery") return [] as ZoneKey[];
  const isBoundary = event.kind === "field" && (event.payload.boundary === true || event.payload.removed === true);
  const targeted = zoneEvent(event);
  const rows = (await tx.query(`select s.id as subject,${zoneRowColumns("old","before")},${zoneRowColumns("new","after")}
    from field_learning.zone_seasons s
    join field_learning.zone_boundaries b on (b.org_id,b.field_id,b.zone_id,b.id)=(s.org_id,s.field_id,s.zone_id,s.boundary_id)
    left join field_learning.zone_boundaries successor on
      (successor.org_id,successor.field_id,successor.zone_id,successor.version)=(b.org_id,b.field_id,b.zone_id,b.version+1)
    cross join lateral (select b.state='active' and
      (successor.created_at is null or successor.created_at > $3::timestamptz) as active) boundary_state
    left join field_learning.zone_reason_runs new on
      (new.org_id,new.field_id,new.zone_id,new.boundary_id,new.season_id,new.id)=(s.org_id,s.field_id,s.zone_id,s.boundary_id,s.id,$7)
    left join lateral (
      select r.* from field_learning.zone_reason_runs r
      where (r.org_id,r.field_id,r.zone_id,r.boundary_id,r.season_id)=(s.org_id,s.field_id,s.zone_id,s.boundary_id,s.id)
        and r.created_at<=$3::timestamptz and r.cutoff_at<=$3::timestamptz
        and (new.id is null or (r.cutoff_at,r.id)<(new.cutoff_at,new.id))
      order by r.cutoff_at desc,r.id desc limit 1
    ) old on true
    where (s.org_id,s.field_id)=($1,$2) and ($5::text is null or b.id=$5) and ($6::text is null or s.id=$6)
      and (old.id is not null or new.id is not null)
      and ($7::text is null or new.id is not null)
      and ($5::text is not null or boundary_state.active and (b.field_revision=$4 or $8))
      and ($5::text is not null or $8 or (
        s.sowing_day<=($3::timestamptz at time zone 'UTC')::date and not exists (
          select 1 from field_learning.zone_seasons newer
          where (newer.org_id,newer.field_id,newer.zone_id,newer.boundary_id)=(s.org_id,s.field_id,s.zone_id,s.boundary_id)
            and newer.sowing_day<=($3::timestamptz at time zone 'UTC')::date
            and (newer.sowing_day,newer.id)>(s.sowing_day,s.id)
            and exists (select 1 from field_learning.zone_inputs i
              where (i.org_id,i.field_id,i.season_id)=(newer.org_id,newer.field_id,newer.id) and i.created_at<=$3::timestamptz)
        )
      ))
      and ($9::text is null or b.origin->>'job'=$9 and b.origin->>'region'=$10)
    order by s.sowing_day desc,s.id limit $11`, [scope.org,scope.field,event.createdAt,geometry,
    targeted?event.payload.boundary:null,targeted?event.payload.season??null:null,
    event.kind==="zone_reason_publication"?event.source:null,isBoundary,
    event.kind==="region_measurement"?event.payload.job:null,event.kind==="region_measurement"?event.payload.region:null,maximumRegionSubjects+1])).rows;
  return rows as unknown as ZoneKey[];
}

async function discoveryVersion(tx: SqlClient, scope: MemoryScope, target: DiscoveryKey, cutoff: string, id: string | null): Promise<RegionVersion | null> {
  if (!id) return null;
  const result = await discoveryDetail(tx,{...scope,geometry:target.geometry},target.subject,cutoff,id);
  const {manifest} = result.review;
  const engine = result.review.result;
  const region = manifest.signal.region;
  const control = engine.controls[0];
  return {
    id:result.review.id,title:"Discovery · "+manifest.signal.day,
    geometry:result.study.geometry, day:manifest.signal.day,cutoff:result.review.cutoff,
    digest:result.review.inputDigest,resultDigest:result.review.resultDigest,verified:result.reproducible,
    synthetic:result.study.synthetic,summary:engine.status,cohort:manifest.signal.cohort,
    patch:region?{job:region.job,region:region.id}:null,zone:null,
    hypotheses:engine.hypotheses.map(row=>({key:row.key,state:row.status,title:[row.title[0]!,row.title[1]!]})),
    links:byIdentity([
      ...link("case",target.subject), ...link("analysis",manifest.signal.analysis), ...link("analysis",manifest.moistureProxy?.analysis),
      ...link("record",manifest.season?.id), ...link("spatial",region?.job),
      ...[...manifest.signal.sources??[],...manifest.nextImagery??[],...manifest.past].flatMap(row=>link("analysis",row.id)),
      ...manifest.measurements.flatMap(row=>link("measurement",row.id)),...manifest.checks.flatMap(row=>link("check",row.id)),
      ...manifest.irrigation.flatMap(row=>link("record",row.id)),...manifest.weather.flatMap(row=>link("weather",row.id,row.method)),
    ]),
    control:control?{code:control.key,title:[control.title[0]!,control.title[1]!],instruction:[control.instruction[0]!,control.instruction[1]!],
      target:region?.point??null,reference:region?.reference??null}:null,
  };
}

const protocolEnglish: Record<keyof typeof protocolCatalog,string> = {
  root_profile:"Measure the full root-zone moisture profile", standing_water:"Check for standing water",
  growth_stage:"Compare growth stage", paired_cover:"Measure paired vegetation cover",
  clear_image:"Check a comparable clear image", application_log:"Verify the application log",
};
function zoneVersion(row: ZoneRow | null): RegionVersion | null {
  if (!row) return null;
  const {manifest,result} = row;
  const proposal = result.recommendations[0];
  const origin = manifest.boundary.origin;
  let verified = false;
  try { verified = verifyReason(row).valid; }
  catch (error) { if (!(error instanceof DomainError)) throw error; }
  const inputs = [...manifest.packet.references,...result.sources].flatMap(item => [
    ...link(item.type==="satellite"?"spatial":item.type==="field_check"?"check":"input",item.id,item.digest),
    ...(item.type==="dataset" ? link("dataset",item.id,item.digest) : []),
    ...("originalId" in item && typeof item.originalId==="string" ? link("dataset",item.originalId,item.digest):[]),
  ]);
  return {
    id:row.id,title:manifest.scope.name,geometry:manifest.scope.fieldRevision,day:row.day,cutoff:row.cutoff,
    digest:row.digest,resultDigest:row.resultDigest,verified,synthetic:false,summary:result.summary.code,cohort:null,
    patch:origin.type==="satellite"?{job:origin.job,region:origin.region}:null,
    zone:{id:manifest.scope.zone,boundary:manifest.scope.boundary,season:manifest.scope.season,sowing:manifest.season.sowing,active:row.active},
    links:byIdentity([...inputs,...manifest.readings.flatMap(item=>link("input",item.id,item.digest)),
      ...manifest.checks.flatMap(item=>link("check",item.id)), ...result.imagery.observations.flatMap(item=>link("spatial",item.id))]),
    hypotheses:result.hypotheses.map(item=>({key:item.key,state:item.state,title:null})),
    control:proposal?{code:proposal.protocol,title:[protocolCatalog[proposal.protocol].title,protocolEnglish[proposal.protocol]],
      instruction:null,target:proposal.target,reference:null}:null,
  };
}

export async function regionSubjects(tx: SqlClient,scope:MemoryScope,event:PlatformEvent,geometry:string|null) {
  const [discoveries,zones]=await Promise.all([discoveryKeys(tx,scope,event,geometry),zoneKeys(tx,scope,event,geometry)]);
  const subjects:RegionSubject[]=[];
  for (const target of discoveries.slice(0,maximumRegionSubjects)) {
    subjects.push({domain:"discovery",subject:target.subject,
      before:await discoveryVersion(tx,scope,target,event.createdAt,target.before),
      after:await discoveryVersion(tx,scope,target,event.createdAt,target.after)});
  }
  for (const target of zones.slice(0,maximumRegionSubjects)) {
    subjects.push({domain:"zone",subject:target.subject,before:zoneVersion(target.before),after:zoneVersion(target.after)});
  }
  return {subjects,truncated:discoveries.length>maximumRegionSubjects||zones.length>maximumRegionSubjects};
}
