import type { SqlClient } from "../../db/store";
import type { FieldScope } from "../zone-twin/zones";
import { fieldZones } from "../zone-twin/zones";
import { dateOf } from "./context";
import type { HypothesisKey,Protocol } from "./contracts";

type RowStatus="outside_profile"|"setup"|"water"|"evaluate"|"refresh"|"conflict"|"check_open"|"inspect"|"compare";
type Metadata={
  boundary:string;season:string|null;sowing:string|null;assessment:string|null;run:string|null;
  day:string|null;cutoff:string|null;assessmentDay:string|null;atAssessment:string|null;
  mode:"inspection_only"|"scenario_ready"|null;summary:string|null;leading:HypothesisKey|null;
  next:Protocol|null;openCount:number;overdueCount:number;protocol:Protocol|null;point:[number,number]|null;
  revisedSources:boolean;
};
const rank:Record<RowStatus,number>={conflict:0,check_open:1,refresh:2,inspect:3,compare:4,evaluate:5,water:6,setup:7,outside_profile:8};

function status(row:Metadata|undefined,today:string):RowStatus {
  if(!row?.season)return "setup";
  if(!row.assessment)return "water";
  if(!row.run)return "evaluate";
  if(row.atAssessment!==row.assessment||row.day!==today||row.assessmentDay!==today||row.revisedSources)return "refresh";
  if(row.summary==="resolve_conflict")return "conflict";
  if(row.openCount>0)return "check_open";
  if(row.mode==="scenario_ready")return "compare";
  return "inspect";
}

async function latestMetadata(tx:SqlClient,scope:FieldScope,boundaries:string[],now:string) {
  const data=await tx.query(`
    select season.boundary_id as boundary,season.id as season,season.sowing_day::text as sowing,
      assessment.id as assessment,assessment.as_of_day::text as "assessmentDay",
      run.id as run,run.as_of_day::text as day,
      to_char(run.cutoff_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cutoff,
      run.assessment_id as "atAssessment",
      run.result #>> '{planning,mode}' as mode,run.result #>> '{summary,code}' as summary,
      run.result #>> '{summary,leading}' as leading,run.result #>> '{summary,nextProtocol}' as next,
      coalesce(counts.open,0)::int as "openCount",coalesce(counts.overdue,0)::int as "overdueCount",
      active.protocol,active.target as point,
      exists(select 1 from field_learning.zone_reason_checks c
        where (c.org_id,c.field_id,c.zone_id,c.boundary_id,c.season_id)=
          (season.org_id,season.field_id,season.zone_id,season.boundary_id,season.id)
        and c.closed_at>run.cutoff_at and c.closed_at<=$4::timestamptz)
      or exists(select 1 from field_learning.spatial_jobs s
        where s.org_id=season.org_id and s.field_id=season.field_id and s.geometry=$5
          and s.state in ('ready','failed','unavailable')
          and s.available_at>run.cutoff_at and s.available_at<=$4::timestamptz
          and (s.manifest #>> '{frames,2,day}') between greatest(season.sowing_day,$6::date-35)::text and ($6::date)::text)
      as "revisedSources"
    from (select distinct on (boundary_id) id,org_id,field_id,zone_id,boundary_id,sowing_day
      from field_learning.zone_seasons
      where org_id=$1 and field_id=$2 and boundary_id=any($3::text[])
      order by boundary_id,sowing_day desc,id desc) season
    left join lateral (
      select id,as_of_day from field_learning.zone_assessments a
      where (a.org_id,a.field_id,a.zone_id,a.boundary_id,a.season_id)=
        (season.org_id,season.field_id,season.zone_id,season.boundary_id,season.id)
        and a.kind='current' and a.created_at<=$4::timestamptz
      order by a.as_of_day desc,a.created_at desc,a.id desc limit 1
    ) assessment on true
    left join lateral (
      select id,as_of_day,result,cutoff_at,assessment_id from field_learning.zone_reason_runs r
      where (r.org_id,r.field_id,r.zone_id,r.boundary_id,r.season_id)=
        (season.org_id,season.field_id,season.zone_id,season.boundary_id,season.id)
        and cutoff_at<=$4::timestamptz
      order by r.cutoff_at desc,r.id desc limit 1
    ) run on true
    left join lateral (
      select count(*) filter (where (created_at at time zone 'UTC')::date+21>=$6::date) as open,
        count(*) filter (where (created_at at time zone 'UTC')::date+21<$6::date) as overdue
      from field_learning.zone_reason_checks c
      where (c.org_id,c.field_id,c.zone_id,c.boundary_id,c.season_id)=
        (season.org_id,season.field_id,season.zone_id,season.boundary_id,season.id)
        and created_at<=$4::timestamptz and (closed_at is null or closed_at>$4::timestamptz)
    ) counts on true
    left join lateral (
      select protocol,target from field_learning.zone_reason_checks c
      where (c.org_id,c.field_id,c.zone_id,c.boundary_id,c.season_id)=
        (season.org_id,season.field_id,season.zone_id,season.boundary_id,season.id)
        and created_at<=$4::timestamptz and (closed_at is null or closed_at>$4::timestamptz)
        and (created_at at time zone 'UTC')::date+21>=$6::date
      order by created_at,id limit 1
    ) active on true
  `,[scope.org,scope.field,boundaries,now,scope.fieldRevision,dateOf(now)]);
  return new Map((data.rows as unknown as Metadata[]).map(row=>[row.boundary,row]));
}

export async function fieldReasonBoard(tx:SqlClient,scope:FieldScope,now:string) {
  const zones=(await fieldZones(tx,scope)).filter(row=>row.state==="active"&&row.fieldRevision===scope.fieldRevision);
  const index=zones.length?await latestMetadata(tx,scope,zones.map(row=>row.id),now):new Map<string,Metadata>();
  const rows=zones.map(boundary=>{
    const evidence=index.get(boundary.id);
    const decision=scope.eligible?status(evidence,dateOf(now)):"outside_profile";
    return {
      zone:boundary.zone,boundary:boundary.id,name:boundary.name,version:boundary.version,areaM2:boundary.areaM2,
      state:decision,season:evidence?.season??null,sowing:evidence?.sowing??null,run:evidence?.run??null,
      cutoff:evidence?.cutoff??null,leading:evidence?.leading??null,protocol:evidence?.protocol??evidence?.next??null,
      point:evidence?.point??null,openChecks:evidence?.openCount??0,overdueChecks:evidence?.overdueCount??0,
    };
  }).sort((a,b)=>rank[a.state]-rank[b.state]||b.openChecks-a.openChecks||
    (a.cutoff??"").localeCompare(b.cutoff??"")||a.name.localeCompare(b.name,"tr")||a.zone.localeCompare(b.zone));
  const board={field:scope.field,fieldRevision:scope.fieldRevision,today:dateOf(now),
    activeAreaM2:rows.reduce((sum,row)=>sum+row.areaM2,0),
    buckets:Object.keys(rank).map(state=>({state,count:rows.filter(row=>row.state===state).length})),
    rows,openChecks:rows.reduce((sum,row)=>sum+row.openChecks,0),
    overdueChecks:rows.reduce((sum,row)=>sum+row.overdueChecks,0)};
  return board;
}
