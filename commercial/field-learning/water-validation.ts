import type { BacktestRow } from "./water-backtest";
import { dayNumber,localDay } from "./engine";
import { geographicBlock,isFootprint } from "./geography";
import { groupRows,pairedErrorSupport } from "./evaluation-support";

const compareDate=(a:string,b:string)=>Date.parse(a)-Date.parse(b);
function repeatGroup(row:BacktestRow) {
  return [row.field,row.season,row.horizon,row.targetDay].join("/");
}
export function verifyWaterValidationCases(cases:BacktestRow[],cutoff:string,scales:number) {
  const before=Date.parse(cutoff);
  const valid=cases.filter(row=>{
    const target=dayNumber(row.targetDay);
    const availability=Date.parse(row.availableAt);
    const array=Array.isArray(row.candidates)?row.candidates:[];
    return isFootprint(row.footprint) && Number.isFinite(availability) &&
      availability<=before && availability>=target*86400000 && localDay(row.targetDay)===row.targetDay &&
      localDay(row.issueDay)===row.issueDay && target-dayNumber(row.issueDay)===row.horizon &&
      [1,3,7].includes(row.horizon) && array.length===scales &&
      [row.observedMm,row.physicalMm,row.persistenceMm,...array].every(value=>Number.isFinite(value)&&value>=0);
  });
  const report={input:cases.length,invalid:cases.length-valid.length,duplicate:0,inconsistentGeometry:0,inconsistentLabels:0};
  const rows=[...groupRows(valid,repeatGroup).values()].flatMap(group=>{
    if (new Set(group.map(row=>row.geometry)).size>1) {
      report.inconsistentGeometry+=group.length;
      return [];
    }
    // A later revision can correct a label. Conflicting labels from the same receipt time remain unresolved.
    const priority=group.slice().sort((a,b)=>compareDate(b.availableAt,a.availableAt)||a.measurementId.localeCompare(b.measurementId));
    const latest=priority[0]!;
    const concurrent=priority.filter(row=>compareDate(row.availableAt,latest.availableAt)===0);
    if (concurrent.some(row=>Math.abs(row.observedMm-latest.observedMm)>1e-6)) {
      report.inconsistentLabels+=group.length;
      return [];
    }
    const consistent=group.filter(row=>row.measurementId===latest.measurementId && row.observedMm===latest.observedMm);
    const single=consistent.sort((a,b)=>(a.issuedAt??a.issueDay).localeCompare(b.issuedAt??b.issueDay)||a.reportId.localeCompare(b.reportId))[0]!;
    report.duplicate+=group.length-1;
    return [single];
  });
  return {rows,report};
}

export function geographyPairedLoss(rows:BacktestRow[],modelIndex:number,grouping:Map<string,string>,scope:string) {
  const common=rows.map(row=>({
    id:row.reportId,group:grouping.get(row.field)??geographicBlock(row.footprint),
    actual:row.observedMm,candidate:row.candidates[modelIndex]!,
  }));
  return {
    physical:pairedErrorSupport(common.map((item,index)=>({...item,reference:rows[index]!.physicalMm})),scope+"/physical"),
    persistence:pairedErrorSupport(common.map((item,index)=>({...item,reference:rows[index]!.persistenceMm})),scope+"/persistence"),
  };
}
