import {profileForCrop,type CropConfiguration,stageAt} from "./crop-intelligence/catalog";
import { createHash } from "node:crypto";
import { dayNumber } from "./engine";
import { addDays } from "./water-pilot";

export const regionalMethod="regional-water-cohorts-v1";
export const regionalPolicy={k:5,freezeDays:7,signalDays:14,halfLife:7,minWeight:3,minimumFarms:12,
  minimumSeasons:2,minimumPairs:40,minimumNegatives:20,maximumFalseAlarm:.25,bound:.35} as const;
export const textures=["sand","loam","clay"] as const;
export type Texture=typeof textures[number];
export type MatchProfile={crop:string;stage:string;soil:Texture;rain:string;heat:string;irrigation:string;block:string};
export type PeerCase={org:string;field:string;id:string;geometry:string;version:number;season:number;cohort:string;
  profile:MatchProfile;satellite:boolean;localAlert:boolean;enrolledAt:string;reviewedAt:string|null;
  outcome:{day:string;state:"confirmed"|"cleared";measurement:string}|null};
export type EvidenceBand=string|null;
export const heldOut=(org:string)=>createHash("sha256").update(regionalMethod+"/holdout/"+org).digest()[0]!<115;
export const weekFor=(day:string)=>addDays(day,-((new Date(day+"T00:00:00Z").getUTCDay()+6)%7));
export function profileFor(input:{age:number;soil:Texture;rain:number;gdd:number;irrigation:number;latitude:number;longitude:number;
  crop?:string;configuration?:CropConfiguration;day?:string}):MatchProfile {
  const crop=profileForCrop(input.crop??"winter_wheat");
  if(!crop)throw new Error("Kayıtlı ürün için bölgesel araştırma profili bulunamadı.");
  let stage:string;
  if(input.configuration?.id===crop && input.day){
    const current=stageAt(input.configuration,input.day);
    if(!current)throw new Error("Gözlem tarihi kayıtlı ürün sezonunun dışında.");
    stage=current.key;
  }else if(crop==="winter-wheat-fao56-v1"){
    stage=input.age<45?"establishment":input.age<105?"vegetative":input.age<155?"reproductive":"late";
  }else throw new Error("Bu ürün için kaynaklı gelişim takvimi gerekli.");
  return {crop:crop==="winter-wheat-fao56-v1"?"winter_wheat":crop,stage,
    soil:input.soil,rain:input.rain<8?"dry":input.rain<25?"moderate":"wet",heat:input.gdd<25?"cool":input.gdd<65?"mild":"warm",
    irrigation:input.irrigation===0?"none":input.irrigation<25?"light":"substantial",
    block:Math.floor(input.latitude)+"/"+Math.floor(input.longitude)};
}
export const cohortKey=(profile:MatchProfile)=>[profile.crop,profile.stage,profile.soil,profile.rain,profile.heat,profile.irrigation,profile.block].join("/");
const bucket=(count:number):EvidenceBand=>count<regionalPolicy.k+1?null:count<11?"6–10":count<21?"11–20":"21+";

/** Fixed weekly cutoff and at most one qualifying signal per business. */
export function collectPeers(cohort:string,week:string,cases:PeerCase[]) {
  const cutoff=week+"T00:00:00.000Z";
  const unique=new Map<string,PeerCase>();
  const firstDay=addDays(week,regionalPolicy.freezeDays-regionalPolicy.signalDays);
  for (const item of cases) {
    if(heldOut(item.org)||item.cohort!==cohort||item.enrolledAt>=cutoff||!item.reviewedAt||
      item.reviewedAt>=cutoff||item.outcome?.state!=="confirmed"||item.outcome.day<firstDay||item.outcome.day>=week)continue;
    const current=unique.get(item.org);
    if(!current||item.outcome.day>current.outcome!.day||
      (item.outcome.day===current.outcome!.day&&item.id<current.id))unique.set(item.org,item);
  }
  const all=[...unique.values()];
  const weight=(item:PeerCase)=>2**(-(dayNumber(week)-dayNumber(item.outcome!.day))/regionalPolicy.halfLife);
  const weightSum=all.reduce((sum,item)=>sum+weight(item),0);
  const eligible=all.length>=regionalPolicy.k+1&&weightSum-Math.max(0,...all.map(weight))>=regionalPolicy.minWeight;
  // Publish no exact counts, extrema, case dates, identities or small source-channel counts.
  const sources={satellite:bucket(all.filter(row=>row.satellite).length),measurement:bucket(all.length),engineer:bucket(all.length)};
  return {members:eligible?all.map(({org,field,id,geometry,version})=>({org,field,id,geometry,version})):[],
    summary:eligible?{businessBand:bucket(all.length),sources,window:{from:firstDay,until:week}}:null};
}
export type WeeklyRelease=ReturnType<typeof collectPeers>;

const ratio=(a:number,b:number)=>b?a/b:null;
function evaluate(scores:{truth:boolean;alert:boolean;lead:number|null}[]) {
  const tp=scores.filter(row=>row.truth&&row.alert).length,fp=scores.filter(row=>!row.truth&&row.alert).length;
  const tn=scores.filter(row=>!row.truth&&!row.alert).length,fn=scores.length-tp-fp-tn;
  const leads=scores.flatMap(row=>row.lead==null?[]:[row.lead]);
  return {tp,fp,tn,fn,falseAlarm:ratio(fp,fp+tn),falseDiscovery:ratio(fp,fp+tp),
    recall:ratio(tp,tp+fn),daysAhead:ratio(leads.reduce((sum,n)=>sum+n,0),leads.length)};
}
const upper=(hits:number,n:number)=>{
  if(!n)return 1;
  const p=hits/n,z=1.645,z2=z*z;
  return (p+z2/(2*n)+z*Math.sqrt((p*(1-p)+z2/(4*n))/n))/(1+z2/n);
};

export function regionalBacktest(cases:PeerCase[],now:string,limited=false) {
  const positives=new Map<string,PeerCase[]>();
  for(const item of cases) {
    if(heldOut(item.org))continue;
    const list=positives.get(item.cohort)??[];
    list.push(item);positives.set(item.cohort,list);
  }
  const releases=new Map<string,boolean>();
  const localHistory=new Map<string,string[]>();
  for(const row of cases)if(row.localAlert){
    const key=row.org+"/"+row.field+"/"+row.season;
    const list=localHistory.get(key)??[];
    list.push(row.enrolledAt.slice(0,10));localHistory.set(key,list);
  }
  const observations=new Set<string>(), farms=new Set<string>(), seasons=new Set<number>(), last=new Map<string,string>();
  const pairs:{truth:boolean;local:boolean;regional:boolean;localDays:number|null;regionalDays:number|null;soil:Texture;org:string}[]=[];
  for(const item of [...cases].sort((a,b)=>a.enrolledAt.localeCompare(b.enrolledAt)||a.id.localeCompare(b.id))) {
    if(!heldOut(item.org)||!item.outcome||!item.reviewedAt||item.reviewedAt>now)continue;
    const day=item.enrolledAt.slice(0,10),due=addDays(day,3);
    if(item.outcome.day!==due||item.reviewedAt.slice(0,10)<due||due>now.slice(0,10))continue;
    const key=item.org+"/"+item.season,measurement=item.org+"/"+item.field+"/"+item.outcome.measurement;
    if(observations.has(measurement)||last.get(key)&&day<addDays(last.get(key)!,7))continue;
    observations.add(measurement);last.set(key,day);farms.add(item.org);seasons.add(item.season);
    const week=weekFor(day),releaseKey=week+"/"+item.cohort;
    if(!releases.has(releaseKey))releases.set(releaseKey,!!collectPeers(item.cohort,week,positives.get(item.cohort)??[]).summary);
    const baseline=(localHistory.get(item.org+"/"+item.field+"/"+item.season)??[])
      .filter(candidate=>candidate>=addDays(due,-7)&&candidate<due).sort()[0];
    const signal=releases.get(releaseKey)?day:null;
    const regional=[baseline,signal].filter((entry):entry is string=>!!entry).sort()[0];
    pairs.push({truth:item.outcome.state==="confirmed",local:!!baseline,regional:!!regional,
      localDays:baseline?dayNumber(due)-dayNumber(baseline):null,
      regionalDays:regional?dayNumber(due)-dayNumber(regional):null,soil:item.profile.soil,org:item.org});
  }
  const compare=(rows:typeof pairs)=>Object.fromEntries((["local","regional"] as const).map(key=>[key,evaluate(
    rows.map(row=>({truth:row.truth,alert:row[key],lead:row.truth?(key==="local"?row.localDays:row.regionalDays):null})),
  )])) as Record<"local"|"regional",ReturnType<typeof evaluate>>;
  const metrics=compare(pairs),r=metrics.regional;
  const bySoil=(["sand","loam","clay"] as const).map(soil=>{
    const rows=pairs.filter(row=>row.soil===soil);
    return {soil,pairs:rows.length,farms:new Set(rows.map(row=>row.org)).size,...compare(rows)};
  });
  const sufficient=!limited&&farms.size>=regionalPolicy.minimumFarms&&seasons.size>=regionalPolicy.minimumSeasons&&
    pairs.length>=regionalPolicy.minimumPairs&&r.fp+r.tn>=regionalPolicy.minimumNegatives&&r.tp+r.fn>=10;
  const tooMany=(r.falseAlarm??1)>regionalPolicy.maximumFalseAlarm||(r.falseDiscovery??1)>regionalPolicy.maximumFalseAlarm||upper(r.fp,r.fp+r.tn)>regionalPolicy.bound;
  const subgroupBad=bySoil.some(row=>row.regional.fp+row.regional.tn>=10&&(row.regional.falseAlarm??0)>regionalPolicy.maximumFalseAlarm);
  const additional=pairs.filter(row=>row.truth&&row.regional&&!row.local);
  return {state:!sufficient?"needs_data":tooMany||subgroupBad||!additional.length?"suppressed":"eligible",
    farms:farms.size,seasons:seasons.size,pairs:pairs.length,metrics,bySoil,
    additionalHits:additional.length,daysAheadOnAdditionalHits:ratio(additional.reduce((sum,row)=>sum+(row.regionalDays??0),0),additional.length),
    meanDaysEarlierThanLocal:ratio(pairs.filter(row=>row.truth&&row.local&&row.regional)
      .reduce((sum,row)=>sum+(row.regionalDays??0)-(row.localDays??0),0),pairs.filter(row=>row.truth&&row.local&&row.regional).length),
    maximumFalseAlarm:regionalPolicy.maximumFalseAlarm};
}
