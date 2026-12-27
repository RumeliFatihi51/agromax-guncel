import { formatTry } from "../../i18n/currency.js";
import { useEffect, useState } from "react";
import { api } from "../../api";
import ShadowModels from "./ShadowModels";
import ForecastScenario from "./ForecastScenario";
import IrrigationPlanner from "./IrrigationPlanner";
import SeasonLedger from "./SeasonLedger";
import ProbeIntake from "./ProbeIntake";
import SourceCorrections from "./SourceCorrections";
import ForecastInvestigation from "./ForecastInvestigation";
import StudyPacket from "./StudyPacket";
import DecisionChange from "./DecisionChange";
import BacktestDiagnostics from "./BacktestDiagnostics";
import PilotReadiness from "./PilotReadiness";
import StudyIntake from "./StudyIntake";
import { usePilotJob } from "./usePilotJob";

const format = value => typeof value==="number" ? new Intl.NumberFormat("tr-TR",{maximumFractionDigits:1}).format(value) : "Veri yok";
const time = value => new Date(value).toLocaleString("tr-TR");
const today = () => new Date().toISOString().slice(0,10);
const sourceKinds = {soil:"Toprak profili",weather:"Günlük meteoroloji",forecast_weather:"Hava tahmini",
  irrigation:"Sulama kaydı",moisture:"Kök bölgesi nemi"};
function openDetails(id) {
  const element=document.getElementById(id);
  if (!element) return;
  element.open=true;
  element.querySelector("summary")?.focus();
  element.scrollIntoView({block:"nearest"});
}

const originNames={measurement:"Saha ölçümü",provider:"Sağlayıcı kaydı",declaration:"Kullanıcı beyanı"};

function RootProfileForm({fieldId,report,onSaved}) {
  const [layers,setLayers]=useState([{id:0}]);
  const [job,setJob]=useState(null);
  const [feedback,setFeedback]=useState("");
  const [busy,setBusy]=useState(false);
  usePilotJob(job,setJob,onSaved);
  async function submit(event) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    const day=data.get("day");
    const rows=layers.map(({id})=>[day,data.get("top-"+id),data.get("bottom-"+id),data.get("moisture-"+id),"%"].join(","));
    const csv=["date,top_cm,bottom_cm,moisture,unit",...rows].join("\n");
    setBusy(true);setFeedback("");
    try {
      const res=await api("v1/terra-brain/fields/"+fieldId+"/imports",{schemaVersion:1,kind:"moisture",
        season:report.season,geometryVersion:report.geometry,csv,source:data.get("source"),
        observedOn:day,measurementMethod:data.get("method"),origin:"measurement",permissionConfirmed:true},
        "POST",{headers:{"Idempotency-Key":crypto.randomUUID()}});
      setJob(res.job);
      if (res.job.state==="succeeded") await onSaved();
    } catch (error) {setFeedback(error.message);}
    finally {setBusy(false);}
  }
  return <details id="water-pilot-measurement"><summary>Kök bölgesi nem ölçümü ekle</summary>
    <p>Ölçüm katmanlarını toprak yüzeyinden başlayarak gir. Tahmini doğrulamak için derinliğin tamamı ve aynı günlere ait sulama kaydı gerekir.</p>
    <form onSubmit={submit}>
      <label>Ölçüm tarihi<input name="day" type="date" required defaultValue={today()} max={today()}/></label>
      <label>Ölçüm kaynağı<input name="source" required maxLength={160} placeholder="Örneğin kuzey parseli sensör kaydı"/></label>
      <label>Yöntem veya cihaz<input name="method" required maxLength={160}/></label>
      {layers.map(({id},index)=><fieldset key={id}><legend>Katman {index+1}</legend>
        <label>Üst sınır (cm)<input name={"top-"+id} type="number" min="0" max="300" step="any" required defaultValue={index===0?0:undefined}/></label>
        <label>Alt sınır (cm)<input name={"bottom-"+id} type="number" min="0.01" max="300" step="any" required
          defaultValue={index===0?report.result.water?.rootDepthCm:undefined}/></label>
        <label>Hacimsel nem (%)<input name={"moisture-"+id} type="number" min="0" max="100" step="any" required/></label>
      </fieldset>)}
      <button type="button" disabled={layers.length>=12} onClick={()=>setLayers(items=>[...items,{id:items.length}])}>Katman ekle</button>
      {layers.length>1 && <button type="button" onClick={()=>setLayers(items=>items.slice(0,-1))}>Son katmanı kaldır</button>}
      <label className="water-pilot-consent"><input type="checkbox" required/> Bu ölçümü kullanma iznim var.</label>
      <button type="submit" disabled={busy||["queued","running"].includes(job?.state)}>Nem ölçümünü kaydet</button>
    </form>
    {feedback && <p role="alert">{feedback}</p>}
    {["queued","running"].includes(job?.state) && <p role="status">Ölçüm işleniyor…</p>}
    {job?.error && <p role="alert">{job.error.message}</p>}
    {job?.state==="succeeded" && <p role="status">Ölçüm kaydedildi. Eşleşen bir tahmin varsa hata tablosu güncellenir.</p>}
  </details>;
}

function BacktestForm({endpoint,season,pilotSynthetic,onNavigate}) {
  const [job,setJob]=useState(null);
  const [failure,setFailure]=useState("");
  const [busy,setBusy]=useState(false);
  const [protocol,setProtocol]=useState(null);
  usePilotJob(job,setJob);
  async function run(event) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    setFailure("");setBusy(true);
    try {
      const limits=Object.fromEntries(["minimumGainMm","maximumAbsBiasMm","maximumIntervalWidthMm","minimumCoverage"]
        .map(key=>[key,Number(data.get(key))]));
      const result=await api(endpoint+"/backtests",{season,cutoff:data.get("cutoff"),reason:data.get("reason"),limits});
      setJob(result.job);
    } catch(error) {setFailure(error.message);}
    finally {setBusy(false);}
  }
  if (pilotSynthetic) return null;
  return <details onToggle={event=>{
    if (event.currentTarget.open) api(endpoint+"/backtests").then(value=>{
      setProtocol(value.protocol);setJob(value.job);
    }).catch(error=>setFailure(error.message));
  }}><summary>Su modeli için bağımsız sınama</summary>
    {protocol && <p>Kabul ölçütleri {time(protocol.createdAt)} tarihinde bu yöntem için sabitlendi.</p>}
    <form onSubmit={run}>
      <label>Son veri günü<input type="date" name="cutoff" required/></label>
      <label>Kabul ölçütlerini belirleyen uzman ve gerekçe<input name="reason" key={protocol?.createdAt??"new"} defaultValue={protocol?.reason??""} readOnly={!!protocol} minLength={12} maxLength={500} required/></label>
      <label>Asgari MAE iyileşmesi (mm)<input name="minimumGainMm" key={protocol?.createdAt??"new"} defaultValue={protocol?.limits.minimumGainMm??""} readOnly={!!protocol} type="number" min=".01" max="300" step="any" required/></label>
      <label>İzin verilen yanlılık (mm)<input name="maximumAbsBiasMm" key={protocol?.createdAt??"new"} defaultValue={protocol?.limits.maximumAbsBiasMm??""} readOnly={!!protocol} type="number" min=".01" max="300" step="any" required/></label>
      <label>Azami aralık genişliği (mm)<input name="maximumIntervalWidthMm" key={protocol?.createdAt??"new"} defaultValue={protocol?.limits.maximumIntervalWidthMm??""} readOnly={!!protocol} type="number" min=".01" max="600" step="any" required/></label>
      <label>Asgari kapsama (0,5–1)<input name="minimumCoverage" key={protocol?.createdAt??"new"} defaultValue={protocol?.limits.minimumCoverage??""} readOnly={!!protocol} type="number" min=".5" max="1" step="any" required/></label>
      <button type="submit" disabled={busy||["queued","running"].includes(job?.state)}>Sınamayı kuyruğa al</button>
    </form>
    {failure && <p role="alert">{failure}</p>}
    {["queued","running"].includes(job?.state) && <p role="status">Geçmiş tahminler sınanıyor…</p>}
    {job?.error && <p role="alert">{job.error.message}</p>}
    {job?.state==="succeeded"&&job.result?.results?.length>0&&<BacktestDiagnostics modelId={job.id}
      horizons={job.result.results} onField={id=>onNavigate("intelligence",id)}/>}
    {job?.result?.results.map(row=><div key={row.horizon}>
      <h5>{row.horizon} gün · {{review_ready:"Uzman incelemesine hazır",rejected:"Eşik geçilemedi",needs_data:"Daha fazla bağımsız veri gerekli"}[row.status]}</h5>
      <p>{row.physical.count} test vakası · {row.testGroups} coğrafi grup · {row.testSeasons} sezon</p>
      <p>FAO‑56 hata {format(row.physical.maeMm)} · Sabit durum {format(row.persistence.maeMm)} · Aday {format(row.candidate?.maeMm)} (mm)</p>
      {row.interval && <p>Aralık kapsaması {format(row.interval.independentCoverage===null?null:row.interval.independentCoverage*100)}%</p>}
      {row.adaptive && <details><summary>Koşula göre hata düzeltmesini incele</summary>
        <p>{{review_ready:"Gölge izlemeye aday",rejected:"Saha sınaması eşiğin altında",needs_data:"Bağımsız saha verisi birikiyor"}[row.adaptive.status]} ·
          {row.adaptive.scored} karşılaştırılan ölçüm · {row.adaptive.supportByGroup} coğrafi grup.</p>
        <p>FAO‑56 {format(row.adaptive.physicalError)} mm · ET₀ katsayısı {format(row.adaptive.etError)} mm · Koşula göre düzeltme {format(row.adaptive.modelError)} mm ortalama hata.</p>
        <p>Eğitimde {row.adaptive.uniqueTraining}, ayarda {row.adaptive.calibration} ve aralık hesabında {row.adaptive.interval} ayrı kayıt.</p>
        {row.adaptive.uncertainty && <p>Aralık kapsaması %{format(row.adaptive.uncertainty.coverage*100)}.</p>}
      </details>}
      {row.robustness && <details><summary>Coğrafi gruplara eşit ağırlıkla tahmin hatası</summary>
        <p>FAO‑56'ya göre hata azalması {format(row.robustness.physical.point)} mm · Sabit duruma göre azalma {format(row.robustness.persistence.point)} mm.</p>
        {row.robustness.physical.band && <p>FAO‑56 ile farkın grup örnekleme aralığı {format(row.robustness.physical.band.low)} – {format(row.robustness.physical.band.high)} mm.</p>}
        <p>{row.robustness.physical.groupsBetter} grupta hata daha düşük · {row.robustness.physical.groupsWorse} grupta daha yüksek.</p>
      </details>}
      {!!row.bySeason.length && <details><summary>Sezona ve coğrafi gruba göre hata</summary>
        <ul>{row.bySeason.map(item=><li key={item.season}>{item.season} · FAO‑56 {format(item.physical.maeMm)} · Aday {format(item.candidate?.maeMm)} mm</li>)}
          {row.byGeography.map(item=><li key={item.block}>{item.block} · FAO‑56 {format(item.physical.maeMm)} · Aday {format(item.candidate?.maeMm)} mm</li>)}</ul>
      </details>}
    </div>)}
  </details>;
}

export default function WaterPilot({fieldId,canWrite,canReview,onNavigate,revision,onRegionSelect}) {
  const endpoint="v1/fields/"+fieldId+"/learning/pilot";
  const [data,setData]=useState(null);
  const [opened,setOpened]=useState(null);
  const [sources,setSources]=useState(null);
  const [sourcesOpen,setSourcesOpen]=useState(false);
  const [day,setDay]=useState("");
  const [reconstruction,setReconstruction]=useState(null);
  const [busy,setBusy]=useState(false);
  const [failure,setFailure]=useState("");
  useEffect(()=>{
    const ctl=new AbortController();
    api(endpoint+(day?"?asOf="+day:""),undefined,"GET",{signal:ctl.signal}).then(value=>{
      if (!ctl.signal.aborted) {setData(value);setFailure("");}
    }).catch(error=>{if (!ctl.signal.aborted && error.status!==404) setFailure(error.message);});
    return ()=>ctl.abort();
  },[endpoint,revision,day]);
  const visibleReportId=opened?.id??data?.report?.id;
  useEffect(()=>{
    if (!sourcesOpen || !visibleReportId || opened || sources?.id===visibleReportId) return;
    const ctl=new AbortController();
    api(endpoint+"/reports/"+visibleReportId,undefined,"GET",{signal:ctl.signal}).then(value=>{
      if (!ctl.signal.aborted) setSources(value.report);
    }).catch(error=>{if (!ctl.signal.aborted) setFailure(error.message);});
    return ()=>ctl.abort();
  },[sourcesOpen,visibleReportId,opened,sources?.id,endpoint]);
  async function replayDay() {
    setBusy(true);setFailure("");setReconstruction(null);
    try {setReconstruction((await api(endpoint+"/replay?asOf="+day)).replay);}
    catch(error) {setFailure(error.message);}
    finally {setBusy(false);}
  }
  async function refresh() {
    setBusy(true);setFailure("");
    try {setData(await api(endpoint+"/refresh",{}));setDay("");setOpened(null);}
    catch(error) {setFailure(error.message);}
    finally {setBusy(false);}
  }
  async function reveal(id,mode="history") {
    try {
      const value=(await api(endpoint+"/reports/"+id)).report;
      if (mode==="download") {
        const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));
        const link=document.createElement("a");
        link.href=url;link.download="agromax-tarla-"+id.slice(0,8)+".json";link.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      } else setOpened(value);
    } catch(error) {setFailure(error.message);}
  }
  if (data?.enabled!==true) return failure ? <p role="alert">{failure}</p> : null;
  const report=opened??data.report;
  const result=report?.result;
  const current=!opened&&!day;
  const stale=current && result && result.recommendation.validThrough<today();
  const evidence=opened ?? (sources?.id===report?.id ? sources : null);
  return <section className="water-pilot" aria-label="Tarla karar pilotu">
    <div className="water-pilot-header"><div><p>Trakya · Kışlık buğday</p>
      <h3>{stale?"Yeni değerlendirme gerekiyor":result?.recommendation.title??"Tarlanın bugünkü durumu"}</h3>
      {result && <p>{stale?"Son kayıt arşivde duruyor. Güncel durum için yeni veriyle değerlendir.":result.recommendation.reason}</p>}</div>
      <div className="water-pilot-header-actions">
        {!current && <button type="button" onClick={()=>{setDay("");setOpened(null);setReconstruction(null);}}>Güncel pilotu aç</button>}
        {canWrite && current && <button type="button" disabled={busy} onClick={refresh}>Tarla durumunu güncelle</button>}
      </div>
    </div>
    {failure && <p role="alert">{failure}</p>}
    {!report && <p>{day ? "Bu tarih için kayıtlı durum bulunamadı." : "İşçinin ilk değerlendirmesi bekleniyor."}</p>}
    {report && <>
      <p className="learning-meta">{result.synthetic ? "Sentetik eğitim verisi · " : "Araştırma pilotu · "}
        {time(report.issuedAt)} · {report.season}/{report.season+1} sezonu
        {report.geometry!==data.currentGeometry && " · Önceki parsel sınırı"} · Geçerlilik sonu {result.recommendation.validThrough}</p>
      <DecisionChange key={"change-"+report.id} {...{endpoint,report}} history={data.history} onReveal={reveal}/>
      {result.water && <p><strong>{format(result.water.depletionMm)} mm</strong> kök bölgesi su açığı tahmini ·
        {result.water.day} · {format(result.water.rootDepthCm)} cm profil · İnceleme eşiği {format(result.water.thresholdMm)} mm</p>}
      {result.water?.observedMm!=null && <p>Aynı günün saha profilinden hesaplanan açık {format(result.water.observedMm)} mm.</p>}
      {current && !stale && <div className="water-pilot-actions">
        {result.recommendation.location && <button type="button" onClick={()=>{onRegionSelect?.(result.recommendation.location);openDetails("learning-spatial-evidence");}}>İşaretli bölgeyi aç</button>}
        {result.recommendation.code==="field" && <button type="button" onClick={()=>onNavigate("field-insights",fieldId)}>Parsel analizini aç</button>}
        {result.recommendation.code==="soil" && canWrite && !result.synthetic &&
          <button type="button" onClick={()=>openDetails("water-pilot-measurement")}>Nem ölçümü gir</button>}
      </div>}
      <div className="water-pilot-outlook">{result.outlook.map(row=><article key={row.horizon}>
        <h4>{row.horizon} gün</h4><strong>{format(row.physicalMm)}{row.physicalMm!==null?" mm":""}</strong>
        {row.date && <small>{row.date}</small>}
        {row.sensitivity && <p>ET₀ duyarlılığı {format(row.sensitivity.minMm)}–{format(row.sensitivity.maxMm)} mm</p>}
        {row.predictionInterval && <p>{row.predictionInterval.variant==="adaptive_residual"?"Koşula göre düzeltme":"Aday model"} · {format(row.candidateMm)} mm · %80 araştırma aralığı {format(row.predictionInterval.minMm)}–{format(row.predictionInterval.maxMm)} mm</p>}
      </article>)}</div>
      {result.forecast && <p>{result.forecast.issuedOn} tarihli hava kaynağı · {result.forecast.source?.source??result.forecast.future?.metadata?.source} · Ek sulama yapılmadığı varsayıldı.
        {result.forecast.bridge && " Yayın günü sağlayıcı tahminiyle tamamlandı."}</p>}
      {!result.synthetic&&<PilotReadiness key={"readiness-"+report.id} {...{endpoint,report}} historical={!current}
        onOpenSource={current?kind=>{if(kind==="moisture"&&canWrite)openDetails("water-pilot-measurement");else onNavigate("terra-brain",fieldId);}:undefined}
        onReviewSource={current?()=>openDetails("pilot-source-correction"):undefined}/>}
      {!!result.missing.length && <details open><summary>Tamamlanması gereken veriler</summary><ul>
        {result.missing.map(item=><li key={item}>{item}</li>)}</ul>
        <button type="button" onClick={()=>onNavigate("terra-brain",fieldId)}>Araştırma verilerini aç</button>
      </details>}
      {canWrite && report.geometry===data.currentGeometry && result.forecast && <ForecastScenario key={"scenario-"+report.id} endpoint={endpoint} report={report}/>}
      {result.forecast && <IrrigationPlanner key={"calendar-"+report.id} endpoint={endpoint} report={report} canWrite={canWrite && report.geometry===data.currentGeometry}/>}
      {result.forecast && <ForecastInvestigation key={"investigation-"+report.id} {...{endpoint,report}}
        canWrite={canWrite && report.geometry===data.currentGeometry}
        measure={canWrite&&current&&!result.synthetic ? ()=>openDetails("water-pilot-measurement") : undefined}/>}
      {!result.synthetic && <SeasonLedger key={"season-ledger-"+report.id} endpoint={endpoint} report={report} onOpenDecision={reveal}/>}
      {result.monitoring && <details><summary>Tahmin doğruluğu zamanla nasıl değişti?</summary>
        <p>Önceki ve son eşleşmiş saha ölçümlerinin ortalama mutlak hatası (mm).</p>
        <div className="intel-table-scroll"><table>
          <thead><tr><th>Ufuk</th><th>Önceki</th><th>Son</th><th>Sabit durum</th><th>Durum</th></tr></thead>
          <tbody>{result.monitoring.horizons.map(row=><tr key={row.horizon}>
            <th scope="row">{row.horizon} gün</th>
            <td>{format(row.reference?.maeMm)}{row.reference && " · "+row.reference.count+" ölçüm"}</td>
            <td>{format(row.recent?.maeMm)}{row.recent && " · "+row.recent.count+" ölçüm"}</td>
            <td>{format(row.recent?.persistenceMaeMm)}</td>
            <td>{{needs_data:"Seri henüz yetersiz",stable:"Belirgin sapma yok",watch:"İzlemeye alındı",degraded:"Yeni ölçüm gerekli"}[row.state]}</td>
          </tr>)}</tbody>
        </table></div>
      </details>}
      {result.comparison && <details><summary>İki sulama planını karşılaştır</summary>
        <p>{result.comparison.from} – {result.comparison.to}</p>
        <div className="intel-table-scroll"><table><thead><tr><th>Plan</th><th>Sulama (m³)</th><th>Stres günü</th><th>Maliyet (₺)</th></tr></thead>
          <tbody>{[result.comparison.baseline,result.comparison.alternative,{name:"Alternatif − kayıtlı",...result.comparison.difference}].map((plan,i)=>
            <tr key={i}><th scope="row">{plan.name}</th><td>{format(plan.volumeM3)}</td><td>{format(plan.stressDays)}</td><td>{formatTry(plan.costMinor/100,i===2)}</td></tr>)}</tbody></table></div>
        <button type="button" onClick={()=>onNavigate("scenarios",fieldId)}>Senaryo laboratuvarı</button>
      </details>}
      {canWrite && current && !result.synthetic && <RootProfileForm fieldId={fieldId} report={report} onSaved={refresh}/>}
      {current && !result.synthetic && <SourceCorrections key={"correction-"+report.geometry+"/"+report.season} endpoint={endpoint} report={report} {...{canWrite}} onSaved={refresh}/>}
      {canWrite && current && !result.synthetic && <ProbeIntake key={"probe-"+report.geometry+"/"+report.season} endpoint={endpoint} report={report} onSaved={refresh}/>}
      {canWrite && current && !result.synthetic && <StudyIntake key={report.geometry+"/"+report.season} endpoint={endpoint} report={report} onSaved={refresh}/>}
      {canReview && current && <BacktestForm endpoint={endpoint} season={report.season} pilotSynthetic={result.synthetic} onNavigate={onNavigate}/>}
      {canReview && current && !result.synthetic && <ShadowModels endpoint={endpoint} onChange={refresh}/>}
      <StudyPacket key={"packet-"+report.id} {...{endpoint,report,canWrite}}/>
      <details onToggle={event=>setSourcesOpen(event.currentTarget.open)}><summary>Kaynakları ve yöntem sürümünü incele</summary>
        <p>{result.method} · {evidence?.replayVerified===true ? "Dondurulmuş girdilerle yeniden hesaplandı" : "Kayıtlı kaynaklar"}</p>
        {!evidence && <p role="status">Kaynak kaydı alınıyor…</p>}
        <ul>{evidence?.manifest?.sources.map(source=><li key={source.id}>{sourceKinds[source.kind]} · {source.source} · {originNames[source.origin]} · Gözlem {source.observedOn} · Kayıt {time(source.availableAt)} · {source.normalizedUnit}</li>)}</ul>
        {!!evidence?.manifest?.fieldSources?.length && <ul>{evidence.manifest.fieldSources.slice(-12).map(source=>
          <li key={source.id+"/"+source.day}>{source.day} · {{rain:"Bölgesel NASA POWER yağışı",irrigation:"Kayıtlı sulama",moisture:"Saha sensörü"}[source.kind]} · {format(source.value)} {source.unit}{source.resolution && " · "+source.resolution}</li>)}</ul>}
        <button type="button" onClick={()=>void reveal(report.id,"download")}>Sürümlü raporu indir</button>
      </details>
    </>}
    {!!data.matches.length && !opened && <details><summary>Tahmin ile saha ölçümü</summary><div className="intel-table-scroll"><table>
      <thead><tr><th>Ölçüm günü</th><th>Ufuk</th><th>Ölçümden su açığı</th><th>Model</th><th>Model hatası</th></tr></thead>
      <tbody>{data.matches.map(row=><tr key={row.reportId+"/"+row.horizon}><th scope="row">{row.targetDay}</th><td>{row.horizon} gün</td>
        <td>{format(row.observedMm)} mm</td><td>{format(row.physicalMm)} mm</td><td>{format(row.physicalMm-row.observedMm)} mm</td></tr>)}</tbody></table></div></details>}
    <details><summary>Tarihli tarla durumu ve önceki öneriler</summary>
      <label>Arşiv günü<input type="date" value={day} max={today()} onChange={event=>{
        setDay(event.target.value);setOpened(null);setReconstruction(null);
      }}/></label>
      {day && day<today() && !result?.synthetic && <button type="button" disabled={busy} onClick={replayDay}>O gün bilinen verilerle yeniden hesapla</button>}
      {reconstruction && day===reconstruction.cutoff.slice(0,10) && <aside className="learning-changes">
        <h4>Bugünkü yöntemle tarihli hesap</h4>
        <p>{reconstruction.result.recommendation.title} · {reconstruction.result.recommendation.reason}</p>
        <p>{reconstruction.sources.length} kayıtlı veri sürümü · {reconstruction.result.method}</p>
        {reconstruction.result.water && <p>Model su açığı {format(reconstruction.result.water.depletionMm)} mm.</p>}
        <p>Rapor özeti {reconstruction.digest.slice(0,12)}</p>
      </aside>}
      <ul>{data.history.map(row=><li key={row.id}><button type="button" className="text-button" onClick={()=>void reveal(row.id)}>
        {time(row.issuedAt)} · {row.title}{row.geometry!==data.currentGeometry && " · Önceki sınır"}</button></li>)}</ul>
    </details>
  </section>;
}
