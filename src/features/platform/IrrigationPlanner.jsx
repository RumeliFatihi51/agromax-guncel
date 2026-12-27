import { currencyFormatter } from "../../i18n/currency.js";
import { useEffect, useState } from "react";
import { CalendarDays, Droplet, Search } from "lucide-react";
import { api } from "../../api";
import IrrigationFollowUp from "./IrrigationFollowUp";

const format = new Intl.NumberFormat("tr-TR",{ maximumFractionDigits:1 });
const asCurrency = currencyFormatter("tr-TR", { currency:"TRY" });
const shortDate = new Intl.DateTimeFormat("tr-TR",{ day:"numeric", month:"short", weekday:"short", timeZone:"UTC" });
const title = { nominal:"Arşivdeki hava", dry:"Daha kuru koşul", wet:"Daha yağışlı koşul" };
const objectiveNames = { robust:"Stres günleri en az", water:"Hedefi en az suyla karşılayan", drainage:"Hedefi en az drenajla karşılayan" };
const amount = (value,unit) => format.format(value)+" "+unit;
const dateAfter = (day,offset) => new Date(Date.parse(day+"T00:00:00Z")+86400000*offset).toISOString().slice(0,10);
const datesFor = (day,horizon) => Array.from({ length:horizon },(_,index)=>dateAfter(day,index+1));

function Schedule({ dates, plan, stressLimit }) {
  const application = new Map(plan.irrigation.map(row=>[row.date,row.grossMm]));
  return <article className="irrigation-plan">
    <h5>{plan.objectives?.map(item=>objectiveNames[item]).join(" · ")||"Kayıtlı plan"}</h5>
    {plan.meetsStressLimit===false && <p>Bu seçenek {stressLimit} stres günü hedefinin üzerinde.</p>}
    <dl className="irrigation-summary">
      <div><dt>En çok stres</dt><dd>{amount(plan.worstStressDays,"gün")}</dd></div>
      <div><dt>Uygulanan su</dt><dd>{amount(plan.volumeM3,"m³")}</dd></div>
      <div><dt>Tahmini su maliyeti</dt><dd>{asCurrency.format(plan.costMinor/100)}</dd></div>
    </dl>
    <ul className="irrigation-calendar" aria-label="Günlük sulama takvimi">
      {dates.map(date=><li key={date} data-irrigate={application.has(date)}>
        <span>{shortDate.format(new Date(date))}</span>
        <strong>{application.has(date)?<><Droplet size={14}/>{amount(application.get(date),"mm")}</>: "Sulama yok"}</strong>
      </li>)}
    </ul>
    <details><summary>Hava koşullarına göre sonuçlar</summary>
      <div className="intel-table-scroll"><table>
        <thead><tr><th scope="col">Hava deneyi</th><th scope="col">Stres</th><th scope="col">Son gün su açığı</th><th scope="col">Toplam drenaj</th></tr></thead>
        <tbody>{plan.conditions.map(row=><tr key={row.name}><th scope="row">{title[row.name]}</th>
          <td>{amount(row.stressDays,"gün")}</td><td>{amount(row.finalDepletionMm,"mm")}</td><td>{amount(row.drainageMm,"mm")}</td></tr>)}</tbody>
      </table></div>
    </details>
  </article>;
}

function SearchResult({ value }) {
  const { result, synthetic } = value;
  const dates = datesFor(result.source.issuedOn,result.input.horizon);
  return <div className="irrigation-results">
    <p role="status">{synthetic&&"Sentetik eğitim verisi · "}{result.scan.completed} takvim değerlendirildi.
      {result.scan.truncated?" Hesap sınırına ulaşıldı. Gösterilenler incelenen takvimlerdeki en iyi seçenekler.":" Uygun tüm takvimler tarandı."}</p>
    <p>Başlangıç su açığı {amount(result.source.initialMm,"mm")} ·
      Su sınırı {amount(result.limits.waterM3,"m³")} · Maliyet sınırı {asCurrency.format(result.limits.costMinor/100)}</p>
    <details><summary>Hava varsayımları ve başlangıç</summary>
      <ul>{result.weather.map(row=><li key={row.name}>{title[row.name]} · Tahmin yağışının %{row.rainPercent}’i · ET₀ × {format.format(row.etScale)}</li>)}</ul>
      <p>{result.source.issuedOn} tarihli hava kaydı. Üç koşul duyarlılık deneyidir. Maliyet, kayıtlı su birim fiyatından hesaplanır.</p>
      <Schedule plan={result.baseline} dates={dates} />
    </details>
    {result.plans.map(plan=><Schedule key={plan.objectives.join("/")} plan={plan} dates={dates} stressLimit={result.input.maxWorstStressDays}/>)}
  </div>;
}

export default function IrrigationPlanner({ endpoint, report, canWrite }) {
  const outlook = report.result.outlook.filter(row=>row.physicalMm!==null);
  const forecast = report.result.forecast;
  const [horizon,setHorizon] = useState(outlook.at(-1)?.horizon??1);
  const [open,setOpen] = useState(false);
  const [search,setSearch] = useState(null);
  const [history,setHistory] = useState([]);
  const [saved,setSaved] = useState(null);
  const [pending,setPending] = useState(false);
  const [error,setError] = useState("");
  const url = endpoint+"/irrigation-searches";
  const reportId = report.id;
  useEffect(()=>{
    if (!open) return;
    const controller = new AbortController();
    api(url+"?report="+reportId,undefined,"GET",{signal:controller.signal})
      .then(value=>{ if (!controller.signal.aborted) setHistory(value.list??[]); })
      .catch(reason=>{ if (!controller.signal.aborted) setError(reason.message); });
    return ()=>controller.abort();
  },[url,reportId,open]);
  if (!forecast || !outlook.length) return null;
  const dates = datesFor(forecast.issuedOn,horizon);
  const budget = forecast.limits ?? forecast.balance?.input;
  if (!budget) return null;
  async function simulate(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = {
      reportId,horizon,allowedDays:form.getAll("day"),depthOptionsMm:form.getAll("depth").map(Number),
      maxApplications:Number(form.get("applications")),minimumGapDays:Number(form.get("gap")),
      waterLimitM3:Number(form.get("water")),costLimitMinor:Math.round(Number(form.get("cost"))*100),
      lowRainPercent:Number(form.get("dry")),highRainPercent:Number(form.get("wet")),
      maxWorstStressDays:Number(form.get("stress")),
    };
    setSaved(null);
    setError("");
    if (!input.depthOptionsMm.length) {setError("En az bir sulama miktarı seç.");return;}
    setPending(true);
    try {setSearch(await api(url,{ action:"simulate",input }));}
    catch (reason) {setError(reason.message);}
    finally {setPending(false);}
  }
  async function save(event) {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get("name");
    setPending(true);
    setError("");
    try {
      const { saved: entry } = await api(url,{ action:"save",name,input:search.result.input,fingerprint:search.fingerprint });
      const { list } = await api(url+"?report="+reportId);
      setHistory(list??[]);
      setSaved({ ...entry,result:search.result,input:{ synthetic:search.synthetic } });
    } catch (reason) {
      setError(reason.message);
    } finally {
      setPending(false);
    }
  }
  async function read(id,replay=false) {
    setPending(true);
    setError("");
    try {
      const { record } = await api(url+"/"+id+(replay?"?replay=true":""));
      setSearch(null);
      setSaved(record);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setPending(false);
    }
  }
  function clearResult() {
    setSearch(null);
    setSaved(null);
    setError("");
  }
  return <details className="irrigation-planner" onToggle={event=>{if(event.target===event.currentTarget) setOpen(event.currentTarget.open);}}>
    <summary><CalendarDays size={18}/> Bütçene uygun sulama takvimlerini bul</summary>
    <p>Uygun günleri ve uygulama miktarlarını seç. AgroMax, aynı tarlada üç hava koşuluyla su, drenaj ve stres yükünü hesaplar.</p>
    {canWrite && <form onSubmit={simulate} onChange={clearResult}>
      <label>Tahmin süresi<select value={horizon} disabled={pending} onChange={event=>setHorizon(Number(event.target.value))}>
        {outlook.map(row=><option key={row.horizon} value={row.horizon}>{row.horizon} gün</option>)}
      </select></label>
      <fieldset key={horizon} disabled={pending}><legend>Sulamaya uygun günler</legend>
        <div className="irrigation-options">{dates.map(day=><label key={day}>
          <input name="day" type="checkbox" value={day} defaultChecked/> {shortDate.format(new Date(day))}
        </label>)}</div>
        <div className="irrigation-settings">
          <label>En çok uygulama<input type="number" name="applications" min="0" max={horizon} defaultValue={Math.min(horizon,2)} required/></label>
          <label>Uygulamalar arası en az gün<input type="number" name="gap" min="1" max="7" defaultValue="2" required/></label>
          <label>En çok stres günü hedefi<input type="number" name="stress" min="0" max={horizon} defaultValue="0" required/></label>
        </div>
      </fieldset>
      <fieldset disabled={pending}><legend>Tek uygulamada denenebilecek su miktarları</legend>
        <div className="irrigation-options">{[5,10,15,20,25,30,40,50].map(mm=><label key={mm}>
          <input name="depth" type="checkbox" value={mm} defaultChecked={[10,20,30].includes(mm)}/> {mm} mm
        </label>)}</div>
      </fieldset>
      <div className="irrigation-settings">
        <label>Su bütçesi (m³)<input type="number" name="water" min="0" max={budget.maxVolumeM3} step="any" defaultValue={budget.maxVolumeM3} required disabled={pending}/></label>
        <label>Maliyet bütçesi (₺)<input type="number" name="cost" min="0" max={budget.maxCostMinor/100} step=".01" defaultValue={budget.maxCostMinor/100} required disabled={pending}/></label>
      </div>
      <details><summary>Alternatif yağış varsayımları</summary>
        <div className="irrigation-settings">
          <label>Kuru durumda tahmin yağışının payı (%)<input type="number" name="dry" min="0" max="100" defaultValue="50" required disabled={pending}/></label>
          <label>Yağışlı durumda tahmin yağışının payı (%)<input type="number" name="wet" min="100" max="150" defaultValue="125" required disabled={pending}/></label>
        </div>
      </details>
      <button type="submit" disabled={pending}><Search size={17}/> Takvimleri karşılaştır</button>
    </form>}
    {pending && <p role="status">Takvim ve hava koşulları hesaplanıyor…</p>}
    {error && <p role="alert">{error}</p>}
    {search && !saved && <>
      <SearchResult value={search}/>
      {canWrite && <form onSubmit={save}>
        <label>Çalışma adı<input name="name" minLength={3} maxLength={100} required/></label>
        <button type="submit" disabled={pending}>Bu çalışmayı kaydet</button>
      </form>}
    </>}
    {saved && <>
      <h4>{saved.name}</h4>
      {saved.currentGeometry===false && <p>Önceki parsel sınırı için kayıtlı çalışma.</p>}
      <SearchResult value={{ result:saved.result,synthetic:saved.input.synthetic }}/>
      <button type="button" disabled={pending} onClick={()=>read(saved.id,true)}>Aynı girdilerle doğrula</button>
      {saved.replayVerified!=null && <p role="status">{saved.replayVerified?"Sabit girdilerle aynı sonuç üretildi.":"Yeniden hesaplama kayıtla eşleşmedi."}</p>}
      <IrrigationFollowUp key={saved.id} endpoint={url} id={saved.id} canWrite={canWrite}/>
    </>}
    {history.length>0 && <details><summary>Bu tahminle yapılan kayıtlı çalışmalar</summary><ul>
      {history.map(row=><li key={row.id}><button type="button" className="text-button" disabled={pending} onClick={()=>read(row.id)}>
        {row.name} · {row.horizon} gün
      </button></li>)}
    </ul></details>}
  </details>;
}
