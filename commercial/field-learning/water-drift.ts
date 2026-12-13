import { dayNumber, localDay } from "./engine";
import { horizons } from "./water-pilot";
import type { Horizon } from "./water-pilot";

export const driftMethod="root-zone-prospective-error-watch-v1";
export type ScoredDay={reportId:string;measurementId:string;targetDay:string;horizon:Horizon;
  observedMm:number;physicalMm:number;persistenceMm:number};
type DriftState="needs_data"|"stable"|"watch"|"degraded";
const average=(values:number[])=>values.reduce((sum,value)=>sum+value,0)/values.length;
const round=(value:number)=>Number(value.toFixed(2));
const score=(rows:ScoredDay[])=>{
  if (!rows.length) return null;
  const errors=rows.map(row=>row.physicalMm-row.observedMm);
  return {count:rows.length,from:rows.at(-1)!.targetDay,to:rows[0]!.targetDay,
    maeMm:average(errors.map(Math.abs)),biasMm:average(errors),
    persistenceMaeMm:average(rows.map(row=>Math.abs(row.persistenceMm-row.observedMm)))};
};
const rounded=(value:ReturnType<typeof score>)=>value && {...value,maeMm:round(value.maeMm),
  biasMm:round(value.biasMm),persistenceMaeMm:round(value.persistenceMaeMm)};

export function assessWaterDrift(rows:ScoredDay[], asOf:string) {
  const date=localDay(asOf)!;
  return {method:driftMethod, horizons:horizons.map(horizon=>{
    const eligible=rows.filter(row=>row.horizon===horizon && localDay(row.targetDay)===row.targetDay &&
      row.targetDay<=date && dayNumber(date)-dayNumber(row.targetDay)<=120 &&
      [row.physicalMm,row.persistenceMm,row.observedMm].every(value=>Number.isFinite(value)&&value>=0));
    const byDay=new Map<string,ScoredDay>();
    for (const row of eligible) if (!byDay.has(row.targetDay)) byDay.set(row.targetDay,row);
    const days=[...byDay.values()].sort((a,b)=>b.targetDay.localeCompare(a.targetDay));
    const recent=days.slice(0,8);
    const last=recent.at(-1)?.targetDay;
    // Leave a horizon-long gap so the two comparison windows do not share forecast days.
    const reference=last ? days.filter(row=>dayNumber(last)-dayNumber(row.targetDay)>=horizon).slice(0,12) : [];
    const before=score(reference), now=score(recent);
    const latest=recent[0];
    const fresh=!!latest && dayNumber(date)-dayNumber(latest.targetDay)<=21;
    let state:DriftState="needs_data";
    if (recent.length===8 && reference.length>=10 && fresh && before && now) {
      const deterioration=now.maeMm-before.maeMm;
      const large=deterioration>=5 && now.maeMm>=before.maeMm*1.5;
      const directional=Math.abs(now.biasMm)>=5 && recent.filter(row=>
        (row.physicalMm-row.observedMm)*Math.sign(now.biasMm)>=5).length>=6;
      const worseThanPersistence=now.maeMm>=now.persistenceMaeMm+3;
      state=large && directional && worseThanPersistence ? "degraded" :
        large || directional || worseThanPersistence ? "watch" : "stable";
    }
    return {horizon,state,reference:rounded(before),recent:rounded(now),
      sources:[...recent,...reference].map(row=>({reportId:row.reportId,measurementId:row.measurementId}))};
  })};
}
export type WaterDrift=ReturnType<typeof assessWaterDrift>;
