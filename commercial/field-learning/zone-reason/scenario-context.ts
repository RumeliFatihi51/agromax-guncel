import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import type { SavedAssessment } from "../zone-twin/assessments";
import { replayAssessment } from "../zone-twin/assessments";
import type { StoredRun } from "./storage";

export const scenarioContextVersion="zone-scenario-context-v1";

export function scenarioContext(run:StoredRun,assessment:SavedAssessment,areaM2:number) {
  const {result,manifest}=assessment;
  const {water}=run.manifest;
  const referenceDate=water.computedDate;
  const firstPlanningDay=referenceDate?addDays(referenceDate,1):null;
  const usable=assessment.id===run.assessment&&assessment.resultDigest===run.manifest.assessmentDigest&&
    replayAssessment(assessment).valid&&assessment.manifest.boundary.shapeDigest===run.manifest.boundary.shapeDigest;
  const rows=usable?water.daily.map(day=>({date:day.date,
    grossMm:day.grossMm,grossM3:day.grossMm*areaM2/1000,
    sourceIds:day.irrigationIds,referenceKind:"executed_record" as const,
  })):[];
  // The next stage can select a forecast vintage and price assumptions independently.
  const outlooks=usable?result.outlook.map(item=>({
    available:item.status==="ready"&&item.depletionMm!==null,
    days:item.days,target:item.target,
    sourceIds:item.sources.map(row=>row.id).sort(),
    assumes:"documented_weather_and_no_future_irrigation" as const,
  })):[];
  const source=usable?{
    settings:manifest.receipts.findLast(row=>row.kind==="settings")?.id??null,soil:water.soilId,
    startProfile:water.anchorId,assessment:assessment.id,reasoning:run.id,
  }:null;
  const context={version:scenarioContextVersion,
    unitBasis:{areaM2,volumePerMmM3:areaM2/1000,applicationUnit:"mm_gross" as const},
    startingState:usable?{from:referenceDate,firstPlanningDay,depletionMm:water.depletionMm,rootDepthCm:water.depthCm,
      stressThresholdMm:water.thresholdMm,capacityMm:water.capacityMm,checkedMassBalance:water.complete&&!water.anomaly,
      sampleCount:water.sampleCount}:null,
    executed:rows,forecastCoverage:outlooks,source,
    requiredAssumptions:["available_water_m3","water_cost_per_m3","energy_cost_basis","labour_cost_basis","available_dates"],
  };
  return {...context,digest:fingerprint(context)};
}
