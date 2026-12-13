import { useState } from "react";
import { api } from "../../api";

const dateToday=()=>new Date().toISOString().slice(0,10);
const percent=value=>typeof value==="number" ? "%"+new Intl.NumberFormat("tr-TR",{maximumFractionDigits:1}).format(value*100) : "—";
const trialStatus={collecting:"Saha sonuçları birikiyor",no_improvement:"Aday saha sınamasında gerekli iyileşmeyi göstermedi",review_ready:"Saha sonuçları uzman incelemesine hazır"};
const root="v1/field-learning/trials";

export function TrialAuditForm({ fieldId,audit,canWrite,onRefresh }) {
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState(null);
  const today=dateToday();
  const latestAllowed=audit.reviewThrough<today ? audit.reviewThrough : today;
  async function submit(event) {
    event.preventDefault();
    const values=new FormData(event.currentTarget);
    setBusy(true);
    setMessage(null);
    try {
      await api("v1/fields/"+fieldId+"/learning/trial-visits",{predictionId:audit.id,day:values.get("day"),
        outcome:values.get("outcome"),note:values.get("note")});
      onRefresh();
    } catch(error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  return <details>
    <summary>İleriye dönük saha kontrolü · {audit.sceneDay}</summary>
    <p>Gözlem günleri {audit.reviewFrom} – {audit.reviewThrough}. Parselde gözle görülür örtü gerilemesi olup olmadığını kaydet.</p>
    {audit.reported ? <p role="status">Bu kontrol için saha sonucun kaydedildi.</p> : today<audit.reviewFrom ?
      <p>Saha sonucu {audit.reviewFrom} tarihinden itibaren kaydedilebilir.</p> : canWrite && <form onSubmit={submit}>
        <label>Saha tarihi<input type="date" name="day" required min={audit.reviewFrom} max={latestAllowed} defaultValue={latestAllowed}/></label>
        <label>Saha sonucu<select name="outcome" required defaultValue="">
          <option value="">Sonucu seç</option><option value="confirmed">Gerileme gözlendi</option><option value="not_observed">Gerileme gözlenmedi</option>
          <option value="inconclusive">Sonuç belirsiz</option>
        </select></label>
        <label>Gözlem ve belirti notu<textarea name="note" minLength={8} maxLength={1200} required/></label>
        <button type="submit" disabled={busy}>Saha kontrolünü kaydet</button>
      </form>}
    {message && <p role="alert">{message}</p>}
  </details>;
}

export function TrialReport({ experiment,onOpen }) {
  const [data,setData]=useState(null);
  const [busy,setBusy]=useState(false);
  const [failure,setFailure]=useState("");
  const trial=data?.trial;
  const report=trial?.metrics;
  const active=trial?.state==="active";
  async function load() {
    try { setData(await api(root)); setFailure(""); }
    catch(error) { setFailure(error.message); }
  }
  async function execute(event) {
    event.preventDefault();
    setBusy(true);
    setFailure("");
    try {
      if (active) await api(root+"/"+trial.id+"/stop",{});
      else {
        const reason=new FormData(event.currentTarget).get("reason");
        await api(root,{experimentId:experiment.id,reason});
      }
      await load();
    } catch(error) { setFailure(error.message); }
    finally { setBusy(false); }
  }
  return <details onToggle={event=>{if (event.currentTarget.open) { load(); onOpen(); }}}>
    <summary>İleriye dönük model sınaması</summary>
    {!data && !failure && <p role="status">İzleme raporu alınıyor…</p>}
    {failure && <p role="alert">{failure}</p>}
    {data && !trial && <p>Bu işletmede henüz bir ileriye dönük model sınaması başlatılmadı.</p>}
    {trial && <>
      <p><strong>{trialStatus[report.status]}</strong> · {active ? "İzleme açık" : "İzleme kapatıldı"} · Aday {trial.experimentId.slice(0,8)}</p>
      {report.spatial && <p>{report.spatial.groups} coğrafi grup · {report.spatial.gapM/1000} km tampon · Konumu eksik {report.spatial.missingFootprint}</p>}
      <p>Kontrol istendi {report.counts.requested} · Süresi dolan {report.counts.matured} · Sonucu alınan {report.counts.reviewed} · Sonuç oranı {percent(report.counts.completeRate)}</p>
      {report.counts.matured>0 && <p>Uyarı verilen kontrollerde dönüş {percent(report.responseByRule[0].rate)} · Uyarı verilmeyenlerde dönüş {percent(report.responseByRule[1].rate)}</p>}
      {report.counts.conflict>0 && <p>Çelişkili saha sonuçları nedeniyle {report.counts.conflict} olay karşılaştırmaya katılmadı.</p>}
      {!!report.counts.reviewed && <div className="intel-table-scroll"><table>
        <thead><tr><th scope="col">Yöntem</th><th scope="col">Yanlış alarm</th><th scope="col">Kaçırılan olay</th><th scope="col">Dengeli hata</th></tr></thead>
        <tbody>{[["Mevcut kural",report.current],["Sabit aday",report.candidate]].map(([title,values])=><tr key={title}>
          <th scope="row">{title}</th><td>{percent(values.falseAlarm)}</td><td>{percent(values.miss)}</td><td>{percent(values.balancedError)}</td>
        </tr>)}</tbody>
      </table></div>}
      {report.truncated && <p>Rapor örnek sınırına ulaştı. Bu verilerle yayın değerlendirmesi açılamaz.</p>}
      {active && <form onSubmit={execute}><button type="submit" disabled={busy}>Yeni kontrol davetlerini durdur</button></form>}
    </>}
    {data && !active && experiment?.status==="review_ready" && experiment?.report?.diagnostics?.spatial && <form onSubmit={execute}>
      <label>İzlemeye alma gerekçesi<textarea name="reason" minLength={8} maxLength={500} required/></label>
      <button type="submit" disabled={busy}>Adayı saha sınamasına al</button>
    </form>}
    <p>Parsel ve zaman aralığına göre seçilen saha kontrolleri adayın kararından bağımsızdır. Etkin uyarılar mevcut kuralla çalışır.</p>
  </details>;
}
