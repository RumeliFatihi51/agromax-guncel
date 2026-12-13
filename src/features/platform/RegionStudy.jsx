import { useState } from "react";
import { api } from "../../api";

const endpoint = "v1/field-learning/region-models";
const percent = value => typeof value === "number" ?
  new Intl.NumberFormat("tr-TR",{style:"percent",maximumFractionDigits:1}).format(value) : "—";
const date = value => new Date(value).toLocaleString("tr-TR");
const decisionLabel = { activate:"Gölge izlemeye alındı",pause:"Yeni kontrol seçimi durduruldu",rollback:"Önceki modele dönüldü" };

function ModelMetrics({ baseline,candidate,label }) {
  return <div className="intel-table-scroll"><table aria-label={label}>
    <thead><tr><th scope="col">Yöntem</th><th scope="col">Dengeli hata</th><th scope="col">Yanlış alarm</th><th scope="col">Kaçırılan olay</th></tr></thead>
    <tbody>{[["NDVI eşik kuralı",baseline],["Bölge adayı",candidate]].map(([name,row])=>
      <tr key={name}><th scope="row">{name}</th><td>{percent(row.balancedError)}</td><td>{row.alarms}</td><td>{row.misses}</td></tr>)}</tbody>
  </table></div>;
}

function Monitoring({ monitoring }) {
  if (!monitoring) return null;
  const { closed, recent, prior } = monitoring;
  return <section className="regional-monitoring" aria-label="Bölge modeli izlemesi">
    <h5>Yeni saha kontrollerinin sonucu</h5>
    <p role="status">{{ collecting:"Bağımsız saha sonuçları birikiyor.",watching:"Son dönemde inceleme eşiği aşılmadı.",
      review:"Son dönemde hata yükseldi. Model kararını ve aynı yöntemle yapılan ölçümleri incele." }[monitoring.state]}</p>
    <p>{closed.requested} süresi kapanan kontrol · {closed.received} ölçümü gelen · {monitoring.unclosed} süre içinde</p>
    <p>{closed.comparable} karşılaştırılabilir kontrol · {closed.fields} parsel · {closed.blocks} coğrafi blok · {closed.conflicting} çelişkili sonuç · {closed.abstained} adayın karar vermediği ölçüm</p>
    {monitoring.truncated && <p>İlk 2.000 kayıt gösteriliyor. İzleme kararı için bu görünüm kısmi.</p>}
    {monitoring.composition?.comparableCohorts>0 && <p>Aynı uydu, ürün ve saha yönteminde {monitoring.composition.comparableCohorts} dönem eşleşmesi.
      {monitoring.composition.reviewCohorts>0&&" İnceleme gerektiren "+monitoring.composition.reviewCohorts+" grup var."}</p>}
    {closed.comparable > 0 && <ModelMetrics {...closed} label="Saha kontrolü hata karşılaştırması"/>}
    {closed.requested > 0 && <details><summary>Dönem ve kaynak ayrıntıları</summary>
      <div className="intel-table-scroll"><table>
        <thead><tr><th scope="col">Gruptaki ölçümler</th><th scope="col">Karşılaştırılan</th><th scope="col">Aday kapsaması</th><th scope="col">Aday hatası</th><th scope="col">Eşik hatası</th></tr></thead>
        <tbody>{[["Son 28 gün",recent],["Önceki dönem",prior],...monitoring.cohorts.map(row=>[row.cohort+" · "+row.protocol,row])].map(([label,row])=>
          <tr key={label}><th scope="row">{label}</th><td>{row.comparable}</td><td>{percent(row.candidateCoverage)}</td>
            <td>{percent(row.candidate.balancedError)}</td><td>{percent(row.baseline.balancedError)}</td></tr>)}</tbody>
      </table></div>
    </details>}
  </section>;
}

export default function RegionStudy() {
  const [value,setValue] = useState(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState(null);
  const [selected,setSelected] = useState("");
  const [preview,setPreview] = useState(null);
  async function load(event) {
    if (event.target!==event.currentTarget || !event.currentTarget.open) return;
    setBusy(true);
    setMessage(null);
    try { setValue(await api(endpoint)); }
    catch(error) { setMessage({ alert:true,text:error.message }); }
    finally { setBusy(false); }
  }
  async function act(payload) {
    setBusy(true);
    setMessage(null);
    try {
      await api(endpoint,payload);
      setValue(await api(endpoint));
      setPreview(null);
      setMessage({text:payload.action==="freeze"?"Adayın girdileri ve sınama kayıtları sürümlendi.":decisionLabel[payload.action]+"."});
    } catch(error) {
      if(error.status===409) {
        try { setValue(await api(endpoint)); } catch { /* Keep the previous view until the connection returns. */ }
      }
      setMessage({alert:true,text:error.message});
    } finally {
      setBusy(false);
    }
  }
  async function inspect() {
    if (!selected) return;
    setBusy(true);
    setMessage(null);
    try { setPreview(await api(endpoint+"/"+selected)); }
    catch(error) { setMessage({alert:true,text:error.message}); }
    finally { setBusy(false); }
  }
  const report=value?.report;
  const registry=value?.registry;
  const modelSelected=registry?.models.some(row=>row.id===selected);
  const usedPreviously=registry?.history.some(row=>row.modelId===selected);
  return <details onToggle={load} className="regional-model-registry">
    <summary>Bölge modelinin bağımsız sınaması</summary>
    <p>İki noktada aynı yöntemle ölçülen bitki örtüsü farkını karşılaştırır. Gölge izleme, yeni saha kayıtlarını beklerken çiftçi uyarıları mevcut eşik kuralıyla devam eder.</p>
    {busy && <p role="status">Saha kayıtları değerlendiriliyor…</p>}
    {message && <p role={message.alert?"alert":"status"}>{message.text}</p>}
    {report && <>
      <strong>{{needs_data:"Yeterli bağımsız saha verisi birikmedi",review_ready:"Uzman incelemesine hazır",rejected:"Aday sınama eşiğini geçemedi"}[report.status]}</strong>
      <p>{report.training} eğitim kaydı · {report.holdout} ayrılmış vaka · {report.scored} karşılaştırılabilir vaka · {report.conflicts} çelişkili ölçüm</p>
      {report.reviewedSurveys && <p>İncelenmiş sayım dosyasından {report.reviewedSurveys.training} eğitim ve {report.reviewedSurveys.holdout} ayrılmış saha kaydı.</p>}
      {report.scored>0 && <ModelMetrics {...report} label="Geçmiş saha kayıtlarında hata karşılaştırması"/>}
      {report.robustness?.support.point!=null && <details><summary>Coğrafi gruplara göre sınama</summary>
        <p>{report.robustness.support.groups} ayrı coğrafi grup · Gruplara eşit ağırlık verildiğinde dengeli hata farkı {percent(report.robustness.support.point)}.</p>
        {report.robustness.support.band && <p>Gruplar yeniden örneklendiğinde fark {percent(report.robustness.support.band.low)} – {percent(report.robustness.support.band.high)} aralığında.</p>}
        <ul>{report.robustness.bySource.map(row=><li key={row.cohort+"/"+row.protocol}>{row.cohort} · {row.protocol} ·
          {" "+row.cases} vaka ve {row.groups} grup · Hata farkı {percent(row.point)}</li>)}</ul>
      </details>}
      {report.status==="review_ready" && <button type="button" disabled={busy} onClick={()=>act({action:"freeze"})}>Girdileri dondur ve aday sürümü kaydet</button>}
    </>}
    {registry?.models.length>0 && <section aria-label="Sürümlü bölge modeli">
      <h5>Gölge izleme</h5>
      <p>{registry.activeModel ? "Seçili sürüm "+registry.activeModel.id.slice(0,8)+" · "+date(registry.current.createdAt) : "Yeni gölge kontrolü seçimi kapalı."}</p>
      <form onSubmit={event=>{
        event.preventDefault();
        const form = new FormData(event.currentTarget,event.nativeEvent.submitter);
        const action = form.get("action");
        act({ action,revision:registry.revision,reason:form.get("reason"),...(action==="pause"?{}:{modelId:selected}) });
      }}>
        <label>Kaydedilmiş aday<select value={selected} onChange={event=>{setSelected(event.target.value);setPreview(null);}}>
          <option value="">Sürüm seç</option>
          {registry.models.map(row=><option key={row.id} value={row.id}>{date(row.createdAt)} · {row.id.slice(0,8)}</option>)}
        </select></label>
        <label>Karar gerekçesi<input name="reason" required minLength={12} maxLength={500}/></label>
        <div className="regional-model-actions">
          <button type="submit" name="action" value="activate" disabled={busy||!modelSelected||registry.current?.modelId===selected}>Gölge izlemeye al</button>
          <button type="submit" name="action" value="rollback" disabled={busy||!usedPreviously||registry.current?.modelId===selected}>Önceki modele dön</button>
          <button type="submit" name="action" value="pause" disabled={busy||!registry.activeModel}>Yeni kontrolleri durdur</button>
          <button type="button" disabled={busy||!selected} onClick={inspect}>Dondurulmuş girdileri aç</button>
        </div>
      </form>
      {preview?.model && <details open>
        <summary>Model sürümü {preview.model.id.slice(0,8)}</summary>
        <p>Eğitim kesimi {date(preview.model.manifest.cutoff)} · {preview.model.manifest.evidence.training.length} kaynak · {preview.model.manifest.evidence.holdout.length} ayrılmış saha kaydı</p>
        <p className="regional-model-digest">SHA-256 {preview.model.digest}</p>
        <button type="button" onClick={()=>{
          const url=URL.createObjectURL(new Blob([JSON.stringify(preview,null,2)],{type:"application/json"}));
          const link=document.createElement("a");
          link.href=url;
          link.download="agromax-bolge-"+preview.model.id+".json";
          link.click();
          setTimeout(()=>URL.revokeObjectURL(url), 1000);
        }}>Model ve raporu indir</button>
      </details>}
      <Monitoring monitoring={preview?.monitoring??value.monitoring}/>
      {registry.history.length>0 && <details><summary>Model kararları</summary>
        <ul>{registry.history.map(row=><li key={row.id}>{date(row.createdAt)} · {decisionLabel[row.action]}{row.modelId&&" · "+row.modelId.slice(0,8)}
          <br/><small>{row.reason}</small></li>)}</ul>
      </details>}
    </section>}
  </details>;
}
