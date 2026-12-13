import { dayNumber } from "./engine";

export const attributionMethod="parcel-region-evidence-v1";
export type Measurement={
  id:string; regionId:string; date:string; metric:"soil_moisture"|"vegetation_cover";
  payload:{target:number;comparison:number;depthCm:number|null;method:string};
};
export type WaterContext={
  id:string; irrigationId:string; method:string; windowDays:number; stressDays:number;
  depletionMm:number; readilyAvailableMm:number; rootDepthCm:number; windowEnd:string;
};
export type AttributionManifest={
  spatialJob:string; anchor:string; geometry:string; validCoverage:number; broadShare:number;
  satelliteIds:string[]; regions:{id:string; meanChange:number; pixels:number; hasReference:boolean}[];
  measurements: Measurement[]; water:WaterContext|null;
  seasonal:{seasons:string[]; sourceIds:string[]; difference:number}|null;
  truncated:boolean;
};
type SignalState="supports"|"weakens"|"neutral"|"conflict"|"missing";
type EvidenceState={state:SignalState; sources:string[]; medianDifference:number|null; visits:number};
type Thesis="local_water_disparity"|"canopy_difference"|"general_phenology"|"measurement_disagreement";
type ThesisStatus="supported"|"weakened"|"unresolved"|"conflicting";
const round=(value:number)=>Number(value.toFixed(3));
function median(values:number[]) {
  const ordered=[...values].sort((a,b)=>a-b);
  return (ordered[Math.floor((ordered.length-1)/2)]!+ordered[Math.floor(ordered.length/2)]!)/2;
}
function pairTrend(rows: Measurement[],threshold:number):EvidenceState {
  const days=new Map<string,Measurement[]>();
  for (const row of rows) {
    const group=days.get(row.date)??[];
    group.push(row);
    days.set(row.date,group);
  }
  if (!days.size) return {state:"missing",sources:[],medianDifference:null,visits:0};
  const offsets=[...days.values()].map(day=>median(day.map(row=>row.payload.target-row.payload.comparison)));
  // Large opposing values on the same date also count as disagreement. Repeated readers on one date do not add visits.
  const withinDayConflict=[...days.values()].some(day=>day.some(row=>row.payload.target-row.payload.comparison<=-threshold) &&
    day.some(row=>row.payload.target-row.payload.comparison>=threshold));
  const result=median(offsets);
  const state:SignalState=withinDayConflict || offsets.some(v=>v<=-threshold) && offsets.some(v=>v>=threshold) ? "conflict" :
    result<=-threshold ? "supports" : result>=threshold ? "weakens" : "neutral";
  return {state,sources:rows.map(r=>r.id).sort(),medianDifference:round(result),visits:days.size};
}
function recentComparable(input:AttributionManifest,region:string) {
  const rows=input.measurements.filter(row=>row.regionId===region && row.date>=input.anchor &&
    dayNumber(row.date)-dayNumber(input.anchor)<=7);
  const grouped=new Map<string,Measurement[]>();
  for (const row of rows) {
    const method=row.payload.method.trim().toLocaleLowerCase("tr-TR").replace(/\s+/g," ");
    const key=[row.metric,method,row.payload.depthCm??""].join("/");
    const group=grouped.get(key)??[];
    group.push(row);
    grouped.set(key,group);
  }
  return [...grouped.values()].map(group=>{
    const head=group[0]!;
    return {metric:head.metric,method:head.payload.method,depthCm:head.payload.depthCm,
      ...pairTrend(group,head.metric==="soil_moisture"?5:12)};
  });
}
function summarize(signals:EvidenceState[]) {
  if (signals.some(s=>s.state==="conflict") || signals.some(s=>s.state==="supports") && signals.some(s=>s.state==="weakens"))
    return "conflicting" as const;
  if (signals.some(s=>s.state==="supports")) return "supported" as const;
  if (signals.some(s=>s.state==="weakens")) return "weakened" as const;
  return "unresolved" as const;
}

export function explainSpatialChange(input:AttributionManifest) {
  return {
    method:attributionMethod, anchor:input.anchor,truncated:input.truncated,waterContext:input.water,seasonal:input.seasonal,
    regions:input.regions.map(region=>{
      const groups=recentComparable(input,region.id);
      const moisture=groups.filter(g=>g.metric==="soil_moisture");
      const cover=groups.filter(g=>g.metric==="vegetation_cover");
      const depths=[...new Set(moisture.map(group=>group.depthCm))].map(depth=>summarize(moisture.filter(group=>group.depthCm===depth)));
      const depthPattern=depths.includes("supported") && depths.includes("weakened") ? "mixed_profile" : null;
      const moistureState:ThesisStatus=depths.includes("conflicting") ? "conflicting" : depthPattern ? "unresolved" : summarize(moisture);
      const coverState=summarize(cover);
      // Regional root-zone stress is a context signal. Only a paired local observation informs the local disparity.
      const modelState=input.water ? input.water.stressDays>=2 ? "parcel_stress" :
        input.water.stressDays===0 ? "no_parcel_stress" : "mixed_parcel" : "unavailable";
      const signalConflict=moistureState==="conflicting" || coverState==="conflicting";
      const crossScale=moistureState==="weakened" && modelState==="parcel_stress" ? "parcel_stress_local_wetter" :
        moistureState==="supported" && modelState==="no_parcel_stress" ? "parcel_calm_local_drier" : null;
      const hypotheses:{code:Thesis;state:ThesisStatus;sources:string[];context?:string}[]=[
        {code:"local_water_disparity",state:moistureState,sources:moisture.flatMap(g=>g.sources),context:modelState},
        {code:"canopy_difference",state:coverState,sources:cover.flatMap(g=>g.sources),context:"satellite_region"},
        {code:"general_phenology",state:
          input.seasonal && input.broadShare>=.65 && Math.abs(input.seasonal.difference)<=.05 ? "supported" :
          input.broadShare<.25 ? "weakened" : "unresolved",
          sources:[...input.satelliteIds,...(input.seasonal?.sourceIds??[])],context:"parcel_scope_only"},
        {code:"measurement_disagreement",state:signalConflict?"supported":"unresolved",
          sources:groups.flatMap(g=>g.sources),context:"separate_condition_and_cause"},
      ];
      const action=!region.hasReference ? "find_reference" : signalConflict ? "repeat_matched_measurement" :
        depthPattern ? "check_depth_profile" :
        !cover.length ? "check_paired_cover" : !moisture.length ? "check_paired_moisture" :
        moistureState==="supported" ? "check_water_distribution" : "inspect_non_water_factors";
      return {id:region.id,groups,hypotheses,action,crossScale,depthPattern};
    }),
  };
}

export type AttributionResult=ReturnType<typeof explainSpatialChange>;
export function explainChange(previous:AttributionResult|null,next:AttributionResult) {
  return next.regions.flatMap(region=>{
    const prior=previous?.regions.find(row=>row.id===region.id);
    if (!prior) return [];
    return region.hypotheses.flatMap(current=>{
      const old=prior.hypotheses.find(item=>item.code===current.code);
      if (!old || old.state===current.state && old.context===current.context) return [];
      const already=new Set(old.sources);
      return [{region:region.id,code:current.code,from:old.state,to:current.state,
        contextChanged:old.context!==current.context,newSources:current.sources.filter(id=>!already.has(id))}];
    });
  });
}
