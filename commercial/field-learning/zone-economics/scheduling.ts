import type { Application, Limits, Window } from "./contracts";
import type { EconomyManifest, Reservation } from "./context";
import { applicationBill, grossLiters } from "./pricing";
import type { Bill } from "./pricing";
import { spanDays } from "../zone-reason/context";

export type Appointment={
  date:string;depthMm:number;resource:string;startMinute:number;endMinute:number;
  window:Window;bill:Bill;
};
export type ConstraintCode="date_not_available"|"resource_overlap"|"zone_date_taken"|"start_outside_window"|
  "depth_limit"|"window_elapsed"|"high_price_budget"|"duration_not_fit"|"day_gap"|"max_applications"|"water_budget"|"money_budget"|"stress_limit"|"drainage_limit"|"no_litre";
export type Violation={code:ConstraintCode;date?:string;limit?:number;actual?:number;reservation?:string};
type TimeBlock={startMinute:number;endMinute:number};

export const overlaps=(a:TimeBlock,b:TimeBlock)=>a.startMinute<b.endMinute&&b.startMinute<a.endMinute;
function firstFit(window:Window,duration:number,busy:Reservation[]) {
  let fit=window.startMinute;
  for(const block of busy) {
    if(block.endMinute<=fit)continue;
    if(block.startMinute>=fit+duration)break;
    fit=block.endMinute;
  }
  return fit+duration<=window.endMinute?fit:null;
}

export function requestAppointment(row:Application,manifest:EconomyManifest) {
  const {limits}=manifest.conditions;
  const date=row.date;
  const clock=manifest.clock;
  const localWindows=limits.windows.filter(value=>value.date===date);
  const slots=localWindows.flatMap(window=>{
    if(!clock||date>clock.date)return [window];
    if(date<clock.date||window.endMinute<=clock.minute+1)return [];
    return [{...window,startMinute:Math.max(window.startMinute,clock.minute+1)}];
  });
  const occupied=manifest.reservations.filter(value=>value.date===date);
  const inZone=occupied.find(value=>value.zone===manifest.planning.scope.zone);
  const errors:Violation[]=[];
  if(inZone)errors.push({code:"zone_date_taken",date,reservation:inZone.id});
  if(!slots.length)errors.push({code:localWindows.length?"window_elapsed":"date_not_available",date});
  if(clock&&date===clock.date&&row.startMinute!=null&&row.startMinute<=clock.minute)
    errors.push({code:"window_elapsed",date});
  if(row.depthMm>limits.maxDepthMm)errors.push({code:"depth_limit",date,limit:limits.maxDepthMm,actual:row.depthMm});
  const litres=grossLiters(row.depthMm,manifest.planning.scope.areaM2);
  if(litres===0)errors.push({code:"no_litre",date});
  if(errors.length)return {slot:null,errors};
  const bill=applicationBill(litres,manifest.terms.rates);
  const longest=Math.max(...slots.map(item=>item.endMinute-item.startMinute));
  if(bill.workMinutes>longest)
    return {slot:null,errors:[{code:"duration_not_fit",date,limit:longest,actual:bill.workMinutes} satisfies Violation]};
  const busy=occupied.filter(value=>value.resource===limits.resource).sort((a,b)=>a.startMinute-b.startMinute);
  const placements=slots.flatMap(window=>{
    const startMinute=row.startMinute??firstFit(window,bill.workMinutes,busy);
    if(startMinute===null)return [];
    const endMinute=startMinute+bill.workMinutes;
    if(startMinute<window.startMinute||endMinute>window.endMinute)return [];
    return [{date,resource:limits.resource,depthMm:row.depthMm,startMinute,endMinute,window,bill}];
  });
  const open=placements.find(slot=>!busy.some(value=>overlaps(slot,value)));
  if(open)return {slot:open,errors:[]};
  const reserved=placements.flatMap(slot=>busy.filter(value=>overlaps(slot,value)))[0]??busy[0];
  errors.push({code:row.startMinute!=null&&!placements.length?"start_outside_window":"resource_overlap",date,
    actual:bill.workMinutes,...(reserved&&{reservation:reserved.id})});
  return {slot:null,errors};
}

export function verifyResourceSlots(slots:Appointment[],reservations:Reservation[],zone:string) {
  return slots.flatMap(slot=>{
    const blocked=reservations.find(row=>row.date===slot.date&&
      (row.zone===zone||row.resource===slot.resource&&overlaps(row,slot)));
    return blocked?[{code:blocked.zone===zone?"zone_date_taken" as const:"resource_overlap" as const,
      date:slot.date,reservation:blocked.id}]:[];
  });
}

export function limitingFactors(days:Application[],limits:Limits,volumeLiters:number,totalMinor:number) {
  const constraints:Violation[]=[];
  if(days.length>limits.maxApplications)constraints.push({code:"max_applications",actual:days.length,limit:limits.maxApplications});
  if(volumeLiters>limits.availableLiters)constraints.push({code:"water_budget",limit:limits.availableLiters,actual:volumeLiters});
  if(totalMinor>limits.budgetMinor)constraints.push({code:"money_budget",limit:limits.budgetMinor,actual:totalMinor});
  for(const [i,day] of days.entries()) {
    const previous=days[i-1];
    if(!previous)continue;
    const delta=spanDays(previous.date,day.date);
    if(delta<limits.minGapDays)constraints.push({code:"day_gap",date:day.date,limit:limits.minGapDays,actual:delta});
  }
  return constraints;
}
