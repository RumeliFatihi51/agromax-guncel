import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { diagnosePilotReadiness } from "./pilot-readiness";
import { activeDatasetAt } from "./dataset-correction-store";
import type { PilotSource } from "./water-pilot";
import { localDay } from "./engine";

type Scope={org:string;field:string;geometry:string;season:number};
type Condition={day:string|null;sowing:string|null};

async function archivedScope(tx:SqlClient,scope:Scope,reportId:string) {
  const [entry]=(await tx.query(`select id,geometry,season,
      to_char(issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cutoff,
      result #>> '{water,day}' as day,manifest->>'sowing' as sowing
    from field_learning.pilot_reports where org_id=$1 and field_id=$2 and id=$3
      and not synthetic`,[scope.org,scope.field,reportId])).rows;
  if(!entry)throw new DomainError("READINESS_ARCHIVE_NOT_FOUND","Bu kararın veri hazırlığı bulunamadı.",404);
  if(Number(entry.season)!==scope.season)throw new DomainError("READINESS_ARCHIVE_SEASON","Karar seçili sezona ait değil.",422);
  return {cutoff:String(entry.cutoff),geometry:String(entry.geometry),
    condition:{day:localDay(entry.day),sowing:localDay(entry.sowing)}};
}

export async function readPilotReadiness(tx:SqlClient,scope:Scope,now:string,reportId?:string) {
  const archive=reportId?await archivedScope(tx,scope,reportId):null;
  const cutoff=archive?.cutoff??now;
  const geometry=archive?.geometry??scope.geometry;
  const args=[scope.org,scope.field,geometry,scope.season,cutoff];
  const sources=(await tx.query(`select id,kind,digest,metadata,rows,
      to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "availableAt"
    from terra_brain.datasets d where org_id=$1 and field_id=$2 and geometry_version=$3 and season=$4
      and created_at<=$5::timestamptz and ${activeDatasetAt("d","$5")}
    order by created_at desc,id desc limit 251`,args)).rows as unknown as PilotSource[];
  const condition:Condition|undefined=archive?.condition??(await tx.query(`select result #>> '{water,day}' as day,manifest->>'sowing' as sowing
    from field_learning.pilot_reports where org_id=$1 and field_id=$2 and geometry=$3 and season=$4 and issued_at<=$5::timestamptz
      and not synthetic order by issued_at desc,id desc limit 1`,args)).rows.map(row=>({day:localDay(row.day),sowing:localDay(row.sowing)}))[0];
  const result=diagnosePilotReadiness({field:scope.field,geometry,season:scope.season,cutoff,
    sources:sources.slice(0,250),truncated:sources.length>250,sowing:condition?.sowing??null,
    latestBalanceDay:condition?.day??null});
  return {...result,cutoff,reportId:reportId??null,currentGeometry:geometry===scope.geometry};
}
