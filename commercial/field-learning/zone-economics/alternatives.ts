import type { Application, Strategy } from "./contracts";
import { maxStoredScenarios } from "./contracts";
import { spanDays } from "../zone-reason/context";
import type { EconomyManifest } from "./context";
import { applicationBill, grossLiters, priceEnvelope } from "./pricing";
import { requestAppointment } from "./scheduling";
import type { Candidate } from "./scenario";
import { assessScenario } from "./scenario";

const evaluationLimit=1500;
const at=(row:Candidate)=>({
  cost:row.bill.totalMinor,water:row.bill.volumeLiters,stress:row.risk.maxStressDays,et:row.risk.maxEtLossMm,
  visits:row.slots.length,drain:row.risk.maxDrainageMm,final:row.risk.maxFinalDepletionMm,
});

type Score=ReturnType<typeof at>;
const decisionAxes:Record<Strategy,(keyof Score)[]>={
  balanced:["stress","et","cost","water","drain","visits","final"],
  lowest_cost:["cost","stress","et","water","visits","drain","final"],
  lowest_water:["water","stress","et","cost","drain","visits","final"],
  minimum_stress:["stress","et","final","drain","cost","water","visits"],
};
function compare(strategy:Strategy,a:Candidate,b:Candidate) {
  const left=at(a),right=at(b);
  for(const axis of decisionAxes[strategy]) {
    const diff=left[axis]-right[axis];
    if(diff!==0)return diff;
  }
  return a.id.localeCompare(b.id);
}

const tradeoffs=["cost","water","stress","et","drain"] as const;
function dominates(a:Candidate,b:Candidate) {
  const left=at(a),right=at(b);
  return tradeoffs.every(key=>left[key]<=right[key])&&tradeoffs.some(key=>left[key]<right[key]);
}

export function findSchedules(input:EconomyManifest) {
  const {dates,conditions}=input;
  const {limits,depthOptionsMm}=conditions;
  const area=input.planning.scope.areaM2;
  let slotRejections=0;
  const options=dates.map(date=>({date,slots:depthOptionsMm.flatMap(depthMm=>{
    const item={date,depthMm};
    const appointment=requestAppointment(item,input);
    if(!appointment.slot){slotRejections++;return [];}
    const litres=grossLiters(depthMm,area);
    const bill=applicationBill(litres,input.terms.rates);
    const budget=limits.budgetMode==="high_price"?
      priceEnvelope([litres],input.terms.rates,conditions.sensitivity.priceVariationPercent).maxMinor:bill.totalMinor;
    return [{item:{...item,startMinute:appointment.slot.startMinute},bill,budget}];
  })})).filter(row=>row.slots.length);
  const state={attempts:0,budgetPruned:0,limited:false,feasible:0};
  const filters=new Map<string,number>();
  const frontier:Candidate[]=[];
  const leaders=new Map<Strategy,Candidate>();
  let closest:Candidate|null=null;
  const strategies=Object.keys(decisionAxes) as Strategy[];
  const retainedNominal=new Set<string>();
  let localIndex=0;

  function visit(start:number,target:number,chosen:Application[],litres:number,costMinor:number) {
    if(state.limited)return;
    if(chosen.length===target) {
      if(state.attempts===evaluationLimit){state.limited=true;return;}
      state.attempts++;
      const candidate=assessScenario(input,chosen,"Öneri "+(++localIndex),"searched");
      if(candidate.state==="restricted") {
        for(const reason of candidate.constraints)filters.set(reason.code,(filters.get(reason.code)??0)+1);
        if(!closest||candidate.constraints.length<closest.constraints.length||
          candidate.constraints.length===closest.constraints.length&&compare(conditions.strategy,candidate,closest)<0)closest=candidate;
        return;
      }
      state.feasible++;
      const scheduleKey=JSON.stringify(candidate.applications.map(row=>[row.date,row.depthMm]));
      if(retainedNominal.has(scheduleKey))return;
      retainedNominal.add(scheduleKey);
      for(const strategy of strategies) {
        const leader=leaders.get(strategy);
        if(!leader||compare(strategy,candidate,leader)<0)leaders.set(strategy,candidate);
      }
      if(frontier.some(row=>dominates(row,candidate)))return;
      for(let j=frontier.length-1;j>=0;j--)if(dominates(candidate,frontier[j]!))frontier.splice(j,1);
      frontier.push(candidate);
      return;
    }
    const previous=chosen.at(-1);
    for(let i=start;i<=options.length-(target-chosen.length)&&!state.limited;i++) {
      const row=options[i]!;
      if(previous&&spanDays(previous.date,row.date)<limits.minGapDays)continue;
      for(const slot of row.slots) {
        const volume=litres+slot.bill.volumeLiters;
        const expense=costMinor+slot.budget;
        if(volume>limits.availableLiters||expense>limits.budgetMinor){state.budgetPruned++;continue;}
        visit(i+1,target,[...chosen,slot.item],volume,expense);
        if(state.limited)break;
      }
    }
  }
  for(let target=0;target<=Math.min(limits.maxApplications,options.length)&&!state.limited;target++) {
    visit(0,target,[],0,0);
  }
  const ranked=frontier.sort((a,b)=>compare(conditions.strategy,a,b));
  const chosen=new Map([...leaders.values(),...ranked.slice(0,maxStoredScenarios)].map(row=>[row.id,row]));
  const display=[...chosen.values()].sort((a,b)=>compare(conditions.strategy,a,b)).slice(0,maxStoredScenarios);
  const best=leaders.get(conditions.strategy)??null;
  const selected=best&&!display.some(row=>row.id===best.id)?[best,...display.slice(0,maxStoredScenarios-1)]:display;
  return {selected,best:best?.id??null,closest:closest as Candidate|null,
    strategyLeaders:[...leaders].filter(([,candidate])=>selected.some(row=>row.id===candidate.id)).map(([strategy,candidate])=>({strategy,id:candidate.id})),
    dashboard:{...state,evaluationLimit,slotRejections,frontierSize:frontier.length,
      failed:Object.fromEntries([...filters.entries()].sort()),enumeration:"fewest_visits_first" as const}};
}

export const compareCandidates=compare;
