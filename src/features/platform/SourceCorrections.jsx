import { useEffect,useState } from "react";
import { FileCheck2,History } from "lucide-react";
import { api } from "../../api";
import { usePilotJob } from "./usePilotJob";

const labels={weather:"Gerçekleşen hava",forecast_weather:"Arşivlenmiş hava tahmini",
  irrigation:"Sulama kaydı",moisture:"Kök nemi ölçümü"};
const units={gross_mm:"Sulama (mm)",et0_mm:"ET₀ (mm)",effective_rain_mm:"Etkili yağış (mm)",temperature_c:"Sıcaklık (°C)",
  crop_coefficient:"Kc",moisture:"Nem (m³/m³)",top_cm:"Üst sınır (cm)",bottom_cm:"Alt sınır (cm)"};
const messages={record_kind:"Bu kayıt türünün kendi düzeltme akışını kullan.",
  synthetic:"Örnek veri için düzeltme yayımlanamaz.",
  source_workflow_required:"Bu prob kaydının ham dosyasını ve cihaz bilgilerini prob ekranından yeniden yükle.",
  original_rows_missing:"Dosya önceki kayıtların tamamını içermeli. Eksik satırları ekle.",
  same_values:"Ölçüm değerleri aynı. Değiştirdiğin satırları kontrol et.",
  forecast_release_changed:"Bir hava tahminini düzeltirken yayımlandığı günü koru.",
};
const stamp=()=>new Date().toISOString().slice(0,10);
const number=new Intl.NumberFormat("tr-TR",{maximumFractionDigits:4});
const stateLabels={queued:"Doğrulama sırasına alındı",running:"Düzeltme kaydediliyor",
  succeeded:"Yeni sürüm yayımlandı",failed:"Düzeltme kaydedilemedi",canceled:"İşlem iptal edildi"};
function download(value) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));
  const link=document.createElement("a");
  link.href=url;link.download="agromax-veri-gecmisi-"+value.source.id.slice(0,8)+".json";link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function differences({before,after}) {
  return Object.entries(after).flatMap(([key,value])=>key in units && value!==before[key] ?
    [units[key]+" "+number.format(before[key])+" → "+number.format(value)]:[]);
}

function RevisionPreview({review}) {
  const {changes}=review;
  return <div className="source-correction-preview" aria-live="polite">
    <p>{changes.counts.changed} değer değişti · {changes.counts.added} yeni satır · {changes.counts.removed} eksik satır</p>
    {!!review.issues.length&&<ul>{review.issues.map(issue=><li key={issue}>{messages[issue]??issue}</li>)}</ul>}
    {!!changes.missingKeys.length&&<details><summary>Eksik kayıtlar</summary><ul>
      {changes.missingKeys.map(key=><li key={key}>{key.replaceAll("/"," · ")}</li>)}
    </ul></details>}
    {!!changes.differences.length&&<details><summary>Önceki ve düzeltilmiş değerler</summary>
      <div className="intel-table-scroll"><table><thead><tr><th scope="col">Gün veya katman</th><th scope="col">Değişiklik</th></tr></thead>
        <tbody>{changes.differences.map(item=><tr key={item.key}><th scope="row">{item.key.replaceAll("/"," · ")}</th>
          <td>{differences(item).join(" · ")}</td></tr>)}</tbody></table></div>
    </details>}
  </div>;
}

export default function SourceCorrections({endpoint,report,canWrite,onSaved}) {
  const url=endpoint+"/source-corrections";
  const season=report.season;
  const [open,setOpen]=useState(false);
  const [registry,setRegistry]=useState(null);
  const [selection,setSelection]=useState("");
  const [lineage,setLineage]=useState(null);
  const [preview,setPreview]=useState(null);
  const [job,setJob]=useState(null);
  const [revision,setRevision]=useState(0);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  usePilotJob(job,setJob,async()=>{
    setRevision(value=>value+1);
    await onSaved();
  });
  useEffect(()=>{
    if (!open)return;
    const ctl=new AbortController();
    api(url+"?season="+season,undefined,"GET",{signal:ctl.signal}).then(value=>{
      if(!ctl.signal.aborted)setRegistry(value);
    }).catch(error=>{if(!ctl.signal.aborted)setError(error.message);});
    return ()=>ctl.abort();
  },[open,url,season,revision]);

  async function inspect(event) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    setPending(true);setPreview(null);setError("");
    try {
      const file=form.get("csv");
      if(!file?.size||file.size>200000)throw new Error("200 KB veya daha küçük bir CSV dosyası seç.");
      const input={previousId:selection,season,geometryVersion:report.geometry,csv:await file.text(),
        source:form.get("source"),measurementMethod:form.get("method"),reason:form.get("reason"),
        observedOn:form.get("day"),permissionConfirmed:form.get("consent")==="on"};
      const {review}=await api(url,{mode:"check",...input});
      setPreview({input,review});
    }catch(error){setError(error.message);}
    finally{setPending(false);}
  }
  async function publish() {
    setPending(true);setError("");
    try {
      const {job}=await api(url,{mode:"save",...preview.input,checkedDigest:preview.review.digest});
      setJob(job);setPreview(null);
      if(job.state==="succeeded"){setRevision(value=>value+1);await onSaved();}
    }catch(error){setError(error.message);}
    finally{setPending(false);}
  }
  async function inspectLineage(id) {
    setPending(true);setError("");
    try{setLineage(await api(url+"/"+id+"?season="+season));}
    catch(error){setError(error.message);}
    finally{setPending(false);}
  }
  const busy=pending||["queued","running"].includes(job?.state);
  const source=registry?.sources.find(item=>item.id===selection);
  return <details id="pilot-source-correction" className="source-correction" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><History size={17}/> Hava ve saha verisi sürümleri</summary>
    <p>Bir kaydı düzeltirken önceki satırları yeni dosyada koru. Geçmiş kararlar, hesaplandıkları veri sürümüyle açılmaya devam eder.</p>
    {open&&!registry&&!error&&<p role="status">Veri sürümleri alınıyor…</p>}
    {error&&<p role="alert">{error}</p>}
    {registry?.sources.length===0&&<p>Bu sezon için düzeltmeye açık veri kaydı bulunamadı.</p>}
    {registry?.sources.length>0&&<label>Veri sürümü<select disabled={busy} value={selection} onChange={event=>{
      setSelection(event.target.value);setPreview(null);setLineage(null);
    }}>
      <option value="">Kayıt seç</option>
      {registry.sources.map(item=><option key={item.id} value={item.id}>{labels[item.kind]} · {item.source} · {item.observedOn}
        {item.replacedBy?" · Önceki sürüm":""}</option>)}
    </select></label>}
    {source&&<div className="source-correction-actions">
      <button type="button" onClick={()=>inspectLineage(source.id)} disabled={busy}>Kaynak ve değişiklik geçmişini aç</button>
      {source.replacedBy&&<small>Bu dosyanın daha yeni sürümü var.</small>}
    </div>}
    {canWrite&&source&&!source.replacedBy&&<form key={source.id} onSubmit={inspect} onChange={()=>setPreview(null)}>
      <label>Düzeltilmiş CSV dosyası<input name="csv" type="file" accept=".csv,text/csv" required disabled={busy}/></label>
      <div className="irrigation-settings">
        <label>Kaynağın adı<input name="source" maxLength={160} defaultValue={source.source} required disabled={busy}/></label>
        <label>Ölçüm veya üretim yöntemi<input name="method" maxLength={160} defaultValue={source.method} required disabled={busy}/></label>
        <label>Kaynak gözlem tarihi<input type="date" name="day" max={stamp()} defaultValue={source.observedOn}
          readOnly={source.kind==="forecast_weather"} required disabled={busy}/></label>
      </div>
      <label>Düzeltme gerekçesi<textarea name="reason" minLength={12} maxLength={700} required disabled={busy}/></label>
      <label className="water-pilot-consent"><input name="consent" type="checkbox" required disabled={busy}/> Düzeltilen dosyayı kullanma iznim var.</label>
      <button type="submit" disabled={busy}><FileCheck2 size={16}/> Değişiklikleri karşılaştır</button>
    </form>}
    {preview&&<><RevisionPreview review={preview.review}/>
      {preview.review.ready&&<button type="button" disabled={busy} onClick={publish}>Düzeltilen sürümü kaydet</button>}</>}
    {job&&<p role="status">{stateLabels[job.state]}{job.error?.message&&" · "+job.error.message}</p>}
    {lineage&&<section aria-label="Kaynak sürüm geçmişi" className="source-correction-preview">
      <p>{lineage.source.metadata.source} · {lineage.source.rows.length} satır · {lineage.source.metadata.observedOn}</p>
      {lineage.links.length? <ol>{lineage.links.map(link=><li key={link.id}>{new Date(link.publishedAt).toLocaleString("tr-TR")} · {link.reason}
        <p>{link.previousId.slice(0,8)} → {link.replacementId.slice(0,8)} · {link.affectedDays.length} gün etkilendi.</p></li>)}</ol>
      :<p>Bu kayıt için sürüm değişikliği bulunmuyor.</p>}
      {lineage.truncated&&<p>En yakın 64 veri sürümü gösteriliyor.</p>}
      <button type="button" onClick={()=>download(lineage)}>Sürüm kayıtlarını indir</button>
    </section>}
  </details>;
}
