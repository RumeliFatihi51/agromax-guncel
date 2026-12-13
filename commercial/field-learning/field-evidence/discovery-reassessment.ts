
import {
  discoveryDigest, discoveryMethod, discoveryPolicy, evaluateDiscovery, type DiscoveryInput, type FollowUp,
} from "../discovery-engine";
import { distanceMetres } from "./experiment";
import type { Arm, Recorded, Sample, StudyInput } from "./contracts";

const closeEnoughMetres = 5;
type Anchor = {
  id:string;
  review:string;
  status:string;
  manifest:DiscoveryInput;
  hypotheses: Pick<ReturnType<typeof evaluateDiscovery>["hypotheses"][number],"key"|"status">[];
};
type Inputs = {
  protocol:StudyInput;
  source:Anchor;
  current:{id:string;manifest:DiscoveryInput} | null;
  samples:Recorded<Sample>[];
};

function mean(values:number[]) {
  return values.reduce((total,value)=>total+value,0)/values.length;
}

function dayGap(current:string,earlier:string) {
  return Math.round((Date.parse(current+"T00:00:00Z")-Date.parse(earlier+"T00:00:00Z"))/86400000);
}

export function reviewDiscoveryTrial({protocol,source,current,samples}:Inputs) {
  const manifest=current?.manifest??source.manifest;
  const prior=evaluateDiscovery(manifest);
  const region=source.manifest.signal.region;
  const baseline=samples.filter(row=>row.input.round==="baseline");
  const match = (arm:Arm) => baseline.find(row=>row.input.arm===arm);
  const reference=match("reference"), target=match("alternative");
  const blockers:string[]=[];
  if(!region?.reference)blockers.push("no_discovery_reference");
  if(!reference||!target)blockers.push("baseline_pair_missing");
  if(reference&&target){
    const gap=dayGap(target.input.day,source.manifest.signal.day);
    if(target.input.day!==reference.input.day||gap<0||gap>discoveryPolicy.followUpDays)
      blockers.push("outside_discovery_window");
    if(reference.input.device.trim().toUpperCase()!==target.input.device.trim().toUpperCase())
      blockers.push("different_instruments");
    if(region?.reference&&(distanceMetres(reference.input.position,region.reference)>closeEnoughMetres||
      distanceMetres(target.input.position,region.point)>closeEnoughMetres))blockers.push("discovery_sites_differ");
    if([reference,target].some(row=>Math.max(...row.input.readingsPct)-Math.min(...row.input.readingsPct)>5))
      blockers.push("high_within_site_spread");
  }

  let observation:FollowUp|null=null;
  if(!blockers.length&&reference&&target){
    observation={
      id:"study-pair:"+discoveryDigest([reference.id,target.id]),
      day:target.input.day,
      received:[reference.receivedAt,target.receivedAt].sort().at(-1)!,
      metric:"soil_moisture",
      method:target.input.device+" / "+protocol.technique,
      depthCm:protocol.depthCm,
      target:mean(target.input.readingsPct),
      comparison:mean(reference.input.readingsPct),
    };
  }
  const measurements=observation?[...manifest.measurements,observation]:manifest.measurements;
  const next=observation?evaluateDiscovery({...manifest,measurements}):prior;
  return {
    method:discoveryMethod,
    baseReview:current?.id??source.review,
    before:prior.status,
    result:next.status,
    state:observation?"baseline_added":"baseline_held",
    blockers,
    observation,
    observationsUsed:observation?[reference!.id,target!.id]:[],
    nextChecks:next.controls,
    hypotheses:next.hypotheses.map(item=>({
      key:item.key,title:item.title,
      atProtocol:source.hypotheses.find(row=>row.key===item.key)?.status??null,
      before:prior.hypotheses.find(row=>row.key===item.key)?.status??null,
      after:item.status,
      addedEvidence:item.evidence.filter(row=>row.source===observation?.id),
      qualityCounts:{
        supports:item.evidence.filter(row=>row.relation==="supports").length,
        weakens:item.evidence.filter(row=>row.relation==="weakens").length,
        missing:item.evidence.filter(row=>row.relation==="missing").length,
      },
    })),
  };
}
