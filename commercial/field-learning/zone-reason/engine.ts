import { fingerprint } from "../../terra-brain/kernel";
import { hypothesisNames, reasoningMethod } from "./contracts";
import type { Hypothesis,HypothesisKey,HypothesisStatus,Manifest,Protocol,Signal } from "./contracts";
import { collectSignals,decisionPolicy } from "./signals";
import { proposalsFor } from "./protocols";
import { spanDays } from "./context";
import { waterEventLedger } from "./event-ledger";
import { reviewEvidenceDependence } from "./dependency";

const statusTitles:Record<HypothesisStatus,string>={
  supported:"Gözlem destekliyor",
  weakened:"Karşı kanıt var",
  conflicting:"Saha kanıtları farklı yönlerde",
  context_only:"Araştırma işareti",
  needs_data:"Ayırt edecek veri gerekli",
};
const gapRules:Record<HypothesisKey,Protocol[]>={
  root_deficit:["root_profile","application_log"],
  excess_water:["standing_water","root_profile"],
  seasonal_transition:["growth_stage"],
  observation_quality:["clear_image","paired_cover"],
  canopy_disparity:["paired_cover","growth_stage"],
};

function countFamilies(items:Signal[],side:Signal["side"],available:(value:Signal)=>boolean) {
  return new Set(items.filter(row=>row.side===side&&available(row)).map(row=>row.family)).size;
}
function explainHypothesis(key:HypothesisKey,state:HypothesisStatus,items:Signal[]) {
  if(state==="conflicting")return "Aynı dönemde farklı yönde bulgular var. Örnek noktaları ve yöntemi kontrol et.";
  if(state==="needs_data")return items.find(item=>item.side==="missing")?.reason??"Bu açıklamayı ayırmaya yetecek ölçüm gelmedi.";
  const desired=state==="supported"?"supports":state==="weakened"?"weakens":"context";
  return items.find(item=>item.side===desired&&item.tier==="field")?.reason??
    items.find(item=>item.side===desired)?.reason??
    items.find(item=>item.side==="supports")?.reason??items.find(item=>item.side==="weakens")?.reason??
    statusTitles[state];
}
function evaluateHypothesis(key:HypothesisKey,signals:Signal[]) {
  const items=signals.filter(item=>item.hypothesis===key);
  const direct=(signal:Signal)=>signal.tier==="field"||key==="observation_quality"&&signal.tier==="remote";
  const support=countFamilies(items,"supports",direct);
  const counter=countFamilies(items,"weakens",direct);
  const extraSupport=countFamilies(items,"supports",row=>!direct(row));
  const extraCounter=countFamilies(items,"weakens",row=>!direct(row));

  const state:HypothesisStatus=support&&counter?"conflicting":support?"supported":counter?"weakened":
    extraSupport||extraCounter||items.some(row=>row.side==="context")?"context_only":"needs_data";
  // A model on its own is still independently contestable by an incompatible local profile.
  const mismatch=support&&extraCounter||counter&&extraSupport;
  const blockedOn=state==="needs_data"||state==="conflicting"||state==="context_only"||mismatch
    ?gapRules[key]:[];
  return {key,state,signalIds:items.map(item=>item.id),independentSupport:support,independentCounter:counter,
    otherSupport:extraSupport,otherCounter:extraCounter,blockedOn,explanation:explainHypothesis(key,state,items),
    modelDisagreement:Boolean(mismatch)} satisfies Hypothesis & {modelDisagreement:boolean};
}

function compareSupport(left:Hypothesis,right:Hypothesis) {
  const scale={conflicting:0,supported:1,context_only:2,needs_data:3,weakened:4};
  return scale[left.state]-scale[right.state]||right.independentSupport-left.independentSupport||
    hypothesisNames.indexOf(left.key)-hypothesisNames.indexOf(right.key);
}
function actionGate(input:Manifest,analysis:ReturnType<typeof collectSignals>,hypotheses:Hypothesis[]) {
  const blocks:string[]=[];
  const byKey=(key:HypothesisKey)=>hypotheses.find(item=>item.key===key)!;
  const root=byKey("root_deficit"),wet=byKey("excess_water");
  if(root.state!=="supported")blocks.push("root_not_supported");
  if(!input.water.complete||input.water.anomaly)blocks.push("balance_incomplete");
  if(!input.water.computedDate||spanDays(input.water.computedDate,input.observedThrough)>2)blocks.push("older_balance");
  if(input.water.depletionMm===null||input.water.thresholdMm===null||input.water.depletionMm<input.water.thresholdMm)blocks.push("model_below_threshold");
  if(analysis.gapDays.some(row=>row.code==="irrigation_conflict"||row.code==="weather_conflict"))blocks.push("contradictory_inputs");
  if(wet.state==="supported"||wet.state==="conflicting"||analysis.signals.some(row=>row.key==="wet_profile"))
    blocks.push("surface_water_unresolved");
  if(input.truncated.checks)blocks.push("inspection_inventory_limited");
  return {mode:blocks.length?"inspection_only":"scenario_ready",blocks} as const;
}

export function evaluateZoneReasoning(input:Manifest) {
  const analysis=collectSignals(input);
  const {imagery,gapDays,signals,sources}=analysis;
  const hypotheses=hypothesisNames.map(key=>evaluateHypothesis(key,signals)).sort(compareSupport);
  const leading=hypotheses.find(item=>item.state==="supported"&&item.key!=="observation_quality")??null;
  const conflict=hypotheses.some(item=>item.state==="conflicting");
  const alternatives=hypotheses.filter(item=>item.state!=="weakened"&&item.key!==leading?.key).map(row=>row.key);
  const {picks,version}=proposalsFor(input,analysis,hypotheses);
  const recommendations=picks.slice(0,6);
  const principal=recommendations[0]??null;
  const planning=actionGate(input,analysis,hypotheses);
  const dependence=reviewEvidenceDependence(input,analysis,hypotheses,evaluateHypothesis,principal?.protocol??null);
  const ledger=waterEventLedger(input,imagery.anchor);
  const catalogue=new Map([...input.packet.references,...sources].map(row=>[row.id,row]));
  const timelineIds=new Set(ledger.events.flatMap(row=>row.references));
  const sourceIds=new Set([...sources.map(row=>row.id),...timelineIds]);
  const code=conflict?"resolve_conflict":leading?"supported_observation":
    hypotheses.some(row=>row.state==="context_only")?"provisional":"evidence_needed";
  const summary={code,leading:leading?.key??null,alternatives,
    nextProtocol:principal?.protocol??null,localDate:imagery.anchor??input.water.computedDate??input.observedThrough,
    sceneCount:imagery.repeats.length};
  return {method:reasoningMethod,manifestDigest:fingerprint(input),observedThrough:input.observedThrough,scope:input.scope,assessment:input.assessment,
    summary,hypotheses,signals,ledger,dependence,gaps:gapDays,
    sources:[...catalogue.values()].filter(row=>sourceIds.has(row.id)).sort((a,b)=>a.id.localeCompare(b.id)),
    imagery:{anchor:imagery.anchor,latestUsable:imagery.mostRecentUsable,site:imagery.site,
      observations:imagery.frames.map(row=>({id:row.scene.id,date:row.scene.day,quality:row.grade,provider:row.scene.provider??null,
        coverage:row.scene.observation?.coverage??null,resolution:row.scene.observation?.resolution??null}))},
    protocolVersion:version,recommendations,planning,limits:decisionPolicy,truncated:input.truncated};
}
export type ReasonResult=ReturnType<typeof evaluateZoneReasoning>;
export function freezeReasoning(input:Manifest) {
  const result=evaluateZoneReasoning(input);
  return {result,resultDigest:fingerprint(result)};
}
