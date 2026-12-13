import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import type { SavedAssessment } from "./assessments";
import type { BoundaryVersion,DataReference } from "./contracts";
import type { readZoneSatellite } from "./satellite";

export const zoneEvidenceVersion="zone-evidence-manifest-v1";
type SatelliteHistory=Awaited<ReturnType<typeof readZoneSatellite>>;
type TimeSpan={from:string;through:string};
type ReferenceType="measurement"|"dataset"|"model"|"satellite";
type FactKind="water_state"|"soil_profile"|"weather_context"|"irrigation"|"moisture_comparison"|"satellite_change"|"water_forecast";
type Confidence="point"|"fixed_area"|"parcel_context"|"regional_context"|"physical_model"|"raster_overlap";
type RawFact = {
  kind:FactKind; coverage:TimeSpan; scope:Confidence; sourceIds:string[];
  quantities:{ key:string; value:number; unit:string }[];
  limits:string[];
};
export type ZoneEvidenceFact=RawFact&{id:string};
type OmissionCode="source_after_cutoff"|"missing_source_reference"|"invalid_fact_window";
const validFact=(fact:RawFact)=>fact.coverage.from<=fact.coverage.through&&
  fact.quantities.every(row=>Number.isFinite(row.value)&&row.unit.length>0);

function sealFacts(facts:RawFact[],catalog:Map<string,EvidencePointer>,cutoff:string,boundaryId:string) {
  const checks:{kind:FactKind;through:string;code:OmissionCode;sourceIds:string[]}[]=[];
  const ready:ZoneEvidenceFact[]=[];
  for(const fact of facts) {
    const refs=fact.sourceIds.map(id=>catalog.get(id));
    let code:OmissionCode|undefined;
    if(!validFact(fact))code="invalid_fact_window";
    else if(!refs.length||refs.some(row=>!row))code="missing_source_reference";
    else if(refs.some(row=>Date.parse(row!.recordedAt)>Date.parse(cutoff)))code="source_after_cutoff";
    if(code) {
      checks.push({kind:fact.kind,through:fact.coverage.through,code,sourceIds:fact.sourceIds});
      continue;
    }
    ready.push({id:fingerprint([zoneEvidenceVersion,boundaryId,fact]).slice(0,24),...fact});
  }
  ready.sort((a,b)=>a.coverage.through.localeCompare(b.coverage.through)||a.id.localeCompare(b.id));
  return {ready,checks};
}
type EvidencePointer={
  id:string;type:ReferenceType;digest:string;recordedAt:string;label:string;origin?:DataReference["scope"];
};
const knownScope=(row:DataReference):Confidence=>row.scope==="point"?"point":row.scope==="zone"?"fixed_area":
  row.scope==="parcel"?"parcel_context":row.scope==="regional"?"regional_context":"physical_model";
const item=(key:string,value:number,unit:string)=>({key,value,unit});
const onDay=(day:string):TimeSpan=>({from:day,through:day});
const distinct=(values:string[])=>[...new Set(values)].sort();
function publishedFacts(assessment:SavedAssessment):RawFact[] {
  const {result,manifest}=assessment;
  const facts:RawFact[]=[];
  const water=result.computed;
  if(water&&result.anchor&&result.bounds)facts.push({
    kind:"water_state",coverage:onDay(water.date),scope:water.kind==="measurement"?(result.anchor.survey?"fixed_area":"point"):"physical_model",
    sourceIds:distinct([assessment.id,result.anchor.id,result.bounds.reference.id]),
    quantities:[item("depletion",water.mm,"mm"),item("root_depth",result.bounds.rootDepthCm,"cm")],
    limits:water.kind==="measurement"?[result.anchor.survey?"equal_weight_sample_sites":"single_point"]:
      [result.anchor.survey?"sampled_initial_state":"point_initial_state",...(result.status==="partial"?["later_days_missing"]:[])],
  });
  if(result.bounds)facts.push({
    kind:"soil_profile",coverage:onDay(result.bounds.reference.observedOn??manifest.asOf),
    scope:"point",sourceIds:[result.bounds.reference.id],limits:["single_point"],
    quantities:[item("root_depth",result.bounds.rootDepthCm,"cm"),item("capacity",result.bounds.capacityMm,"mm")],
  });
  const irrigated=result.waterDays;
  if(irrigated.length)facts.push({
    kind:"irrigation",coverage:{from:irrigated[0]!.date,through:irrigated.at(-1)!.date},scope:"fixed_area",
    sourceIds:distinct(result.dailyAudit.filter(row=>row.evaluated).flatMap(row=>row.irrigationRefs)),
    quantities:[item("applied_volume",result.totals.irrigationM3,"m3"),item("covered_days",irrigated.length,"day")],
    limits:["accepted_execution_records"],
  });

  const bySource = new Map<string,string[]>();
  for(const row of result.dailyAudit.filter(item=>item.evaluated)) {
    for(const id of row.weatherRefs) {
      const dates=bySource.get(id)??[];
      dates.push(row.date);
      bySource.set(id,dates);
    }
  }
  for(const reference of result.sources) {
    const days=bySource.get(reference.id);
    if(!days?.length)continue;
    facts.push({kind:"weather_context",coverage:{from:days[0]!,through:days.at(-1)!},scope:knownScope(reference),sourceIds:[reference.id],
      quantities:[item("used_days",days.length,"day")],
      limits:reference.scope==="regional"?["grid_context","coverage_dates_not_always_consecutive"]:["coverage_dates_not_always_consecutive"]});
  }
  for(const row of result.comparisons.slice(-31))facts.push({
    kind:"moisture_comparison",coverage:onDay(row.date),scope:row.survey?"fixed_area":"point",sourceIds:[assessment.id,row.id],
    quantities:[item("measured_depletion",row.mm,"mm"),item("model_minus_measurement",row.modelMinusObservedMm,"mm")],
    limits:[row.survey?"equal_weight_sample_sites":"single_point","comparison_same_calendar_day"],
  });
  for(const outlook of result.outlook.filter(row=>row.status==="ready"&&row.depletionMm!==null))
    facts.push({kind:"water_forecast",coverage:{from:manifest.asOf,through:outlook.target},scope:"physical_model",
      sourceIds:distinct([assessment.id,...outlook.sources.map(row=>row.id)]),quantities:[
        item("target_depletion",outlook.depletionMm!,"mm"),item("horizon",outlook.days,"day"),
      ],limits:["et0_sensitivity","no_future_irrigation_assumption","research"]});
  return facts;
}

export function zoneEvidencePacket(boundary:BoundaryVersion,assessment:SavedAssessment|null,satellite:SatelliteHistory) {
  const catalog=new Map<string,EvidencePointer>();
  const facts=assessment?publishedFacts(assessment):[];
  if(assessment) {
    catalog.set(assessment.id,{
      id:assessment.id,type:"model",digest:assessment.resultDigest,recordedAt:assessment.cutoff,label:assessment.method,
    });
    for(const reference of assessment.result.sources)catalog.set(reference.id,{
      id:reference.id,type:reference.dataKind==="measured"?"measurement":"dataset",
      digest:reference.digest,recordedAt:reference.importedAt,label:reference.name,origin:reference.scope,
    });
  }
  const omissions=satellite.shots.filter(shot=>!shot.observation||shot.observation.state==="limited").map(shot=>({
    id:shot.id,day:shot.day,reason:shot.observation?"insufficient_local_coverage":"scene_unavailable",
  }));
  for (const shot of satellite.shots) {
    if(!shot.day||!shot.observation||shot.observation.state==="limited")continue;
    catalog.set(shot.id,{id:shot.id,type:"satellite",digest:shot.digest,recordedAt:shot.available,label:shot.provider??"Uydu arşivi"});
    const observation=shot.observation;
    const coverage=observation.coverage;
    if(coverage===null)continue;
    facts.push({kind:"satellite_change",coverage:onDay(shot.day),scope:"raster_overlap",sourceIds:[shot.id],
      quantities:[
        item("local_coverage",coverage,"ratio"),
        item("comparable_pixels",observation.comparablePixels,"pixel"),
        ...("flaggedShare" in observation&&typeof observation.flaggedShare==="number"?[item("flagged_share",observation.flaggedShare,"ratio")]:[]),
      ],limits:["coincident_signal","causal_attribution_pending",...(observation.state==="partial_inventory"?["partial_region_inventory"]:[])]});
  }
  const cutoff=assessment?.cutoff??satellite.cutoff;
  const {ready,checks}=sealFacts(facts,catalog,cutoff,boundary.id);
  const budget=assessment?.result.budget;
  const verification=budget?{method:budget.method,through:budget.through,rows:budget.rows.length,
    conserved:budget.verified,residualMm:budget.residualMm,toleranceMm:budget.intervalToleranceMm}:null;
  const value = {
    version:zoneEvidenceVersion,zone:boundary.zone,boundary:boundary.id,shapeDigest:boundary.shapeDigest,
    fieldRevision:boundary.fieldRevision,assessment:assessment?.id??null,season:assessment?.manifest.season??null,
    from:assessment?.manifest.season.sowing??satellite.from,
    through:assessment?addDays(assessment.asOf,-1):satellite.through,
    cutoff,verification,
    facts:ready,gaps:assessment?.result.gaps??[],omissions,rejectedFacts:checks,truncated:satellite.truncated,
    references:[...catalog.values()].filter(row=>Date.parse(row.recordedAt)<=Date.parse(cutoff))
      .sort((a,b)=>a.id.localeCompare(b.id)),
  };
  return {...value,digest:fingerprint(value)};
}
