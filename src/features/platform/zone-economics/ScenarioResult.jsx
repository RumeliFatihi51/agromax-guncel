import SpatialEntry from "../../spatial/SpatialEntry";
import { useRef, useState } from "react";
import { CalendarPlus, Download, Droplets, GitCompare, Layers3, ShieldCheck, Wallet } from "lucide-react";
import Tradeoffs from "./Tradeoffs";
import { Field, Metric, Notice, Panel, SectionDisclosure, Selector, Status } from "./forms";
import { candidateKinds,cases,categories,cubic,dateStamp,dayRange,format,localDate,money,quantity,requestToken,signed,strategies,time,violationDescription } from "./presentation";

const billAxes=[["waterMinor","water"],["energyMinor","energy"],["laborMinor","labor"],["setupMinor","setup"]];

function CostBars({ baseline, selected }) {
  const biggest=Math.max(1,baseline.bill.totalMinor,selected.bill.totalMinor);
  return <div className="econ-cost-bars" aria-label="Tahmini gider dağılımı">
    <div className="econ-chart-legend">{billAxes.map(([,name])=><span key={name}>
      <i style={{"--swatch":categories[name][1]}}/>{categories[name][0]}
    </span>)}</div>
    {[["A",baseline],["B",selected]].map(([key,value])=><div className="econ-bar-entry" key={key}>
      <div className="econ-row"><strong>{value.label}</strong><strong>{money(value.bill.totalMinor)}</strong></div>
      <div className="econ-stacked-bar" aria-hidden="true">
        {billAxes.map(([key,kind])=><i key={key} style={{"--swatch":categories[kind][1],"--value":100*value.bill[key]/biggest+"%"}}/>)}
      </div>
      <dl className="econ-mini-breakdown">{billAxes.map(([key,kind])=><div key={key}>
        <dt>{categories[kind][0]}</dt><dd>{money(value.bill[key])}</dd>
      </div>)}</dl>
    </div>)}
  </div>;
}

function StageChart({ baseline, selected, weatherCase }) {
  const [day,setDay]=useState("");
  const a=baseline.traces.find(row=>row.name===weatherCase);
  const b=selected.traces.find(row=>row.name===weatherCase);
  const selectedDay=a.days.find(row=>row.date===day)?.date??a.days.at(-1).date;
  const scale=Math.max(1,a.thresholdMm,...a.days.map(row=>row.remainingDeficitMm),...b.days.map(row=>row.remainingDeficitMm));
  const line=100*a.thresholdMm/scale+"%";
  const against=new Map(b.days.map(row=>[row.date,row]));
  const label=cases[weatherCase][0];
  const point=a.days.find(row=>row.date===selectedDay);
  const target=against.get(selectedDay);
  return <div className="econ-chart-wrap">
    <div className="econ-chart-legend">
      <span><i style={{"--swatch":"#6485a0"}}/>{baseline.label}</span>
      <span><i style={{"--swatch":"#398369"}}/>{selected.label}</span>
      <span><i className="econ-threshold-key"/>İnceleme eşiği · {quantity(a.thresholdMm,"mm")}</span>
    </div>
    <div className="econ-stage-chart" role="group" aria-label={label+" · Gün sonu su açığı"}>
      {a.days.map(first=>{
        const second=against.get(first.date);
        return <button className="econ-stage-date" type="button" key={first.date} aria-pressed={first.date===selectedDay}
          aria-label={localDate(first.date)+". "+baseline.label+" "+quantity(first.remainingDeficitMm,"mm")+". "+
            selected.label+" "+quantity(second.remainingDeficitMm,"mm")} onClick={()=>setDay(first.date)}>
          <span className="econ-stage-column" aria-hidden="true" style={{"--threshold":line}}>
            <i className="econ-stage-fill" data-plan="a" style={{"--height":100*first.remainingDeficitMm/scale+"%"}}/>
            <i className="econ-stage-fill" data-plan="b" style={{"--height":100*second.remainingDeficitMm/scale+"%"}}/>
          </span>
          <time dateTime={first.date}>{Number(first.date.slice(8))}</time>
        </button>;
      })}
    </div>
    <div className="econ-day-detail" aria-live="polite">
      <div><strong>{localDate(selectedDay)}</strong><small>{label} · {quantity(point.effectiveRainMm,"mm")} etkin yağış</small></div>
      <div><span>{baseline.label}</span><strong>{quantity(point.remainingDeficitMm,"mm")}</strong></div>
      <div><span>{selected.label}</span><strong>{quantity(target.remainingDeficitMm,"mm")}</strong></div>
    </div>
  </div>;
}

function DecisionHeader({ result, baseline, selected }) {
  const {search,verdict}=result;
  const difference=result.differences.find(value=>value.candidate===selected.id);
  const resultLabel=verdict.code==="no_feasible_candidate"?"Bu sınırlar içinde uygun takvim bulunamadı":
    verdict.code==="no_visit_required_by_constraints"?"Sulamasız referans, girilen sınırları karşılıyor":
      search.limited?"Denenen seçenekler sıralandı":"Uygulanabilir seçenekler karşılaştırıldı";
  const costDelta=difference?.costDeltaMinor??selected.bill.totalMinor-baseline.bill.totalMinor;
  const waterDelta=difference?.waterDeltaLiters??selected.bill.volumeLiters-baseline.bill.volumeLiters;
  const stressDelta=difference?.worstStressDelta??selected.risk.maxStressDays-baseline.risk.maxStressDays;
  return <>
    <div className="econ-result-verdict">
      <div><span>Model karşılaştırması · {dayRange(result.dates[0],result.dates.at(-1))}</span><h5>{resultLabel}</h5>
        <p>{strategies[verdict.criteria][1]}</p></div>
      {verdict.canWait&&<Status tone="green">Sulamasız seçenek de karşılaştırmaya değer</Status>}
    </div>
    <dl className="econ-metrics econ-metrics-3">
      <Metric label="A plana göre gider" value={signed(costDelta,money)} caption="Tarife varsayımlarıyla"/>
      <Metric label="A plana göre su" value={signed(waterDelta,cubic)} caption="Brüt uygulama"/>
      <Metric label="En zor koşulda stres farkı" value={signed(stressDelta,value=>value+" gün")} caption="Üç hava durumundaki en yüksek değer"/>
    </dl>
  </>;
}

function Constraints({ candidate }) {
  if(candidate.state==="feasible")return <Status tone="green">Kısıtları karşılıyor</Status>;
  return <div className="econ-constraints">
    <Status tone="amber">Takvime kapalı</Status>
    {!candidate.integrity&&<p>Günlük su bütçesi denetimi geçmedi.</p>}
    <ul>{candidate.constraints.map((row,i)=><li key={row.code+i}>{violationDescription(row)}</li>)}</ul>
  </div>;
}

function PlanLimits({ result, choice }) {
  const {availableLiters,budgetMinor}=result.waterAndMoney;
  return <div className="econ-limits">
    {[
      {label:"Su kotası",used:choice.bill.volumeLiters,limit:availableLiters,pretty:cubic},
      {label:"Plan bütçesi",used:choice.bill.totalMinor,limit:budgetMinor,pretty:money},
    ].map(row=><div key={row.label}>
      <strong>{row.label}</strong><meter min="0" max={Math.max(1,row.limit,row.used)} value={row.used}
        aria-label={row.label} data-over={row.used>row.limit}/>
      <small>{row.pretty(row.used)} / {row.pretty(row.limit)}</small>
    </div>)}
  </div>;
}

function ComparisonRows({ result, selection, onSelect }) {
  return <div className="econ-table-scroll" tabIndex={0} role="region" aria-label="Sulama seçenekleri tablosu">
    <table>
      <thead><tr><th scope="col">Seçenek</th><th scope="col">Brüt su</th><th scope="col">Tahmini gider</th><th scope="col">En fazla stres</th><th scope="col">Takvim</th></tr></thead>
      <tbody>{[...result.alternatives,result.reference].map(row=><tr key={row.id} data-active={selection===row.id}>
        <th scope="row"><button className="econ-table-link" type="button" onClick={()=>onSelect(row.id)} aria-pressed={selection===row.id}>
          {row.label}</button><small>{candidateKinds[row.domain]}</small></th>
        <td>{cubic(row.bill.volumeLiters)}</td><td>{money(row.bill.totalMinor)}</td><td>{row.risk.maxStressDays} gün</td>
        <td><Status tone={row.state==="feasible"?"green":"amber"}>{row.slots.length===0&&row.state==="feasible"?"Ziyaret yok":
          row.state==="feasible"?row.slots.length+" uygulama":"Kısıt var"}</Status></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function CandidateCalendar({ candidate, editor, onSave, busy, run, writable }) {
  const [note,setNote]=useState("");
  const previous=useRef(null);
  const feasible=run.result.verdict.readyForCalendar.includes(candidate.id);
  return <Panel title="Önerilen saha saatleri" subtitle="Takvime alındığında pompa ve bölge yeniden denetlenir. Saatler Türkiye yerel saatidir." icon={CalendarPlus}>
    <Constraints {...{candidate}}/>
    {candidate.slots.length>0?<ol className="econ-appointment-list">{candidate.slots.map(row=><li key={row.date}>
      <div><strong>{localDate(row.date)}</strong><small>{row.resource} · {time(row.startMinute)}–{time(row.endMinute)}</small></div>
      <div><strong>{quantity(row.depthMm,"mm")}</strong><small>{cubic(row.bill.volumeLiters)}</small></div>
      <div><strong>{money(row.bill.totalMinor)}</strong><small>Tahmini uygulama gideri</small></div>
    </li>)}</ol>:<Notice>Bu seçenekte takvime alınacak bir uygulama saati bulunmuyor.</Notice>}
    {writable&&feasible&&<form className="econ-inline-form" onSubmit={event=>{
      event.preventDefault();
      if(previous.current?.note!==note)previous.current={note,id:requestToken()};
      return onSave({run:run.id,candidate:candidate.id,expected:run.resultDigest,note,request:previous.current.id});
    }}>
      <Field label="Takvim onay notu" hint="Seçeneği hangi su veya maliyet sınırıyla uygulayacağını yaz.">
        <input value={note} required minLength={5} maxLength={360} onChange={event=>setNote(event.target.value)}/>
      </Field>
      <button className="econ-button primary" type="submit" disabled={busy}>
        <CalendarPlus size={17}/> Saha takvimine al</button>
    </form>}
    {editor&&<button className="econ-button secondary" type="button" onClick={editor}>Yeni karşılaştırma oluştur</button>}
  </Panel>;
}

function CaseDaily({ candidate, weatherCase }) {
  const item=candidate.traces.find(row=>row.name===weatherCase);
  return <div className="econ-table-scroll" tabIndex={0} role="region" aria-label="Günlük su bütçesi tablosu">
    <table><thead><tr>{["Tarih","Yağış (mm)","Net sulama (mm)","Gerçekleşen model ET (mm)","Drenaj (mm)","Gün sonu açık (mm)","Stres"].map(label=>
      <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{item.days.map(row=><tr key={row.date}>
        <th scope="row">{localDate(row.date)}</th><td>{format(row.effectiveRainMm)}</td><td>{format(row.netMm)}</td><td>{format(row.actualEtMm)}</td>
        <td>{format(row.drainageMm)}</td><td>{format(row.remainingDeficitMm)}</td><td>{row.stressed?"Modelde görüldü":"—"}</td>
      </tr>)}</tbody></table>
  </div>;
}

export default function ScenarioResult({ run, onSave, onCsv, onReplay, busy, writable, editor, onShow3d }) {
  const {result}=run;
  const [selection,setSelection]=useState(result.verdict.preferred??result.alternatives[1]?.id??result.reference.id);
  const [weatherCase,setWeatherCase]=useState("reference");
  const baseline=result.alternatives[0];
  const selected=[...result.alternatives,result.reference].find(row=>row.id===selection)??result.reference;
  const search=result.search;
  return <>
    <Panel title="Sulama kararının su ve bütçe etkisi" subtitle={"Hesap kesimi "+dateStamp(result.sources.study.cutoff)}
      icon={GitCompare} action={<div className="econ-actions">
        <button type="button" className="econ-button" onClick={onReplay} disabled={busy}><ShieldCheck size={15}/> Hesabı doğrula</button>
        <button type="button" className="econ-button" onClick={onCsv}><Download size={15}/> Günlük CSV</button>
      </div>}>
      {onShow3d&&<SpatialEntry view="zone-cost" onOpen={()=>onShow3d(selected.id)}/>}
      <DecisionHeader {...{result,baseline}} selected={selected}/>
      <ComparisonRows {...{result,selection}} onSelect={setSelection}/>
      <SectionDisclosure label="Arama ve dışlanan planlar" caption={search.attempts+" hesaplanan takvim · "+search.feasible+" uygun"}>
        {search.limited&&<Notice variant="warning">Hesap sınırına ulaşıldı. Sonuçlar taranan seçeneklerle sınırlı.</Notice>}
        <dl className="econ-metrics econ-metrics-3">
          <Metric label="Su veya fiyat nedeniyle budanan" value={search.budgetPruned}/>
          <Metric label="Uygun saati olmayan aday derinlikler" value={search.slotRejections}/>
          <Metric label="Su, maliyet ve risk dengesi sunan" value={search.frontierSize}/>
        </dl>
        {search.nearest?.constraints?.length>0&&<ul className="econ-plain-list">{search.nearest.constraints.map((item,index)=>
          <li key={item.code+index}>{violationDescription(item)}</li>)}</ul>}
      </SectionDisclosure>
    </Panel>
    <div className="econ-result-grid">
      <Panel title="Giderlerin dağılımı" subtitle="Tarife üzerinden tahmini tutarlar" icon={Wallet}>
        <CostBars {...{baseline,selected}}/>
        <div className="econ-sensitivity">
          <span>Birim fiyatlar ± %{selected.price.variationPercent} değişirse</span>
          <strong>{money(selected.price.minMinor)} – {money(selected.price.maxMinor)}</strong>
        </div>
        <PlanLimits {...{result}} choice={selected}/>
      </Panel>
      <Panel title="Günlük toprak su açığı" subtitle="A ve B planlarını aynı hava altında izle." icon={Droplets}>
        <Selector label="Hava varsayımı" value={weatherCase} onChange={setWeatherCase}
          options={Object.entries(cases).map(([value,[label]])=>({value,label}))}/>
        <StageChart {...{baseline,selected,weatherCase}}/>
        <div className="econ-sensitivity"><span>Son su açığı, üç hava durumunun aralığı</span>
          <strong>{format(selected.risk.minFinalDepletionMm)}–{quantity(selected.risk.maxFinalDepletionMm,"mm")}</strong></div>
        <small>Bu aralık, kaydedilen yağış ve ET₀ sapmalarından hesaplanır.</small>
      </Panel>
    </div>
    <Tradeoffs value={result.decisions.find(row=>row.candidate===selected.id)}/>
    <CandidateCalendar key={selected.id} candidate={selected} {...{editor,onSave,busy,run,writable}}/>
    <Panel title="Günlük hesap ve kaynaklar" subtitle="Saklanan hava kayıtları, model ve tarife sürümü" icon={Layers3}>
      <CaseDaily candidate={selected} {...{weatherCase}}/>
      <SectionDisclosure label="Kaynak sürümlerini aç" caption={run.method}>
        <p>Tarife · {run.manifest.terms.label} · v{run.manifest.terms.revision} · {result.sources.tariff.source}</p>
        <ul className="econ-source-list">{result.sources.weather.map(day=><li key={day.date}>
          <strong>{localDate(day.date)}</strong><ul>{day.entries.map(item=><li key={item.id}>
            <span>{item.name} · {item.method}</span><small>Yayın {localDate(item.issuedOn)} · {item.scope==="regional"?"Bölgesel":"Bağlı kapsam"}</small>
            <code>{item.id}</code></li>)}</ul></li>)}</ul>
      </SectionDisclosure>
    </Panel>
  </>;
}
