import { dayNumber, localDay } from "./engine";

export const regionTrajectoryMethod = "parcel-region-sequence-v1";
type EvidenceState = "matched" | "not_flagged" | "ambiguous" | "unobservable" | "incompatible" | "limited";
export type TrajectorySource = { jobId:string; day:string; state:EvidenceState; acquisitions?:string[] };
type Evidence = {
  fieldConflict:boolean;
  pairedSupports:boolean;
  hasComparison:boolean;
  change:number;
  share:number;
};
type Seen = TrajectorySource & { intervalDays:number; reusedLatest:boolean };
const minimumIndependentGap = 6;
const recordingWindowDays = 35;

export function classifyRegionTrajectory(current: { day:string; acquisitions?:string[] }, prior:TrajectorySource[], evidence:Evidence) {
  const anchor=dayNumber(current.day);
  const sorted=prior.filter(row=>localDay(row.day)===row.day)
    .map(row=>({...row,intervalDays:anchor-dayNumber(row.day),
      reusedLatest:!!current.acquisitions?.at(-1) && row.acquisitions?.at(-1)===current.acquisitions.at(-1)}))
    .filter(row=>row.intervalDays>=3 && row.intervalDays<=90)
    .sort((a,b)=>a.intervalDays-b.intervalDays||a.jobId.localeCompare(b.jobId));
  const independent:Seen[]=[];
  let priorAccepted=anchor;
  const identity=new Set(current.acquisitions?.at(-1) ? [current.acquisitions.at(-1)!] : []);
  let sharedReferences=0;
  for (const row of sorted) {
    if ((row.state!=="matched" && row.state!=="not_flagged") || row.reusedLatest) continue;
    const acquisition=row.acquisitions?.at(-1);
    const at=dayNumber(row.day);
    if (priorAccepted-at<minimumIndependentGap || acquisition && identity.has(acquisition)) continue;
    if (acquisition) identity.add(acquisition);
    const reused=row.acquisitions?.slice(0,-1).some(item=>current.acquisitions?.includes(item));
    if (reused) sharedReferences++;
    independent.push(row);
    priorAccepted=at;
  }
  const recent=independent.filter(row=>row.intervalDays<=recordingWindowDays);
  const earlier=independent.filter(row=>row.intervalDays>recordingWindowDays);
  let streak=0;
  for (const entry of recent) {
    if (entry.state!=="matched") break;
    streak++;
  }
  const matches=recent.filter(row=>row.state==="matched");
  const clear=recent.filter(row=>row.state==="not_flagged");
  const hasGap=sorted.some(row=>row.intervalDays<=recordingWindowDays &&
    row.intervalDays<=((recent.at(-1)?.intervalDays)??recordingWindowDays) && row.state!=="matched" && row.state!=="not_flagged");
  const temporalState=streak>=2 && matches.at(-1)!.intervalDays>=12 && !hasGap ? "persistent" :
    matches.length>=2 ? "recurring" : clear.length>=2 && !matches.length && !hasGap ? "new_signal" : "unresolved";
  // Large synchronized gaps in the input keep the result eligible for a recheck, not a persistence claim.
  const trigger: "recheck"|"paired"|"persistent"|null = evidence.fieldConflict ? "recheck" :
    evidence.pairedSupports ? "paired" :
    temporalState==="persistent" && evidence.hasComparison && evidence.change<=-.09 && evidence.share>=.04 ? "persistent" : null;
  const score = trigger==="recheck" ? 5 : trigger==="paired" ? 4 : trigger==="persistent" ? 3 :
    temporalState==="recurring" ? 2 : temporalState==="new_signal" ? 1 : 0;
  const evidenceJobs=[...new Set([
    ...recent.map(row=>row.jobId),
    ...sorted.filter(row=>hasGap && row.intervalDays<=recordingWindowDays && row.state!=="matched" && row.state!=="not_flagged").map(row=>row.jobId),
  ])];
  return {
    method:regionTrajectoryMethod,state:temporalState,trigger,score,hasGap,sharedReferences,streak,
    comparableDates:independent.length,recentMatches:matches.length,recentClear:clear.length,
    oldMatches:earlier.filter(row=>row.state==="matched").length,evidenceJobs,
    dateSupport:independent.map(({ jobId, day, state })=>({ jobId, day, state })),
  };
}
