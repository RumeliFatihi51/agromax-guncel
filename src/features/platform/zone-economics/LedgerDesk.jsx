import { useRef,useState } from "react";
import { CalendarDays, CheckCheck, Download, FileClock, ReceiptText, Sprout, Wallet } from "lucide-react";
import { Field, Metric, Notice, Panel, SectionDisclosure, Status } from "./forms";
import ActualEditor from "./ActualEditor";
import ExpenseAnalysis from "./ExpenseAnalysis";
import ExpenseImport from "./ExpenseImport";
import { categories,cubic,dateStamp,dayRange,localDate,money,proof,quantity,receiptStates,requestToken,signed,statuses,time } from "./presentation";

function ReconciliationMetrics({ ledger }) {
  const {aggregate,plan}=ledger;
  const {counts,water,finance}=aggregate;
  return <dl className="econ-metrics econ-metrics-4">
    <Metric label="Planlanan brüt su" value={cubic(plan.payload.budget.plannedLiters)} caption={counts.all+" saha saati"}/>
    <Metric label="Kaynakla eşleşen su" value={cubic(water.actualLiters)} caption={counts.waterMatched+" / "+counts.performed+" uygulama"} tone="green"/>
    <Metric label="Belgelenen toplam gider" value={money(finance.actualKnownMinor)} caption={counts.costMatched+" tam maliyet kaydı"}/>
    <Metric label="Eşleşen gider farkı" value={signed(finance.actualVsPlanMinor,money)} caption="Yalnız tam maliyetli uygulamalar" tone="blue"/>
  </dl>;
}

function ActualExpense({ actual }) {
  if(actual.kind==="skipped")return <div className="econ-inline-note">
    <strong>Gerçekleşmeme nedeni</strong><p>{actual.reason}</p>
    {actual.financial?.known&&<>
      <strong>Uygulama yapılmadan oluşan masraf · {money(actual.financial.statedMinor)}</strong>
      <ul className="econ-cost-receipts">{actual.costs.map((line,index)=><li key={line.reference+index}>
        <div><strong>{categories[line.category][0]}</strong><small>{proof[line.proof]} · {line.reference}</small></div>
        <strong>{money(line.minor)}</strong>
      </li>)}</ul>
    </>}
  </div>;
  const {financial,receipt}=actual;
  return <div className="econ-expense">
    <dl className="econ-metrics econ-metrics-3">
      <Metric label="Kayıttaki derinlik" value={quantity(actual.grossMm,"mm")} caption={localDate(actual.date)}/>
      <Metric label="Ölçülen enerji" value={quantity(actual.energyWh===null?null:actual.energyWh/1000,"kWh",3)}/>
      <Metric label="Kaydedilen tutar" value={money(financial.known?financial.statedMinor:null)} caption={
        financial.accounting==="complete"?"Dört temel kalem tamam":"Kısmi maliyet"}/>
    </dl>
    {actual.costs.length>0&&<ol className="econ-cost-receipts">{actual.costs.map((line,index)=><li key={line.reference+index}>
      <div><strong>{categories[line.category][0]}</strong><small>{proof[line.proof]} · {line.reference}</small></div>
      <strong>{money(line.minor)}</strong>
    </li>)}</ol>}
    <div className="econ-source-note"><strong>{receipt.source}</strong><span>{receipt.method}</span>
      <small>Bağlı sulama kaydı</small><code>{receipt.id}</code></div>
  </div>;
}

function ComparePills({ row }) {
  const {comparison}=row;
  return <dl className="econ-slot-comparison">
    <div><dt>Su</dt><dd>{cubic(comparison.plannedLiters)} <span>→</span> {cubic(comparison.actualLiters)}</dd></div>
    <div><dt>Maliyet</dt><dd>{money(comparison.plannedMinor)} <span>→</span> {money(comparison.actualMinor)}</dd></div>
    <div><dt>Gider farkı</dt><dd>{signed(comparison.costDeltaMinor,money)}</dd></div>
  </dl>;
}

function ObservedOperations({ row }) {
  const {comparison,actual}=row;
  if(actual?.payload.kind!=="performed")return null;
  const energy=value=>quantity(value===null?null:value/1000,"kWh",3);
  const labor=value=>quantity(value===null?null:value/60,"kişi-sa",2);
  const rows=[
    ["Pompa enerjisi",energy(comparison.plannedEnergyWh),energy(comparison.actualEnergyWh)],
    ["İşçilik",labor(comparison.plannedLaborMinutes),labor(comparison.actualLaborMinutes)],
    ["Pompanın çalışma süresi",quantity(row.slot.payload.bill.workMinutes,"dk",0),
      quantity(actual.payload.runMinutes,"dk",0)],
  ];
  return <SectionDisclosure label="Pompa ve ekip süreleri" caption="Tahmin ve ölçüm">
    <dl className="econ-slot-comparison">{rows.map(([label,planned,measured])=><div key={label}>
      <dt>{label}</dt>
      <dd>{planned} <span aria-label="karşılaştır">→</span> {measured}</dd>
    </div>)}</dl>
    <small>Planlanan saha süresi kurulum dahil ayrılan saattir. Girilen pompa süresi saha kaynağından gelir.</small>
  </SectionDisclosure>;
}

function OlderReceipts({ records }) {
  if(records.length<2)return null;
  return <SectionDisclosure label="Gerçekleşme sürümleri" caption={records.length+" kayıt"}>
    <ol className="econ-history-list">
      {records.map(item=><li key={item.id}>
        <div><strong>v{item.revision} · {statuses[item.outcome]}</strong><small>{dateStamp(item.createdAt)}</small></div>
        <div><p>{item.payload.note}</p><code>{item.digest}</code></div>
      </li>)}
    </ol>
  </SectionDisclosure>;
}

function DaySlot({ row, records, editor, today, writable, busy, onEdit, onSave, sourcePath, scope }) {
  const {slot,actual,receiptState}=row;
  const payload=slot.payload;
  const editable=writable&&(Boolean(actual)||slot.state==="pending"&&slot.date<=today);
  return <article className="econ-slot-card">
    <div className="econ-row">
      <div className="econ-slot-title"><span className="econ-date-chip">{Number(slot.date.slice(8))}</span>
        <div><strong>{localDate(slot.date)}</strong><small>{time(payload.startMinute)}–{time(payload.endMinute)} · {payload.resource}</small></div>
      </div>
      <Status tone={slot.state==="performed"?"green":slot.state==="pending"?"amber":"quiet"}>{statuses[slot.state]}</Status>
    </div>
    <ComparePills {...{row}}/>
    {actual?.outcome==="performed"&&receiptState!=="active"&&<Notice variant="warning">Su karşılaştırması için {receiptStates[receiptState].toLocaleLowerCase("tr-TR")}. Tarihli kayıt inceleme için korunur.</Notice>}
    {actual&&row.comparison.moved&&<p className="econ-form-hint">Gerçekleşme günü {localDate(actual.date)}.</p>}
    {actual&&<SectionDisclosure label="Belge ve ölçümler" caption={"Son kayıt v"+actual.revision}>
      <ActualExpense actual={actual.payload}/>
    </SectionDisclosure>}
    <ObservedOperations {...{row}}/>
    <ExpenseAnalysis report={row.variance}/>
    <OlderReceipts {...{records}}/>
    {editable&&<button type="button" className="econ-button" onClick={()=>onEdit(editor?"":slot.id)}>
      <ReceiptText size={15}/> {editor?"Formu kapat":actual?"Kayıt düzelt":"Gerçekleşme gir"}</button>}
    {editor&&<ActualEditor key={slot.id+"/"+(actual?.id??"first")} {...{row,today,busy,sourcePath,scope}} onSave={payload=>onSave(slot.id,payload)} onClose={()=>onEdit("")}/>}
  </article>;
}

function CancelPlan({ plan, onCancel, busy }) {
  const [open,setOpen]=useState(false);
  const [reason,setReason]=useState("");
  const request=useRef(null);
  return <div className="econ-close-plan">
    <button className="econ-button secondary" type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>Açık saatleri iptal et</button>
    {open&&<form className="econ-inline-form" onSubmit={async event=>{
      event.preventDefault();
      if(request.current?.reason!==reason)request.current={id:requestToken(),reason};
      if(await onCancel({expected:plan.digest,reason,request:request.current.id}))setOpen(false);
    }}>
      <Field label="İptal nedeni" hint="Tamamlanan işlemlerin maliyetleri saha defterinde tutulur.">
        <input value={reason} required minLength={5} maxLength={360} onChange={event=>setReason(event.target.value)}/>
      </Field>
      <button type="submit" className="econ-button danger" disabled={busy}>İptali onayla</button>
    </form>}
  </div>;
}

const events = {confirmed:"Takvim onaylandı",canceled:"Kalan saatler iptal edildi",actual_recorded:"Gerçekleşme kaydedildi",
  actual_revised:"Gerçekleşme düzeltildi",closed:"Açık saat kalmadı",expense_batch:"Masraflar dosyadan eklendi"};

export default function LedgerDesk({ ledger, today, onSave, onCancel, onExport, busy, writable, onOpenRun, onExpenseImport, endpoint, scope, canCancel }) {
  const {plan,rows,history}=ledger;
  const [editor,setEditor]=useState("");
  const shown=rows.filter(row=>row.slot.state==="pending");
  return <>
    <Panel title={plan.payload.label+" · saha takvimi"} subtitle={dayRange(plan.payload.dates[0],plan.payload.dates.at(-1))}
      icon={CalendarDays} action={<Status tone={plan.state==="confirmed"?"green":"quiet"}>{statuses[plan.state]}</Status>}>
      <ReconciliationMetrics {...{ledger}}/>
      <div className="econ-row econ-inline-note">
        <span>{plan.payload.resource} · Türkiye saati · {shown.length} açık uygulama</span>
        <button className="econ-button" type="button" onClick={()=>onOpenRun(plan.run)}><FileClock size={16}/> Dayanak hesabı aç</button>
      </div>
      {plan.closeNote&&<Notice>{plan.closeNote}</Notice>}
      <div className="econ-actions">
        {shown.length>0&&<button className="econ-button" type="button" onClick={()=>onExport("calendar")}><Download size={16}/> Takvimi indir (.ics)</button>}
        <button className="econ-button" type="button" onClick={()=>onExport("csv")}><Wallet size={16}/> Saha maliyetlerini indir</button>
        <button className="econ-button" type="button" onClick={()=>onExport("profile-outcome")}><Sprout size={16}/> Ürün inceleme paketini indir</button>
      </div>
    </Panel>
    <Panel title="Plan ile gerçekleşen uygulama" subtitle="Her satırın su miktarı ve maliyet belgeleri ayrı denetlenir." icon={CheckCheck}>
      <div className="econ-card-stack">{rows.map(row=><DaySlot key={row.slot.id} {...{row,today,writable,busy,onSave}}
        editor={editor===row.slot.id} onEdit={setEditor} scope={scope}
        sourcePath={endpoint+"/plans/"+plan.id+"/actual-sources/"+row.slot.id} records={history.filter(record=>record.slot===row.slot.id)}/>)}</div>
      {canCancel&&plan.state==="confirmed"&&<CancelPlan {...{plan,onCancel,busy}}/>}
      <SectionDisclosure label="Takvim işlem geçmişi" caption={ledger.events.length+" olay"}>
        <ol className="econ-history-list">{ledger.events.map(event=><li key={event.id}>
          <div><strong>{events[event.event]}</strong><small>{dateStamp(event.createdAt)}</small></div>
          {event.payload.note&&<p>{event.payload.note}</p>}
          {event.payload.reason&&<p>{event.payload.reason}</p>}
        </li>)}</ol>
      </SectionDisclosure>
    </Panel>
    {writable&&rows.some(row=>row.actual?.outcome==="performed")&&<ExpenseImport {...{rows,busy}} onCommand={onExpenseImport}/>}
  </>;
}
