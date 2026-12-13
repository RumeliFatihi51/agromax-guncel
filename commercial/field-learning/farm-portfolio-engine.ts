import { fingerprint } from "../terra-brain/kernel";
import { overlaps, reservation, resourceKey } from "../operations/resource-calendar";
import { portfolioMethod, reducedWater, type Booking, type CashItem, type PlanWork,
  type PortfolioBasis, type PortfolioInput, type PortfolioOption } from "./farm-portfolio-contract";

type Caps = ReturnType<typeof capsFor>;
export type PlanIssue = {code:string;field?:string;day?:string;work?:string;required?:number;limit?:number};
type Prepared = PortfolioOption & { added:PlanWork[]; reused:string[]; issues:PlanIssue[] };
type DayUsage = { day:string;waterLitres:number|null;minutes:number };
const normalizedSlots=new WeakMap<PlanWork|Booking,{slot:ReturnType<typeof reservation>;team:string;equipment:string}>();
function slotFor(work:PlanWork|Booking) {
  const known=normalizedSlots.get(work);
  if(known&&known.team===work.team&&known.equipment===work.equipment&&known.slot.start===work.start&&
    known.slot.end===work.start+work.minutes&&known.slot.day===work.day)return known.slot;
  const point=reservation(work);
  normalizedSlots.set(work,{slot:point,team:work.team,equipment:work.equipment});
  return point;
}

function capsFor(input:PortfolioInput,reduction:number) {
  return {
    dailyLitres:reducedWater(input.dailyWaterM3,reduction),
    seasonLitres:input.seasonWaterM3===null?null:reducedWater(input.seasonWaterM3,reduction),
    workMinutes:input.dailyWorkMinutes,
    budgetMinor:input.budgetMinor,
    openingMinor:input.openingMinor,
    objective:input.objective,
  };
}

function sameWork(work:PlanWork,booking:Booking) {
  return work.day===booking.day&&work.start===booking.start&&work.minutes===booking.minutes&&
    work.title===booking.title&&work.kind===booking.kind&&work.waterLitres===booking.waterLitres&&
    work.costMinor===booking.costMinor&&resourceKey(work.team)===resourceKey(booking.team)&&
    resourceKey(work.equipment)===resourceKey(booking.equipment);
}

function bookedFor(work:PlanWork,booking:Booking) {
  if(work.field!==booking.field||work.run!==booking.run||work.option!==booking.option)return false;
  if(booking.activity===null)return sameWork(work,booking);
  return work.activity===booking.activity&&(booking.state==="completed"||sameWork(work,booking));
}

function collision(first:PlanWork|Booking,second:PlanWork|Booking) {
  if(!first.minutes||!second.minutes||first.day!==second.day)return false;
  const a=slotFor(first),b=slotFor(second);
  return Boolean(overlaps(a,b)&&(a.team&&a.team===b.team||a.equipment&&a.equipment===b.equipment));
}

function prepare(basis:PortfolioBasis,option:PortfolioOption):Prepared {
  const issues:PlanIssue[]=option.sourceIssues.map(code=>({code,field:option.field}));
  const reused=new Set<string>();
  const added:PlanWork[]=[];
  for(const work of option.work) {
    const exact=basis.bookings.filter(item=>bookedFor(work,item));
    if(exact.length===1)reused.add(exact[0]!.id);
    else {
      if(exact.length>1)issues.push({code:"booking_duplicate",field:work.field,day:work.day,work:work.title});
      added.push(work);
    }
  }
  for(const booking of basis.bookings) {
    if(booking.field!==option.field||booking.state!=="approved"||booking.run===null||reused.has(booking.id))continue;
    issues.push({code:"approved_work_change",field:booking.field,day:booking.day,work:booking.title});
  }
  for(const work of added) {
    if(basis.bookings.some(item=>collision(work,item)))
      issues.push({code:"booked_resource_conflict",field:work.field,day:work.day,work:work.title});
    const slot=slotFor(work);
    if(work.minutes&&basis.unavailable.some(window=>slot[window.kind]===window.key&&overlaps(slot,window)))
      issues.push({code:"resource_unavailable",field:work.field,day:work.day,work:work.title});
  }
  if(added.some((row,index)=>added.slice(index+1).some(other=>collision(row,other))))
    issues.push({code:"shared_resource_conflict",field:option.field});
  if(option.costMinor===null)issues.push({code:"expense_unknown",field:option.field});
  return {...option,added,reused:[...reused].sort(),issues};
}

function dayUsage(work:(PlanWork|Booking)[]) {
  const days=new Map<string,DayUsage>();
  for(const row of work) {
    const prior=days.get(row.day)??{day:row.day,waterLitres:0,minutes:0};
    days.set(row.day,{day:row.day,
      waterLitres:prior.waterLitres===null||row.waterLitres===null?null:prior.waterLitres+row.waterLitres,
      minutes:prior.minutes+row.minutes});
  }
  return [...days.values()].sort((a,b)=>a.day.localeCompare(b.day));
}

function cashProjection(items:CashItem[],opening:number|null,complete:boolean) {
  const balances=new Map<string,{inflow:number;outflow:number}>();
  for(const item of items) {
    const day=balances.get(item.day)??{inflow:0,outflow:0};
    if(item.amount>=0)day.inflow+=item.amount;
    else day.outflow-=item.amount;
    balances.set(item.day,day);
  }
  let cumulative=0,need=0,criticalDay:string|null=null;
  const days=[...balances].sort(([a],[b])=>a.localeCompare(b)).map(([day,value])=>{
    // Payments are reserved before same-day assumed harvest receipts.
    if(value.outflow-cumulative>need) {
      need=value.outflow-cumulative;
      criticalDay=day;
    }
    cumulative+=value.inflow-value.outflow;
    return {day,...value,closingMinor:opening===null||!complete?null:opening+cumulative};
  });
  return {complete,days,requiredOpeningMinor:complete?need:null,criticalDay:complete?criticalDay:null,
    closingMinor:opening===null||!complete?null:opening+cumulative,
    gapMinor:opening===null||!complete?null:Math.max(0,need-opening)};
}

const totalKnown = (values:(number|null)[])=>values.some(value=>value===null)?null:values.reduce<number>((sum,value)=>sum+(value??0),0);
function scoreWork(choices:Prepared[],bookings:Booking[],limits:Caps,scheduleIncomplete:boolean,priority:Map<string,number>,verifyResources:boolean) {
  const planned=choices.flatMap(option=>option.added);
  const reused=new Set(choices.flatMap(option=>option.reused));
  const extra=bookings.filter(item=>item.state==="approved"&&!reused.has(item.id));
  const issues=choices.flatMap(option=>option.issues);
  if(scheduleIncomplete)issues.push({code:"schedule_incomplete"});
  if(verifyResources){
    const fixed=new Map<string,PlanWork[]>();
    for(const row of planned) {
      const peers=fixed.get(row.day)??[];
      if(peers.some(peer=>peer.field!==row.field&&collision(row,peer)))
        issues.push({code:"shared_resource_conflict",field:row.field,day:row.day,work:row.title});
      peers.push(row);
      fixed.set(row.day,peers);
    }
  }
  const days=dayUsage([...bookings,...planned]);
  for(const day of days) {
    if(day.waterLitres===null)issues.push({code:"water_unknown",day:day.day});
    else if(day.waterLitres>limits.dailyLitres)issues.push({code:"daily_water",day:day.day,required:day.waterLitres,limit:limits.dailyLitres});
    if(limits.workMinutes!==null&&day.minutes>limits.workMinutes)
      issues.push({code:"daily_labor",day:day.day,required:day.minutes,limit:limits.workMinutes});
  }
  const totalWater=totalKnown(days.map(day=>day.waterLitres));
  if(totalWater!==null&&limits.seasonLitres!==null&&totalWater>limits.seasonLitres)
    issues.push({code:"period_water",required:totalWater,limit:limits.seasonLitres});
  const cost=totalKnown([...choices.map(option=>option.costMinor),...extra.map(item=>item.costMinor)]);
  if(limits.budgetMinor!==null&&(cost===null||cost>limits.budgetMinor))
    issues.push({code:cost===null?"expense_unknown":"budget",...(cost!==null&&{required:cost,limit:limits.budgetMinor})});
  const revenue=totalKnown(choices.map(option=>option.revenueMinor));
  const yieldKg=totalKnown(choices.map(option=>option.saleableKg));
  const cash=cashProjection([
    ...choices.flatMap(option=>option.cash),
    ...extra.flatMap(item=>item.costMinor===null?[]:[{day:item.day,amount:-item.costMinor}]),
  ],limits.openingMinor,choices.every(option=>option.cashComplete)&&extra.every(item=>item.costMinor!==null));
  if(limits.openingMinor!==null&&!cash.complete)issues.push({code:"cash_unknown"});
  if(cash.gapMinor)issues.push({code:"cash_gap",day:cash.criticalDay??undefined,
    required:cash.requiredOpeningMinor!,limit:limits.openingMinor!});
  if(limits.objective==="margin"&&revenue===null)issues.push({code:"harvest_estimate_missing"});
  const weightedChanges=choices.reduce((sum,option)=>sum+(option.strategy==="current"?0:priority.get(option.field)??1),0);
  return {
    feasible:!issues.length,issues:issues.slice(0,80),omittedIssues:Math.max(0,issues.length-80),
    days,totalWaterLitres:totalWater,dailyRequiredLitres:totalWater===null?null:Math.max(0,...days.map(day=>day.waterLitres!)),
    totalCostMinor:cost,estimatedRevenueMinor:revenue,estimatedSaleableKg:yieldKg,
    estimatedMarginMinor:cost===null||revenue===null?null:revenue-cost,
    cash,weightedChanges,reused:[...reused].sort(),newWork:planned,
  };
}

function planKey(choices:PortfolioOption[]) {
  return fingerprint([portfolioMethod,choices.map(item=>[item.field,item.run,item.index]).sort(([a],[b])=>String(a).localeCompare(String(b)))]);
}

function evaluate(choices:Prepared[],basis:PortfolioBasis,limits:Caps,priority:Map<string,number>,verifyResources=true) {
  return { key:planKey(choices),
    assignments:choices.map(({field,run,index,strategy,title})=>({field,run,index,strategy,title})).sort((a,b)=>a.field.localeCompare(b.field)),
    ...scoreWork(choices,basis.bookings,limits,basis.scheduleIncomplete,priority,verifyResources) };
}
type Candidate = ReturnType<typeof evaluate>;

function rank(a:Candidate,b:Candidate,goal:PortfolioInput["objective"]) {
  const low=(value:number|null)=>value??Number.MAX_SAFE_INTEGER;
  const margin= (b.estimatedMarginMinor??-1e14)-(a.estimatedMarginMinor??-1e14);
  const change=a.weightedChanges-b.weightedChanges;
  const water=low(a.totalWaterLitres)-low(b.totalWaterLitres);
  const expense=low(a.totalCostMinor)-low(b.totalCostMinor);
  return (goal==="margin"?margin:goal==="water"?water:change)||change||expense||water||a.key.localeCompare(b.key);
}
const maxNodes=18_000;
const reliefCaps={
  dailyLitres:(row:Candidate)=>row.dailyRequiredLitres,
  seasonLitres:(row:Candidate)=>row.totalWaterLitres,
  workMinutes:(row:Candidate)=>Math.max(0,...row.days.map(day=>day.minutes)),
  budgetMinor:(row:Candidate)=>row.totalCostMinor,
  openingMinor:(row:Candidate)=>row.cash.requiredOpeningMinor,
};
type ReliefAxis=keyof typeof reliefCaps;

function search(groups:Prepared[][],basis:PortfolioBasis,limits:Caps,priority:Map<string,number>,relief?:ReliefAxis) {
  const candidates:Candidate[]=[];
  const blocked=new Map<string,number>();
  const base=dayUsage(basis.bookings);
  const daily=new Map(base.map(day=>[day.day,day]));
  const selected:Prepared[]=[];
  const incompatibilities=new Map<Prepared,Set<Prepared>>();
  let nodes=0, evaluated=0, feasible=0, truncated=false;
  const estimatedWork=groups.reduce((sum,group)=>sum+Math.max(...group.map(option=>option.work.length)),0);
  const budget=Math.min(relief?2500:maxNodes,Math.max(800,Math.floor(700_000/Math.max(1,estimatedWork))));
  const compare=(first:Candidate,next:Candidate)=>(
    relief?(reliefCaps[relief](first)??Number.MAX_SAFE_INTEGER)-(reliefCaps[relief](next)??Number.MAX_SAFE_INTEGER):0
  )||rank(first,next,limits.objective);
  const mark=(code:string)=>blocked.set(code,(blocked.get(code)??0)+1);
  const prepared=groups.map(group=>group.map(option=>({option,usage:dayUsage(option.added)})).sort((a,b)=>{
    const volume=(rows:DayUsage[])=>rows.reduce((sum,row)=>sum+(row.waterLitres??1e12),0);
    return limits.objective==="water"?volume(a.usage)-volume(b.usage)||a.option.index-b.option.index:
      Number(a.option.strategy!=="current")-Number(b.option.strategy!=="current")||volume(a.usage)-volume(b.usage)||a.option.index-b.option.index;
  })).sort((a,b)=>a.filter(item=>!item.option.issues.length).length-b.filter(item=>!item.option.issues.length).length);
  for(const [index,group] of groups.entries())for(const option of group){
    if(option.issues.length)continue;
    const different=groups.slice(index+1).flat().filter(other=>!other.issues.length&&
      option.added.some(row=>other.added.some(next=>collision(row,next))));
    for(const other of different){
      if(!incompatibilities.has(option))incompatibilities.set(option,new Set());
      if(!incompatibilities.has(other))incompatibilities.set(other,new Set());
      incompatibilities.get(option)!.add(other);
      incompatibilities.get(other)!.add(option);
    }
  }
  function visit(depth:number,water:number,cost:number) {
    if(++nodes>budget){truncated=true;return;}
    if(depth===prepared.length) {
      evaluated++;
      const candidate=evaluate(selected,basis,limits,priority,false);
      if(!candidate.feasible){for(const issue of candidate.issues)mark(issue.code);return;}
      feasible++;
      if(candidates.length===5&&compare(candidate,candidates.at(-1)!)>=0)return;
      candidates.push(candidate);
      candidates.sort(compare);
      if(candidates.length>5)candidates.pop();
      return;
    }
    for(const {option,usage} of prepared[depth]!) {
      if(truncated)return;
      if(option.issues.length){for(const issue of option.issues)mark(issue.code);continue;}
      const incompatible=incompatibilities.get(option);
      if(incompatible&&selected.some(other=>incompatible.has(other))){mark("shared_resource_conflict");continue;}
      let problem:string|null=null;
      const changes=usage.map(row=>{
        const old=daily.get(row.day);
        const value=row.waterLitres===null||old?.waterLitres===null?null:(old?.waterLitres??0)+row.waterLitres;
        const minutes=(old?.minutes??0)+row.minutes;
        if(value===null)problem="water_unknown";
        else if(value>limits.dailyLitres)problem="daily_water";
        else if(limits.workMinutes!==null&&minutes>limits.workMinutes)problem="daily_labor";
        return {old,next:{day:row.day,minutes,waterLitres:value}};
      });
      const nextWater=water+usage.reduce((sum,row)=>sum+(row.waterLitres??0),0);
      const nextCost=cost+(option.costMinor??0);
      if(problem){mark(problem);continue;}
      if(limits.seasonLitres!==null&&nextWater>limits.seasonLitres){mark("period_water");continue;}
      if(limits.budgetMinor!==null&&nextCost>limits.budgetMinor){mark("budget");continue;}
      for(const {next} of changes)daily.set(next.day,next);
      selected.push(option);
      visit(depth+1,nextWater,nextCost);
      selected.pop();
      for(const {old,next} of changes)if(old)daily.set(old.day,old);else daily.delete(next.day);
    }
  }
  if(basis.scheduleIncomplete)mark("schedule_incomplete");
  else if(base.some(row=>row.waterLitres===null))mark("water_unknown");
  else visit(0,base.reduce((sum,row)=>sum+(row.waterLitres??0),0),0);
  return {candidates,nodes:Math.min(nodes,budget),budget,evaluated,feasible,truncated,blockers:[...blocked].map(([code,count])=>({code,count}))
    .sort((a,b)=>b.count-a.count||a.code.localeCompare(b.code))};
}

function changesFrom(reference:Candidate,selected:Candidate|null) {
  if(!selected)return null;
  const compare=(a:number|null,b:number|null)=>a===null||b===null?null:b-a;
  const signature=(work:PlanWork)=>fingerprint([work.field,work.title,work.day,work.start,work.minutes,work.team,work.equipment,work.waterLitres,work.costMinor]);
  const before=new Set(reference.newWork.map(signature));
  const after=new Set(selected.newWork.map(signature));
  return {
    fields:selected.assignments.flatMap(row=>{
      const from=reference.assignments.find(other=>other.field===row.field);
      return from&&from.index!==row.index?[{field:row.field,from:from.title,to:row.title,strategy:row.strategy}]:[];
    }),
    removed:reference.newWork.filter(row=>!after.has(signature(row))),
    added:selected.newWork.filter(row=>!before.has(signature(row))),
    waterLitres:compare(reference.totalWaterLitres,selected.totalWaterLitres),
    costMinor:compare(reference.totalCostMinor,selected.totalCostMinor),
    marginMinor:compare(reference.estimatedMarginMinor,selected.estimatedMarginMinor),
    requiredOpeningMinor:compare(reference.cash.requiredOpeningMinor,selected.cash.requiredOpeningMinor),
  };
}

export function evaluatePortfolio(input:PortfolioInput,basis:PortfolioBasis) {
  const baselineCaps=capsFor(input,0),crisisCaps=capsFor(input,input.reduction);
  const priority=new Map(basis.fields.map(row=>[row.id,row.priority]));
  const groups=basis.fields.map(field=>field.options.map(option=>prepare(basis,option)));
  const reference=groups.map(options=>options.find(option=>option.strategy==="current")!);
  const baseline=evaluate(reference,basis,baselineCaps,priority);
  const stressed=evaluate(reference,basis,crisisCaps,priority);
  const exploration=search(groups,basis,crisisCaps,priority);
  const recommended=exploration.candidates[0]??null;
  const comparison=recommended?recommended.assignments.map(row=>groups.flat().find(option=>option.field===row.field&&option.index===row.index)!):reference;
  const thresholds=groups.flatMap(group=>group.map(option=>{
    const combined=comparison.map(item=>item.field===option.field?option:item);
    const candidate=evaluate(combined,basis,crisisCaps,priority);
    return {field:option.field,index:option.index,title:option.title,strategy:option.strategy,feasible:candidate.feasible,
      dailyRequiredLitres:candidate.dailyRequiredLitres,periodRequiredLitres:candidate.totalWaterLitres,
      openingRequiredMinor:candidate.cash.requiredOpeningMinor,
      nextWork:option.added.map(row=>row.day+"T"+String(Math.floor(row.start/60)).padStart(2,"0")+":"+String(row.start%60).padStart(2,"0")).sort()[0]??null,
      blockers:[...new Set(candidate.issues.map(item=>item.code))]};
  }));
  return {method:portfolioMethod,baselineCaps,crisisCaps,baseline,stressed,exploration,
    recommended:recommended?.key??null,thresholdBasis:recommended?.key??baseline.key,thresholds,
    delta:changesFrom(baseline,recommended)};
}

export function validatePortfolioCandidate(input:PortfolioInput,basis:PortfolioBasis,assignments:Candidate["assignments"]) {
  const selected=basis.fields.map(field=>{
    const choice=assignments.find(item=>item.field===field.id&&item.run===field.run);
    const option=field.options.find(item=>item.index===choice?.index);
    return option?prepare(basis,option):null;
  });
  if(selected.some(item=>item===null))return null;
  return evaluate(selected as Prepared[],basis,capsFor(input,input.reduction),new Map(basis.fields.map(row=>[row.id,row.priority])));
}
export type PortfolioResult = ReturnType<typeof evaluatePortfolio>;

export function portfolioRelief(input:PortfolioInput,basis:PortfolioBasis,known:PortfolioResult) {
  const caps=capsFor(input,input.reduction);
  const priority=new Map(basis.fields.map(row=>[row.id,row.priority]));
  const groups=basis.fields.map(field=>field.options.map(option=>prepare(basis,option)));
  return (Object.keys(reliefCaps) as ReliefAxis[]).flatMap(axis=>{
    const limit=caps[axis];
    if(limit===null)return [];
    if(known.recommended)return [{axis,current:limit,required:limit,extra:0,exact:true,scanned:0,blockers:[] as string[]}];
    const relaxed={...caps,[axis]:axis==="dailyLitres"?Number.MAX_SAFE_INTEGER:null};
    const result=search(groups,basis,relaxed,priority,axis);
    const best=result.candidates[0];
    const required=best?reliefCaps[axis](best):null;
    return [{axis,current:limit,required,extra:required===null?null:Math.max(0,required-limit),
      exact:!result.truncated,scanned:result.nodes,blockers:result.blockers.slice(0,5).map(row=>row.code)}];
  });
}
