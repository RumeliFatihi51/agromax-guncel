import { DomainError } from "../../core/errors";
import { fingerprint } from "../../terra-brain/kernel";
import type { SavedAssessment } from "./assessments";
import type { Block, ZoneAssessment } from "./model";

export const zoneChangeMethod="zone-assessment-transition-v1";
const round=(value:number)=>Number(value.toFixed(6));
function spread<T>(items:T[],key:(item:T)=>string) {
  return new Map(items.map(row=>[key(row),row]));
}
function gapKey(value:Block) {return [value.code,value.from,value.through].join("/");}
function splitCalendar(a:ZoneAssessment,b:ZoneAssessment) {
  const left=spread(a.dailyAudit,row=>row.date),right=spread(b.dailyAudit,row=>row.date);
  const days=[...new Set([...left.keys(),...right.keys()])].sort();
  return days.flatMap(day=>{
    const first=left.get(day),second=right.get(day);
    if(first&&second&&fingerprint(first)===fingerprint(second))return [];
    return [{day,before:first??null,after:second??null}];
  });
}
function splitComputed(a:ZoneAssessment,b:ZoneAssessment,comparable:boolean) {
  const old=spread(a.waterDays,row=>row.date),current=spread(b.waterDays,row=>row.date);
  const gained=[...current.keys()].filter(key=>!old.has(key));
  const lost=[...old.keys()].filter(key=>!current.has(key));
  const common=[...current.entries()].filter(([day])=>old.has(day)).map(([day,value])=>{
    const prior=old.get(day)!;
    return {day,beforeMm:prior.depletionMm,afterMm:value.depletionMm,
      differenceMm:comparable?round(value.depletionMm-prior.depletionMm):null,
      applicationBeforeMm:prior.grossIrrigationMm,applicationAfterMm:value.grossIrrigationMm};
  });
  const mostChanged=common.filter(item=>item.differenceMm!==null&&Math.abs(item.differenceMm)>1e-6)
    .sort((a,b)=>Math.abs(b.differenceMm!)-Math.abs(a.differenceMm!)||a.day.localeCompare(b.day));
  return {gained,lost,common,mostChanged:mostChanged[0]??null};
}

export function compareAssessments(before:SavedAssessment,after:SavedAssessment) {
  if(before.id===after.id||Date.parse(before.cutoff)>Date.parse(after.cutoff))
    throw new DomainError("ZONE_CHANGE_ORDER","Önceki karar ve seçilen karar farklı ve zaman sıralı olmalı.",422);
  const a=before.result,b=after.result;
  if (a.zone!==b.zone||a.boundary!==b.boundary||a.season!==b.season)
    throw new DomainError("ZONE_CHANGE_SCOPE","İki hesap aynı bölge sınırı ve sezona ait olmalı.",422);
  const sourcesA=spread(a.sources,row=>row.id),sourcesB=spread(b.sources,row=>row.id);
  const newSources=b.sources.filter(row=>!sourcesA.has(row.id));
  const retired=a.sources.filter(row=>!sourcesB.has(row.id));
  const changes=manifestSettings(before,after);
  const samePhysical=a.bounds?.rootDepthCm===b.bounds?.rootDepthCm&&a.bounds?.capacityMm===b.bounds?.capacityMm&&
    a.bounds?.reference.id===b.bounds?.reference.id;
  const sameAnchor=a.anchor?.id===b.anchor?.id;
  const comparable=samePhysical&&!!a.bounds&&!!b.bounds&&sameAnchor;
  const model=splitComputed(a,b,comparable);
  const forecast=a.outlook.flatMap(old=>{
    const current=b.outlook.find(item=>item.days===old.days);
    if(!current||current.target!==old.target)return [];
    const sameForecast=comparable&&old.status==="ready"&&current.status==="ready";
    return [{horizon:old.days,day:current.target,before:old.depletionMm,after:current.depletionMm,
      differenceMm:sameForecast?round(current.depletionMm!-old.depletionMm!):null}];
  });
  const original=spread(a.gaps,gapKey),now=spread(b.gaps,gapKey);
  const data={method:zoneChangeMethod,zone:a.zone,boundary:a.boundary,season:a.season,comparable,samePhysical,sameAnchor,
    before:{id:before.id,asOf:before.asOf,cutoff:before.cutoff,digest:before.resultDigest},
    after:{id:after.id,asOf:after.asOf,cutoff:after.cutoff,digest:after.resultDigest},
    data:{added:newSources,retired,gapsAdded:b.gaps.filter(row=>!original.has(gapKey(row))),
      gapsResolved:a.gaps.filter(row=>!now.has(gapKey(row))),calendar:splitCalendar(a,b)},
    changes,model,forecast,
  };
  return {...data,digest:fingerprint(data)};
}

function manifestSettings(before:SavedAssessment,after:SavedAssessment) {
  const first=before.result.settings,second=after.result.settings;
  const compare=(key:"efficiency"|"thresholdFraction"|"baseTemperature"|"anchorSource")=>
    first?.[key]===second?.[key]?[]:[{key,before:first?.[key]??null,after:second?.[key]??null}];
  return [...compare("efficiency"),...compare("thresholdFraction"),...compare("baseTemperature"),...compare("anchorSource")];
}
