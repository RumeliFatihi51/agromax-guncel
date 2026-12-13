import assert from "node:assert/strict";
import test from "node:test";
import { expenseColumns,parseExpenseCsv,importExpensesInput } from "./cost-import";
import { actualBill, applicationBill, chargeFor, combineBills } from "./pricing";
import { expenseVariance } from "./variance";
import { rollupCashflow } from "./cashflow";
import { freeCapacity } from "./resource-availability";
import { actualTable,calendarFile,caseTable } from "./export";
import { actualInput, compareInput, tariffInput } from "./contracts";
import type { RecordedCost, Rates, TariffRequest } from "./contracts";
import type { Ledger } from "./reconciliation";
import type { StoredRun } from "./runs";
import type { Appointment } from "./scheduling";

const id="a".repeat(32),digest="a".repeat(64);
const now="2026-11-26T13:00:00.000Z";
const earlier="2026-11-24",t0="2026-11-26",t1="2026-11-27",t2="2026-11-28",t3="2026-11-29";
const scope={boundary:id,season:id};
const rates={
  waterMinorPerM3:1122,energyMinorPerKWh:890,laborMinorPerHour:3400,setupMinorPerApplication:600,
  pumpWatts:5250,flowLitersPerHour:3500,laborPeople:1,setupMinutes:3,
} satisfies Rates;
const csv=expenseColumns.join(";");
const row=(category:RecordedCost["category"],minor:number,proof:RecordedCost["proof"]="invoice",reference="İzole belge "+category)=>
  ({category,minor,proof,reference});
const ownBase:TariffRequest={
  ...scope,label:"Tarife denetimi",source:"Belge sürümü 1",reason:"Sınırlı kaynak kullanımı",permission:true,
  startsOn:t0,endsOn:t2,rates,
};

test("cost parser preserves Turkish decimal amounts, quoted references and row provenance",()=>{
  const source=[
    csv,
    t0+';water;12,30;meter;"Sayaç; sayfa ""A"""',
    t1+";labor;5.50;field_log;Saha defteri",
    t2+";setup;0;invoice;Kurulum ücreti yok",
  ].join("\r\n");
  const parsed=parseExpenseCsv("\ufeff"+source);
  assert.deepEqual(parsed.issues,[]);
  assert.deepEqual(parsed.values.map(item=>[item.line,item.scheduled,item.cost.minor]),[
    [2,t0,1230],[3,t1,550],[4,t2,0],
  ]);
  assert.equal(parsed.values[0]?.cost.reference,'Sayaç; sayfa "A"');
});

test("quoted comma files keep category, charge and reference as separate fields",()=>{
  const parsed=parseExpenseCsv([
    expenseColumns.join(","),
    t1+',energy,"55,44",invoice,"Fatura, örnek"',
    t0+',other,22.13,declared,"Kapı ""17"""',
  ].join("\n"));
  assert.deepEqual(parsed.issues,[]);
  assert.equal(parsed.values[0]?.cost.minor,5544);
  assert.equal(parsed.values[0]?.cost.reference,"Fatura, örnek");
  assert.equal(parsed.values[1]?.cost.reference,'Kapı "17"');
});

test("the cost file reports malformed and duplicated references without accepting invalid values",()=>{
  const parsed=parseExpenseCsv([
    csv,
    t0+";water;1;meter;Sayaç A",
    t0+";water;2;meter;SAYAÇ A",
    t0+";labor;1.536;invoice;Üç hane",
    t0+";other;1e6;invoice;Bilimsel gösterim",
    t0+";other;-10;invoice;Negatif tutar",
    "2026-11-31;labor;1;invoice;Hatalı tarih",
    t1+';energy;4;invoice;"Açık tırnak',
    t1+';energy;4;invoice;"Kapandı"izinsiz',
    t1+";exotic;4;invoice;Tanımsız kategori",
    t1+";setup;4;unknown;Belge türü",
    t1+";setup;4;invoice;",
  ].join("\n"));
  assert.deepEqual(parsed.issues.map(item=>item.row),[3,4,5,6,7,8,9,10,11,12]);
  assert.equal(parsed.values.length,1);
  assert.equal(parseExpenseCsv("date;cost\n"+t0+";25").issues[0]?.row,1);
  assert.equal(parseExpenseCsv(csv).issues[0]?.row,1);
  assert.equal(parseExpenseCsv(csv+"\n"+"a".repeat(65_000)).issues[0]?.row,1);
  const lots=Array.from({length:121},(_,i)=>t0+";water;1;invoice;A "+i).join("\n");
  assert.equal(parseExpenseCsv(csv+"\n"+lots).issues[0]?.row,1);
});

test("cost import schema keeps preview identity, explicit scope and permission bound",()=>{
  const meta={...scope,csv:csv+"\n"+t0+";water;1;invoice;Belge no",
    permission:true,mode:"append",accounting:"by_coverage",reason:"Masraf kalemleri",request:id};
  assert.equal(importExpensesInput.safeParse(meta).success,true);
  assert.equal(importExpensesInput.safeParse({...meta,permission:false}).success,false);
  assert.equal(importExpensesInput.safeParse({...meta,confirm:"0123"}).success,false);
  assert.equal(importExpensesInput.safeParse({...meta,confirm:digest}).success,true);
  assert.equal(importExpensesInput.safeParse({...meta,unknown:"value"}).success,false);
});

test("daily variance uses measured consumption and exact authorized prices",()=>{
  const plan=applicationBill(3500,rates);
  const costs=[
    row("water",5000),row("energy",2500,"meter"),row("labor",9000,"field_log"),
    row("setup",650),row("other",150,"declared"),
  ];
  const active=expenseVariance(plan,rates,{liters:4200,energyWh:3700,laborMinutes:60,performed:true},costs,true);
  assert.equal(active.complete,true);
  assert.equal(active.matched,5);
  assert.equal(active.allocatedDeltaMinor,17300-plan.totalMinor);
  for(const line of active.details.filter(line=>line.quantityImpactMinor!==null)){
    assert.equal(line.quantityImpactMinor!+line.recordedPriceImpactMinor!,line.deltaMinor);
  }
  const water=active.details[0]!;
  assert.equal(water.tariffExpectedMinor,4712);
  assert.equal(water.recordedPriceImpactMinor,288);
  assert.equal(water.quantityImpactMinor,4712-plan.waterMinor);
  assert.deepEqual(active.statedOnly,["other"]);
  const partial=expenseVariance(plan,rates,{liters:null,energyWh:0,laborMinutes:null,performed:true},[
    row("water",5000),row("energy",0),
  ],false);
  assert.equal(partial.complete,false);
  assert.deepEqual(partial.missingUsage,["water"]);
  assert.equal(partial.details[0]?.quantityImpactMinor,null);
  assert.equal(partial.details[1]?.tariffExpectedMinor,0);
  assert.equal(partial.details[1]?.actualMinor,0);
  assert.equal(partial.details[3]?.actualMinor,null);
});

test("rational pricing holds ties, large quantities and decimal-to-integer safety",()=>{
  const samples=[
    [1,1250,1000,1],[2,1250,1000,3],[3,1250,1000,4],
    [1,1500,1000,2],[30000001,9999999,1000,299999980000],
    [72,3700,60,4440],[66667,2200,1000,146667],
  ];
  for(const [amount,rate,divisor,cost] of samples)
    assert.equal(chargeFor(amount!,rate!,divisor!),cost);
  assert.throws(()=>chargeFor(Number.MAX_SAFE_INTEGER,100,1),/hesap aralığını/);
  assert.throws(()=>chargeFor(1.25,1000,1),/tam sayı/);
  const exact=applicationBill(3500,rates);
  const extra=applicationBill(3501,rates);
  assert.equal(exact.workMinutes,63);
  assert.equal(extra.workMinutes,64);
});

function appointment(date:string,depthMm=20,startMinute=480,endMinute=540):Appointment {
  return {date,depthMm,resource:"pompa-1",startMinute,endMinute,window:{date,startMinute,endMinute},bill:applicationBill(3500,rates)};
}

const performed=(date:string,costs:RecordedCost[],complete=false)=>({
  kind:"performed" as const,date,grossMm:20,liters:3500,runMinutes:60,energyWh:4500,laborMinutes:60,costs,note:"Tam kök ölçümü",
  receipt:{id,digest,source:"Saha kaynağı",method:"Sayaç",date,recordedAt:now,createdForEntry:true},
  financial:actualBill(costs,complete?"complete":"partial"),
});
type LedgerRow=Parameters<typeof rollupCashflow>[1][number];
function line(slot:string,scheduled:string,status:LedgerRow["status"],actual?:LedgerRow["actual"]):LedgerRow {
  return {slot,plan:id,scheduled,status,slotDigest:digest,appointment:appointment(scheduled),
    actualId:actual?id:null,actualDate:actual?.date??null,actualDigest:actual?digest:null,actual:actual??null};
}

test("separate visits cannot add a recorded amount beyond exact integer limits",()=>{
  const template=applicationBill(3500,rates);
  const large={...template,waterMinor:Number.MAX_SAFE_INTEGER-80,totalMinor:Number.MAX_SAFE_INTEGER-80};
  assert.throws(()=>combineBills([large,template]),/Birleşik masraflar/);
  assert.equal(combineBills([template]).totalMinor,template.totalMinor);
  assert.throws(()=>chargeFor(1,1,0),/böleni sıfır/);
});

test("cash ledger uses scheduled and actual days separately and keeps unavailable values empty",()=>{
  const confirmAmount=appointment(t0).bill.totalMinor;
  const complete=[row("water",4000),row("energy",815),row("labor",900),row("setup",370)];
  const rows=[
    line("outside",earlier,"performed",performed(t0,[row("energy",110)],false)),
    line("normal",t0,"performed",performed(t1,complete,true)),
    line("after",t1,"performed",performed(t3,[row("water",420)],false)),
    line("unpriced",t1,"performed",performed(t1,[],false)),
    line("pending",t2,"pending"),
    line("canceled",t2,"canceled"),
    line("skipped",t2,"skipped",{kind:"skipped",date:t2,note:"Günlük saha notu",reason:"Yağış görüldü."}),
  ];
  const value=rollupCashflow({from:t0,through:t2},rows);
  assert.equal(value.totals.plannedMinor,confirmAmount*6);
  assert.equal(value.totals.outstandingMinor,confirmAmount);
  assert.equal(value.totals.releasedMinor,confirmAmount*2);
  assert.equal(value.coverage.performedOutsidePeriod,1);
  assert.equal(value.coverage.scheduledOutsidePeriod,1);
  assert.equal(value.coverage.performedInPeriod,3);
  assert.equal(value.coverage.partialCosts,1);
  assert.equal(value.coverage.missingCosts,1);
  assert.equal(value.coverage.fullCosts,1);
  assert.equal(value.coverage.costPairCount,1);
  assert.equal(value.totals.recordedMinor,6195);
  assert.equal(value.totals.comparableActualMinor,6085);
  assert.equal(value.totals.varianceMinor,6085-confirmAmount);
  assert.equal(value.points[0]?.recordedMinor,110);
  assert.equal(value.points[1]?.recordedMinor,6085);
  assert.equal(value.points[2]?.recordedMinor,null);
  assert.equal(value.points[2]?.cumulativeRecordedMinor,6195);
  assert.equal(value.receipts.find(item=>item.slot==="outside")?.scheduledOn,earlier);
  assert.equal(value.points[2]?.cumulativePlannedMinor,confirmAmount*6);
});

test("a documented zero aggregates as known cost while skipped days remain unobserved",()=>{
  const range={from:t0,through:t1};
  const unknown=rollupCashflow(range,[line("pending",t0,"pending")]);
  assert.equal(unknown.totals.recordedMinor,null);
  assert.equal(unknown.points[1]?.cumulativeRecordedMinor,null);
  const recorded=rollupCashflow(range,[
    line("case",t1,"performed",performed(t1,[row("water",0,"meter")],false)),
    line("case2",t0,"skipped",{kind:"skipped",date:t0,note:"Kaynak yok",reason:"Yağış sonrası"}),
  ]);
  assert.equal(recorded.totals.recordedMinor,0);
  assert.equal(recorded.totals.comparableActualMinor,null);
  assert.equal(recorded.points[0]?.recordedMinor,null);
  assert.equal(recorded.points[1]?.recordedMinor,0);
  assert.equal(recorded.coverage.docLines,1);
});

test("preparation expenses on a skipped visit remain observed finance without a completed comparison",()=>{
  const cost=row("setup",2600,"invoice","Bütün ekip bekleme faturası");
  const skipped={kind:"skipped" as const,date:t1,note:"Ödenen hazırlık masrafı.",reason:"Arıza nedeniyle yapılmadı.",
    costs:[cost],financial:actualBill([cost],"partial")};
  const original=appointment(t0).bill.totalMinor;
  const report=rollupCashflow({from:t0,through:t2},[
    line("skipped",t0,"skipped",skipped),
    line("open",t1,"pending"),
  ]);
  assert.equal(report.totals.recordedMinor,2600);
  assert.equal(report.totals.releasedMinor,original);
  assert.equal(report.totals.outstandingMinor,original);
  assert.equal(report.coverage.performedInPeriod,0);
  assert.equal(report.coverage.costPairCount,0);
  assert.equal(report.coverage.skippedExpenses,1);
  assert.equal(report.totals.varianceMinor,null);
  assert.equal(report.byCategory.setup,2600);
  assert.equal(report.points[1]?.recordedMinor,2600);
  assert.equal(report.points[0]?.recordedMinor,null);

  const intake={...scope,request:id,expected:digest,note:"Gerçekleşmeyen hazırlık kaydı",
    outcome:{kind:"skipped",actualOn:t1,reason:"Saha ekibi gelemedi.",costs:[cost]}};
  assert.equal(actualInput.safeParse(intake).success,false);
  assert.equal(actualInput.safeParse({...intake,outcome:{...intake.outcome,permission:true}}).success,true);
  const repeated={...intake.outcome,permission:true,costs:[cost,{...cost,minor:900}]};
  assert.equal(actualInput.safeParse({...intake,outcome:repeated}).success,false);
});

test("calendar availability merges overlaps, removes elapsed time and keeps gaps",()=>{
  const base={id,plan:id,zone:"elsewhere",date:t0,resource:"pump"};
  const clock={date:t0,minute:480,timeZone:"Europe/Istanbul"};
  const requested={startMinute:420,endMinute:1200};
  const result=freeCapacity(clock,[earlier,t0,t1,t2],[
    {...base,startMinute:435,endMinute:485},{...base,startMinute:490,endMinute:510},
    {...base,startMinute:500,endMinute:515},{...base,startMinute:515,endMinute:530},
    {...base,startMinute:700,endMinute:750},{...base,startMinute:800,endMinute:950,resource:"other"},
    {...base,date:t1,zone:"selected",startMinute:650,endMinute:700,resource:"other"},
  ],"pump","selected",requested);
  assert.equal(result[0]?.elapsed,true);
  assert.deepEqual(result[0]?.openings,[]);
  assert.deepEqual(result[1]?.openings,[
    {startMinute:485,endMinute:490},{startMinute:530,endMinute:700},{startMinute:750,endMinute:1200},
  ]);
  assert.equal(result[1]?.retainedMinutes,625);
  assert.equal(result[2]?.duplicateZone,true);
  assert.equal(result[2]?.retainedMinutes,0);
  assert.equal(result[3]?.retainedMinutes,780);
});

test("daily CSV and ICS use sealed IDs, numeric units and safe text",()=>{
  const planId=id,slotId="b".repeat(32);
  const mock={plan:{id:planId,createdAt:now,payload:{label:"Sayım; plan, Örnek "+"ğ".repeat(130),scope:{boundary:id}}},
    rows:[
      {slot:{id:slotId,date:t1,state:"pending",payload:appointment(t1,15,1410,1440)},comparison:{plannedLiters:3500,actualLiters:null,
        plannedMinor:900,actualMinor:null},receiptState:"not_applicable",actual:null},
      {slot:{id:"c".repeat(32),date:t0,state:"canceled",payload:appointment(t0)},comparison:{plannedLiters:3500,actualLiters:null,
        plannedMinor:900,actualMinor:null},receiptState:"not_applicable",actual:null},
    ]} as unknown as Ledger;
  const closed=calendarFile(mock);
  assert.ok(closed.includes("DTSTART:20261127T203000Z"));
  assert.ok(closed.includes("DTEND:20261127T210000Z"));
  assert.ok(closed.includes("UID:"+slotId+"@agromax.local"));
  assert.equal(closed.includes("UID:"+"c".repeat(32)),false);
  assert.ok(closed.includes("SUMMARY:Sulama · Sayım\\; plan\\, Örnek"));
  assert.ok(closed.split("\r\n").every(line=>Buffer.byteLength(line)<=75));
  const actual=actualTable(mock);
  assert.ok(actual.includes("planned_litres"));
  assert.ok(actual.includes("3500,,900"));
  const trace={name:"reference",days:[{date:t1,grossMm:0,netMm:0,effectiveRainMm:0,potentialEtMm:5,
    actualEtMm:4,drainageMm:0,remainingDeficitMm:99,stressed:true}]};
  const alternative={id:slotId,label:"=SUM(1,2)",slots:[],traces:[trace]};
  const exported=caseTable({id,method:"test-method",result:{profile:"test",scope:{boundary:id,season:id},alternatives:[alternative],
    reference:{...alternative,label:"Referans"}}} as unknown as StoredRun);
  assert.ok(exported.includes('"'+"'"+'=SUM(1,2)"'));
  assert.ok(exported.includes('"true",0'));
});

test("tariffs and measured costs reject missing evidence and inconsistent denominators",()=>{
  assert.equal(tariffInput.safeParse(ownBase).success,true);
  assert.equal(tariffInput.safeParse({...ownBase,endsOn:earlier}).success,false);
  assert.equal(tariffInput.safeParse({...ownBase,rates:{...rates,flowLitersPerHour:0}}).success,false);
  assert.equal(tariffInput.safeParse({...ownBase,rates:{...rates,pumpWatts:0}}).success,false);
  assert.equal(tariffInput.safeParse({...ownBase,rates:{...rates,laborPeople:0}}).success,false);
  assert.equal(tariffInput.safeParse({...ownBase,permission:false}).success,false);
  const delivered={...scope,expected:digest,request:id,note:"Ölçüm dosyasını eşle",
    outcome:{kind:"performed",actualOn:t0,grossMm:50,runMinutes:null,energyWh:null,laborMinutes:null,
      source:"Sayaç",method:"Ölçüm",accounting:"complete",permission:true,costs:[
        row("water",0),row("energy",10),row("labor",40),row("setup",0),
      ]}};
  assert.equal(actualInput.safeParse(delivered).success,true);
  assert.equal(actualInput.safeParse({...delivered,outcome:{...delivered.outcome,costs:[row("water",0)]}}).success,false);
  const repeat=[...delivered.outcome.costs,row("water",2,"invoice","İZOLE BELGE WATER")];
  assert.equal(actualInput.safeParse({...delivered,outcome:{...delivered.outcome,costs:repeat}}).success,false);
});
