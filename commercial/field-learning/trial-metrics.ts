import { createHash } from "node:crypto";
import { dayNumber, localDay } from "./engine";
import type { Outcome } from "./engine";
import { classificationMetrics, clusterInterval } from "./training";
import { geographicGroups, isFootprint, minimumGapM } from "./geography";
import type { Footprint } from "./geography";

type Action="inspect"|"monitor";
type GroundResult={id:string; observedOn:string; receivedAt:string; state:Outcome};
export type TrialPrediction={
  id:string; field:string; crop:string; season:string; issuedAt:string; reviewThrough:string;
  currentAction:Action; candidateAction:Action; requested:boolean; observations:GroundResult[]; footprint?:Footprint|null;
};

export const prospectiveMethod="time-frozen-field-audit-v1";
export const prospectiveSpatialMethod="time-frozen-field-audit-v2";
export const reportingGraceDays=3;
export function requestAudit(trial:string,field:string,sceneDay:string) {
  // The seed excludes predicted decisions, features and severity.
  const dateBlock=Math.floor(dayNumber(sceneDay)/14);
  return createHash("sha256").update([prospectiveMethod,trial,field,dateBlock].join("/")).digest()[0]!<128;
}
export function reviewDeadline(issuedAt:string) {
  return new Date((dayNumber(localDay(issuedAt)!)+14)*86400000).toISOString().slice(0,10);
}
export function compareTrial(predictions:TrialPrediction[], cutoff:string, truncated=false, issued=predictions.length,
  method=prospectiveMethod) {
  const spatial=method===prospectiveSpatialMethod;
  const monitored=predictions.filter(p=>p.requested);
  // A case can only affect readiness after its entire observation window has closed.
  const matured=monitored.filter(p=>dayNumber(p.reviewThrough)+reportingGraceDays<dayNumber(cutoff));
  let conflict=0, missing=0, lateOrInvalid=0, missingFootprint=0;
  const labeled=matured.flatMap(p=>{
    if (spatial && !isFootprint(p.footprint)) { missingFootprint++; return []; }
    const dayIssued=localDay(p.issuedAt)!;
    const admissible=p.observations.filter(visit=>{
      const occurred=localDay(visit.observedOn),received=localDay(visit.receivedAt);
      const valid=!!occurred && !!received && dayIssued<occurred && occurred<=p.reviewThrough &&
        occurred<=received && received<=cutoff && dayNumber(received)-dayNumber(p.reviewThrough)<=reportingGraceDays &&
        visit.receivedAt>p.issuedAt;
      if (!valid) lateOrInvalid++;
      return valid && visit.state!=="inconclusive";
    });
    const states=new Set(admissible.map(visit=>visit.state));
    if (states.size>1) { conflict++; return []; }
    if (!states.size) { missing++; return []; }
    return [{field:p.field,footprint:p.footprint,crop:p.crop,season:p.season,label:states.has("confirmed")?1 as const:0 as const,
      baseline:p.currentAction==="inspect"?1 as const:0 as const,candidate:p.candidateAction==="inspect"?1 as const:0 as const,
      prediction:p.id,observations:admissible.map(item=>item.id).sort()}];
  });
  const current=classificationMetrics(labeled,row=>row.baseline);
  const candidate=classificationMetrics(labeled,row=>row.candidate);
  const positives=current.tp+current.fn, negatives=current.tn+current.fp;
  const fields=new Set(labeled.map(row=>row.field)).size;
  const groups=spatial ? geographicGroups(labeled.flatMap(row=>isFootprint(row.footprint) ? [{field:row.field,footprint:row.footprint}] : [])) : null;
  const cluster=(row: {field:string})=>groups?.get(row.field)??row.field;
  const groupCount=new Set(labeled.map(cluster)).size;
  const spatialCoverage=!spatial || groupCount>=3 && missingFootprint===0;
  const fieldSeasons=new Set(labeled.map(row=>row.field+"/"+row.season)).size;
  const seasons=new Set(labeled.map(row=>row.season)).size;
  const completeRate=matured.length ? labeled.length/matured.length : null;
  const byCrop=[...new Set(labeled.map(row=>row.crop))].sort().map(crop=>{
    const rows=labeled.filter(row=>row.crop===crop);
    return {crop,total:rows.length,fields:new Set(rows.map(row=>row.field)).size,groups:groups ? new Set(rows.map(cluster)).size : null,
      current:classificationMetrics(rows,row=>row.baseline),candidate:classificationMetrics(rows,row=>row.candidate)};
  });
  const responseByRule=(["inspect","monitor"] as const).map(action=>{
    const eligible=matured.filter(p=>p.currentAction===action).length;
    const received=labeled.filter(row=>row.baseline===Number(action==="inspect")).length;
    return {action,eligible,received,rate:eligible ? received/eligible : null};
  });
  const high=responseByRule[0]!, low=responseByRule[1]!;
  const selectionBalanced=high.rate!==null && low.rate!==null && high.eligible>=8 && low.eligible>=8 &&
    high.rate>=.55 && low.rate>=.55 && Math.abs(high.rate-low.rate)<=.2;
  const eligibleCrops=byCrop.filter(group=>group.fields>=4 && (!spatial || group.groups!>=3) && group.current.tp+group.current.fn>=8 &&
    group.current.tn+group.current.fp>=8 && group.candidate.fp<=group.current.fp && group.candidate.fn<=group.current.fn)
    .map(group=>group.crop);
  const uncertainty=spatialCoverage && fields>=6 && positives>=12 && negatives>=12 ? clusterInterval(labeled,row=>row.candidate,cluster) : null;
  const full= !truncated && spatialCoverage && labeled.length>=50 && fields>=6 && fieldSeasons>=10 && seasons>=2 &&
    positives>=12 && negatives>=12 && completeRate!==null && completeRate>=.7 && selectionBalanced;
  const better=full && current.balancedError!==null && candidate.balancedError!==null &&
    current.balancedError-candidate.balancedError>=.03 && candidate.fn<=current.fn && candidate.fp<=current.fp &&
    !!uncertainty && uncertainty.lower>0 &&
    eligibleCrops.length>0 && byCrop.every(group=>group.candidate.fp<=group.current.fp && group.candidate.fn<=group.current.fn);
  return {method,cutoff,spatial:spatial ? {groups:groupCount,gapM:minimumGapM,missingFootprint} : null,
    status:better?"review_ready":full?"no_improvement":"collecting",
    current,candidate,positives,negatives,fields,fieldSeasons,seasons,byCrop,uncertainty,truncated,
    responseByRule,selectionBalanced,eligibleCrops,
    counts:{issued,requested:monitored.length,matured:matured.length,reviewed:labeled.length,
      conflict,missing,lateOrInvalid,completeRate},
    matches:labeled.map(({prediction,observations})=>({prediction,observations})),
  };
}
