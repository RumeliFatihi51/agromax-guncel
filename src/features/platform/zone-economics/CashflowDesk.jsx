import { useState } from "react";
import { Banknote, CalendarRange, Download, Receipt } from "lucide-react";
import { Field, Metric, Notice, Panel, SectionDisclosure, Status } from "./forms";
import { categories, dayOffset, dayRange, downloadFile, format, localDate, money, query, signed } from "./presentation";
import { useEconomyQuery } from "./useEconomyQuery";

function WindowChoice({ from, through, today, onChange }) {
  const [window,setWindow]=useState({from,through});
  const {from:start,through:end}=window;
  const startTooOld=Boolean(start&&end)&&new Date(end)-new Date(start)>91*86400000;
  return <form className="econ-inline-form" onSubmit={event=>{event.preventDefault();return onChange(window);}}>
    <div className="econ-form-grid">
      <Field label="Gider dönemi başlangıcı">
        <input type="date" value={start} required max={end||today} onChange={event=>setWindow(value=>({...value,from:event.target.value}))}/>
      </Field>
      <Field label="Gider dönemi sonu">
        <input type="date" value={end} required min={start} onChange={event=>setWindow(value=>({...value,through:event.target.value}))}/>
      </Field>
    </div>
    <div className="econ-actions">
      {[7,31,92].map(days=><button key={days} type="button" className="econ-button secondary" onClick={()=>{
        const next={from:dayOffset(today,1-days),through:today};
        setWindow(next);onChange(next);
      }}>Son {days} gün</button>)}
      <button type="submit" className="econ-button primary" disabled={!start||!end||startTooOld}><CalendarRange size={16}/> Dönemi aç</button>
    </div>
    {startTooOld&&<Notice variant="warning">En fazla 92 günlük aralık seç.</Notice>}
  </form>;
}

function Accumulation({ report }) {
  const [day,setDay]=useState("");
  const values=report.points;
  const end=values.at(-1);
  const base=Math.max(1,end?.cumulativePlannedMinor??0,end?.cumulativeRecordedMinor??0);
  const active=values.find(value=>value.date===day)??end;
  if(!active)return null;
  const hasCash=report.totals.recordedMinor!==null;
  return <div className="econ-flow-graph">
    <div className="econ-chart-legend"><span><i style={{"--swatch":"#6485a0"}}/> Biriken plan gideri</span>
      <span><i style={{"--swatch":"#398369"}}/> Biriken kayıtlı gider</span></div>
    <div className="econ-stage-chart econ-flow-days" role="group" aria-label="Gider dönemi günlük grafiği">
      {values.map(item=><button key={item.date} type="button" className="econ-stage-date" aria-pressed={item.date===active.date}
        onClick={()=>setDay(item.date)} aria-label={localDate(item.date)+" · plan "+money(item.cumulativePlannedMinor)+
          " · kayıtlı "+money(item.cumulativeRecordedMinor)}>
        <span className="econ-stage-column" aria-hidden="true">
          <i className="econ-stage-fill" data-plan="a" style={{"--height":100*item.cumulativePlannedMinor/base+"%"}}/>
          {item.cumulativeRecordedMinor!==null&&<i className="econ-stage-fill" data-plan="b"
            style={{"--height":100*item.cumulativeRecordedMinor/base+"%"}}/>}
        </span>
        <time dateTime={item.date}>{item.date.slice(8)}</time>
      </button>)}
    </div>
    <dl className="econ-metrics econ-metrics-3" aria-live="polite">
      <Metric label={localDate(active.date)+" · Biriken plan"} value={money(active.cumulativePlannedMinor)}/>
      <Metric label="Biriken kayıtlı gider" value={money(active.cumulativeRecordedMinor)}/>
      <Metric label="Günün gider kaydı" value={money(active.recordedMinor)} caption={active.partialCosts?active.partialCosts+" kısmi kayıt":undefined}/>
    </dl>
    {!hasCash&&<Notice>Bu dönemde gider tutarı girilmiş saha uygulaması bulunamadı.</Notice>}
  </div>;
}

function Allocation({ report }) {
  const total=report.totals.recordedMinor;
  if(total===null)return null;
  const maximum=Math.max(1,total);
  return <div className="econ-cost-bars">
    <div className="econ-chart-legend">{Object.entries(categories).map(([key,[name,swatch]])=><span key={key}>
      <i style={{"--swatch":swatch}}/>{name}
    </span>)}</div>
    <div className="econ-stacked-bar" aria-hidden="true">{Object.entries(report.byCategory).map(([key,value])=><i key={key}
      style={{"--swatch":categories[key][1],"--value":value/maximum*100+"%"}}/>)}</div>
    <dl className="econ-mini-breakdown">
      {Object.entries(report.byCategory).map(([key,value])=><div key={key}><dt>{categories[key][0]}</dt><dd>{money(value)}</dd></div>)}
    </dl>
  </div>;
}

function ReconciledRows({ report, onPlan }) {
  const [onlyFull,setOnlyFull]=useState(false);
  const rows=report.receipts.filter(row=>!onlyFull||row.verified!==null);
  return <SectionDisclosure label="Uygulama ve belge eşleşmeleri" caption={report.receipts.length+" gerçekleşen kayıt"}>
    <label className="econ-check"><input type="checkbox" checked={onlyFull} onChange={event=>setOnlyFull(event.target.checked)}/>
      Yalnız dört temel maliyet kalemi tamamlananları göster</label>
    {rows.length>0?<div className="econ-table-scroll" tabIndex={0} role="region" aria-label="Gider ve uygulama eşleşmeleri">
      <table><thead><tr>{["Plan günü","Uygulama günü","Planlanan gider","Kayıtlı gider","Kapsam","Kayıt"].map(label=>
        <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{rows.map(row=><tr key={row.slot}>
          <th scope="row">{localDate(row.scheduledOn)}</th><td>{localDate(row.actualOn)}</td>
          <td>{money(row.planned)}</td><td>{money(row.known)}</td>
          <td><Status tone={row.verified===null?"amber":"green"}>{row.verified!==null?"Tam":row.known===null?"Eksik":"Kısmi"}</Status></td>
          <td><button type="button" className="econ-table-link" onClick={()=>onPlan(row.plan)}>Saha defteri</button></td>
        </tr>)}</tbody>
      </table>
    </div>:<Notice>Bu filtreye uyan gerçekleşme yok.</Notice>}
  </SectionDisclosure>;
}

export default function CashflowDesk({ endpoint,scope,today,revision,onPlan }) {
  const [range,setRange]=useState(()=>({from:dayOffset(today,-30),through:today}));
  const queryResult=useEconomyQuery(endpoint+"/cashflow"+query({...scope,...range}),revision);
  const report=queryResult.value?.cashflow;
  return <>
    <Panel title="Bölgenin gider geçmişi" subtitle="Plan günü ve gerçekleşme günü ayrı tutulur. Bütçede bekleyen saatlerin toplamını incele."
      icon={Banknote}>
      <WindowChoice {...range} {...{today}} onChange={setRange}/>
      {queryResult.error&&<Notice variant="error">{queryResult.error.message}</Notice>}
      {queryResult.loading&&!report&&<p role="status" className="econ-form-hint">Dönem maliyetleri alınıyor…</p>}
      {report&&<dl className="econ-metrics econ-metrics-4">
        <Metric label="Onaylı planların gideri" value={money(report.totals.plannedMinor)} caption={report.coverage.scheduledInPeriod+" plan satırı"}/>
        <Metric label="Açık planların ayrılmış gideri" value={money(report.totals.outstandingMinor)} caption="Kapanmamış saatler"/>
        <Metric label="Kayıtlı gerçekleşme gideri" value={money(report.totals.recordedMinor)} caption={report.coverage.performedInPeriod+" uygulama"} tone="green"/>
        <Metric label="Tam eşleşen gider farkı" value={signed(report.totals.varianceMinor,money)} caption={report.coverage.costPairCount+" karşılaştırılabilir uygulama"} tone="blue"/>
      </dl>}
    </Panel>
    {report&&<>
      <Panel title="Günlük gider birikimi" subtitle={dayRange(report.period.from,report.period.through)} icon={CalendarRange}>
        <Accumulation key={report.digest} {...{report}}/>
        <small>Plan grafiği takvimdeki günü, gerçekleşen gider grafiği sahada kaydedilen uygulama gününü kullanır.</small>
      </Panel>
      <Panel title="Gider dağılımı ve belge kapsamı" icon={Receipt} action={<button className="econ-button" type="button"
        onClick={()=>downloadFile("agromax-bolge-gider-"+report.period.through+".json",report)}><Download size={16}/> Dönem özetini indir</button>}>
        <Allocation {...{report}}/>
        <dl className="econ-metrics econ-metrics-4">
          <Metric label="Belge ve sayaçlı kayıt" value={money(report.coverage.docLines?report.proof.documented:null)} caption={report.coverage.docLines+" kalem"}/>
          <Metric label="Yalnız işletme beyanı" value={money(report.coverage.declaredLines?report.proof.declared:null)} caption={report.coverage.declaredLines+" kalem"}/>
          <Metric label="Kısmi / masrafsız kayıt" value={format(report.coverage.partialCosts,0)+" / "+format(report.coverage.missingCosts,0)} caption="Kısmi tutar / tutar henüz girilmedi"/>
          <Metric label="Açık yükten düşen gider" value={money(report.totals.releasedMinor)} caption="İptal ve gerçekleşmeyen planlar"/>
        </dl>
        {report.coverage.scheduledOutsidePeriod+report.coverage.performedOutsidePeriod>0&&<Notice>
          {report.coverage.scheduledOutsidePeriod+report.coverage.performedOutsidePeriod} uygulamada plan günü ve gerçekleşme günü farklı dönemlerde.
          Bu satırlar dönem içi gider farkına alınmadı.
        </Notice>}
        {report.coverage.skippedExpenses>0&&<Notice>
          Gerçekleşmeyen {report.coverage.skippedExpenses} planın bilinen hazırlık veya iptal gideri döneme dahil edildi.
        </Notice>}
        <ReconciledRows {...{report,onPlan}}/>
      </Panel>
    </>}
  </>;
}
