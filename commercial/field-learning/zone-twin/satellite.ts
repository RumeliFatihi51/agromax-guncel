import type { SqlClient } from "../../db/store";
import { fingerprint } from "../../terra-brain/kernel";
import { projectZoneObservation } from "./geometry";
import type { SpatialResult } from "./geometry";
import type { BoundaryVersion } from "./contracts";
import type { ZoneScope } from "./zones";

type SpatialManifest = {
  frames?: { day:string; scene?:string; analysis?:string }[];
  provider?:string; method?:string; resolution?:number;
};
const limit = 24;
export const zoneSatelliteMethod = "zone-satellite-cell-intersection-v1";

export async function readZoneSatellite(tx:SqlClient,scope:ZoneScope,boundary:BoundaryVersion,from:string,through:string,cutoff:string,withSite=false,maximum=limit) {
  const records=(await tx.query(`select distinct on (manifest #>> '{frames,2,day}')
    id,state,result,manifest,coalesce(error_code,state) as quality,
    to_char(available_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as available
    from field_learning.spatial_jobs where org_id=$1 and field_id=$2 and geometry=$3
      and state in ('ready','failed','unavailable') and available_at<=$4::timestamptz
      and manifest #>> '{frames,2,day}' between $5 and $6
    order by manifest #>> '{frames,2,day}' desc,(state='ready') desc,available_at desc,id desc limit $7`,
  [scope.org,scope.field,boundary.fieldRevision,cutoff,from,through,maximum+1])).rows;
  const shots=records.slice(0,maximum).map(row=>{
    const manifest=row.manifest as SpatialManifest;
    const day=manifest.frames?.[2]?.day;
    const result=row.result as SpatialResult|null;
    const available=String(row.available);
    const base={id:String(row.id),day,available,provider:manifest.provider,method:manifest.method,
      resolution:manifest.resolution,frames:manifest.frames??[],digest:fingerprint([row.id,manifest,result])};
    return row.state==="ready"&&result?.state==="ready"
      ? {...base,observation:projectZoneObservation(boundary.shape,result,withSite)}
      : {...base,observation:null,quality:result?.state??String(row.quality)};
  });
  return {method:zoneSatelliteMethod,zone:scope.zone,boundary:boundary.id,from,through,cutoff,shots,truncated:records.length>maximum};
}
