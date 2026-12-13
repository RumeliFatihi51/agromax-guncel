import type { SqlClient } from "../../db/store";
import { fingerprint } from "../../terra-brain/kernel";
import type { ReasonScope } from "../zone-reason/context";
import { activeReceipts,buildCoverage } from "../zone-twin/coverage";
import { receiptsAt } from "../zone-twin/receipts";
import type { Receipt } from "../zone-twin/contracts";
import { readAssessment } from "../zone-twin/assessments";
import { actualHistory } from "./actuals";
import type { ActualRecord } from "./actuals";
import { outcomeVersion } from "./contracts";
import { economyError } from "./errors";
import { planById,planEvents,planSlots } from "./plan-store";
import type { StoredPlan,StoredSlot } from "./plan-store";
import { operatingProfile } from "./profiles";
import { expenseVariance } from "./variance";
import { tariffById } from "./tariffs";
import type { Rates } from "./contracts";

type LedgerRow=ReturnType<typeof ledgerRows>[number];
const known=(value:number|null|undefined)=>value??null;

function receiptState(active:Receipt[],record:ActualRecord|undefined,coverage:ReturnType<typeof buildCoverage>) {
  if(!record||record.payload.kind!=="performed")return "not_applicable";
  const saved=record.payload;
  const current=active.find(item=>item.id===saved.receipt.id);
  const volume=coverage.day(saved.date).irrigation;
  if(volume.state==="conflict")return "conflicting";
  if(!current)return "revised";
  if(current.evidence?.digest!==saved.receipt.digest||volume.state!=="present"||
    Math.abs(volume.value.grossMm-saved.grossMm)>1e-8)return "inconsistent";
  return "active";
}

function ledgerRows(slots:StoredSlot[],records:ActualRecord[],active:Receipt[],plan:StoredPlan,rates:Rates) {
  const latest=new Map<string,ActualRecord>();
  for(const item of records)if(!latest.has(item.slot))latest.set(item.slot,item);
  const coverage=buildCoverage(active,plan.payload.dates[0]!);
  return slots.map(slot=>{
    const actual=latest.get(slot.id);
    const claim=actual?.payload;
    const field=claim?.kind==="performed"?claim:null;
    const state=receiptState(active,actual,coverage);
    const measured=state==="active";
    const expected=slot.payload.bill;
    const cost=field?.financial??null;
    const variance=field?expenseVariance(expected,rates,{liters:measured?field.liters:null,energyWh:field.energyWh,
      laborMinutes:field.laborMinutes,performed:true},field.costs,field.financial.accounting==="complete"):null;
    return {slot,actual:actual??null,receiptState:state,variance,
      comparison:{plannedLiters:expected.volumeLiters,actualLiters:measured?field!.liters:null,
        litersDelta:measured?field!.liters-expected.volumeLiters:null,plannedMinor:expected.totalMinor,
        actualMinor:cost?.comparableMinor??null,costDeltaMinor:cost?.comparableMinor!=null?cost.comparableMinor-expected.totalMinor:null,
        plannedEnergyWh:expected.energyWh,actualEnergyWh:known(field?.energyWh),
        plannedLaborMinutes:expected.laborMinutes,actualLaborMinutes:known(field?.laborMinutes),
        moved:actual?actual.date!==slot.date:false}};
  });
}

function totals(rows:LedgerRow[]) {
  const matched=rows.filter(row=>row.actual?.outcome==="performed");
  const comparableWater=matched.filter(row=>row.comparison.actualLiters!==null);
  const comparableMoney=matched.filter(row=>row.comparison.actualMinor!==null);
  const sum=(set:LedgerRow[],key:"actualLiters"|"actualMinor"|"plannedLiters"|"plannedMinor")=>set.reduce((a,b)=>a+(b.comparison[key]??0),0);
  const financialRows=rows.flatMap(row=>row.actual?.payload.financial?.known?
    [{outcome:row.actual.outcome,minor:row.actual.payload.financial.statedMinor}]:[]);
  const actualRecorded=financialRows.reduce((total,row)=>total+row.minor,0);
  return {
    counts:{all:rows.length,performed:matched.length,skipped:rows.filter(item=>item.actual?.outcome==="skipped").length,
      pending:rows.filter(item=>item.slot.state==="pending").length,canceled:rows.filter(item=>item.slot.state==="canceled").length,
      waterMatched:comparableWater.length,costMatched:comparableMoney.length},
    water:{actualLiters:comparableWater.length?sum(comparableWater,"actualLiters"):null,matchedPlannedLiters:sum(comparableWater,"plannedLiters"),
      actualVsPlanLiters:comparableWater.length?sum(comparableWater,"actualLiters")-sum(comparableWater,"plannedLiters"):null},
    finance:{actualKnownMinor:financialRows.length?actualRecorded:null,
      skippedCostMinor:financialRows.some(row=>row.outcome==="skipped")?
        financialRows.filter(row=>row.outcome==="skipped").reduce((sum,row)=>sum+row.minor,0):null,
      actualComparableMinor:comparableMoney.length?sum(comparableMoney,"actualMinor"):null,matchedPlannedMinor:sum(comparableMoney,"plannedMinor"),
      actualVsPlanMinor:comparableMoney.length?sum(comparableMoney,"actualMinor")-sum(comparableMoney,"plannedMinor"):null},
  };
}

export async function readLedger(tx:SqlClient,key:ReasonScope,id:string,asOf:string) {
  const plan=await planById(tx,key,id);
  const [slots,history,events,receipts,tariff]=await Promise.all([
    planSlots(tx,key,id),actualHistory(tx,key,id),planEvents(tx,key,id),receiptsAt(tx,key,asOf),tariffById(tx,key,plan.payload.tariff),
  ]);
  if(slots.length!==plan.payload.calendar.length||slots.some((row,i)=>row.digest!==fingerprint(row.payload)||
    row.digest!==fingerprint(plan.payload.calendar[i])))throw economyError("PLAN_CALENDAR_INTEGRITY","Takvim satırları onaylanan planla uyuşmadı.",409);
  if(tariff.digest!==plan.payload.tariffDigest)throw economyError("PLAN_TARIFF_INTEGRITY","Takvimin tarife özeti uyuşmadı.",409);
  const rows=ledgerRows(slots,history,activeReceipts(receipts,asOf),plan,tariff.rates);
  const aggregate=totals(rows);
  return {plan,rows,history,events,aggregate,asOf};
}
export type Ledger=Awaited<ReturnType<typeof readLedger>>;

export async function profileOutcome(tx:SqlClient,key:ReasonScope,ledger:Ledger) {
  const {plan,rows}=ledger;
  const assessment=await readAssessment(tx,key);
  const outcomes=rows.map(row=>{
    const observed=row.actual?.payload;
    if(!observed||observed.kind!=="performed")return {slot:row.slot.id,plannedOn:row.slot.date,
      outcome:row.slot.state,observation:null};
    const overlap=assessment?.result.comparisons.filter(item=>item.date===observed.date).map(item=>({
      sourceId:item.id,digest:item.source.digest,measuredDepletionMm:item.mm,modelDepletionMm:item.modelMm,depthCm:assessment.result.bounds?.rootDepthCm,
    }))??[];
    return {slot:row.slot.id,plannedOn:row.slot.date,outcome:row.slot.state,observation:{
      actualId:row.actual!.id,actualDigest:row.actual!.digest,performedOn:observed.date,irrigationReceipt:observed.receipt.id,
      receiptQuality:row.receiptState,performedDepthMm:row.comparison.actualLiters===null?null:observed.grossMm,
      appliedVolumeLiters:row.comparison.actualLiters,accountedCostMinor:row.comparison.actualMinor,
      endOfDayRootComparisons:overlap,
    }};
  });
  const profile=operatingProfile(plan.payload.profile);
  const label="Takvim gözlemleri aynı ürün, sezon ve sınır sürümüne bağlıdır. Uygulama etkisinin bağımsız kanıtı ayrıca değerlendirilir.";
  const payload={version:outcomeVersion,profile,scope:plan.payload.scope,seasonSowing:key.season.sowing,
    plan:{id:plan.id,digest:plan.digest,state:plan.state,run:plan.run,tariff:plan.payload.tariff},
    assessment:assessment?{id:assessment.id,digest:assessment.resultDigest,method:assessment.method}:null,
    observedThrough:ledger.asOf,stageFour:{label,eligibleForIndependentEvaluation:outcomes.some(item=>
      item.observation?.receiptQuality==="active"&&item.observation.endOfDayRootComparisons.length>0)},
    outcomes,rollup:ledger.aggregate};
  return {...payload,digest:fingerprint(payload)};
}
