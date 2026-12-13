import type { SqlClient } from "../../db/store";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import type { SavedAssessment } from "./assessments";
import type { BoundaryVersion,Receipt,Season } from "./contracts";
import { activeReceipts, buildCoverage, dayList, soilAt } from "./coverage";
import { classifyMoisture } from "./model";
import { receiptsAt, scopeKeys } from "./receipts";
import type { ZoneScope } from "./zones";

export const forecastAuditMethod="zone-water-outlook-observation-v1";
type Key = {scope:ZoneScope;boundary:BoundaryVersion;season:Season};
type AuditStatus="observed"|"no_measurement"|"irrigation_unknown"|"irrigation_different"|
  "later_target"|"incompatible_soil"|"ambiguous_measurements";
const precision=(value:number)=>Number(value.toFixed(6));
const compareTime=(a:string,b:string)=>Date.parse(a)-Date.parse(b);

function physicalProfile(a:ReturnType<typeof soilAt>,b:ReturnType<typeof soilAt>) {
  if(a.state!=="present"||b.state!=="present")return false;
  const values=(entry:typeof a.value)=>[entry.rootDepthCm,entry.fieldCapacity,entry.wiltingPoint];
  return fingerprint(values(a.value))===fingerprint(values(b.value));
}

export function auditForecasts(runs:SavedAssessment[],receipts:Receipt[],cutoff:string,today:string) {
  const evidence=activeReceipts(receipts,cutoff);
  const byDate=new Map<string,Receipt[]>();
  for(const row of evidence.filter(row=>row.kind==="moisture"&&row.input.moisture)) {
    const day=row.input.moisture!.date;
    const list=byDate.get(day)??[];
    list.push(row);byDate.set(day,list);
  }
  const history=buildCoverage(evidence,today);
  const chosen=new Set<string>();
  const ordered=[...runs].sort((a,b)=>compareTime(a.cutoff,b.cutoff)||a.id.localeCompare(b.id));
  const results=ordered.flatMap(run=>{
    const anchor=run.result.anchor;
    const pinned=anchor?soilAt(run.manifest.receipts,anchor.date):null;
    return run.result.outlook.flatMap(forecast=>{
      const identity=run.asOf+"/"+forecast.days;
      if(forecast.status!=="ready"||forecast.depletionMm===null||chosen.has(identity))return [];
      chosen.add(identity);
      const base={
        report:run.id,reportDigest:run.resultDigest,issued:run.asOf,cutoff:run.cutoff,
        horizon:forecast.days,target:forecast.target,forecastMm:forecast.depletionMm,
        forecastSourceIds:forecast.sources.map(row=>row.id),
        assumedGrossMm:forecast.assumedIrrigationMm,
      };
      const outcome=(state:AuditStatus,issueDays:string[]=[],receiptIds:string[]=[],measuredMm:number|null=null)=>({
        ...base,state,issueDays,receiptIds,measuredMm,
        errorMm:measuredMm===null?null:precision(forecast.depletionMm!-measuredMm),
      });
      if(forecast.target>=today)return [outcome("later_target")];
      const now=soilAt(evidence,forecast.target);
      if(!pinned||now.state!=="present"||!physicalProfile(pinned,now))
        return [outcome("incompatible_soil")];
      const days=dayList(run.asOf,forecast.target,8).map(date=>history.day(date));
      const notKnown=days.filter(row=>row.irrigation.state!=="present");
      if(notKnown.length)return [outcome("irrigation_unknown",notKnown.map(row=>row.date))];
      const different=days.filter(row=>row.irrigation.state==="present"&&row.irrigation.value.grossMm!==forecast.assumedIrrigationMm);
      if(different.length)return [outcome("irrigation_different",different.map(row=>row.date),
        [...new Set(different.flatMap(row=>row.irrigation.sources.map(item=>item.id)))])];
      const candidates=(byDate.get(forecast.target)??[]).filter(row=>compareTime(row.createdAt,run.cutoff)>0)
        .map(row=>classifyMoisture(row,{soil:now.value,source:now.source},run.manifest.season.sowing,addDays(today,-1)))
        .flatMap(row=>row.state==="usable"?[row.reading]:[]);
      if(!candidates.length)return [outcome("no_measurement")];
      if(candidates.length>1)return [outcome("ambiguous_measurements",[],candidates.map(row=>row.id))];
      const [observed]=candidates;
      const sources=[...new Set([observed!.id,...days.flatMap(row=>row.irrigation.sources.map(item=>item.id))])];
      return [outcome("observed",[],sources,observed!.mm)];
    });
  }).sort((a,b)=>b.target.localeCompare(a.target)||a.horizon-b.horizon);
  const statistics=[1,3,7].map(horizon=>{
    const points=results.filter(row=>row.horizon===horizon&&row.errorMm!==null);
    const values=points.map(row=>row.errorMm!);
    return {horizon,checked:values.length,
      meanAbsoluteMm:values.length?precision(values.reduce((sum,value)=>sum+Math.abs(value),0)/values.length):null,
      biasMm:values.length?precision(values.reduce((sum,value)=>sum+value,0)/values.length):null,
    };
  });
  return {method:forecastAuditMethod,outcomes:results,statistics};
}

export async function readZoneForecastAudit(tx:SqlClient,key:Key,cutoff:string,today:string) {
  const limit=180;
  const records=await tx.query(`select id,as_of_day::text as "asOf",result_digest as "resultDigest",manifest,result,
    to_char(cutoff_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cutoff
    from field_learning.zone_assessments where org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 and season_id=$5
      and kind='current' and cutoff_at<=$6::timestamptz
      and exists(select 1 from jsonb_array_elements(result->'outlook') slot where slot->>'status'='ready')
    order by cutoff_at desc,id desc limit $7`,[...scopeKeys(key),cutoff,limit+1]);
  const receipts=await receiptsAt(tx,key,cutoff);
  const result=auditForecasts(records.rows.slice(0,limit) as unknown as SavedAssessment[],receipts,cutoff,today);
  const report={...result,cutoff,zone:key.scope.zone,boundary:key.boundary.id,season:key.season.id,truncated:records.rows.length>limit};
  return {...report,digest:fingerprint(report)};
}
