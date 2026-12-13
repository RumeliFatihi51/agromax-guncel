import { useEffect,useState } from "react";
import { Activity,RotateCw } from "lucide-react";
import { api } from "../../api";

const format=new Intl.NumberFormat("tr-TR",{maximumFractionDigits:2});
const mm=value=>typeof value==="number" ? format.format(value)+" mm" : "Kayıt yok";
const signed=value=>typeof value==="number" ? (value>0?"+":"")+mm(value) : "Hesaplanmadı";
const states={
  fixture:"Eğitim verisi için saha hatası hesaplanmaz.",
  waiting:"Ölçüm günü tamamlandığında saha karşılaştırması yapılabilir.",
  missing_irrigation:"Uygulanan sulama kaydı eksik. Sulama yapılmayan günleri de sıfır olarak kaydet.",
  missing_profile:"Eşleşen gün için kök bölgesinin tamamını kapsayan bir nem ölçümü gerekli.",
  different_calendar:"Kaydedilen sulama günleri veya miktarları bu çalışmadaki takvimlerden farklı.",
  matched:"Takvim, günlük sulama kaydı ve kök bölgesi ölçümü eşleşti.",
  matched_missing_weather:"Saha ölçümü eşleşti. Gerçekleşen hava tamamlanınca hava etkisi ayrıca hesaplanabilir.",
};
const objectives={
  baseline:"Kayıtlı plan",robust:"En az stres",water:"En az su",drainage:"En az drenaj",
};

function Evaluation({value}) {
  const {result}=value;
  const {score}=result;
  return <article className="irrigation-outcome">
    <p><strong>{result.mode==="forward"?"Ölçümden önce kaydedilmiş plan":"Geçmiş koşulları inceleyen plan"}</strong> · {result.targetDay}</p>
    <p>{states[result.status]}</p>
    {result.issues.bridgeDifferent && <p>Hava tahminiyle tamamlanan başlangıç gününde kayıtlı sulama var. Başlangıç koşulları eşleşmiyor.</p>}
    {!!result.matches.length && <p>Eşleşen takvim · {result.matches.map(row=>row.objectives.map(item=>objectives[item]).join(", ")).join(" / ")}</p>}
    {score && <dl className="irrigation-summary">
      <div><dt>Arşivdeki hava ile model</dt><dd>{mm(score.expectedMm)}</dd></div>
      <div><dt>Tam kök profili ölçümü</dt><dd>{mm(score.observedMm)}</dd></div>
      <div><dt>İlk model farkı</dt><dd>{signed(score.forecastResidualMm)}</dd></div>
      <div><dt>Gerçekleşen hava ile model</dt><dd>{mm(score.actualWeatherMm)}</dd></div>
      <div><dt>Hava değişince hesaplanan fark</dt><dd>{signed(score.weatherShiftMm)}</dd></div>
      <div><dt>Hava güncellendikten sonraki model farkı</dt><dd>{signed(score.afterWeatherResidualMm)}</dd></div>
    </dl>}
    {score && <p>Karşılaştırma boyunca başlangıç su açığı {mm(score.sameInitialMm)} olarak tutuldu.</p>}
    {result.daily.length>0 && <details>
      <summary>Günlük sulama, hava ve kaynak kayıtları</summary>
      <div className="intel-table-scroll"><table>
        <thead><tr><th scope="col">Tarih</th><th scope="col">Uygulanan su</th><th scope="col">Tahmin yağışı</th>
          <th scope="col">Etkili yağış</th><th scope="col">Tahmini ET₀</th><th scope="col">Gerçekleşen ET₀</th></tr></thead>
        <tbody>{result.daily.map(day=><tr key={day.day}><th scope="row">{day.day}</th><td>{mm(day.appliedMm)}</td>
          <td>{mm(day.expectedRainMm)}</td><td>{mm(day.actualRainMm)}</td><td>{mm(day.expectedEt0Mm)}</td><td>{mm(day.actualEt0Mm)}</td></tr>)}</tbody>
      </table></div>
      <ul className="irrigation-source-list">
        {result.sources.rootProfile && <li>Kök profili · {result.sources.rootProfile}</li>}
        {result.sources.irrigation.map(id=><li key={id}>Sulama · {id}</li>)}
        {result.sources.weather.map(id=><li key={id}>Meteoroloji · {id}</li>)}
      </ul>
    </details>}
  </article>;
}

export default function IrrigationFollowUp({ endpoint,id,canWrite }) {
  const url=endpoint+"/"+id+"/follow-ups";
  const [open,setOpen]=useState(false);
  const [state,setState]=useState(null);
  const [selection,setSelection]=useState("");
  const [failure,setFailure]=useState("");
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    if (!open) return;
    const ctl=new AbortController();
    api(url,undefined,"GET",{signal:ctl.signal}).then(value=>{
      if (!ctl.signal.aborted) {setState(value);setFailure("");}
    }).catch(error=>{if (!ctl.signal.aborted) setFailure(error.message);});
    return ()=>ctl.abort();
  },[url,open]);
  async function refresh() {
    setBusy(true);
    setFailure("");
    try {setState(await api(url,{}));setSelection("");}
    catch(error) {setFailure(error.message);}
    finally {setBusy(false);}
  }
  const report=state?.reports.find(row=>row.id===selection)??state?.reports[0];
  return <details className="irrigation-followup" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><Activity size={17}/> Uygulama sonrası saha sonucu</summary>
    <p>Gerçekleşen sulama takvimi, hava ve kök profili son modele bağlanır. Kayıtlar tamamlandıkça önceki değerlendirmeler arşivde kalır.</p>
    {canWrite && state?.currentGeometry && <button type="button" disabled={busy} onClick={refresh}><RotateCw size={16}/> Saha kayıtlarıyla karşılaştır</button>}
    {busy && <p role="status">Saha ve hava kaynakları eşleştiriliyor…</p>}
    {failure && <p role="alert">{failure}</p>}
    {state && !report && <p>Bu takvim için henüz saha karşılaştırması yapılmadı.</p>}
    {state?.reports?.length>1 && <label>Kaydedilmiş değerlendirme<select value={report.id} onChange={event=>setSelection(event.target.value)}>
      {state.reports.map(row=><option key={row.id} value={row.id}>{new Date(row.cutoff).toLocaleString("tr-TR")}</option>)}
    </select></label>}
    {report && <Evaluation value={report}/>}
  </details>;
}
