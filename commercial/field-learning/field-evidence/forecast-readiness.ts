
import type { SqlClient } from "../../db/store";
import type { readTwin, TwinScope } from "../dynamic-twin-store";
import { dailyIrrigation, measuredRootDepletion } from "../water-pilot";
import { sourcesFor } from "../water-pilot-store";
import type { StudySources } from "./sources";

type Twin = Awaited<ReturnType<typeof readTwin>>;
type Anchor = NonNullable<StudySources["forecast"]>;

const near = (left:number,right:number) => Math.abs(left-right)<=1e-6;

export async function forecastReadiness(
  tx:SqlClient,
  scope:TwinScope,
  run:Twin,
  anchor:Anchor,
  at:string,
) {
  const days = run.result.dates;
  const cutoffDay = at.slice(0,10);
  const option = run.result.options.find(row=>row.key===anchor.option);
  if (!option) return [];
  const soilId = run.manifest.forecast.balance.sources.find(row=>row.kind==="soil")?.id;
  const records = await sourcesFor(tx,scope,run.season,at);
  const available = records.filter(row=>!row.metadata.synthetic && row.metadata.origin==="measurement" &&
    Date.parse(row.availableAt)>Date.parse(run.createdAt));
  const irrigation = available.filter(row=>row.kind==="irrigation");
  const moisture = available.filter(row=>row.kind==="moisture");
  const soil = !!soilId && records.some(row=>row.id===soilId);
  const scenario = new Map(option.plan.map(row=>[row.date,row.grossMm]));
  const bridge = anchor.bridgeDay;
  if (bridge) {
    const previous = run.manifest.forecast.irrigation.find(row=>row.date===bridge)?.grossMm ?? 0;
    scenario.set(bridge,previous);
  }

  return days.map((day,index)=>{
    if(day>=cutoffDay)return {
      day,state:"future_or_open_day" as const,measurement:null,irrigation:null,mismatches:[],
    };
    const path = (bridge?[bridge]:[]).concat(days.slice(0,index+1));
    const matchingProfiles = moisture.filter(row=>row.rows.some(item=>"date" in item&&item.date===day));
    const profile = soil && soilId
      ? matchingProfiles.find(row=>measuredRootDepletion(row,day,run.result.soil,soilId)!==null)
      : null;
    const completeLogs = irrigation.flatMap(row=>{
      const actual = dailyIrrigation(row,path);
      return actual ? [{row,actual}] : [];
    });
    const exact = completeLogs.find(log=>log.actual.every(item=>near(item.grossMm,scenario.get(item.date)??0)));
    const latestComplete = exact ?? completeLogs[0];
    const mismatches = latestComplete?.actual.flatMap(item=>{
      const expected=scenario.get(item.date)??0;
      return near(expected,item.grossMm) ? [] : [{day:item.date,plannedMm:expected,actualMm:item.grossMm}];
    }) ?? [];
    const scored=run.outcomes.find(row=>row.day===day&&row.option===option.key);
    const state = scored ? "matched"
      : !soil ? "soil_version_missing"
      : !profile ? matchingProfiles.length ? "root_depth_incomplete" : "moisture_missing"
      : !latestComplete ? "irrigation_log_missing"
      : mismatches.length ? "different_irrigation"
      : "needs_source_review";
    return {
      day,state,
      measurement:scored?.measurement??profile?.id??null,
      irrigation:scored?.irrigation??latestComplete?.row.id??null,
      mismatches,
    };
  });
}
