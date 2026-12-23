import { z } from "zod";
import type { SqlClient } from "../db/store";
import { evaluateParcel, localDay, type Manifest } from "../field-learning/engine";
import { geometryHash } from "../../server/analysis-jobs.js";

export const riskLevels = ["urgent", "inspect", "needs_data", "monitor"] as const;
export const coopId = z.string().regex(/^[a-f0-9]{32}$/);
export const accountId = z.string().trim().min(1).max(160).regex(/^[a-zA-Z0-9_-]+$/);
export type Risk = typeof riskLevels[number];

type Observation = { day: string; ndvi?: unknown; ndmi?: unknown; ndviCoverage?: unknown; ndmiCoverage?: unknown };
type ParcelRow = {
  farm: string; farmName: string; id: string; name: string; crop: string | null;
  geometry: unknown; raw?: string; sourceRevision: string | null; provider: string | null;
  method: string | null; synthetic: boolean | null; observations: Observation[] | null; scope: string;
};
const validIndex=(value:unknown) => typeof value==="number" && Number.isFinite(value) && value>=-1 && value<=1;
const validCoverage=(value:unknown) => typeof value==="number" && Number.isFinite(value) && value>=0 && value<=1;

export function triageParcel(row:ParcelRow, day:string) {
  const boundary = row.raw ? JSON.parse(row.raw).geometry : row.geometry;
  const geometry = boundary ? geometryHash(boundary) : null;
  const source = geometry && row.sourceRevision===geometry && row.provider && row.method && !row.synthetic;
  const manifest:Manifest = {geometry:geometry??"",synthetic:false,day,crop:row.crop,
    seasons:[],series:{NDVI:[],NDMI:[]},fieldEvidence:[],feedback:[]};
  const cohort = [row.provider,row.method].join("/");
  if (source && Array.isArray(row.observations)) {
    for (const scene of row.observations) {
      const date = localDay(scene.day);
      if (!date || date > day) continue;
      for (const [index,value,coverage] of [
        ["NDVI",scene.ndvi,scene.ndviCoverage],
        ["NDMI",scene.ndmi,scene.ndmiCoverage],
      ] as const) {
        if (!validIndex(value) || !validCoverage(coverage)) continue;
        manifest.series[index].push({day:date,mean:value as number,coverage:coverage as number,
          id:row.id+"/"+date,cohort});
      }
    }
    for (const points of Object.values(manifest.series)) points.sort((a,b)=>a.day.localeCompare(b.day));
  }
  const result=evaluateParcel(manifest);
  const ndvi=result.indices.NDVI, ndmi=result.indices.NDMI;
  const paired=ndvi.status==="decline" && ndmi.status==="decline" &&
    result.hypotheses.some(hypothesis=>hypothesis.code==="water_context"&&hypothesis.state==="supported");
  const risk:Risk=paired?"urgent":ndvi.status==="decline"||ndmi.status==="decline"?"inspect":
    ndvi.status==="stable"?"monitor":"needs_data";
  const reason=!geometry?"no_boundary":!source?"no_current_source":paired?"paired_decline":
    ndvi.status==="decline"?"cover_decline":ndmi.status==="decline"?"moisture_index_decline":
      ndvi.status==="stale"?"stale":ndvi.status==="stable"?"stable":"insufficient";
  return {field:row.id,farm:row.farm,farmName:row.farmName,name:row.name,crop:row.crop,risk,reason,geometry,
    canDispatch:row.scope==="dispatch"&&!!geometry,latest:ndvi.latest?.day??ndmi.latest?.day??null,
    provider:source?row.provider:null,method:source?row.method:null,
    indices:{ndvi:ndvi.latest?.mean??null,ndmi:ndmi.latest?.mean??null,
      ndviChange:ndvi.recentChange,ndmiChange:ndmi.recentChange,coverage:ndvi.coverage??ndmi.coverage},
  };
}
export type TriageParcel=ReturnType<typeof triageParcel>;

export function rankFarms(parcels:TriageParcel[]) {
  const groups=new Map<string,{farm:string;name:string;risk:Risk;counts:Record<Risk,number>;total:number;latest:string|null}>();
  for(const parcel of parcels) {
    let farm=groups.get(parcel.farm);
    if (!farm) {
      farm={farm:parcel.farm,name:parcel.farmName,risk:parcel.risk,
        counts:{urgent:0,inspect:0,needs_data:0,monitor:0},total:0,latest:null};
      groups.set(parcel.farm,farm);
    }
    farm.total++;
    farm.counts[parcel.risk]++;
    if (riskLevels.indexOf(parcel.risk)<riskLevels.indexOf(farm.risk)) farm.risk=parcel.risk;
    if (parcel.latest&&(!farm.latest||parcel.latest>farm.latest)) farm.latest=parcel.latest;
  }
  return [...groups.values()].sort((a,b)=>riskLevels.indexOf(a.risk)-riskLevels.indexOf(b.risk)||
    b.counts.urgent-a.counts.urgent||b.counts.inspect-a.counts.inspect||
    b.counts.needs_data-a.counts.needs_data||a.name.localeCompare(b.name,"tr")||a.farm.localeCompare(b.farm));
}

export async function readTriage(tx:SqlClient,hub:string,day:string,farm:string|null=null,field:string|null=null) {
  const rows=(await tx.query(`
    with allowed as (
      select $1::text as farm, 'dispatch' as scope
      union all select farm_id,scope from field_learning.coop_grants where hub_id=$1 and revoked_at is null
    ), parcels as (
      select o.id as farm,o.name as "farmName",f.id,f.body as raw,f.body::jsonb as data,g.scope
      from allowed g join organizations o on o.id=g.farm join farm_records f on f.user_id=g.farm
      where f.kind='field' and f.body::jsonb->>'deletedAt' is null
        and coalesce(f.body::jsonb->>'demo','false')<>'true'
        and ($2::text is null or o.id=$2) and ($3::text is null or f.id=$3)
      order by o.id,f.id limit 25001
    )
    select p.farm,p."farmName",p.id,p.scope,p.data->>'name' as name,p.data->>'crop' as crop,p.raw,
      a.geometry_hash as "sourceRevision", a.body::jsonb->>'provider' as provider,a.body::jsonb->>'method' as method,
      a.body::jsonb->'demo'='true'::jsonb as synthetic, scene.observations
    from parcels p left join farm_analyses a on a.field_id=p.id
    left join lateral (
      select jsonb_agg(jsonb_build_object('day',coalesce(v->>'from',v->>'date'),'ndvi',v#>'{stats,NDVI,mean}',
        'ndmi',v#>'{stats,NDMI,mean}','ndviCoverage',v#>'{stats,NDVI,coverage}',
        'ndmiCoverage',v#>'{stats,NDMI,coverage}')
        order by ordinal) as observations
      from (
        select v,ordinal from jsonb_array_elements(case when jsonb_typeof(a.body::jsonb->'observations')='array'
          then a.body::jsonb->'observations' else '[]'::jsonb end) with ordinality src(v,ordinal)
        order by ordinal desc limit 40
      ) scenes
    ) scene on true`,[hub,farm,field])).rows as unknown as ParcelRow[];
  return {truncated:rows.length>25000,rows:rows.slice(0,25000).map(row=>triageParcel(row,day))
    .sort((a,b)=>riskLevels.indexOf(a.risk)-riskLevels.indexOf(b.risk)||
      (a.indices.ndviChange??1)-(b.indices.ndviChange??1)||
      a.farm.localeCompare(b.farm)||a.field.localeCompare(b.field))};
}
