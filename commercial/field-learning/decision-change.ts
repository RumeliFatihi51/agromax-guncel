import { fingerprint } from "../terra-brain/kernel";
import type { PilotInput,calculatePilot } from "./water-pilot";

export const decisionChangeMethod="archived-field-decision-difference-v1";
type PilotOutcome=ReturnType<typeof calculatePilot>;
type Reference={id:string;digest?:string;kind?:string;source?:string;availableAt?:string;origin?:string};
type ReleasedDecision={
  id:string;geometry:string;season:number;issuedAt:string;digest:string;result:PilotOutcome;
  manifest:{recipe?:PilotInput;sources?:Reference[];balance?:{sources?:Reference[]};vegetationRunId?:string};
};
type Change={
  code:string;title:string;oldValue?:number|string|null;newValue?:number|string|null;units?:string;severity:"notice"|"review"|"missing";
  from?:string;to?:string;
};
const round=(value:number)=>Number(value.toFixed(3));
const day=(value:string)=>value.slice(0,10);
function pinned(report:ReleasedDecision) {
  const map=new Map<string,Reference>();
  for(const ref of report.manifest.balance?.sources??[])map.set(ref.id,ref);
  const forecast=report.result.forecast?.future;
  if(forecast)map.set(forecast.id,{id:forecast.id,digest:forecast.digest,kind:forecast.kind,
    source:forecast.metadata.source,origin:forecast.metadata.origin});
  const used=new Set([...map.keys(),report.result.water?.measurementId].filter(Boolean));
  for(const item of report.manifest.sources??[]) {
    if(used.has(item.id))map.set(item.id,{...map.get(item.id),...item});
  }
  return [...map.values()].sort((a,b)=>a.id.localeCompare(b.id));
}
function comparableEstimate(before:PilotOutcome,after:PilotOutcome) {
  if(!before.water||!after.water) return null;
  if(before.water.rootDepthCm!==after.water.rootDepthCm||Math.abs(before.water.capacityMm-after.water.capacityMm)>1e-5)
    return null;
  return {before:before.water,after:after.water};
}

export function compareFieldDecisions(previous:ReleasedDecision,current:ReleasedDecision) {
  const compatible=previous.season===current.season&&previous.geometry===current.geometry&&previous.result.synthetic===current.result.synthetic;
  const before=previous.result,after=current.result;
  const base={
    method:decisionChangeMethod,compatible,
    previous:{id:previous.id,at:previous.issuedAt,digest:previous.digest,title:before.recommendation.title,reason:before.recommendation.reason},
    current:{id:current.id,at:current.issuedAt,digest:current.digest,title:after.recommendation.title,reason:after.recommendation.reason},
    synthetic:before.synthetic||after.synthetic,
  };
  const signals:Change[]=[];
  if(previous.geometry!==current.geometry) signals.push({
    code:"geometry_changed",title:"Parsel sınırı değişti",severity:"review",from:previous.geometry,to:current.geometry,
  });
  if(previous.season!==current.season)signals.push({code:"season_changed",title:"İki karar farklı sezonlara ait",severity:"review"});
  const oldSources=pinned(previous),newSources=pinned(current);
  const oldKeys=new Set(oldSources.map(row=>row.id)),newKeys=new Set(newSources.map(row=>row.id));
  const added=newSources.filter(row=>!oldKeys.has(row.id)),removed=oldSources.filter(row=>!newKeys.has(row.id));
  if (added.length||removed.length) signals.push({
    code:"source_versions",title:"Hesabın kullandığı veri sürümleri değişti",severity:"notice",oldValue:removed.length,newValue:added.length,
  });
  if(before.recommendation.code!==after.recommendation.code) signals.push({
    code:"recommendation",title:"Önerilen bir sonraki adım değişti",severity:"review",
    oldValue:before.recommendation.title,newValue:after.recommendation.title,
  });
  const changes={added:after.missing.filter(item=>!before.missing.includes(item)),resolved:before.missing.filter(item=>!after.missing.includes(item))};
  if(changes.added.length)signals.push({code:"more_missing",title:"Karar için yeni veri ihtiyacı oluştu",severity:"missing",newValue:changes.added.length});
  if(changes.resolved.length)signals.push({code:"filled_sources",title:"Önceki eksik girdilerden bazıları tamamlandı",severity:"notice",newValue:changes.resolved.length});
  const pair=compatible?comparableEstimate(before,after):null;
  if(compatible&&before.water&&after.water&&!pair) signals.push({
    code:"water_profile_changed",title:"Toprak kapasitesi veya kök derinliği değişti",severity:"review",
    oldValue:before.water.capacityMm,newValue:after.water.capacityMm,units:"mm kapasite",
  });
  const delta=pair?round(pair.after.depletionMm-pair.before.depletionMm):null;
  if(pair) {
    const state=(value:typeof pair.before)=>value.depletionMm>=value.thresholdMm;
    if(state(pair.before)!==state(pair.after)) signals.push({
      code:"threshold_crossing",title:"Hesaplanan su açığı inceleme eşiğinin diğer tarafına geçti",severity:"review",
      oldValue:pair.before.depletionMm,newValue:pair.after.depletionMm,units:"mm",
    });
    if(!pair.before.fresh&&pair.after.fresh) signals.push({code:"water_fresh",title:"Daha yeni bir su dengesi eklendi",severity:"notice",
      oldValue:pair.before.day,newValue:pair.after.day});
    if(pair.after.observedMm!==null&&pair.before.measurementId!==pair.after.measurementId) signals.push({
      code:"measurement",title:"Bu hesap yeni bir kök profiliyle karşılaştırıldı",severity:"notice",
      oldValue:pair.before.observedMm,newValue:pair.after.observedMm,units:"mm",
      from:pair.before.measurementId??undefined,to:pair.after.measurementId??undefined,
    });
  }
  if(compatible&&before.recommendation.location?.job!==after.recommendation.location?.job&&after.recommendation.location)
    signals.push({code:"new_region",title:"Saha kontrolünün haritadaki yeri güncellendi",severity:"notice",
      from:before.recommendation.location?.job,to:after.recommendation.location.job});
  const forecast=after.outlook.map(row=>{
    const prior=before.outlook.find(item=>item.horizon===row.horizon);
    const a=prior?.physicalMm??null,b=row.physicalMm;
    const sameTarget=compatible&&!!prior?.date&&row.date===prior.date;
    return {horizon:row.horizon,oldValue:a,newValue:b,previousTarget:prior?.date??null,currentTarget:row.date,
      changeMm:sameTarget&&a!==null&&b!==null?round(b-a):null};
  });
  const availability=forecast.filter(row=>row.oldValue===null&&row.newValue!==null);
  if(availability.length)signals.push({code:"forecast_gained",title:"Yeni günlük tahminler hesaplanabilir",severity:"notice",newValue:availability.length});
  if(!after.forecast&&before.forecast)signals.push({code:"forecast_lost",title:"Bu karar için yeni tahmin verisi eksik",severity:"missing"});
  const rootComparison=pair?{before:pair.before.day,after:pair.after.day,deltaMm:delta,depthCm:pair.after.rootDepthCm,
    cutoffGapDays:(Date.parse(day(current.issuedAt))-Date.parse(day(previous.issuedAt)))/86400000}:null;
  const result={...base,signals,sources:{added,removed},missing:changes,rootComparison,forecast};
  return {...result,fingerprint:fingerprint(result)};
}
