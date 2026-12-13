import type { SqlClient } from "../../db/store";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import type { ReasonScope } from "../zone-reason/context";
import { knownAt } from "../zone-reason/context";
import { readAssessment,replayAssessment } from "../zone-twin/assessments";
import { activeReceipts,buildCoverage } from "../zone-twin/coverage";
import { receiptsAt } from "../zone-twin/receipts";
import { periodRows } from "./cashflow";
import { economyError } from "./errors";
import { operatingProfile } from "./profiles";

export const profileReviewMethod="zone-profile-field-outcomes-v1";
type Window={from:string;through:string};
const within=(value:string,range:Window)=>value>=range.from&&value<=range.through;
const profileRequirements=["confirmed_root_depth","supported_watering_record","aligned_root_observation",
  "independent_other_parcel_and_season","versioned_crop_parameters"] as const;

export async function profileReview(tx:SqlClient,key:ReasonScope,window:Window,cutoff:string) {
  if(window.through>addDays(window.from,91))
    throw economyError("PROFILE_REVIEW_RANGE","Ürün incelemesi en fazla 92 günü kapsar.");
  const profile=operatingProfile(key.season.profile);
  const [rows,stored,assessment]=await Promise.all([
    periodRows(tx,key,window.from,window.through),receiptsAt(tx,key,cutoff),readAssessment(tx,key),
  ]);
  const active=activeReceipts(stored,cutoff);
  const day=String(cutoff.slice(0,10));
  const coverage=buildCoverage(active,day);
  const evidence=assessment&&assessment.asOf<=day&&assessment.method===profile.waterMethod&&replayAssessment(assessment).valid&&knownAt(assessment.cutoff,cutoff)?
    assessment:null;
  const readings=evidence?.result.comparisons??[];
  const depth=evidence?.result.bounds?.rootDepthCm??null;
  const sourceKeys=new Set<string>();
  const sourceById=new Map(active.map(item=>[item.id,item.evidence]));
  const applications=rows.flatMap(row=>{
    if(row.actual?.kind!=="performed"||!row.actualDate||!within(row.actualDate,window))return [];
    const current=coverage.day(row.actualDate).irrigation;
    const applied=row.actual;
    const linked=active.find(item=>item.id===applied.receipt.id);
    const validApplied=Boolean(linked?.evidence&&linked.evidence.digest===applied.receipt.digest&&current.state==="present"&&
      Math.abs(current.value.grossMm-applied.grossMm)<1e-8);
    const matching=readings.filter(row=>row.date===applied.date).flatMap(item=>{
      if(!item.source.observedOn||sourceById.get(item.id)?.digest!==item.source.digest||!knownAt(item.source.importedAt,cutoff))return [];
      sourceKeys.add(item.id);
      return [{id:item.id,date:item.date,digest:item.source.digest,rootDepthCm:depth,observedDeficitMm:item.mm,
        modelDeficitMm:item.modelMm,modelErrorMm:item.modelMinusObservedMm,sampleCount:item.survey?.count??1}];
    });
    if(validApplied)sourceKeys.add(applied.receipt.id);
    const assessmentWeather=evidence?.result.dailyAudit.find(item=>item.date===applied.date&&item.evaluated&&item.weatherRefs.every(id=>sourceById.has(id)));
    for(const id of assessmentWeather?.weatherRefs??[])sourceKeys.add(id);
    const mismatches=[
      ...(!validApplied?["water_evidence_missing_or_revised"]:[]),
      ...(matching.length===0?["root_measurement_missing"]:[]),
      ...(!assessmentWeather?["daily_water_budget_missing"]:[]),
      ...(applied.financial.accounting==="partial"?["incomplete_costs"]:[]),
    ];
    return [{application:row.slot,treatmentId:row.actualId,plan:row.plan,
      observedOn:applied.date,scheduledOn:row.scheduled,actualDigest:row.actualDigest,
      dose:validApplied?{depthMm:applied.grossMm,liters:applied.liters,source:applied.receipt.id,digest:applied.receipt.digest}:null,
      model:{assessment:evidence?.id??null,dayWeather:assessmentWeather?.weatherRefs??[],root:matching},
      cost:{minor:applied.financial.comparableMinor,known:applied.financial.known,
        proofKinds:applied.financial.proofKinds,currency:"TRY"},
      review:{eligibleForMatchedError:validApplied&&Boolean(assessmentWeather)&&matching.length>0,
        reasons:mismatches}}];
  });
  const sources=active.filter(row=>sourceKeys.has(row.id)&&row.evidence).map(row=>({
    id:row.id,kind:row.kind,digest:row.evidence!.digest,source:row.evidence!.name,scope:row.evidence!.scope,
    method:row.evidence!.method,measurementDate:row.evidence!.observedOn,recordedAt:row.createdAt,
  })).sort((a,b)=>a.id.localeCompare(b.id));
  const ready=applications.filter(row=>row.review.eligibleForMatchedError);
  const summary={applications:applications.length,alignedApplications:ready.length,
    alignedRootObservations:new Set(ready.flatMap(row=>row.model.root.map(item=>item.id))).size,
    monetaryComparisons:applications.filter(row=>row.cost.minor!==null).length,
    comparableSeasons:evidence?1:0,spatiallyIndependentFields:ready.length?1:0};
  const value={version:profileReviewMethod,profile,window,scope:{field:key.scope.field,zone:key.scope.zone,
    boundary:key.boundary.id,fieldRevision:key.boundary.fieldRevision,areaM2:key.boundary.areaM2,season:key.season.id,sowing:key.season.sowing,
    shapeDigest:key.boundary.shapeDigest},stateAt:evidence?{assessment:evidence.id,digest:evidence.resultDigest,method:evidence.method,
    through:evidence.result.computed?.date??null}:null,
    summary,applications,sources,requirements:profileRequirements,
    validation:{status:ready.length?"one_season_observations":"requires_more_observations",
      limits:["one_zone_only","correspondence_not_treatment_effect","harvest_not_observed","no_model_promotion"]}};
  return {...value,digest:fingerprint(value),cutoff};
}
