import { useEffect,useMemo,useState } from "react";
import { CalendarRange,ChevronLeft,ChevronRight,Download } from "lucide-react";
import { api } from "../../api";

const num=new Intl.NumberFormat("tr-TR",{maximumFractionDigits:2});
const dayFormat=new Intl.DateTimeFormat("tr-TR",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
const date=value=>dayFormat.format(new Date(value));
const mm=value=>typeof value==="number"?num.format(value)+" mm":"—";
const utcDay=()=>new Date().toISOString().slice(0,10);
const shift=(value,days)=>new Date(Date.parse(value)+days*86400000).toISOString().slice(0,10);
const origin={measurement:"Ölçüm",provider:"Sağlayıcı kaydı",declaration:"Beyan"};
const surveyStates={accept:"Ölçüme işlendi",reject:"Reddedildi",pending:"İnceleme bekliyor"};
const qualitySections={sources:"Günlük kaynaklar",reports:"Tarla kararları",matches:"Tahmin eşleşmeleri",
  surveys:"Eşli saha sayımları",followups:"Sulama takvimi karşılaştırmaları"};
const fields=[
  ["Sulama kaydı","irrigationDays"],["Hava kaydı","weatherDays"],["Nem profili","profileDays"],
];
const pageSize=12;

function validDateRange(season,through) {
  const start=season+"-07-01";
  return {start,from:shift(through,-29)>start ? shift(through,-29) : start};
}

function EvidenceCaption({record,label}) {
  if (!record) return null;
  return <li><strong>{label}</strong> · {record.source} · {origin[record.origin]} · {record.method}
    <small>Gözlem {date(record.observedOn)} · Kayıt {new Date(record.availableAt).toLocaleString("tr-TR")}</small>
    {!!record.conflictingIds.length&&<small>Aynı gün girilen {record.conflictingIds.length} kaynak farklı değer içeriyor.</small>}
  </li>;
}

function DayEvidence({ day,onOpenDecision }) {
  const tasks=[...day.decisions,...day.forecasts,...day.surveys,...day.followups];
  return <section className="season-ledger-day" aria-label={date(day.day)+" gününün kanıtı"}>
    <h5>{date(day.day)}</h5>
    <ul className="season-ledger-sources">
      <EvidenceCaption record={day.irrigation} label="Sulama"/>
      <EvidenceCaption record={day.weather} label="Meteoroloji"/>
      <EvidenceCaption record={day.profile} label="Kök profili"/>
    </ul>
    {!tasks.length&&<p>Bu gün için kayıtlı değerlendirme bulunmuyor.</p>}
    {!!day.decisions.length&&<ul className="season-ledger-events">{day.decisions.map(item=><li key={item.id}>
      <span>Tarla kararı · {item.title}</span>
      <p>{item.reason}</p>
      {onOpenDecision&&<button type="button" className="text-button" onClick={()=>onOpenDecision(item.id)}>Bu kararı aç</button>}
    </li>)}</ul>}
    {!!day.forecasts.length&&<ul className="season-ledger-events">{day.forecasts.map(item=><li key={item.id}>
      <span>{item.horizon} günlük tahmin · {mm(item.predictedMm)}</span>
      <p>Tam kök profili · {mm(item.observedMm)} · Son durumu koruyan hesap · {mm(item.persistenceMm)}</p>
      {onOpenDecision&&<button type="button" className="text-button" onClick={()=>onOpenDecision(item.reportId)}>Tahmin kaydını aç</button>}
    </li>)}</ul>}
    {!!day.surveys.length&&<ul className="season-ledger-events">{day.surveys.map(item=><li key={item.id}>
      <span>{item.source} · {surveyStates[item.decision??"pending"]}</span>
      <p>Örtü farkı {num.format(item.measuredDifference)} yüzde puan{!item.stable&&" · Saha sayımları arasındaki fark yüksek."}</p>
    </li>)}</ul>}
    {!!day.followups.length&&<ul className="season-ledger-events">{day.followups.map(item=><li key={item.id}>
      <span>{item.name} · {item.mode==="forward"?"Önceden kaydedilmiş seçenek":"Geçmişe dönük hesap"}</span>
      <p>İlk fark {mm(item.nominalErrorMm)} · Gerçekleşen hava ile fark {mm(item.remainingErrorMm)}</p>
    </li>)}</ul>}
  </section>;
}

function EvidenceStrip({records,selected,onSelect}) {
  return <div className="season-ledger-strip" aria-label="Güne göre veri varlığı">
    {records.map(day=><button key={day.day} type="button" aria-pressed={selected===day.day}
      onClick={()=>onSelect(day.day)} title={date(day.day)}>
      <span>{day.day.slice(8)}</span>
      <i data-present={Boolean(day.irrigation)} title="Sulama kaydı"/>
      <i data-present={Boolean(day.weather)} title="Hava kaydı"/>
      <i data-present={Boolean(day.profile)} title="Nem profili"/>
    </button>)}
  </div>;
}

export default function SeasonLedger({endpoint,report,onOpenDecision}) {
  const rangeEnd=report.issuedAt.slice(0,10);
  const season=report.season;
  const initial=validDateRange(season,rangeEnd);
  const url=endpoint+"/season-ledger";
  const [open,setOpen]=useState(false);
  const [form,setForm]=useState({from:initial.from,through:rangeEnd,asOf:utcDay()});
  const [filter,setFilter]=useState(form);
  const [value,setValue]=useState(null);
  const [failure,setFailure]=useState("");
  const [loading,setLoading]=useState(false);
  const [page,setPage]=useState(0);
  const [selection,setSelection]=useState("");
  useEffect(()=>{
    if (!open) return;
    const controller=new AbortController();
    const query=new URLSearchParams({ ...filter,season:String(season),geometry:report.geometry });
    setFailure("");setLoading(true);
    api(url+"?"+query,undefined,"GET",{signal:controller.signal}).then(data=>{
      if (controller.signal.aborted) return;
      setValue(data.ledger);setPage(0);setSelection("");
    }).catch(error=>{if (!controller.signal.aborted) setFailure(error.message);})
      .finally(()=>{if (!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[open,filter,url,season,report.geometry]);
  const reversed=useMemo(()=>value?.records.slice().reverse()??[],[value]);
  const visible=reversed.slice(page*pageSize,(page+1)*pageSize).reverse();
  const active=visible.find(row=>row.day===selection) ?? visible.at(-1);
  const change=event=>setForm({...form,[event.target.name]:event.target.value});
  function exportLedger() {
    const download=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));
    const link=document.createElement("a");
    link.href=download;link.download="agromax-sezon-"+season+"-"+value.window.through+".json";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(download),1000);
  }
  return <details className="season-ledger" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><CalendarRange size={18}/> Bu sezon tarlada ne değişti?</summary>
    <p>Bir tarih aralığı seç. Sulama, hava, saha gözlemi ve önceki kararları aynı takvimde incele.</p>
    <form onSubmit={event=>{event.preventDefault();setFilter({...form});}}>
      <div className="irrigation-settings">
        <label>İlk gün<input name="from" type="date" value={form.from} min={initial.start} max={form.through} onChange={change} required/></label>
        <label>Son gün<input name="through" type="date" value={form.through} min={form.from} max={form.asOf} onChange={change} required/></label>
        <label>Veri kesim günü<input name="asOf" type="date" value={form.asOf} min={form.through} max={utcDay()} onChange={change} required/></label>
      </div>
      <button type="submit" disabled={loading}>Sezon kayıtlarını getir</button>
    </form>
    {loading&&<p role="status">Tarihli kaynaklar toplanıyor…</p>}
    {failure&&<p role="alert">{failure}</p>}
    {value&&<div className="season-ledger-results" aria-busy={loading}>
      <p>{date(value.window.from)} – {date(value.window.through)} · {date(value.window.asOf)} tarihinde erişilebilir kayıtlar
        {!value.window.isCurrentGeometry&&" · Önceki parsel sınırı"}</p>
      <dl className="irrigation-summary">{fields.map(([label,key])=><div key={key}><dt>{label}</dt>
        <dd>{value.coverage[key]}/{value.coverage.length} gün</dd></div>)}</dl>
      <p>Kayıtlı sulama {mm(value.budget.appliedMm)} · Etkili yağış {mm(value.budget.effectiveRainMm)} ·
        Açıkça sıfır sulama girilen {value.coverage.verifiedDryDays} gün.
        {value.budget.partial&&" Özet, bulunan kayıtların toplamını gösteriyor."}</p>
      {!!value.coverage.conflictDays.length&&<p>{value.coverage.conflictDays.length} günde aynı tarihte farklı değerler kaydedilmiş.</p>}
      {Object.values(value.complete).some(flag=>!flag)&&<p>Dar bir tarih aralığı seçerek ayrıntıları getir.
        Kısmi alanlar {Object.entries(value.complete).filter(([,flag])=>!flag).map(([key])=>qualitySections[key]).join(", ")}.</p>}
      <div className="season-ledger-pagination">
        <button type="button" onClick={()=>setPage(n=>n+1)} disabled={(page+1)*pageSize>=reversed.length}><ChevronLeft size={16}/> Daha eski</button>
        <span>{visible[0]&&date(visible[0].day)} – {visible.at(-1)&&date(visible.at(-1).day)}</span>
        <button type="button" onClick={()=>setPage(n=>n-1)} disabled={page<=0}>Daha yeni <ChevronRight size={16}/></button>
      </div>
      <p className="learning-meta">Her günün altında sırayla sulama, hava ve nem kaynakları gösterilir.</p>
      <EvidenceStrip records={visible} selected={active?.day} onSelect={setSelection}/>
      {active&&<DayEvidence day={active} onOpenDecision={onOpenDecision}/>}
      {value.quality.some(row=>row.matches>0)&&<details><summary>Sezonun tahmin hataları</summary>
        <div className="intel-table-scroll"><table>
          <thead><tr><th scope="col">Ufuk</th><th scope="col">Eşleşme</th><th scope="col">Ortalama hata</th><th scope="col">Sabit durum hatası</th></tr></thead>
          <tbody>{value.quality.map(row=><tr key={row.horizon}>
            <th scope="row">{row.horizon} gün</th><td>{row.matches}</td><td>{mm(row.maeMm)}</td><td>{mm(row.referenceMaeMm)}</td>
          </tr>)}</tbody>
        </table></div>
      </details>}
      <button type="button" onClick={exportLedger}><Download size={16}/> Sezon kanıtlarını indir</button>
    </div>}
  </details>;
}
