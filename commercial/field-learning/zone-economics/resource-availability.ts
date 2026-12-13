import type { SqlClient } from "../../db/store";
import { dayList } from "../zone-twin/coverage";
import type { ReasonScope } from "../zone-reason/context";
import { addDays } from "../water-pilot";
import { dayReservations } from "./context";
import type { Reservation } from "./context";
import { fieldClock } from "./clock";
import { economyError } from "./errors";

type Interval={startMinute:number;endMinute:number};
function mergedWindows(rows:Reservation[]) {
  const windows:Interval[]=[];
  for(const row of [...rows].sort((a,b)=>a.startMinute-b.startMinute||a.endMinute-b.endMinute)) {
    const previous=windows.at(-1);
    if(previous&&row.startMinute<=previous.endMinute)previous.endMinute=Math.max(previous.endMinute,row.endMinute);
    else windows.push({startMinute:row.startMinute,endMinute:row.endMinute});
  }
  return windows;
}
export function freeCapacity(cityClock:ReturnType<typeof fieldClock>,dates:string[],rows:Reservation[],resource:string,zone:string,operation:Interval) {
  return dates.map(date=>{
    const relevant=rows.filter(row=>row.date===date&&(row.resource===resource||row.zone===zone));
    const mask=mergedWindows(relevant.filter(row=>row.resource===resource));
    const duplicateZone=relevant.some(row=>row.zone===zone);
    const openings:Interval[]=[];
    let edge=date<cityClock.date?operation.endMinute:date===cityClock.date?
      Math.max(operation.startMinute,cityClock.minute+1):operation.startMinute;
    if(!duplicateZone&&edge<operation.endMinute) {
      for(const entry of mask) {
        if(entry.endMinute<=edge)continue;
        if(entry.startMinute>=operation.endMinute)break;
        if(entry.startMinute>edge)openings.push({startMinute:edge,endMinute:entry.startMinute});
        edge=Math.max(edge,entry.endMinute);
      }
      if(edge<operation.endMinute)openings.push({startMinute:edge,endMinute:operation.endMinute});
    }
    return {date,openings,blocked:mask,duplicateZone,elapsed:cityClock.date>date,
      retainedMinutes:openings.reduce((sum,row)=>sum+row.endMinute-row.startMinute,0)};
  });
}

export async function resourceAvailability(tx:SqlClient,key:ReasonScope,input:{
  resource:string;from:string;through:string;startMinute:number;endMinute:number;
},now:string) {
  if(input.through>addDays(input.from,6)||input.startMinute>=input.endMinute)
    throw economyError("RESOURCE_WINDOW","Pompa araması için en fazla yedi gün ve geçerli bir çalışma aralığı seç.");
  const clock=fieldClock(now),dates=dayList(input.from,input.through,7);
  const data=await dayReservations(tx,key,input.from,input.through,input.resource);
  const time={startMinute:input.startMinute,endMinute:input.endMinute};
  return {resource:input.resource,time,clock,from:input.from,through:input.through,
    days:freeCapacity(clock,dates,data,input.resource,key.scope.zone,time)};
}
