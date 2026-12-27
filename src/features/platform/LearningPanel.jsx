import "./environment-desk.css";
import RegionStudy from "./RegionStudy";
import FieldworkDesk from "./FieldworkDesk";
import LearningUpdates from "./LearningUpdates";
import RegionFieldVisit from "./RegionFieldVisit";
import { useEffect, useState } from "react";
import { Activity, ArrowUpRight, Compass, RotateCw } from "lucide-react";
import { api } from "../../api";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import SpatialEvidence from "./SpatialEvidence";
import { TrialAuditForm,TrialReport } from "./LearningTrial";
import WaterPilot from "./WaterPilot";
import CropProtocols from "./crop-intelligence/CropProtocols";
import { text as cropText } from "./crop-intelligence/presentation";
import "./crop-intelligence/crop-intelligence.css";
import { RegionalEvidence } from "./RegionalIntelligence";
import ZoneTwinDesk from "./zone-twin/ZoneTwinDesk";
import "./learning-panel.css";

const ratings = { inspect: "Saha kontrolü öneriliyor", monitor: "İzlemeye devam et", needs_data: "Yeni gözlem gerekli" };
const actions = {
  inspect_vegetation: "Tarlada bitki örtüsünün zayıf göründüğü yerleri kontrol et. Gözlemini bu değerlendirmeye ekle.",
  continue_observation: "Son geçerli gözlemlerde inceleme eşiği aşılmadı. Yeni uydu görüntüsü geldikçe seyri izle.",
  collect_observations: "Bu parsel için yeterli yakın tarihli, karşılaştırılabilir uydu gözlemi bulunmuyor.",
};
const hypothesisTitles = { water_context: "Su durumu", seasonal_context: "Sezonun olağan seyri", observation_quality: "Görüntü kalitesi" };
const hypothesisStates = {
  supported: "Eşzamanlı NDMI düşüşü var", unresolved: "Ek gözlem gerekli", compatible: "Geçmiş sezonlarla uyumlu",
  counter_signal: "Eşzamanlı NDMI düşüşü görülmedi",
  review: "Kapsamı incele", partially_checked: "Geçerli piksel kapsamı kontrol edildi",
};
const fieldSource = { rain: "NASA POWER · bölgesel yağış", irrigation: "Uygulanmış sulama", moisture: "Toprak nemi · kullanıcı kaydı" };
const fmt = value => typeof value === "number" ? new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 3 }).format(value) : "—";
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "UTC" }).format(new Date());
const asPercent = value => value === null ? "—" : "%" + fmt(value * 100);
const experimentStatus = { needs_data: "Bağımsız doğrulama için veri birikiyor", rejected: "Aday doğrulama eşiğini geçemedi",
  review_ready: "Aday uzman incelemesine hazır" };

function ExperimentReport({ value, reload }) {
  const experiment = value?.experiment;
  const report = experiment?.report;
  const spatial = report?.diagnostics?.spatial;
  return <details onToggle={event=>{if (event.currentTarget.open) reload();}}>
    <summary>Model deneyleri ve doğrulama</summary>
    {!value ? <p role="status">Deney raporu alınıyor…</p> : value.error ? <p role="alert">{value.error}</p>
      : !report ? <p>İşçi ilk model taramasını henüz tamamlamadı.</p> : <>
        <p><strong>{experimentStatus[experiment.status]}</strong> · {experiment.method}</p>
        <p>Eğitimde {report.diagnostics.trainCount} kayıt ve {report.diagnostics.trainFields} parsel. Bağımsız sınamada {report.diagnostics.testCount} kayıt ve {report.diagnostics.testFieldSeasons} parsel-sezon.</p>
        {spatial && <p>Eğitimde {spatial.trainGroups}, sınamada {spatial.testGroups} coğrafi grup · {spatial.gapM/1000} km tampon · Tamponda {spatial.bufferedTrainingEpisodes}, konumu eksik {spatial.unlocatedEpisodes}, blok değiştiren {spatial.relocatedEpisodes} kayıt.</p>}
        {report.diagnostics.conflicts > 0 && <p>Çelişen saha sonuçları nedeniyle {report.diagnostics.conflicts} olay eğitim dışında tutuldu.</p>}
        {report.candidate && <div className="intel-table-scroll"><table>
          <thead><tr><th scope="col">Yöntem</th><th scope="col">Yanlış alarm</th><th scope="col">Kaçırılan olay</th><th scope="col">Dengeli hata</th></tr></thead>
          <tbody>{[["Mevcut kural",report.baseline],["Aday model",report.candidate]].map(([label,metrics])=><tr key={label}>
            <th scope="row">{label}</th><td>{asPercent(metrics.falseAlarm)}</td><td>{asPercent(metrics.miss)}</td><td>{asPercent(metrics.balancedError)}</td>
          </tr>)}</tbody>
        </table></div>}
        <p>Gözlem hedefi, sahada fark edilen bitki örtüsü gerilemesi. İşletmenin etkin uyarı yöntemi mevcut kuralla çalışır.</p>
      </>}
  </details>;
}

export default function LearningPanel({ fieldId, geometry, canWrite, onNavigate, cropSelection, onFilizVisual, standalone=false }) {
  const [cropOpen,setCropOpen]=useState(false);
  const showCrop=cropSelection?.metric==="crop-profile";
  useEffect(()=>{if(showCrop&&!cropSelection?.analysis)document.getElementById("crop-profile-desk")?.scrollIntoView({block:"start"});},
    [showCrop,cropSelection?.analysis]);
  const revision = useWorkspaceSync();
  const [data,setData] = useState(null);
  const [failure,setFailure] = useState("");
  const [busy,setBusy] = useState(false);
  const [refresh,setRefresh] = useState(0);
  const [regionTarget,setRegionTarget] = useState(null);
  const targetJob = cropSelection?.analysis;
  const targetRegion = cropSelection?.region;
  const targetMetric = cropSelection?.metric;
  useEffect(() => {
    if (targetMetric !== "decision-area" || !targetJob || !targetRegion) return;
    setRegionTarget({ job: targetJob, id: /^\d+$/.test(targetRegion) ? Number(targetRegion) : targetRegion });
    const target = document.getElementById("learning-spatial-evidence");
    if (target) { target.open = true; target.scrollIntoView({ block: "start" }); }
  }, [targetJob, targetRegion, targetMetric, data]);
  const [zoneSource,setZoneSource] = useState(null);
  const [past,setPast] = useState(null);
  const [receipt,setReceipt] = useState("");
  const [experiment,setExperiment] = useState(null);
  const [available,setAvailable] = useState(true);
  const url = "v1/fields/" + fieldId + "/learning";
  const linkedRun = targetMetric === "learning-run" ? targetJob : null;
  useEffect(() => {
    if (!linkedRun) return;
    const controller = new AbortController();
    api(url + "/runs/" + encodeURIComponent(linkedRun), undefined, "GET", { signal: controller.signal })
      .then(value => {
        if (controller.signal.aborted) return;
        setPast(value.run ?? null);
        document.getElementById("field-learning-panel")?.scrollIntoView({ block: "start" });
      })
      .catch(error => { if (!controller.signal.aborted) setFailure(error.message); });
    return () => controller.abort();
  }, [url, linkedRun]);
  useEffect(() => {
    const request=new AbortController();
    api(url,undefined,"GET",{signal:request.signal}).then(value => {
      if (!request.signal.aborted) { setFailure(""); setData(value); }
    }).catch(error => {
      if (request.signal.aborted) return;
      if (error.status === 404) setAvailable(false);
      else setFailure(error.message);
    });
    return () => request.abort();
  },[url,revision,refresh]);

  async function submit(command, body) {
    setBusy(true);
    setFailure("");
    try {
      await api(url + "/" + command,body);
      if (command === "feedback") setReceipt(data?.run?.result.indices.NDVI.latest?.day ?? "");
      setRefresh(n=>n+1);
    } catch(error) { setFailure(error.message); }
    finally { setBusy(false); }
  }
  async function openHistory(id) {
    setBusy(true);
    setFailure("");
    try { setPast((await api(url + "/runs/" + id)).run); }
    catch(error) { setFailure(error.message); }
    finally { setBusy(false); }
  }
  if (!available || data?.enabled === false) return standalone?<p role="status">Bu işletmede Tarla Zekâsı etkin değil.</p>:null;
  const run = past ?? data?.run;
  const result = run?.result;
  const reported = !!result?.indices.NDVI.latest && receipt === result.indices.NDVI.latest.day;
  async function loadExperiment() {
    try { setExperiment(await api("v1/field-learning/experiments")); }
    catch(error) { setExperiment({error:error.message}); }
  }
  const indexCards=result&&<div className="learning-indices">{Object.entries(result.indices).map(([name,index])=><article key={name} data-index={name}>
       <div className="learning-spectral-track" role="img" aria-label={name+" indeks aralığı: -1 ile 1"}><div className="learning-spectral-axis"><span>−1</span><span>0</span><span>1</span></div>
         <div className="learning-spectral-bar">{Number.isFinite(index.latest?.mean)&&<i style={{left:((Math.max(-1,Math.min(1,index.latest.mean))+1)*50)+"%"}} title={fmt(index.latest.mean)}/>}</div></div>
        <h4>{name} <span>{fmt(index.latest?.mean)}</span></h4>
        <p>{index.latest?.day ?? "Geçerli gözlem yok"} · {index.coverage !== null ? "%" + fmt(index.coverage*100) + " kapsama" : "Kapsama bilinmiyor"}</p>
        <dl><div><dt>14 güne ölçeklenen eğilim</dt><dd>{fmt(index.recentChange)}</dd></div>
          <div><dt>Benzer sezonlardan fark</dt><dd>{fmt(index.reference?.deviation)}{index.reference && " · " + index.reference.seasons.length + " sezon"}</dd></div></dl>
        {index.forecast.some(row=>row.estimate!==null) && <p>{index.latest.day} gözleminden deneysel öngörü · {index.forecast.filter(row=>row.estimate!==null).map(row=>row.horizon + " gün " + fmt(row.estimate)).join(" · ")}</p>}
      </article>)}</div>;
  return <section id="field-learning-panel" className="field-learning-panel" aria-label="Öğrenen Tarla Zekâsı">
    {data?.environment?.cube&&<aside className="environment-inline-evidence">
      <strong>Veri Birleştirme Küpü · karar kanıtı</strong>
      <p>Kesit {data.environment.cube.summary.asOf?.slice(0,10)} · {data.environment.cube.summary.synthetic?"Örnek parsel · ":""}{data.environment.cube.summary.channels.filter(row=>row.value!=null).length} ölçü katmanı.</p>
      {data.environment.cube.summary.channels.filter(row=>row.value!=null).map(row=><p key={row.channel}>{row.channel} · {row.value} ± {row.sigma}{row.support==="point"?" · nokta ölçümü":""}</p>)}
      <p>Bu özet aday kalibrasyon katsayılarına otomatik yazılmaz.</p>
      <button type="button" className="secondary" onClick={()=>onNavigate?.("data-cube",fieldId)}>Kaynakları incele</button>
    </aside>}
    <header>
      <div><p><Activity size={16}/> Öğrenen Tarla Zekâsı</p><h3>{result ? ratings[result.rating] : "Parselin gelişim değerlendirmesi"}</h3>
      {result && <p>{actions[result.action]}</p>}</div>
      {canWrite && !past && <button type="button" disabled={busy || !data?.enabled} onClick={()=>submit("assess",{})}><RotateCw size={16}/> Yeniden değerlendir</button>}
      {past && <button type="button" onClick={()=>setPast(null)}>Güncel değerlendirmeye dön</button>}
    </header>
    {standalone&&<div className="calibration-bench">
      <div className="calibration-ladder" aria-label="Kalibrasyon iş akışı">
        <div><strong>Uydu gözlemi</strong><span>{result?.indices.NDVI.latest?.day??"Geçerli ölçüm bekleniyor"}</span></div>
        <div><strong>Fizik referansı</strong><span>FAO-56 · Kök bölgesi su dengesi</span></div>
        <div><strong>Yerel aday</strong><span>{result?.candidate?ratings[result.candidate.assessment]:"Aday değerlendirmesi bekleniyor"}</span></div>
      </div>
      {result&&indexCards}
    </div>}
    {failure && <p role="alert">{failure}</p>}
    {data?.interrupted && !past && <p role="status">Son otomatik kontrol yarıda kaldı. Kayıtlı değerlendirme korunuyor ve işçi yeniden deneyecek.</p>}
    {!data && !failure && <p role="status">Değerlendirme geçmişi alınıyor…</p>}
    {!past&&data?.enabled&&<RegionalEvidence {...{fieldId,onNavigate}}/>}
    {!past && <LearningUpdates status={data?.reassessment} onRun={openHistory}/>}
    {!past&&data?.enabled&&<details id="crop-profile-desk" className="crop-research-wrap" open={cropOpen||showCrop&&!cropSelection?.analysis}
      onToggle={event=>{if(event.target===event.currentTarget)setCropOpen(event.currentTarget.open);}}>
      <summary>{cropText("Ürün araştırması ve bağımsız sınama","Crop research and independent validation")}</summary>
      <CropProtocols open={cropOpen||showCrop&&!cropSelection?.analysis} canManage={data.canReviewModels} onNavigate={onNavigate}/>
    </details>}
    {standalone&&data?.enabled&&!past&&<ZoneTwinDesk key={"zones-"+fieldId} {...{fieldId,geometry,canWrite,onNavigate,standalone}}
      onFilizVisual={onFilizVisual} canManage={data.canReviewModels} cropTarget={showCrop?{zone:cropSelection.analysis,season:cropSelection.priorAnalysis}:null}
      workspaceRevision={revision+":"+refresh} source={zoneSource} onConsumeSource={()=>setZoneSource(null)}/>}
    {!past && data?.enabled && <FieldworkDesk key={"fieldwork-"+fieldId} {...{fieldId,canWrite,onNavigate}} onRegion={setRegionTarget}/>}
    {!past && <WaterPilot key={fieldId} {...{fieldId,canWrite,onNavigate}} canReview={data?.canReviewModels} revision={revision+":"+refresh} onRegionSelect={setRegionTarget}/>}
    {data && !result && <p>Bu parsel sınırı için henüz bir değerlendirme kaydı bulunmuyor.</p>}
    {data && !past && <SpatialEvidence key={"spatial-"+fieldId} priority={regionTarget} job={data.spatial} geometryVersion={data.currentGeometry} regionalVisit={data.regionalVisit} {...{geometry,fieldId,onNavigate,canWrite}} onRefresh={()=>setRefresh(n=>n+1)} onSaveZone={setZoneSource}/>}
    {!standalone && data?.enabled && !past && <ZoneTwinDesk key={"zones-"+fieldId} {...{fieldId,geometry,canWrite,onNavigate}}
      onFilizVisual={onFilizVisual} canManage={data.canReviewModels} cropTarget={showCrop?{zone:cropSelection.analysis,season:cropSelection.priorAnalysis}:null}
      workspaceRevision={revision+":"+refresh} source={zoneSource} onConsumeSource={()=>setZoneSource(null)}/>}
    {!past && data?.regionalVisit && <RegionFieldVisit key={data.regionalVisit.id} visit={data.regionalVisit} {...{fieldId,canWrite}}
      onRefresh={()=>setRefresh(n=>n+1)} showRegion={data.spatial?.id===data.regionalVisit.jobId ? ()=>{
        setRegionTarget({job:data.regionalVisit.jobId,id:data.regionalVisit.regionId});
        const target=document.getElementById("learning-spatial-evidence");
        if (target) { target.open=true; target.scrollIntoView({block:"start"}); }
      } : undefined}/>}
    {!past && data?.audits?.map(audit=><TrialAuditForm key={audit.id} {...{fieldId,audit,canWrite}} onRefresh={()=>setRefresh(n=>n+1)}/>)}
    {result && <>
      {!standalone&&indexCards}
      <p className="learning-meta">{result.synthetic ? "Sentetik eğitim verisi · " : ""}{run.geometry !== data.currentGeometry ? "Önceki parsel sınırı · " : ""}
        {run.day ?? run.manifest?.day} · {result.method} {data.lastChecked && !past ? "· Son kontrol " + new Date(data.lastChecked).toLocaleString("tr-TR") : ""}</p>
      <details><summary><Compass size={17}/> Kanıtları ve sınırları incele</summary>
        <ul>{result.hypotheses.map(item=><li key={item.code}><strong>{hypothesisTitles[item.code]}</strong> · {hypothesisStates[item.state]}</li>)}</ul>
        <p>NDMI, kök bölgesi neminin doğrudan ölçümü değildir. Bu değerlendirme parsel ortalamasını kullanır.</p>
        {!!result.evidence.length && <ul>{result.evidence.slice(-12).map(item=><li key={item.id+"/"+item.day}>{item.day} · {fieldSource[item.kind]} · {fmt(item.value)} {item.unit}</li>)}</ul>}
        {result.indices.NDVI.latest && <button type="button" className="text-button" onClick={()=>onNavigate("field-insights",fieldId,{analysis:result.indices.NDVI.latest.id})}>Uydu kaydını aç <ArrowUpRight size={15}/></button>}
      </details>
      {result.candidate && <details><summary>Aday modelin ayrı değerlendirmesi</summary>
        <p>{ratings[result.candidate.assessment]} · {result.candidate.method}</p>
        <ul>{result.candidate.signals.map(signal=><li key={signal.feature}>{signal.feature} · {signal.direction>0 ? "İnceleme yönünde" : "İzleme yönünde"}</li>)}</ul>
      </details>}
      <details><summary>Saha sonuçları · {result.feedback.confirmed + result.feedback.not_observed + result.feedback.inconclusive}</summary>
        <p>Doğrulandı {result.feedback.confirmed} · Görülmedi {result.feedback.not_observed} · Belirsiz {result.feedback.inconclusive}</p>
        {(reported || (!past && data.alreadyReported)) && <p role="status">Bu uydu gözlemi için saha sonucun kaydedildi.</p>}
        {canWrite && !past && !reported && !data.alreadyReported && result.rating !== "needs_data" && !result.synthetic && <form onSubmit={event=>{
          event.preventDefault();
          const values=new FormData(event.currentTarget);
          submit("feedback",{ runId:run.id, day:values.get("day"), outcome:values.get("outcome"), note:values.get("note") });
        }}>
          <label>Gözlem tarihi<input name="day" type="date" required min={run.day} max={today()} defaultValue={today()}/></label>
          <label>Bitki örtüsünde gözle görülür gerileme var mı?<select name="outcome" required><option value="">Sonucu seç</option><option value="confirmed">Gerileme görüldü</option><option value="not_observed">Gerileme görülmedi</option><option value="inconclusive">Karar verilemedi</option></select></label>
          <label>Saha notu<textarea name="note" minLength={8} maxLength={1200} required/></label>
          <button type="submit" disabled={busy}>Gözlemi kaydet</button>
        </form>}
      </details>
    </>}
    {!!data?.history?.length && <details><summary>Önceki değerlendirmeler</summary>
      <ul>{data.history.map(row=><li key={row.id}><button type="button" className="text-button" disabled={busy} onClick={()=>openHistory(row.id)}>
        {new Date(row.createdAt).toLocaleString("tr-TR")} · {ratings[row.rating]}{row.geometry !== data.currentGeometry ? " · Önceki sınır" : ""}</button></li>)}</ul>
    </details>}
    {data?.canReviewModels && <>
      <RegionStudy />
      <ExperimentReport value={experiment} reload={loadExperiment}/>
      <TrialReport experiment={experiment?.experiment} onOpen={loadExperiment}/>
    </>}
  </section>;
}
