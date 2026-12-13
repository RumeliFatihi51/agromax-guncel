import type { Ledger } from "./reconciliation";
import type { StoredRun } from "./runs";
import { fieldClock } from "./clock";

const crlf="\r\n";
function escapeCsv(value:unknown) {
  if(value===null||value===undefined)return "";
  if(typeof value==="number")return String(value);
  const input=String(value);
  const safe=/^[\s]*[=+\-@]|^[\t\r\n]/.test(input)?"'"+input:input;
  return '"'+safe.replace(/"/g,'""')+'"';
}
function csv(rows:unknown[][]) {
  return "\ufeff"+rows.map(row=>row.map(escapeCsv).join(",")).join(crlf)+crlf;
}
export function caseTable(run:StoredRun) {
  return csv([
    ["run_id","method","profile","boundary","season","plan_id","plan","weather_case","date","gross_mm","net_mm",
      "effective_rain_mm","potential_et_mm","actual_et_mm","drainage_mm","remaining_deficit_mm","stress_model","estimated_cost_kurus"],
    ...[...run.result.alternatives,run.result.reference].flatMap(candidate=>candidate.traces.flatMap(trace=>trace.days.map(day=>
      [run.id,run.method,run.result.profile,run.result.scope.boundary,run.result.scope.season,candidate.id,candidate.label,
        trace.name,day.date,day.grossMm,day.netMm,day.effectiveRainMm,day.potentialEtMm,day.actualEtMm,day.drainageMm,
        day.remainingDeficitMm,day.stressed,candidate.slots.find(slot=>slot.date===day.date)?.bill.totalMinor??(day.grossMm===0?0:null)]))),
  ]);
}
export function actualTable(value:Ledger) {
  return csv([
    ["plan_id","slot_id","planned_on","performed_on","state","water_source_state","planned_litres","actual_litres",
      "planned_cost_kurus","known_cost_kurus","comparable_cost_kurus","receipt","report_revision","scope"],
    ...value.rows.map(row=>{const actual=row.actual?.payload;return [
      value.plan.id,row.slot.id,row.slot.date,row.actual?.date,row.slot.state,row.receiptState,row.comparison.plannedLiters,
      row.comparison.actualLiters,row.comparison.plannedMinor,actual?.financial?.known?actual.financial.statedMinor:null,
      row.comparison.actualMinor,row.actual?.receipt,row.actual?.revision,value.plan.payload.scope.boundary,
    ];}),
  ]);
}

function calendarText(input:string) {
  return input.replace(/\\/g,"\\\\").replace(/\r?\n/g,"\\n").replace(/;/g,"\\;").replace(/,/g,"\\,");
}
function utcIcs(iso:string) {
  return iso.replace(/[-:]/g,"").replace(/\.\d+Z$/,"Z");
}
function calendarTime(day:string,minute:number) {
  // Convert wall time through the same IANA time zone used for admission and display.
  const dateTime=Date.parse(day+"T00:00:00Z")+minute*60000;
  let time=dateTime;
  for(let attempt=0;attempt<4;attempt++) {
    const local=fieldClock(new Date(time).toISOString());
    const rendered=Date.parse(local.date+"T00:00:00Z")+local.minute*60000;
    const gap=dateTime-rendered;
    if(gap===0)break;
    time+=gap;
  }
  return utcIcs(new Date(time).toISOString());
}
function foldCalendar(line:string) {
  const encoder=new TextEncoder();
  let remaining=0,result="";
  for(const character of line) {
    const bytes=encoder.encode(character).length;
    if(remaining+bytes>75){result+=crlf+" ";remaining=1;}
    result+=character;
    remaining+=bytes;
  }
  return result;
}
export function calendarFile(ledger:Ledger) {
  const rows=ledger.rows.filter(row=>row.slot.state==="pending");
  const plan=ledger.plan;
  const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//AgroMax//Saha Takvimi//TR","CALSCALE:GREGORIAN",
    ...rows.flatMap(({slot})=>[
      "BEGIN:VEVENT","UID:"+slot.id+"@agromax.local","DTSTAMP:"+utcIcs(plan.createdAt),
      "DTSTART:"+calendarTime(slot.date,slot.payload.startMinute),"DTEND:"+calendarTime(slot.date,slot.payload.endMinute),
      "SUMMARY:"+calendarText("Sulama · "+plan.payload.label),
      "DESCRIPTION:"+calendarText(slot.payload.depthMm+" mm brüt\nKaynak "+slot.payload.resource+"\nTakvim "+plan.id),
      "STATUS:CONFIRMED","END:VEVENT",
    ]),"END:VCALENDAR"];
  return lines.map(foldCalendar).join(crlf)+crlf;
}
