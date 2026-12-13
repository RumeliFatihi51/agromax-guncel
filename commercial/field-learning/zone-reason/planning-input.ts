import { z } from "zod";
import type { SqlClient } from "../../db/store";
import { DomainError } from "../../core/errors";
import { fingerprint } from "../../terra-brain/kernel";
import { readAssessment, replayAssessment } from "../zone-twin/assessments";
import { editableBoundary } from "../zone-twin/zones";
import { zoneDate, zoneDigest, zoneId } from "../zone-twin/contracts";
import type { ReasonScope } from "./context";
import { handoffVersion } from "./contracts";
import { readHandoff } from "./handoff";
import { scenarioContext, scenarioContextVersion } from "./scenario-context";
import { getReason } from "./storage";

const nonnegative=z.number().finite().nonnegative();
const sourceList=z.array(zoneId);
const nullableNumber=nonnegative.nullable();
const operatingInputs=[
  "available_water_m3","water_cost_per_m3","energy_cost_basis","labour_cost_basis","available_dates",
] as const;
const timing=z.object({
  from:zoneDate, firstPlanningDay:zoneDate,
  depletionMm:nonnegative, rootDepthCm:z.number().positive(), stressThresholdMm:z.number().positive(),capacityMm:z.number().positive(),
  checkedMassBalance:z.literal(true),sampleCount:z.number().int().positive(),
}).strict().refine(state=>state.from<state.firstPlanningDay&&
  state.depletionMm<=state.capacityMm&&state.stressThresholdMm<=state.capacityMm);
const volume=z.object({
  areaM2:z.number().finite().positive(),volumePerMmM3:z.number().finite().positive(),applicationUnit:z.literal("mm_gross"),
}).strict();
const execution=z.object({
  date:zoneDate,grossMm:nonnegative,grossM3:nonnegative,sourceIds:sourceList.min(1),referenceKind:z.literal("executed_record"),
}).strict();
const outlook=z.object({
  days:z.union([z.literal(1),z.literal(3),z.literal(7)]),target:zoneDate,available:z.boolean(),
  sourceIds:sourceList,assumes:z.literal("documented_weather_and_no_future_irrigation"),
}).strict();
const sealedContext=z.object({
  version:z.literal(scenarioContextVersion),unitBasis:volume,
  startingState:timing,executed:z.array(execution).min(1).max(35),forecastCoverage:z.array(outlook).max(3),
  source:z.object({settings:zoneId,soil:zoneId,startProfile:zoneId,assessment:zoneId,reasoning:zoneId}).strict(),
  requiredAssumptions:z.array(z.enum(operatingInputs)).length(operatingInputs.length),
  digest:zoneDigest,
}).strict();

const candidate=z.object({
  version:z.literal(handoffVersion),
  scope:z.object({field:zoneId,zone:zoneId,boundary:zoneId,season:zoneId,fieldRevision:zoneDigest,
    areaM2:z.number().finite().positive(),profile:z.string().min(1),shapeDigest:zoneDigest}).strict(),
  study:z.object({reasoningId:zoneId,reasoningDigest:zoneDigest,assessmentId:zoneId,assessmentDigest:zoneDigest,
    cutoff:z.string().datetime(),asOf:zoneDate,packetDigest:zoneDigest}).strict(),
  decision:z.object({action:z.literal("compare_water_options"),mode:z.literal("scenario_ready")}).passthrough(),
  water:z.object({depletionMm:nullableNumber,thresholdMm:nullableNumber,capacityMm:nullableNumber,
    rootDepthCm:nullableNumber,referenceDate:zoneDate.nullable()}).strict(),
  scenario:sealedContext,
  facts:z.object({evidenceIds:sourceList,signals:z.array(z.string().regex(/^[a-f0-9]{24}$/)),missing:z.array(z.object({
    code:z.string().min(1),from:zoneDate,through:zoneDate,
  }).strict())}).strict(),
}).strict();

function stateMatches(payload:z.infer<typeof candidate>) {
  const {scenario,scope,water,study}=payload;
  const start=scenario.startingState;
  const {volumePerMmM3,areaM2}=scenario.unitBasis;
  const expected=areaM2/1000;
  if(areaM2!==scope.areaM2||Math.abs(expected-volumePerMmM3)>1e-12||
    scenario.source.assessment!==study.assessmentId||scenario.source.reasoning!==study.reasoningId)return false;
  if(start.from!==water.referenceDate||start.depletionMm!==water.depletionMm||start.stressThresholdMm!==water.thresholdMm||
    start.capacityMm!==water.capacityMm||start.rootDepthCm!==water.rootDepthCm)return false;
  const sameDates=scenario.executed.every((row,i,rows)=>row.date<=start.from&&
    (i===0||rows[i-1]!.date<row.date)&&Math.abs(row.grossMm*expected-row.grossM3)<1e-8);
  return sameDates&&new Set(scenario.requiredAssumptions).size===operatingInputs.length;
}

const blocked=()=>new DomainError("REASON_PLAN_CONTEXT_STALE","Planlama için güncel ve doğrulanmış bir bölge karar paketi gerekli.",409);

/** Scoped read for the economics and scheduling consumer. Never accepts client-reconstructed inputs. */
export async function planningInput(tx:SqlClient,key:ReasonScope,id:string,now:string) {
  if(!key.scope.eligible)throw blocked();
  await editableBoundary(tx,key.scope,key.boundary.id);
  const saved=await readHandoff(tx,key,id,now,true);
  if(!saved.eligibleForPlanning)throw blocked();
  const checked=candidate.safeParse(saved.payload);
  if(!checked.success||!stateMatches(checked.data))throw blocked();
  const payload=checked.data;
  const {study,scope}=payload;
  if(scope.zone!==key.scope.zone||scope.field!==key.scope.field||scope.boundary!==key.boundary.id||
    scope.fieldRevision!==key.scope.fieldRevision||scope.season!==key.season.id||scope.profile!==key.season.profile)throw blocked();
  const [run,assessment]=await Promise.all([getReason(tx,key,study.reasoningId),readAssessment(tx,key,study.assessmentId)]);
  if(!assessment||!replayAssessment(assessment).valid||
    assessment.resultDigest!==study.assessmentDigest||run.resultDigest!==study.reasoningDigest||
    run.manifest.packet.digest!==study.packetDigest)throw blocked();
  const recomputed=scenarioContext(run,assessment,key.boundary.areaM2);
  if(recomputed.digest!==payload.scenario.digest||fingerprint(recomputed)!==fingerprint(payload.scenario))throw blocked();
  const references=new Map(run.manifest.packet.references.map(row=>[row.id,row]));
  const sourceProof=payload.scenario.executed.map(row=>{
    const records=row.sourceIds.flatMap(sourceId=>references.get(sourceId)??[]);
    if(records.length!==row.sourceIds.length)throw blocked();
    return {date:row.date,sources:records.map(source=>({id:source.id,digest:source.digest,recordedAt:source.recordedAt}))};
  });
  return {handoff:saved.id,digest:saved.digest,scope:payload.scope,study,payload:payload.scenario,sourceProof};
}
