import { fingerprint } from "../../terra-brain/kernel";
import type { SavedAssessment } from "./assessments";
import type { BoundaryVersion } from "./contracts";
import type { Block, ModelManifest } from "./model";

export const comparisonMethod="same-day-zone-water-comparison-v1";
type Choice={boundary:BoundaryVersion;assessment:SavedAssessment|null};
const round=(value:number)=>Number(value.toFixed(6));
function total<T>(rows:T[],select:(value:T)=>number) {
  return round(rows.reduce((sum,value)=>sum+select(value),0));
}
function owner(choice:Choice, fieldRevision:string, today:string) {
  const {boundary,assessment}=choice;
  const result=assessment?.result;
  const expired=boundary.state==="archived"||boundary.fieldRevision!==fieldRevision;
  return {zone:boundary.zone,boundary:boundary.id,name:boundary.name,areaM2:boundary.areaM2,
    asOf:assessment?.asOf??null,cutoff:assessment?.cutoff??null,
    current:!expired&&assessment?.asOf===today,
    title:expired?"archived":!result?"empty":result.status,
    assessmentId:assessment?.id??null,assessmentDigest:assessment?.resultDigest??null,
    profile:assessment?.manifest.season.profile??null,rootDepthCm:result?.bounds?.rootDepthCm??null,
    asOfGap:result?.nextCheck??null,gaps:result?.gaps??[],
  } as const;
}

function forecastComparison(left:Choice,right:Choice) {
  const a=left.assessment?.result,b=right.assessment?.result;
  if(!a||!b)return [];
  return a.outlook.map(first=>{
    const second=b.outlook.find(row=>row.days===first.days);
    const comparable=left.assessment!.asOf===right.assessment!.asOf&&first.target===second?.target&&
      first.status==="ready"&&second?.status==="ready";
    return {horizon:first.days,leftTarget:first.target,rightTarget:second?.target??null,comparable,
      leftMm:first.depletionMm,rightMm:second?.depletionMm??null,
      differenceMm:comparable?round(second!.depletionMm!-first.depletionMm!):null};
  });
}
function missingDays(left:Choice,right:Choice) {
  const a=left.assessment?.result,b=right.assessment?.result;
  const reasons=(items:Block[]|undefined,day:string)=>[...new Set((items??[]).filter(value=>day>=value.from&&day<=value.through).map(value=>value.code))];
  const dateSet=new Set([...(a?.dailyAudit??[]).map(row=>row.date),...(b?.dailyAudit??[]).map(row=>row.date)]);
  const map = (table:typeof a) => new Map((table?.dailyAudit??[]).map(row=>[row.date,row]));
  const dateA=map(a),dateB=map(b);
  return [...dateSet].sort().filter(day=>!(dateA.get(day)?.evaluated&&dateB.get(day)?.evaluated))
    .slice(-45).map(day=>({date:day,left:dateA.get(day)?.evaluated?"calculated":dateA.has(day)?"gap":"outside",
      right:dateB.get(day)?.evaluated?"calculated":dateB.has(day)?"gap":"outside",
      leftReasons:reasons(a?.gaps,day),rightReasons:reasons(b?.gaps,day)}));
}
function commonCalendar(left:Choice,right:Choice) {
  const a=left.assessment?.result.waterDays??[],b=right.assessment?.result.waterDays??[];
  const index=new Map(b.map(row=>[row.date,row]));
  const sameDays=a.flatMap(first=>{
    const second=index.get(first.date);
    return second?[{date:first.date,leftMm:first.depletionMm,rightMm:second.depletionMm,
      leftAppliedMm:first.grossIrrigationMm,rightAppliedMm:second.grossIrrigationMm,
      leftWaterM3:first.waterM3,rightWaterM3:second.waterM3,
      leftStressed:first.stressed,rightStressed:second.stressed,sourceIds:{
        left:first.sources.map(item=>item.id),right:second.sources.map(item=>item.id),
      }}]:[];
  });
  const last=sameDays.at(-1)??null;
  return {
    days:sameDays,from:sameDays[0]?.date??null,through:last?.date??null,
    applied:{leftMm:total(sameDays,row=>row.leftAppliedMm),rightMm:total(sameDays,row=>row.rightAppliedMm),
      leftM3:total(sameDays,row=>row.leftWaterM3),rightM3:total(sameDays,row=>row.rightWaterM3)},
    stress:{leftDays:sameDays.filter(row=>row.leftStressed).length,rightDays:sameDays.filter(row=>row.rightStressed).length},
    last:last?{date:last.date,leftMm:last.leftMm,rightMm:last.rightMm,differenceMm:round(last.rightMm-last.leftMm)}:null,
  };
}
function physicalSupport(a:ModelManifest|undefined,b:ModelManifest|undefined) {
  return a&&b&&a.season.sowing===b.season.sowing&&a.season.profile===b.season.profile;
}

export function compareZoneAssessments(input:{left:Choice;right:Choice;fieldRevision:string;today:string}) {
  const {left,right,fieldRevision,today}=input;
  const a=owner(left,fieldRevision,today),b=owner(right,fieldRevision,today);
  const sameBoundaryContext=left.boundary.fieldRevision===right.boundary.fieldRevision;
  const sameCropCalendar=Boolean(physicalSupport(left.assessment?.manifest,right.assessment?.manifest));
  const modelComparable=sameBoundaryContext&&sameCropCalendar;
  const common=modelComparable?commonCalendar(left,right):null;
  const limitation=!left.assessment||!right.assessment?"calculate_both":!sameBoundaryContext?"different_parcel_boundaries":
    !sameCropCalendar?"different_seasons":!common?.days.length?"no_common_days":null;
  const document={method:comparisonMethod,left:a,right:b,modelComparable,limitation,
    daily:common,forecasts:modelComparable?forecastComparison(left,right):[],coverage:missingDays(left,right),
    comparableRootDepth:!!a.rootDepthCm&&a.rootDepthCm===b.rootDepthCm};
  return {...document,digest:fingerprint(document)};
}
