import { createHash } from "node:crypto";
import { z } from "zod";
import type { SqlClient } from "../../db/store";
import { fingerprint } from "../../terra-brain/kernel";
import { zoneDate,zoneDigest,zoneId } from "../zone-twin/contracts";
import { reasonKeys } from "../zone-reason/context";
import type { ReasonScope } from "../zone-reason/context";
import { actualInput,costKinds,costLine,scopeInput } from "./contracts";
import type { RecordedCost } from "./contracts";
import { addPlanEvent } from "./plan-store";
import type { StoredPlan } from "./plan-store";
import { recordActual } from "./actuals";
import type { ActualRecord } from "./actuals";
import { actualBill } from "./pricing";
import { readLedger } from "./reconciliation";
import { economyError,scopeWhere } from "./errors";

export const costImportMethod="zone-actual-cost-csv-v1";
export const expenseColumns=["scheduled_date","category","amount_try","proof","reference"];
const maxRows=120;
const maxBytes=64_000;
const completeCategories=costKinds.slice(0,4);
export const importExpensesInput=scopeInput.extend({
  csv:z.string().min(1).max(maxBytes),permission:z.literal(true),
  mode:z.enum(["append","replace_list"]),accounting:z.enum(["by_coverage","partial"]),
  reason:z.string().trim().min(5).max(250),request:zoneId,confirm:zoneDigest.optional(),
}).strict();
type Intake=z.infer<typeof importExpensesInput>;
type Issue={row:number;message:string};
type SourceLine={line:number;scheduled:string;cost:RecordedCost};
type KnownActual=Extract<ActualRecord["payload"],{kind:"performed"}>;

function parseCells(line:string,separator:string) {
  const cells:string[]=[];
  let value="";
  let quoted=false,quoteClosed=false;
  for(let index=0;index<line.length;index++) {
    const char=line[index];
    if(quoted) {
      if(char==='"'&&line[index+1]==='"'){value+='"';index++;}
      else if(char==='"'){quoted=false;quoteClosed=true;}
      else value+=char;
    } else if(char===separator) {
      cells.push(value.trim());
      value="";
      quoteClosed=false;
    } else if(char==='"'&&!value.trim()&&!quoteClosed) {
      quoted=true;
      value="";
    } else if(quoteClosed) {
      if(char?.trim())return null;
    } else if(char==='"')return null;
    else value+=char;
  }
  if(quoted)return null;
  cells.push(value.trim());
  return cells;
}

function moneyFromFile(input:string) {
  const safe=input.replace(",",".");
  if(!/^\d{1,9}(?:\.\d{1,2})?$/.test(safe))return NaN;
  const [whole,fraction=""]=safe.split(".");
  return Number(whole)*100+Number(fraction.padEnd(2,"0"));
}

export function parseExpenseCsv(csv:string) {
  const issues:Issue[]=[];
  const values:SourceLine[]=[];
  if(Buffer.byteLength(csv)>maxBytes)
    return {issues:[{row:1,message:"Masraf dosyası 64 KB sınırını aşıyor."}],values};
  const rows=csv.replace(/^\uFEFF/,"").trimEnd().split(/\r?\n/);
  const separator=rows[0]?.includes(";")?";":",";
  const header=parseCells(rows[0]??"",separator);
  if(!header||header.join(",")!==expenseColumns.join(","))
    return {issues:[{row:1,message:"Dosyanın sütunları şablonla eşleşmiyor."}],values};
  if(rows.length<2||rows.length>maxRows+1)
    return {issues:[{row:1,message:"Dosyada 1 ile "+maxRows+" arasında masraf satırı bulunmalı."}],values};
  const seen=new Set<string>();
  for(const [index,line] of rows.slice(1).entries()) {
    const number=index+2;
    const cells=parseCells(line,separator);
    if(cells?.length!==expenseColumns.length) {
      issues.push({row:number,message:"Hatalı tırnak, boş satır veya sütun sayısı."});
      continue;
    }
    const [day,category,money,proof,reference]=cells as [string,string,string,string,string];
    const scheduled=zoneDate.safeParse(day);
    const cost=costLine.safeParse({category,minor:moneyFromFile(money),proof,reference});
    if(!scheduled.success||!cost.success) {
      issues.push({row:number,message:"Geçerli plan günü, maliyet türü, ₺ tutarı, belge türü ve referans gerekli."});
      continue;
    }
    const key=[scheduled.data,category,reference.toLocaleLowerCase("tr-TR")].join("/");
    if(seen.has(key))issues.push({row:number,message:"Bu gün, kalem ve belge dosyada tekrar ediyor."});
    else {
      seen.add(key);
      values.push({line:number,scheduled:scheduled.data,cost:cost.data});
    }
  }
  return {issues,values};
}

function requestedAccounting(costs:RecordedCost[],intake:Intake) {
  const categories=new Set(costs.map(row=>row.category));
  return intake.accounting==="by_coverage"&&completeCategories.every(key=>categories.has(key))?"complete":"partial";
}
const signature=(row:RecordedCost)=>row.category+"/"+row.reference.toLocaleLowerCase("tr-TR");
function updateRows(rows:SourceLine[],old:KnownActual,intake:Intake,issues:Issue[]) {
  const previous=intake.mode==="append"?[...old.costs]:[];
  const byKey=new Map(previous.map(row=>[signature(row),row]));
  for(const row of rows) {
    const id=signature(row.cost),present=byKey.get(id);
    if(present) {
      if(fingerprint(row.cost)!==fingerprint(present))
        issues.push({row:row.line,message:"Bu belge ve kalem kayıtlı farklı bir gider içeriyor. Tam liste yenilemeyi seç."});
    } else byKey.set(id,row.cost);
  }
  const costs=[...byKey.values()];
  if(costs.length>40)issues.push({row:rows[0]!.line,message:"Bir saha uygulamasında en fazla 40 gider kalemi saklanabilir."});
  return costs;
}

async function inspectImport(tx:SqlClient,key:ReasonScope,plan:StoredPlan,intake:Intake,now:string) {
  const ledger=await readLedger(tx,key,plan.id,now);
  const parsed=parseExpenseCsv(intake.csv);
  const issues=[...parsed.issues];
  const writes=new Map<string,SourceLine[]>();
  for(const row of parsed.values) {
    const slot=ledger.rows.find(item=>item.slot.date===row.scheduled);
    if(!slot?.actual||slot.actual.payload.kind!=="performed"){
      issues.push({row:row.line,message:"Bu plan gününde uygulanmış bir sulama kaydı bulunamadı."});
      continue;
    }
    if(slot.receiptState!=="active") {
      issues.push({row:row.line,message:"Bu günün bağlı sulama kaydı güncel kapsamla uyuşmuyor."});
      continue;
    }
    if(slot.actual.revision>=30) {
      issues.push({row:row.line,message:"Bu uygulamada saha fişi düzeltme sınırı doldu."});
      continue;
    }
    writes.set(slot.slot.id,[...(writes.get(slot.slot.id)??[]),row]);
  }
  const targets=[...writes.entries()].map(([slot,lines])=>{
    const row=ledger.rows.find(item=>item.slot.id===slot)!;
    const prior=row.actual!;
    const field=prior.payload as KnownActual;
    const costs=updateRows(lines,field,intake,issues);
    const accounting=requestedAccounting(costs,intake);
    return {slot,scheduled:row.slot.date,actualId:prior.id,expected:prior.digest,field,costs,accounting,
      estimate:actualBill(costs,accounting),unchanged:fingerprint(costs)===fingerprint(field.costs)&&accounting===field.financial.accounting};
  });
  const fileDigest=createHash("sha256").update(intake.csv).digest("hex");
  const digest=fingerprint([costImportMethod,key.boundary.id,plan.digest,fileDigest,intake.mode,intake.accounting,intake.reason,issues,
    targets.map(({slot,actualId,expected,costs,accounting})=>({slot,actualId,expected,costs,accounting}))]);
  const preview={method:costImportMethod,columns:expenseColumns,digest,fileDigest,mode:intake.mode,
    parsedRows:parsed.values.length,issues:issues.sort((a,b)=>a.row-b.row),canConfirm:issues.length===0&&targets.length>0,
    targets:targets.map(target=>({slot:target.slot,scheduled:target.scheduled,
      current:target.field.financial,proposed:target.estimate,unchanged:target.unchanged}))};
  return {preview,targets};
}

export async function importExpenses(tx:SqlClient,key:ReasonScope,plan:StoredPlan,input:Intake,now:string) {
  const {confirm,...request}=input;
  const requestDigest=fingerprint(request);
  if(confirm) {
    const [previous]=(await tx.query(`select payload, request_digest as "requestDigest"
      from field_learning.zone_economy_events where ${scopeWhere} and plan_id=$6 and request_id=$7 and event='expense_batch'`,
    [...reasonKeys(key),plan.id,input.request])).rows;
    if(previous) {
      if(previous.requestDigest!==requestDigest)throw economyError("REQUEST_REUSED","Masraf dosyası isteğinin içeriği değişti.",409);
      return {applied:previous.payload};
    }
  }
  const {preview,targets}=await inspectImport(tx,key,plan,input,now);
  if(!confirm)return {preview};
  if(!preview.canConfirm)throw economyError("IMPORT_VALIDATION","Dosyada düzeltilecek masraf satırları var.",422,preview);
  if(confirm!==preview.digest)
    throw economyError("IMPORT_STALE","Kayıtlar değişti. Dosyayı tekrar önizle.",409,preview);
  const completed:Record<string,unknown>[]=[];
  for(const item of targets) {
    if(item.unchanged)continue;
    const {field}=item;
    const next=actualInput.parse({
      boundary:key.boundary.id,season:key.season.id,expected:item.expected,note:input.reason,
      request:fingerprint([input.request,item.slot]).slice(0,32),
      outcome:{kind:"performed",actualOn:field.date,grossMm:field.grossMm,runMinutes:field.runMinutes,
        energyWh:field.energyWh,laborMinutes:field.laborMinutes,source:field.receipt.source,method:field.receipt.method,
        receipt:field.receipt.id,accounting:item.accounting,costs:item.costs,permission:input.permission},
    });
    const result=await recordActual(tx,key,plan,item.slot,next,now);
    completed.push({slot:item.slot,actual:result.id,digest:result.digest});
  }
  const applied={method:costImportMethod,preview:preview.digest,fileDigest:preview.fileDigest,completed,
    unchanged:targets.length-completed.length,reason:input.reason};
  if(completed.length)await addPlanEvent(tx,key,plan.id,null,input.request,requestDigest,"expense_batch",applied);
  return {applied};
}
