import { z } from "zod";
import { dayNumber } from "./engine";
import { balancedMetrics, influence, modelAudit, type PairedScore } from "./earth-audit";
import { geographicGroups, lowerBoundDistance, type Footprint } from "./geography";

export const earthMethod = "trakya-earth-evidence-v2";
export const earthHistoricalMethods = new Set<string>(["trakya-earth-evidence-v1",earthMethod]);
export const earthPolicy = {
  evidenceSites:3, trainingSites:3, holdoutSites:10, holdoutPairs:50, holdoutSeasons:2,
  releaseOrganizations:5, releaseSites:12, maxReleaseSitesPerOrganization:3,
  maxAnalogues:12, validationHorizon:3,
} as const;
export const earthQuestion = z.enum(["water","cover"]);
export type EarthQuestion = z.infer<typeof earthQuestion>;
const amount = z.number().finite().nonnegative();
export const earthProfile = z.object({
  age:amount, rootCm:amount.positive(), capacity:amount.positive(),
  fillGap:z.number().min(0).max(1), rain:amount, irrigation:amount, gdd:amount,
  crop:z.literal("winter_wheat"),
  index:z.object({cohort:z.string().min(1),change:z.number().min(-2).max(2)}).nullable(),
});
export type EarthProfile = z.infer<typeof earthProfile>;
export type Subject = {
  id:string; field:string; name:string; geometry:string; season:number; issuedAt:string; day:string; footprint:Footprint;
  profile:EarthProfile; physical:number|null; persistence:number|null; threshold:number; sources:string[];
};
export type Historical = Subject & {
  validation:{id:string;day:string;availableAt:string;observed:number;measurement:string;irrigation:string};
};
const differences = {
  age:{label:"Ekimden bu yana gün",max:18,unit:"gün"},
  rootCm:{label:"Kök derinliği",max:24,unit:"cm"},
  capacity:{label:"Kök bölgesi su kapasitesi",max:40,unit:"mm"},
  fillGap:{label:"Başlangıç su açığı oranı",max:.27,unit:""},
  rain:{label:"Son 7 gün etkin yağış",max:22,unit:"mm"},
  irrigation:{label:"Son 7 gün sulama",max:22,unit:"mm"},
  gdd:{label:"Son 7 gün büyüme derece-günü",max:45,unit:"°C·gün"},
} as const;
const keys = Object.keys(differences) as (keyof typeof differences)[];
const weights = {
  water:{age:1,rootCm:2,capacity:2,fillGap:2,rain:2,irrigation:2,gdd:1},
  cover:{age:3,rootCm:1,capacity:1,fillGap:1,rain:1,irrigation:1,gdd:2},
};
const round=(value:number, decimals=3)=>Number(value.toFixed(decimals));
export function median(values:number[]) {
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[mid]!:(sorted[mid]!+sorted[mid-1]!)/2;
}

function distance(target:EarthProfile,candidate:EarthProfile,question:EarthQuestion) {
  if(target.crop!==candidate.crop || question==="cover"&&(!target.index||target.index.cohort!==candidate.index?.cohort))return null;
  const parts=keys.map(key=>({
    key,...differences[key], delta:round(candidate[key]-target[key]),
    normalized:Math.abs(candidate[key]-target[key])/differences[key].max,
  }));
  if(parts.some(part=>part.normalized>1))return null;
  const w=weights[question];
  return {distance:parts.reduce((n,row)=>n+row.normalized*w[row.key],0)/Object.values(w).reduce((a,b)=>a+b,0),parts};
}
const knownBefore=(row:Historical,target:Subject)=>
  Number.isFinite(Date.parse(row.validation.availableAt))&&Number.isFinite(Date.parse(target.issuedAt))&&
  Date.parse(row.validation.availableAt)<=Date.parse(target.issuedAt);
const usable=(row:Historical,target:Subject)=>row.field!==target.field&&
  row.validation.day<target.day&&knownBefore(row,target)&&
  row.validation.day>row.day&&lowerBoundDistance(row.footprint,target.footprint)>2000;
export function selectAnalogues(target:Subject,rows:Historical[],question:EarthQuestion) {
  const rejected={sameParcel:0,lateOutcome:0,nearby:0,incompatibleIndex:0,differentConditions:0,dependent:0,windowLimit:0};
  const candidates=rows.flatMap(row=>{
    if(row.field===target.field){rejected.sameParcel++;return [];}
    if(row.validation.day>=target.day||row.validation.day<=row.day||!knownBefore(row,target)){rejected.lateOutcome++;return [];}
    if(lowerBoundDistance(row.footprint,target.footprint)<=2000){rejected.nearby++;return [];}
    if(question==="cover"&&(!target.profile.index||target.profile.index.cohort!==row.profile.index?.cohort)){rejected.incompatibleIndex++;return [];}
    const result=distance(target.profile,row.profile,question);
    if(!result){rejected.differentConditions++;return [];}
    return [{row,...result}];
  }).sort((a,b)=>a.distance-b.distance||b.row.day.localeCompare(a.row.day)||a.row.id.localeCompare(b.row.id));
  const seen=new Set<string>(),seasons=new Set<string>();
  const groups=geographicGroups(candidates.map(item=>({field:item.row.field,footprint:item.row.footprint})));
  const independent=candidates.filter(({row})=>{
    const group=groups.get(row.field)!;
    const season=row.field+"/"+row.season;
    if(seen.has(group)||seasons.has(season)){rejected.dependent++;return false;}
    seen.add(group);seasons.add(season);
    return true;
  });
  const matched=independent.slice(0,earthPolicy.maxAnalogues);
  rejected.windowLimit=independent.length-matched.length;
  return {candidates:candidates.length,matched,rejected,total:rows.length};
}

function learned(target:Subject,rows:Historical[]) {
  if(target.physical===null)return null;
  const {matched}=selectAnalogues(target,rows,"water");
  const residual=matched.flatMap(({row})=>row.physical===null?[]:[(row.validation.observed-row.physical)/row.profile.capacity]);
  if(residual.length<earthPolicy.trainingSites)return null;
  const relative=Math.min(.2,Math.max(-.2,median(residual)!));
  return round(Math.max(0,Math.min(target.profile.capacity,target.physical+relative*target.profile.capacity)));
}

export function transferAssessment(history:Historical[],truncated=false,notBefore?:string) {
  const rows=[...history].sort((a,b)=>a.day.localeCompare(b.day)||a.id.localeCompare(b.id)).slice(-600);
  const groups=geographicGroups(rows);
  const scores:PairedScore[]=[];
  const lastBySite=new Map<string,number>();
  const unique=new Set<string>();
  for(const test of rows) {
    if(notBefore&&Date.parse(test.issuedAt)<=Date.parse(notBefore))continue;
    const key=test.field+"/"+test.season+"/"+test.validation.day;
    if(unique.has(key)||test.physical===null||test.persistence===null)continue;
    unique.add(key);
    const group=groups.get(test.field)!;
    // Hold out the whole geographic group and split by earlier sowing season and known outcome time.
    const training=rows.filter(train=>groups.get(train.field)!==group&&train.season<test.season&&usable(train,test));
    const prediction=learned(test,training);
    if(prediction===null)continue;
    const site=test.field+"/"+test.season, observedDay=dayNumber(test.validation.day);
    if(observedDay-(lastBySite.get(site)??-Infinity)<earthPolicy.validationHorizon)continue;
    lastBySite.set(site,observedDay);
    scores.push({prediction,observed:test.validation.observed,physical:test.physical,persistence:test.persistence,
      season:test.season,group,age:test.profile.age,day:test.validation.day,threshold:test.threshold});
  }
  const sites=new Set(scores.map(row=>row.group)).size;
  const seasons=new Set(scores.map(row=>row.season)).size;
  const result=balancedMetrics(scores);
  const audit=modelAudit(scores);
  const subgroups=[{label:"Ekimden sonra ilk 100 gün",select:(age:number)=>age<=100},
    {label:"Ekimden sonra 100 gün üzeri",select:(age:number)=>age>100}].map(({label,select})=>{
    const group=scores.filter(row=>select(row.age));
    return {label,count:group.length,metrics:balancedMetrics(group)};
  });
  const coverage=sites>=earthPolicy.holdoutSites&&scores.length>=earthPolicy.holdoutPairs&&seasons>=earthPolicy.holdoutSeasons;
  const regression=subgroups.some(item=>item.count>=10&&item.metrics.prediction.mae!>item.metrics.physical.mae!*1.05);
  const improving=coverage&&result.prediction.mae!<Math.min(result.physical.mae!,result.persistence.mae!);
  const state=truncated||!coverage?"needs_data":!improving||regression||!audit.passesGain||audit.recentRegression?"hold":"review_ready";
  return {state,scores:scores.length,sites,seasons,metrics:result,subgroups,audit,horizon:earthPolicy.validationHorizon,
    policy:"held-out-group-balanced-nonoverlap-v2",noPublication:true,truncated};
}

export function compareFields(target:Subject,history:Historical[],question:EarthQuestion) {
  const {matched,candidates,rejected,total}=selectAnalogues(target,history,question);
  const values=matched.map(({row})=>question==="water"?row.validation.observed/row.profile.capacity:row.profile.index!.change);
  const adequate=matched.length>=earthPolicy.evidenceSites;
  const association=adequate ? {
    metric:question==="water"?"root_depletion_ratio":"same_product_ndvi_delta",
    midpoint:round(median(matched.map(({row})=>question==="water"?row.validation.observed/row.profile.capacity:row.profile.index!.change))!),
    min:round(Math.min(...matched.map(({row})=>question==="water"?row.validation.observed/row.profile.capacity:row.profile.index!.change))),
    max:round(Math.max(...matched.map(({row})=>question==="water"?row.validation.observed/row.profile.capacity:row.profile.index!.change))),
  } : null;
  return {state:adequate?"observational":"needs_data",candidates,rejected,total,influence:influence(values,matched.map(row=>row.distance)),sites:matched.length,
    parcelSeasons:matched.length,seasonCount:new Set(matched.map(item=>item.row.season)).size,association,
    matches:matched.map(({row,distance,parts})=>({field:row.field,name:row.name,report:row.id,season:row.season,
      day:row.day,outcomeDay:row.validation.day,outcomeMm:row.validation.observed,measurement:row.validation.measurement,
      irrigation:row.validation.irrigation,sources:row.sources,score:Math.round((1-distance)*100),
      differences:[...parts].sort((a,b)=>b.normalized-a.normalized).map(({label,delta,unit})=>({label,delta,unit}))})),
    shadowMm:question==="water"&&adequate?learned(target,history.filter(row=>row.season<target.season)):null};
}

export type ReleaseCandidate={org:string;field:string;version:number;geometry:string;depletion:number;footprint:Footprint;season:number;datasets?:string[]};
export function publicAggregate(candidates:ReleaseCandidate[]) {
  const groups=geographicGroups(candidates);
  const accepted:ReleaseCandidate[]=[];
  const used=new Set<string>(),byOrg=new Map<string,number>();
  // Contribution order is deterministic per season and capped by organization and independent geography.
  for(const row of [...candidates].sort((a,b)=>b.season-a.season||
      a.field.localeCompare(b.field))) {
    const group=groups.get(row.field)!;
    if(used.has(group)||(byOrg.get(row.org)??0)>=earthPolicy.maxReleaseSitesPerOrganization)continue;
    accepted.push(row);used.add(group);byOrg.set(row.org,(byOrg.get(row.org)??0)+1);
  }
  if(byOrg.size<earthPolicy.releaseOrganizations||accepted.length<earthPolicy.releaseSites)return null;
  const ratio=median(accepted.map(row=>row.depletion))!;
  return {summary:{region:"Trakya",crop:"Kışlık buğday",horizon:earthPolicy.validationHorizon,
    siteBand:accepted.length>=30?"30+":accepted.length>=20?"20–29":"12–19",
    organizationBand:byOrg.size>=10?"10+":"5–9",medianBand:[Math.min(90,Math.floor(ratio*10)*10),Math.min(100,Math.floor(ratio*10)*10+10)]},
    members:accepted.map(({org,field,version,geometry,datasets})=>({org,field,version,geometry,...(datasets&&{datasets})}))};
}
