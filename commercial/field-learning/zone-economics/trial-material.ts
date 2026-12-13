import { fingerprint } from "../../terra-brain/kernel";
import type { profileReview } from "./profile-review";

type Review=Awaited<ReturnType<typeof profileReview>>;
export const trialMaterialVersion="zone-crop-trial-material-v1";
const average=(values:number[])=>values.reduce((total,item)=>total+item,0)/values.length;

function quality(review:Review) {
  const {applications,sources}=review;
  const available=new Map(sources.map(source=>[source.id,source]));
  const heldOut:string[]=[];
  const accepted=applications.flatMap(item=>{
    if(!item.review.eligibleForMatchedError||!item.dose||!item.model.assessment) {
      heldOut.push(item.application);
      return [];
    }
    const soilDepths=new Set(item.model.root.map(point=>point.rootDepthCm));
    const roots=item.model.root.filter(point=>{
      const reference=available.get(point.id);
      return reference?.kind==="moisture"&&reference.digest===point.digest&&
        point.date===item.observedOn&&point.rootDepthCm!==null&&point.rootDepthCm>0;
    });
    const water=available.get(item.dose.source);
    if(!roots.length||roots.length!==item.model.root.length||soilDepths.size!==1||water?.kind!=="irrigation"||
      water.digest!==item.dose.digest||!item.model.dayWeather.length||item.model.dayWeather.some(id=>!available.has(id))){
      heldOut.push(item.application);
      return [];
    }
    const values=roots.map(value=>value.observedDeficitMm);
    const valid=values.every(value=>Number.isFinite(value)&&value>=0);
    if(!valid){heldOut.push(item.application);return [];}
    const predicted=roots[0]!.modelDeficitMm;
    if(roots.some(value=>value.modelDeficitMm!==predicted)){
      heldOut.push(item.application);
      return [];
    }
    const observed=average(values);
    const ids=[...new Set([item.dose.source,...item.model.dayWeather,...roots.map(ref=>ref.id)])].sort();
    return [{
      sample:fingerprint([trialMaterialVersion,review.scope,item.actualDigest,ids]),
      field:review.scope.field,zone:review.scope.zone,season:review.scope.season,
      date:item.observedOn,assessment:item.model.assessment,appliedMm:item.dose.depthMm,appliedLiters:item.dose.liters,
      rootDepthCm:roots[0]!.rootDepthCm,
      observed:{meanMm:observed,lowMm:Math.min(...values),highMm:Math.max(...values),measurements:roots.length,
        weighting:"mean_of_available_aligned_observations"},
      predictedMm:predicted,errorMm:predicted-observed,actualCostMinor:item.cost.minor,
      ids,
    }];
  });
  return {accepted,heldOut};
}

export function trialMaterial(review:Review) {
  const {accepted,heldOut}=quality(review);
  const sameDate=new Set<string>();
  const repeated:string[]=[];
  const rows=[];
  for(const row of accepted.sort((a,b)=>a.date.localeCompare(b.date)||a.sample.localeCompare(b.sample))) {
    if(sameDate.has(row.date)){repeated.push(row.sample);continue;}
    sameDate.add(row.date);
    rows.push(row);
  }
  const sources=new Set(rows.flatMap(row=>row.ids));
  const entry={
    version:trialMaterialVersion,review:{id:review.digest,window:review.window},profile:review.profile,scope:review.scope,
    validationScope:{partitionKeys:["field","season"],counts:{days:rows.length,fields:rows.length?1:0,seasons:rows.length?1:0},
      verifiedForRelease:false,method:"observational_daily_root_error"},
    samples:rows,heldOut,repeated,
    inventory:review.sources.filter(source=>sources.has(source.id)).sort((a,b)=>a.id.localeCompare(b.id)),
    methodConstraints:[
      "same_variable_and_root_depth","independent_field_and_season_split","do_not_double_count_overlapping_zones",
      "do_not_estimate_treatment_effect_or_yield_from_this_file",
    ],
  };
  return {...entry,digest:fingerprint(entry)};
}
