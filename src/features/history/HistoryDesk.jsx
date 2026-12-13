import Panorama from "../cinema/Panorama";
import { Fragment, useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, Ban, Check, Download, Layers3, RefreshCw, Satellite, Scan, Search, ShieldCheck } from "lucide-react";
import { translate as t } from "../../i18n/locale.js";
import { api, fetchAnalysisImage } from "../../api";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import { indices } from "../../../shared/metrics";
import ParcelMap from "../fields/ParcelMap";
import FieldAnalysis from "../fields/FieldAnalysis";
import { sceneDatesFor } from "../fields/SatelliteScene";
import { states, timestamp } from "./format";
import "./history-desk.css";

const dayLabel = value => value ? new Date(value).toLocaleDateString("tr-TR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—";
const format = value => Number.isFinite(value) ? value.toLocaleString("tr-TR", { maximumFractionDigits: 3 }) : "—";
const activeStates = ["queued", "running"];
const filters = [["all", "Tümü"], ["completed", "Tamamlanan"], ["active", "Devam eden"], ["review", "Kontrol gereken"]];
const recordDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit" });

function useHistoryImage(job, date, layer) {
  const [result, setResult] = useState(null), [attempt, setAttempt] = useState(0);
  const key = job?.id && date && layer ? [job.id, date, layer, attempt].join("/") : "";
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    let url;
    fetchAnalysisImage(job.field.id, { analysisId: job.id, date, layer, signal: controller.signal }).then(image => {
      if (controller.signal.aborted) URL.revokeObjectURL(image.url);
      else { url = image.url; setResult({ key, image }); }
    }).catch(error => { if (!controller.signal.aborted) setResult({ key, error: error.message }); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [key, job?.id, job?.field?.id, date, layer]);
  return { ...(result?.key === key ? result : {}), loading: !!key && result?.key !== key, retry: () => setAttempt(n => n + 1) };
}

export default function HistoryDesk({ focusJob = null, onField, onInsights, fieldId = "", fields = [], onTemporal }) {
  const [jobs, setJobs] = useState(null), [error, setError] = useState(""), [reload, setReload] = useState(0);
  const [fieldFilter, setFieldFilter] = useState(fieldId), [query, setQuery] = useState(""), [filter, setFilter] = useState("all");
  const [from, setFrom] = useState(""), [until, setUntil] = useState(""), [selectedId, setSelectedId] = useState(focusJob);
  const [detail, setDetail] = useState(null), [canceling, setCanceling] = useState(null);
  const [technical, setTechnical] = useState(false);
  const revision = useWorkspaceSync();
  const openers = useRef(new Map());
  useEffect(() => { if (focusJob) setSelectedId(focusJob); }, [focusJob]);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function load() {
      try {
        const data = await api(fieldFilter ? "analyses?fieldId=" + encodeURIComponent(fieldFilter) : "analyses",
          undefined, "GET", { signal: controller.signal });
        if (!Array.isArray(data.jobs)) throw new Error(t("Sunucu analiz listesini doğrulanabilir biçimde döndürmedi."));
        if (controller.signal.aborted) return;
        setJobs(data.jobs); setError("");
        if (data.jobs.some(job => activeStates.includes(job.state))) timer = setTimeout(load, 3000);
      } catch (error) { if (!controller.signal.aborted) setError(error.message); }
    }
    load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [fieldFilter, reload, revision]);
  const scoped = (jobs || []).filter(job => !fieldFilter || job.fieldId === fieldFilter);
  if (detail?.id === focusJob && !scoped.some(job => job.id === focusJob) && (!fieldFilter || detail.fieldId === fieldFilter))
    scoped.unshift(detail);
  const chosenId = selectedId || scoped.find(job => job.state === "completed")?.id || scoped[0]?.id;
  const listed = scoped.find(job => job.id === chosenId);
  useEffect(() => {
    if (!chosenId) return;
    const controller = new AbortController();
    api("analyses/" + chosenId, undefined, "GET", { signal: controller.signal }).then(({ job }) => {
      if (!job?.id) throw new Error(t("İşlem kaydı bulunamadı."));
      if (!controller.signal.aborted) setDetail(job);
    }).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [chosenId, listed?.state, reload, revision]);
  const job = detail?.id === chosenId ? detail : null;
  const complete = job?.state === "completed" && job.analysis && job.field;
  const currentField = fields.find(field => field.id === job?.fieldId);
  const historicBoundary = complete && currentField?.geometry &&
    JSON.stringify(currentField.geometry) !== JSON.stringify(job.field.geometry);
  const filtered = scoped.filter(job => {
    const stateMatch = filter === "all" || filter === "active" && activeStates.includes(job.state) ||
      filter === "review" && ["failed", "canceled"].includes(job.state) || job.state === filter;
    const date = job.createdAt ? recordDay.format(new Date(job.createdAt)) : "";
    return stateMatch && (!from || date >= from) && (!until || date <= until) &&
      [job.fieldName, job.source, job.id].join(" ").toLocaleLowerCase("tr").includes(query.toLocaleLowerCase("tr").trim());
  });
  const fieldOptions = new Map(fields.map(field => [field.id, field.name]));
  for (const job of jobs || []) if (!fieldOptions.has(job.fieldId)) fieldOptions.set(job.fieldId, job.fieldName);
  async function cancel(id) {
    setCanceling(id);
    try { await api("analyses/" + id + "/cancel", {}); setReload(n => n + 1); }
    catch (error) { setError(error.message); }
    finally { setCanceling(null); }
  }
  function choose(id) {
    if (id === chosenId && complete) {
      setTechnical(true);
      requestAnimationFrame(() => document.getElementById("history-technical")?.focus());
      return;
    }
    setSelectedId(id); setTechnical(false);
  }
  function download() {
    if (!complete) return;
    const body = { schemaVersion: 1, jobId: job.id, field: job.field, source: job.source, analysis: job.analysis };
    const url = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = "agromax-analiz-" + job.id + ".json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <div className="history-desk">
    <header className="history-desk-heading ag-frame">
      <Panorama scene="economics" />
      <div><span>{t("GÖZLEM ARŞİVİ")}</span><h1>{t("Analiz geçmişi")}</h1><p>{t("Tarlanın her gözlemine yeniden dön.")}</p></div>
      <div className="history-search-controls">
        <label><span className="sr-only">{t("Parsel")}</span><select aria-label="Geçmiş parseli" value={fieldFilter} onChange={e => { setFieldFilter(e.target.value); setSelectedId(null); setTechnical(false); }}>
          <option value="">{t("Tüm parseller")}</option>{[...fieldOptions].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label className="history-search"><Search size={17}/><input aria-label="Kayıt ara" placeholder={t("Kayıt ara")} value={query} onChange={e => setQuery(e.target.value)}/></label>
      </div>
    </header>
    {error && <p className="error" role="alert">{error}<button onClick={() => setReload(n => n + 1)}>{t("Tekrar dene")}</button></p>}
    {complete && <HistoryGallery key={job.id} job={job} onInsights={() => onInsights?.(job.field.id, job.id)}/>}
    {!job && chosenId && !error && <p role="status" className="history-loading">{t("Analiz dosyası yükleniyor…")}</p>}
    <section className="history-ledger" aria-labelledby="history-ledger-title">
      <header className="history-ledger-heading"><h2 id="history-ledger-title">{t("Analiz defteri")}</h2>
        <div className="history-filters" role="group" aria-label="Analiz durum filtreleri">{filters.map(([id, label]) =>
          <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{t(label)}</button>)}</div>
        <button className="history-refresh" onClick={() => setReload(n => n + 1)} aria-label="Analiz listesini yenile"><RefreshCw size={17}/></button>
      </header>
      <div className="history-date-filter"><label>{t("Başlangıç")}<input aria-label="İşlem başlangıç tarihi" type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
        <label>{t("Bitiş")}<input aria-label="İşlem bitiş tarihi" type="date" min={from || undefined} value={until} onChange={e => setUntil(e.target.value)}/></label>
        <label>{t("İşlem durumu")}<select aria-label="İşlem durumu" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="all">{t("Tüm işlemler")}</option><option value="active">{t("Devam eden")}</option><option value="review">{t("Kontrol gereken")}</option>
          {Object.entries(states).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        {(from || until || query || filter !== "all") && <button onClick={() => { setFrom(""); setUntil(""); setQuery(""); setFilter("all"); }}>{t("Filtreleri temizle")}</button>}
        <small>{t("En son 200 işlem")} · {filtered.length} {t("kayıt")}</small>
      </div>
      {jobs === null ? <p role="status">{t("İşlem kayıtları yükleniyor…")}</p> : !filtered.length ?
        <div className="history-no-records"><Satellite size={29}/><h3>{jobs.length ? t("Bu filtrelerde kayıt yok.") : t("Henüz analiz başlatmadın.")}</h3>
          <p>{t("Parselindeki analizler tamamlandıkça kayıtları burada açabilirsin.")}</p></div> :
        <div className="history-records">{filtered.map(record => <Fragment key={record.id}>
          <div className="history-record-row" data-selected={chosenId === record.id} data-state={record.state}>
            <span className="history-record-glyph" aria-hidden="true"><Scan size={28} strokeWidth={1.2}/></span>
            <div><strong>{record.fieldName}</strong><time>{timestamp(record.createdAt)}</time></div>
            <span className="history-record-source"><Layers3 size={17}/>{record.source || "—"}</span>
            <span className="history-record-state"><i/>{states[record.state] || record.state}</span>
            <button ref={element => { if (element) openers.current.set(record.id, element); else openers.current.delete(record.id); }}
              aria-label={record.fieldName + " · " + record.id.slice(0, 8) + " · " + (record.state === "completed" ? t("Sonucu aç") : t("İşlemi izle"))}
              aria-expanded={chosenId === record.id} onClick={() => choose(record.id)}>
              <span>{record.state === "completed" ? t("Sonucu aç") : t("İşlemi izle")}</span><ArrowRight size={21}/></button>
          </div>
          {chosenId === record.id && <div className="history-expanded" aria-label="Seçili analiz dosyası">
            {!job ? <p role="status">{t("İşlem ayrıntıları yükleniyor…")}</p> : complete ? <>
              <div className="history-evidence">
                {historicBoundary && <p className="history-boundary-note">{t("Bu sonuç analiz sırasında kaydedilmiş eski parsel sınırına aittir.")}</p>}
                <div className="history-process" aria-label="Analizin kayıtlı dayanakları">
                  {[[Scan,"Sınır","Kayıtlı geometri"],[Satellite,"Çekim",job.analysis.source],[ShieldCheck,"Kalite",job.analysis.mask || "Kalite bilgisi yok"],[Check,"Sonuç","İndeks katmanları"]].map(([Icon, label, value]) =>
                    <div key={label}><span><Icon size={25} strokeWidth={1.3}/></span><strong>{t(label)}</strong><small>{t(value)}</small></div>)}
                </div>
                <dl><div><dt>{t("Çekim dönemi")}</dt><dd>{dayLabel(job.analysis.range?.from)} – {dayLabel(job.analysis.range?.to)}</dd></div>
                  <div><dt>{t("Yöntem")}</dt><dd>{job.analysis.method || t("Bilinmiyor")}</dd></div>
                  <div><dt>{t("Parsel sınırı")}</dt><dd>{t("Analiz anındaki geometri")} · {job.field.version ? "v" + job.field.version : t("Sürüm bilgisi yok")}</dd></div>
                  <div><dt>{t("İşlem")}</dt><dd><code>{job.id}</code></dd></div></dl>
                <div className="history-evidence-actions"><button onClick={() => { setTechnical(true); requestAnimationFrame(() => document.getElementById("history-technical")?.focus()); }}>{t("Teknik ayrıntılar")} ↗</button>
                  {onField && <button onClick={() => onField(job.field)}>{t("Güncel parsel kaydını aç")} ↗</button>}</div>
                {job.analysis.demo && <small className="history-synthetic">{t("Sentetik eğitim verisi")}</small>}
              </div>
              <div className="history-report-sheet"><h3>{t("Analiz dosyası")}</h3><ReportPreview job={job}/>
                <button onClick={() => onInsights?.(job.field.id, job.id)}>{t("Sonuçlar")} <ArrowRight size={15}/></button>
                <button onClick={() => setTechnical(true)}>{t("Kaynaklar ve yöntem")} <ArrowRight size={15}/></button>
                <button className="history-download" onClick={download}>{t("Raporu indir")} <Download size={17}/></button><small>JSON · {t("Sonuç ve kaynak bilgileri")}</small>
              </div>
            </> : <div className="history-job-state" role="status"><h3>{record.fieldName}</h3>
              <p>{states[job.state] || job.state} · {timestamp(job.createdAt)}</p>{job.error && <p>{job.error}</p>}
              <small>{job.id}</small>{activeStates.includes(job.state) && <button disabled={canceling === job.id} onClick={() => cancel(job.id)}><Ban size={17}/>{t("İptal et")}</button>}
            </div>}
          </div>}
        </Fragment>)}</div>}
    </section>
    {complete && <OtherObservations job={job} onTemporal={onTemporal}/>}
    {complete && technical && <section className="history-technical" id="history-technical" tabIndex="-1" aria-label="Açık analiz sonucu">
      <FieldAnalysis key={job.id} field={job.field} initialAnalysis={job.analysis} archiveId={job.id} embedded
        onInsights={() => onInsights?.(job.field.id, job.id)} onBack={() => { setTechnical(false); openers.current.get(job.id)?.focus(); }}/>
    </section>}
  </div>;
}

function HistoryGallery({ job, onInsights }) {
  const dates = sceneDatesFor(job.analysis);
  const metrics = indices.filter(metric => job.analysis.observations?.some(row => Number.isFinite(row.stats?.[metric.id]?.mean)));
  const [day, setDay] = useState(dates[0]), [layer, setLayer] = useState(metrics[0]?.id || "NDVI"), [tab, setTab] = useState("image");
  const image = useHistoryImage(job, day, layer);
  const previewLayers = ["NDMI", "WDRVI", ...metrics.map(item => item.id)].filter((id, i, all) => metrics.some(metric => metric.id === id) && id !== layer && all.indexOf(id) === i).slice(0, 2);
  const sceneTime = job.analysis.scenes?.find(scene => scene.properties?.datetime?.startsWith(day))?.properties?.datetime;
  const measurement = job.analysis.observations?.find(row => Date.parse(sceneTime || day) >= Date.parse(row.from) &&
    Date.parse(sceneTime || day) < Date.parse(row.to));
  return <section className="history-gallery" aria-label="Seçili analizin görüntüleri">
    <div className="history-gallery-topline"><h2>{job.field.name}</h2><div className="history-gallery-tabs" role="group" aria-label="Analiz önizlemesi">
      {[["image","Görüntü"],["metrics","İndeksler"],["source","Kaynak"]].map(([id, label]) => <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{t(label)}</button>)}
    </div></div>
    {tab === "image" ? <div className="history-photo-spread"><div className="history-main-image">
      {job.field.geometry ? <ParcelMap geometry={job.field.geometry} image={image.image} height="100%" compact/> : <p>{t("Kayıtlı geometri yok.")}</p>}
      <div className="history-image-dock"><span>{dayLabel(day)}</span><span>{job.analysis.source}</span><select aria-label="Geçmiş görüntü katmanı" value={layer} disabled={!metrics.length} onChange={e => setLayer(e.target.value)}>
        {metrics.map(metric => <option key={metric.id} value={metric.id}>{metric.id}</option>)}</select></div>
    </div><div className="history-side-images">{previewLayers.map(metric => <HistoryThumbnail key={metric} job={job} date={day} layer={metric} onClick={() => setLayer(metric)}/>)}</div></div>
      : tab === "metrics" ? <div className="history-metrics"><h2>{t("Kayıtlı indeksler")} · {dayLabel(day)}</h2><dl>
        {metrics.map(metric => <div key={metric.id}><dt>{metric.id}<small>{metric.label}</small></dt><dd>{format(measurement?.stats?.[metric.id]?.mean)}</dd></div>)}</dl></div>
        : <div className="history-source-overview"><h2>{t("Kaynaklar ve yöntem")}</h2><dl>
          <div><dt>{t("Kaynak")}</dt><dd>{job.analysis.source}</dd></div><div><dt>{t("Yöntem")}</dt><dd>{job.analysis.method || "—"}</dd></div>
          <div><dt>{t("Kalite maskesi")}</dt><dd>{job.analysis.mask || t("Bilgi yok")}</dd></div>
          <div><dt>{t("Parsel")}</dt><dd>{job.field.name} · {job.field.version ? "v" + job.field.version : t("Sürüm bilgisi yok")}</dd></div>
        </dl></div>}
    {image.error && <p className="error" role="alert">{image.error}<button onClick={image.retry}>{t("Tekrar dene")}</button></p>}
    {image.loading && <p role="status" className="history-image-status">{t("Kayıtlı katman yükleniyor…")}</p>}
    <footer className="history-gallery-footer"><button className="history-open-insights" onClick={onInsights}>{t("Anlaşılır analizi aç")} <ArrowUpRight size={16}/></button>
      <div className="history-date-rail" aria-label="Kayıtlı çekim tarihleri">{dates.slice(0, 8).toReversed().map(date =>
        <button key={date} aria-pressed={day === date} onClick={() => setDay(date)}><i/>{dayLabel(date)}</button>)}</div>
    </footer>
    {job.analysis.demo && <small className="history-gallery-caption">{t("Sentetik indeks katmanı")} · {t("Harita altlığı farklı tarihli olabilir.")}</small>}
  </section>;
}

function HistoryThumbnail({ job, date, layer, onClick }) {
  const result = useHistoryImage(job, date, layer);
  return <button className="history-thumbnail" onClick={onClick} disabled={!onClick} aria-label={layer + " · " + dayLabel(date)}>
    <div>{result.image ? <img src={result.image.url} alt={layer + " · " + dayLabel(date)}/> : <span>{result.error ? t("Görüntü alınamadı") : t("Yükleniyor…")}</span>}</div>
    <strong>{layer}<small>{dayLabel(date)}</small></strong>
  </button>;
}

function ReportPreview({ job }) {
  const date = sceneDatesFor(job.analysis)[0];
  const metric = indices.find(metric => job.analysis.observations?.some(row => Number.isFinite(row.stats?.[metric.id]?.mean)))?.id;
  const result = useHistoryImage(job, date, metric);
  return result.image ? <img className="history-report-image" src={result.image.url} alt={t("Kayıtlı analiz katmanı")}/> : <div className="history-report-placeholder"><Layers3 size={32}/></div>;
}

function OtherObservations({ job, onTemporal }) {
  const dates = sceneDatesFor(job.analysis).slice(0, 4).toReversed();
  const metric = indices.find(metric => job.analysis.observations?.some(row => Number.isFinite(row.stats?.[metric.id]?.mean)))?.id;
  if (!dates.length || !metric) return null;
  return <section className="history-other-observations"><div><h2>{t("Aynı tarlanın zaman içindeki izi")}</h2>
    <button onClick={() => onTemporal?.(job.field.id, { analysis: job.id, date: dates.at(-1), earlier: dates[0], metric })}>{t("Arazi hafızasında karşılaştır")} ↗</button></div>
    <div className="history-contact-sheet">{dates.map(date => <HistoryThumbnail key={date} {...{ job, date }} layer={metric}
      onClick={() => onTemporal?.(job.field.id, { analysis: job.id, date, earlier: dates[0], metric })}/>)}</div>
  </section>;
}
