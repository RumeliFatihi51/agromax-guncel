import {usePlaybackKeys} from "../../components/ui/BodyVisuals";
import Panorama from "../cinema/Panorama";
import SpatialEntry from "../spatial/SpatialEntry";
import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, Download, Droplets, Layers3, MessageSquare, Satellite, X } from "lucide-react";
import { translate as t } from "../../i18n/locale.js";
import { api, fetchAnalysisImage } from "../../api";
import { indices } from "../../../shared/metrics";
import { compareRasters } from "../../../shared/spatial";
import { useRaster } from "../spatial/SpatialWorkbench";
import { rasterImage } from "../spatial/raster-image";
import { colorScale, rgb } from "../spatial/colors";
import ParcelMap from "../fields/ParcelMap";
import { sceneDatesFor } from "../fields/SatelliteScene";
import { memoryDay, memorySeries, memoryEvents, memorySegments } from "./memory-data";
import ParcelMemoryLedger from "./ParcelMemoryLedger";
import "./temporal-memory.css";

const fmt = (value, digits = 2) => Number.isFinite(value) ? value.toLocaleString("tr-TR", { maximumFractionDigits: digits }) : "Veri yok";
const dateLabel = value => value ? new Date(value).toLocaleDateString("tr-TR", { day: "numeric", month: "short", timeZone: "UTC" }) : "—";
const icons = { satellite: Satellite, irrigation: Droplets, field: MessageSquare };
const eventNames = { satellite: "Uydu gözlemi", irrigation: "Sulama kaydı", field: "Saha notu" };

export default function TemporalMemory({ context, records = [], initialSelection, onHistory, onField,
  fields, onFieldChange, onNew, onEdit, canWrite, commercial, onNavigate }) {
  const [selected, setSelected] = useState(initialSelection?.analysis || "");
  const [detail, setDetail] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const completed = context.history.filter(job => job.state === "completed");
  const active = completed.find(job => job.id === selected) || completed.find(job => job.comparable) || completed[0];
  const fieldId = context.field.id, jobId = active?.id;
  const current = detail?.id === jobId && detail?.fieldId === fieldId ? detail : null;
  useEffect(() => {
    if (!jobId) return;
    const controller = new AbortController();
    api("analyses/" + jobId, undefined, "GET", { signal: controller.signal }).then(({ job }) => {
      if (job?.field?.id !== fieldId || !job.analysis) throw new Error("Kayıtlı analiz ve parsel sınırı birlikte alınamadı.");
      if (!controller.signal.aborted) setDetail({ id: jobId, fieldId, job });
    }).catch(error => { if (!controller.signal.aborted) setDetail({ id: jobId, fieldId, error: error.message }); });
    return () => controller.abort();
  }, [jobId, fieldId, attempt]);
  return <div className="memory-desk">
    <header className="memory-heading ag-frame">
      <Panorama scene="temporal" />
      <div><h1>{t("Arazi hafızası")}</h1><p>{t("Tarlanın geçmişini birlikte okuyalım.")}</p></div>
      <div className="memory-context">
        <label><span className="sr-only">{t("Parsel")}</span><select aria-label="Hafıza parseli" value={fieldId} onChange={e => onFieldChange(e.target.value)}>
          {fields.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
        </select></label>
        <label><span className="sr-only">{t("Analiz kaydı")}</span><select aria-label="Hafıza analiz kaydı" value={jobId || ""} onChange={e => setSelected(e.target.value)} disabled={!completed.length}>
          {!completed.length && <option value="">{t("Kayıtlı analiz yok")}</option>}
          {completed.map(job => <option key={job.id} value={job.id}>{dateLabel(job.range?.to || job.finishedAt)} · {job.comparable ? t("Güncel sınır") : t("Eski sınır")} · {job.id.slice(0, 6)}</option>)}
        </select></label>
      </div>
    </header>
    <ParcelMemoryLedger {...{context, records, commercial, onNavigate}}/>
    {!active ? <div className="memory-empty"><CalendarDays size={36}/><h2>{t("Tarlanın hikâyesi burada birikecek.")}</h2>
      <p>{t("Tamamlanan analizler ve saha kayıtları geldiğinde sezonu birlikte inceleyebilirsin.")}</p>
      <button onClick={onField}>{t("Parseli aç")} ↗</button><button disabled={!canWrite} onClick={onNew}>{t("Saha notu ekle")} +</button></div>
      : current?.error ? <p className="error" role="alert">{current.error}
        <button onClick={() => { setDetail(null); setAttempt(value => value + 1); }}>{t("Tekrar dene")}</button>
        <button onClick={onHistory}>{t("Analiz geçmişi")}</button></p>
      : current?.job ? <SeasonMemory key={jobId} {...{ records, initialSelection, onNew, onEdit, commercial, onNavigate }}
        canWrite={canWrite && active.comparable}
        job={current.job} comparable={active.comparable} geometryHash={active.geometryHash} onHistory={onHistory}/>
        : <p role="status">{t("Kayıtlı gözlemler yükleniyor…")}</p>}
  </div>;
}

function useMemoryImage(field, analysis, jobId, day, layer, raster, scale, attempt) {
  const [result, setResult] = useState(null);
  const key = [field.id, jobId, day, layer, attempt].join("/");
  const numeric = useMemo(() => {
    if (layer === "RGB" || !raster) return null;
    const image = rasterImage(raster, field.geometry, scale || colorScale(raster));
    return { url: image.url, bounds: [...image.coordinates[3], ...image.coordinates[1]] };
  }, [raster, field.geometry, layer, scale]);
  useEffect(() => {
    if (layer !== "RGB" || !day || analysis.demo) return;
    const controller = new AbortController();
    let url;
    fetchAnalysisImage(field.id, { analysisId: jobId, date: day, layer, signal: controller.signal }).then(image => {
      if (controller.signal.aborted) URL.revokeObjectURL(image.url);
      else { url = image.url; setResult({ key, image }); }
    }).catch(error => { if (!controller.signal.aborted) setResult({ key, error: error.message }); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [field.id, jobId, day, layer, analysis.demo, key]);
  return layer === "RGB" ? result?.key === key ? result : { loading: !!day } : { image: numeric };
}

function SeasonMemory({ job, comparable, geometryHash, records, initialSelection, onNew, onEdit, canWrite, commercial, onNavigate, onHistory }) {
  const { analysis, field } = job;
  const dates = sceneDatesFor(analysis).toSorted();
  const years = [...new Set([...dates, ...records.map(record => memoryDay(record.payload?.observedAt)).filter(Boolean)].map(date => date.slice(0, 4)))].sort();
  const [year, setYear] = useState(dates.at(-1)?.slice(0, 4) || String(new Date().getUTCFullYear()));
  const seasonDates = dates.filter(date => date.startsWith(year));
  const [pair, setPair] = useState({ from: initialSelection?.earlier, to: initialSelection?.date });
  const start = seasonDates.includes(pair.from) ? pair.from : seasonDates[0];
  const end = seasonDates.includes(pair.to) ? pair.to : seasonDates.at(-1);
  const available = indices.filter(metric => analysis.observations?.some(row => Number.isFinite(row.stats?.[metric.id]?.mean)));
  const [layer, setLayer] = useState(available.some(metric => metric.id === initialSelection?.metric)
    ? initialSelection.metric : analysis.demo ? available[0]?.id || "NDVI" : "RGB");
  const [metric, setMetric] = useState(available.some(item => item.id === "NDVI") ? "NDVI" : available[0]?.id);
  const [mode, setMode] = useState("curtain"), [curtain, setCurtain] = useState(50);
  const [viewport, setViewport] = useState(null), [day, setDay] = useState(end);
  const [running,play]=useState(false);
  const sceneIndex=Math.max(0,seasonDates.indexOf(day));
  useEffect(()=>{if(!running||!seasonDates.length)return;if(sceneIndex>=seasonDates.length-1){play(false);return;}const timer=setTimeout(()=>{const next=seasonDates[sceneIndex+1];setDay(next);setPair(current=>({...current,to:next}));},1000);return()=>clearTimeout(timer);},[running,sceneIndex,year]);
  usePlaybackKeys({enabled:seasonDates.length>0,current:sceneIndex,max:seasonDates.length-1,seek:i=>{play(false);setDay(seasonDates[i]);setPair(current=>({...current,to:seasonDates[i]}));},toggle:()=>{if(sceneIndex===seasonDates.length-1){setDay(seasonDates[0]);setPair(current=>({...current,to:seasonDates[0]}));}play(v=>!v)}});
  const [imageAttempt, setImageAttempt] = useState(0);
  const [weather, setWeather] = useState(null), [weatherBusy, setWeatherBusy] = useState(false), [weatherError, setWeatherError] = useState("");
  const [irrigation, setIrrigation] = useState({ records: [] }), [focusEvent, setFocusEvent] = useState(null);
  useEffect(() => {
    if (!commercial || !comparable) return;
    const controller = new AbortController();
    api("v1/records/irrigation?fieldId=" + field.id, undefined, "GET", { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setIrrigation(value); })
      .catch(error => { if (!controller.signal.aborted) setIrrigation({ records: [], error: error.message }); });
    return () => controller.abort();
  }, [commercial, comparable, field.id]);
  const observation = date => ({ id: job.id, date, provider: analysis.provider });
  const first = useRaster(field.id, geometryHash, observation(start), layer, !!start && layer !== "RGB");
  const last = useRaster(field.id, geometryHash, observation(end), layer, !!end && layer !== "RGB");
  const difference = useMemo(() => first.data && last.data ? compareRasters(last.data, first.data) : null, [first.data, last.data]);
  const commonScale = useMemo(() => first.data && last.data ? colorScale(first.data, last.data) : null, [first.data, last.data]);
  const deltaScale = useMemo(() => difference ? colorScale(difference, null, true) : null, [difference]);
  const displayScale = mode === "difference" ? deltaScale : commonScale;
  const left = useMemoryImage(field, analysis, job.id, start, layer, first.data, commonScale, imageAttempt);
  const right = useMemoryImage(field, analysis, job.id, end, layer, mode === "difference" ? difference : last.data, displayScale, imageAttempt);
  const events = [...memoryEvents(analysis, records, year, geometryHash),
    ...irrigation.records.filter(record => record.data.date?.startsWith(year)).map(record => ({
      id: record.id, date: record.data.date, kind: "irrigation", title: "Sulama kaydı",
      detail: fmt(record.data.volumeM3) + " m³ · " + record.data.state, domainRecord: record,
    }))].sort((a, b) => a.date.localeCompare(b.date));
  const vegetation = memorySeries(analysis, metric, year), moisture = memorySeries(analysis, "NDMI", year);
  const rain = (weather?.year === year ? weather.observations : []).map(row => ({ date: row.date, value: row.values.PRECTOTCORR }));
  const thermalMetric = ["LST", "LST_C", "ST_B10", "surfaceTemperature"].find(id => analysis.observations?.some(row => Number.isFinite(row.stats?.[id]?.mean)));
  const thermal = thermalMetric ? memorySeries(analysis, thermalMetric, year) : [];
  const allDates = [...new Set([...seasonDates, ...events.map(event => event.date), ...rain.map(row => row.date)])].sort();
  const selectedDay = allDates.includes(day) ? day : end || allDates.at(-1);
  const focusedEvent = events.find(event => event.id === focusEvent?.id);
  function selectDay(value) { setDay(value); if (seasonDates.includes(value)) setPair(current => ({ ...current, to: value })); }
  const tracks = [
    { id: metric, title: metric === "NDVI" ? "Bitki örtüsü" : indices.find(item => item.id === metric)?.label || "Seçili indeks", unit: indices.find(item => item.id === metric)?.unit || "birimsiz", rows: vegetation, color: "#1c6060", kind: "line" },
    { id: "NDMI", title: "Su göstergesi", unit: "birimsiz", rows: moisture, color: "#709fb8", kind: "line" },
    { id: "rain", title: "Yağış", unit: "mm/gün", rows: rain, color: "#648fae", kind: "bars" },
    { id: thermalMetric || "thermal", title: "Yüzey sıcaklığı", unit: thermal.length ? analysis.observations.find(row => row.stats?.[thermalMetric])?.stats?.[thermalMetric]?.unit || "Kaynak birimi" : "Veri yok", rows: thermal, color: "#b47c63", kind: "dots" },
  ];
  async function loadWeather() {
    setWeatherBusy(true); setWeatherError("");
    try {
      const until = new Date(Math.min(Date.parse(year + "-12-31"), Date.now() - 86400000)).toISOString().slice(0, 10);
      const value = await api("v1/weather/history", { fieldId: field.id, start: year + "-01-01", end: until });
      setWeather({ ...value, year });
    } catch (error) { setWeatherError(error.message); }
    finally { setWeatherBusy(false); }
  }
  function exportSeason() {
    const body = { schemaVersion: 1, fieldId: field.id, geometryHash, analysisId: job.id, year, demo: !!analysis.demo,
      source: analysis.source, method: analysis.method, comparison: { start, end, layer }, tracks,
      events: events.map(({ record, domainRecord, ...event }) => event) };
    const url = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = "agromax-sezon-" + year + ".json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function moveCurtain(event) {
    const bounds = event.currentTarget.parentElement.getBoundingClientRect();
    setCurtain(Math.min(100, Math.max(0, (event.clientX - bounds.left) / bounds.width * 100)));
  }
  return <>
    {!comparable && <p className="memory-warning">{t("Bu analiz, kaydedildiği eski parsel sınırıyla gösteriliyor.")}</p>}
    <div className="memory-season-controls">
      <label><CalendarDays size={17}/><select aria-label="Hafıza sezonu" value={year} onChange={e => { setYear(e.target.value); setFocusEvent(null); }}>
        {years.map(value => <option key={value} value={value}>{value} · {t("sezon")}</option>)}
      </select></label>
      <button aria-label="Önceki sezon" disabled={years.indexOf(year) <= 0} onClick={() => setYear(years[years.indexOf(year) - 1])}><ChevronLeft size={18}/></button>
      <span className="memory-mini-season" aria-hidden="true"/>
      <button aria-label="Sonraki sezon" disabled={years.indexOf(year) >= years.length - 1} onClick={() => setYear(years[years.indexOf(year) + 1])}><ChevronRight size={18}/></button>
    </div>
    {comparable && start && end && <SpatialEntry field={field} view="timeline" onNavigate={onNavigate}
      selection={{analysis:job.id, priorAnalysis:start!==end?job.id:undefined, metric:layer==="RGB"?(metric||"NDVI"):layer,
        date:end, earlier:start!==end?start:undefined}}/>}
    {seasonDates.length>0&&<div className="la-filmstrip"><button type="button" onClick={()=>{if(sceneIndex===seasonDates.length-1)selectDay(seasonDates[0]);play(v=>!v)}}>{running?"Duraklat":"Oynat"} · Space</button>{seasonDates.map(value=>{const cloud=analysis.scenes?.find(row=>row.properties?.datetime?.slice(0,10)===value)?.properties?.["eo:cloud_cover"];return <button key={value} type="button" aria-pressed={day===value} onClick={()=>{play(false);selectDay(value)}}>{dateLabel(value)}<small>{Number.isFinite(cloud)?"Bulut %"+fmt(cloud,1):"Bulut bilgisi yok"}</small>{Number.isFinite(cloud)&&<meter min="0" max="100" value={cloud}/>}</button>})}</div>}
    <div className="memory-opening">
      <section className="memory-comparison" aria-label="Tarihli görüntü karşılaştırması">
        <header><div className="memory-modes">{[["curtain","Perde"],["split","Yan yana"],["difference","Fark"]].map(([id, label]) =>
          <button key={id} aria-pressed={mode === id} disabled={id === "difference" && (!difference?.values.some(Number.isFinite) || layer === "RGB")}
            onClick={() => setMode(id)}>{t(label)}</button>)}</div>
          <label><Layers3 size={16}/><select aria-label="Hafıza harita katmanı" value={layer} onChange={e => { setLayer(e.target.value); setMode("curtain"); }}>
            {!analysis.demo && <option value="RGB">{t("Doğal renk")}</option>}
            {available.map(item => <option key={item.id} value={item.id}>{item.id} · {item.label}</option>)}
          </select></label></header>
        <div className="memory-map-pair" data-mode={mode}>
          {field.geometry && seasonDates.length ? <>
            <div className="memory-map-right"><ParcelMap geometry={field.geometry} image={right.image} height="100%" compact mapId="after" sharedViewport={viewport} onViewport={setViewport}/></div>
            {mode !== "difference" && <div className="memory-map-left" style={mode === "curtain" ? { clipPath: "inset(0 " + (100 - curtain) + "% 0 0)" } : undefined}>
              <ParcelMap geometry={field.geometry} image={left.image} height="100%" compact mapId="before" sharedViewport={viewport} onViewport={setViewport}/></div>}
            <span className="memory-date-label memory-date-before">{dateLabel(start)}</span><span className="memory-date-label memory-date-after">{dateLabel(end)}</span>
            {mode === "curtain" && <div className="memory-curtain" style={{ left: curtain + "%" }}
              role="slider" tabIndex="0" aria-label="Harita üzerindeki karşılaştırma perdesi" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(curtain)}
              onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); moveCurtain(event); }}
              onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) moveCurtain(event); }}
              onPointerUp={event => event.currentTarget.releasePointerCapture(event.pointerId)}
              onKeyDown={event => {
                if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
                  event.preventDefault();
                  setCurtain(current => event.key === "Home" ? 0 : event.key === "End" ? 100 : Math.max(0, Math.min(100, current + (event.key === "ArrowLeft" ? -5 : 5))));
                }
              }}><span>‹ ›</span></div>}
          </> : <p className="memory-map-empty">{t("Bu sezonda haritada gösterilecek kayıtlı çekim yok.")}</p>}
        </div>
        <footer>
          <label>{t("Başlangıç")}<select aria-label="Karşılaştırma başlangıcı" value={start || ""} disabled={!seasonDates.length} onChange={e => setPair(current => ({ ...current, from: e.target.value }))}>
            {seasonDates.map(value => <option key={value} value={value}>{dateLabel(value)}</option>)}</select></label>
          <label>{t("Bitiş")}<select aria-label="Karşılaştırma bitişi" value={end || ""} disabled={!seasonDates.length} onChange={e => selectDay(e.target.value)}>
            {seasonDates.map(value => <option key={value} value={value}>{dateLabel(value)}</option>)}</select></label>
          {mode === "curtain" && <label className="memory-curtain-control"><span>{t("Perde konumu")}</span><input type="range" aria-label="Karşılaştırma perdesi" min="0" max="100" value={curtain} onChange={e => setCurtain(Number(e.target.value))}/></label>}
        </footer>
        {(first.loading || last.loading || left.loading || right.loading) && <p role="status">{t("Tarihli görüntüler yükleniyor…")}</p>}
        {(first.error || last.error || left.error || right.error) && <p role="alert">{first.error || last.error || left.error || right.error}
          <button onClick={() => { first.retry(); last.retry(); setImageAttempt(value => value + 1); }}>{t("Tekrar dene")}</button></p>}
        <small className="memory-map-source">{analysis.demo ? t("Sentetik indeks katmanı") : analysis.source} · {t("Harita altlığı farklı tarihli olabilir.")}{mode === "difference" && " · " + t("Bitiş − başlangıç")}</small>
        {layer !== "RGB" && displayScale && <div className="memory-map-legend" aria-label="Karşılaştırma renk ölçeği">
          <span>{fmt(displayScale.min, 3)}</span><i style={{ background: "linear-gradient(90deg," + displayScale.palette.map(rgb).join(",") + ")" }}/><span>{fmt(displayScale.max, 3)}</span>
          <small>{layer} · {first.data?.unit}</small>
        </div>}
        {(left.image || right.image) && <div className="memory-contact-sheet">
          {[[start, left.image], [end, right.image]].map(([date, image], index) => image && <button key={index} onClick={() => selectDay(date)}>
            <img src={image.url} alt={layer + " · " + dateLabel(date) + (mode === "difference" && index === 1 ? " · Fark" : "")}/><span><Satellite size={12}/>{dateLabel(date)} · {mode === "difference" && index === 1 ? t("Fark") : layer}</span>
          </button>)}
        </div>}
      </section>
      <aside className="memory-journal">
        <h2><CalendarDays size={24}/>{t("Sezonun izleri")}</h2>
        <ol>{events.toReversed().slice(0, 3).map(event => {
          const Icon = icons[event.kind];
          return <li key={event.id}><Icon size={22}/><button onClick={() => { selectDay(event.date); setFocusEvent(event); }}>
            <strong>{dateLabel(event.date)} · {t(eventNames[event.kind])}</strong><span>{event.title}</span></button></li>;
        })}</ol>
        {!events.length && <p>{t("Bu sezonda henüz olay kaydı yok.")}</p>}
        <a href="#memory-ledger" onClick={e => { e.preventDefault(); document.getElementById("memory-ledger")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }); }}>{t("Günlüğü aç")} ↗</a>
      </aside>
    </div>
    <section className="memory-track-section" aria-labelledby="memory-tracks-title">
      <header className="memory-section-heading"><h2 id="memory-tracks-title">{t("Bir sezon, dört farklı bakış")}</h2>
        <label><span className="sr-only">{t("Grafik indeksi")}</span><select aria-label="Hafıza grafik indeksi" value={metric || ""} disabled={!available.length} onChange={e => setMetric(e.target.value)}>
          {available.map(item => <option key={item.id} value={item.id}>{item.id} · {item.label}</option>)}</select></label></header>
      <div className="memory-track-layout"><div className="memory-tracks">
        {tracks.map(track => <MemoryTrack key={track.id} {...{ track, selectedDay, allDates, selectDay }}/>)}
        {allDates.length > 0 && <label className="memory-day-slider"><span>{t("Seçili gün")} · {dateLabel(selectedDay)}</span>
          <input aria-label="Sezon günü" type="range" min="0" max={allDates.length - 1} value={Math.max(0, allDates.indexOf(selectedDay))}
            onChange={e => selectDay(allDates[Number(e.target.value)])}/></label>}
      </div>
      <aside className="memory-date-inspector"><h3><CalendarDays size={20}/>{dateLabel(selectedDay)} {year}</h3>
        <dl>{tracks.map(track => <div key={track.id}><dt>{t(track.title)}<small>{track.id === "rain" ? "NASA POWER" : track.id === "thermal" ? t("Termal gözlem gerekli") : track.id}</small></dt>
          <dd>{fmt(track.rows.find(row => row.date === selectedDay)?.value)}{Number.isFinite(track.rows.find(row => row.date === selectedDay)?.value) && <small>{track.unit}</small>}</dd></div>)}</dl>
        <p>{analysis.demo ? t("Sentetik gözlem") : t("Kaynaklarıyla kayıtlı gözlem")}</p>
      </aside></div>
      <div className="memory-provenance"><p>{t("Kaynağı ve tarihiyle birlikte.")} {t("NDMI bitki su göstergesidir. Toprak nem yüzdesi değildir.")}</p>
        {commercial && comparable && <button disabled={weatherBusy} onClick={loadWeather}>{weatherBusy ? t("Meteoroloji alınıyor…") : t("Geçmiş yağışı getir")} ↗</button>}
        <button onClick={() => onNavigate("satellite", field.id)}>{t("Termal kaynakları incele")} ↗</button>
      </div>
      {weatherError && <p role="alert" className="error">{weatherError}</p>}
      {weather?.year === year && <p className="memory-caption">{weather.source} · {weather.nativeGrid}</p>}
    </section>
    <section className="memory-season-story" id="memory-ledger"><h2>{t("Bu sezon ne değişti?")}</h2>
      <div className="memory-story-spread"><SeasonDial {...{ year, events, selectedDay, selectDay }}/>
        <div className="memory-ledger"><header><h3>{t("Müdahale ve gözlem kayıtları")}</h3><button disabled={!canWrite} onClick={onNew}>{t("Saha notu ekle")} +</button></header>
          {events.length ? <ol>{events.toReversed().map(event => {
            const Icon = icons[event.kind];
            return <li key={event.id} data-active={selectedDay === event.date}><span><Icon size={19}/></span><time>{dateLabel(event.date)}</time>
              <div><strong>{event.title}</strong><small>{event.detail}</small></div>
              <button aria-label={event.title + " · " + dateLabel(event.date) + " · Kayıt ayrıntısı"} onClick={() => { selectDay(event.date); setFocusEvent(event); }}>{t("Kayıt ayrıntısı")} ↗</button></li>;
          })}</ol> : <p>{t("Bu sezonda kayıtlı müdahale veya gözlem yok.")}</p>}
          {irrigation.error && <p role="alert">{irrigation.error}</p>}
        </div>
      </div>
    </section>
    <footer className="memory-source-footer"><div><h3>{t("Kaynaklar ve gözlem boşlukları")}</h3>
      {[[analysis.source || "Uydu", vegetation], ["NDMI", moisture], ["NASA POWER", rain], [t("Termal"), thermal]].map(([name, rows]) =>
        <div className="memory-coverage" key={name}><strong>{name}</strong><span aria-label={name + " · " + rows.filter(row => Number.isFinite(row.value)).length + " kayıt"}>
          {Array.from({ length: 12 }, (_, i) => <i key={i} title={String(i + 1) + ". ay"} data-observed={rows.some(row => Number.isFinite(row.value) && Number(row.date.slice(5, 7)) === i + 1)}/>)}
        </span><small>{rows.filter(row => Number.isFinite(row.value)).length} {t("gözlem")}</small></div>)}
      <small>{t("Her hücre bir ayı gösterir. Renk, o ayda en az bir geçerli gözlem bulunduğunu belirtir.")}</small>
    </div>
      <div className="memory-export"><button onClick={exportSeason}><Download size={17}/>{t("Sezon raporunu indir")}</button>
        <button onClick={onHistory}>{t("Analiz geçmişi")} <ArrowUpRight size={15}/></button>
        <small>{analysis.demo ? t("Sentetik eğitim verisi") : analysis.method} · {job.id.slice(0, 8)}</small></div>
    </footer>
    {focusedEvent && <div className="memory-event-detail" role="region" aria-label="Seçili olay">
      <button className="memory-event-close" aria-label="Olayı kapat" onClick={() => setFocusEvent(null)}><X size={19}/></button>
      <small>{dateLabel(focusedEvent.date)}</small><h3>{focusedEvent.title}</h3><p>{focusedEvent.detail}</p>
      {focusedEvent.record && <button disabled={!canWrite} onClick={() => onEdit(focusedEvent.record)}>{t("Notu düzenle")} ↗</button>}
      {focusedEvent.kind === "satellite" && <button onClick={onHistory}>{t("Analiz geçmişi")} ↗</button>}
      {focusedEvent.domainRecord && <button onClick={() => onNavigate("operations", field.id)}>{t("Sulama kayıtlarını aç")} ↗</button>}
    </div>}
  </>;
}

function MemoryTrack({ track, allDates, selectedDay, selectDay }) {
  const finite = track.rows.filter(row => Number.isFinite(row.value));
  const values = finite.map(row => row.value);
  const lo = track.kind === "bars" ? 0 : Math.min(...values), hi = Math.max(...values);
  const pad = Math.max((hi - lo) * .12, .01), min = track.kind === "bars" ? 0 : lo - pad, max = Math.max(hi + pad, min + .01);
  const from = Date.parse(allDates[0]), until = Date.parse(allDates.at(-1));
  const x = date => 48 + (until > from ? (Date.parse(date) - from) / (until - from) : .5) * 600;
  const y = value => 92 - (value - min) / (max - min) * 73;
  return <div className="memory-track"><div><strong>{t(track.title)}</strong><small>{track.id === "rain" ? track.unit : track.id === "thermal" ? "—" : track.id}</small></div>
    {finite.length ? <svg viewBox="0 0 680 116" role="group" aria-label={track.title + " zaman çizelgesi"}>
      {[0, 1, 2].map(i => <g key={i}><line x1="48" x2="648" y1={19 + i * 36.5} y2={19 + i * 36.5} className="memory-grid"/>
        <text x="38" y={23 + i * 36.5} textAnchor="end">{fmt(max - i / 2 * (max - min), track.kind === "bars" ? 1 : 3)}</text></g>)}
      {track.kind === "line" && memorySegments(track.rows).map((segment, i) => <polyline key={i}
        points={segment.map(row => x(row.date) + "," + y(row.value)).join(" ")} fill="none" stroke={track.color} strokeWidth="2.5"/>)}
      {selectedDay && <line x1={x(selectedDay)} x2={x(selectedDay)} y1="8" y2="94" stroke="#bc8a70" strokeDasharray="4 3"/>}
      {finite.map(row => <g key={row.date} role="button" tabIndex="0" aria-label={dateLabel(row.date) + " · " + fmt(row.value) + " " + track.unit}
        onClick={() => selectDay(row.date)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectDay(row.date); } }}>
        <title>{dateLabel(row.date)} · {fmt(row.value)} {track.unit}</title>
        {track.kind === "bars" ? <rect x={x(row.date) - 3} y={y(row.value)} width="6" height={Math.max(row.value === 0 ? 1 : 0, 92 - y(row.value))} fill={track.color}/> :
          <circle cx={x(row.date)} cy={y(row.value)} r="3.5" fill="#f2efea" stroke={track.color} strokeWidth="2"/>}
        <circle cx={x(row.date)} cy={y(row.value)} r="11" fill="transparent"/>
      </g>)}
      {[allDates[0], allDates[Math.floor(allDates.length / 2)], allDates.at(-1)].filter((value, i, dates) => value && dates.indexOf(value) === i).map(date =>
        <text key={date} x={x(date)} y="111" textAnchor="middle">{dateLabel(date)}</text>)}
    </svg> : <div className="memory-track-empty">{t("Bu dönem için kayıtlı veri yok.")}</div>}
  </div>;
}

function SeasonDial({ year, events, selectedDay, selectDay }) {
  const start = Date.parse(year + "-01-01"), span = Date.parse((Number(year) + 1) + "-01-01") - start;
  const position = (date, radius) => {
    const angle = (Date.parse(date) - start) / span * 2 * Math.PI - Math.PI / 2;
    return [150 + Math.cos(angle) * radius, 150 + Math.sin(angle) * radius];
  };
  return <div className="memory-season-dial"><svg viewBox="0 0 300 300" role="group" aria-label="Sezon olay takvimi">
    {Array.from({ length: 60 }, (_, i) => {
      const angle = i / 60 * 2 * Math.PI - Math.PI / 2;
      return <line key={i} x1={150 + Math.cos(angle) * 111} y1={150 + Math.sin(angle) * 111}
        x2={150 + Math.cos(angle) * (i % 5 ? 115 : 119)} y2={150 + Math.sin(angle) * (i % 5 ? 115 : 119)} stroke="#a8c2b6" strokeWidth=".7"/>;
    })}
    {Array.from({ length: 12 }, (_, i) => {
      const month = year + "-" + String(i + 1).padStart(2, "0") + "-01", [x, y] = position(month, 128);
      return <text key={i} x={x} y={y} textAnchor="middle">{new Date(month).toLocaleDateString("tr-TR", { month: "short", timeZone: "UTC" })}</text>;
    })}
    {["satellite", "irrigation", "field"].map((kind, index) => <g key={kind}>
      <circle cx="150" cy="150" r={100 - index * 21} className="memory-dial-track"/>
      {memorySegments(events.filter(event => event.kind === kind).map(event => ({ date: event.date, value: 1 }))).filter(segment => segment.length > 1).map((segment, i) => {
        const offset = (Date.parse(segment[0].date) - start) / span * 100;
        const length = (Date.parse(segment.at(-1).date) - Date.parse(segment[0].date)) / span * 100;
        return <circle key={i} cx="150" cy="150" r={100 - index * 21} fill="none" pathLength="100"
          stroke={["#adcfab", "#89b2c7", "#e6d8c8"][index]} strokeWidth="9" strokeDasharray={length + " 100"}
          strokeDashoffset={-offset} transform="rotate(-90 150 150)"/>;
      })}
      {events.filter(event => event.kind === kind).map(event => {
        const [x, y] = position(event.date, 100 - index * 21);
        return <g key={event.id} role="button" tabIndex="0" aria-label={dateLabel(event.date) + " · " + eventNames[kind]}
          onClick={() => selectDay(event.date)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectDay(event.date); } }}>
          <title>{dateLabel(event.date)} · {event.title}</title><circle cx={x} cy={y} r="10" fill="transparent"/>
          <circle cx={x} cy={y} r={event.date === selectedDay ? 5 : 3.5} fill={["#adcfab", "#89b2c7", "#e6d8c8"][index]}/>
        </g>;
      })}
    </g>)}
    <text x="150" y="151" textAnchor="middle" className="memory-dial-year">{year}</text><text x="150" y="173" textAnchor="middle">{t("sezonu")}</text>
  </svg><div>{[["satellite","Gözlem"],["irrigation","Sulama"],["field","Saha"]].map(([kind, label], i) =>
    <span key={kind}><i style={{ background: ["#adcfab","#89b2c7","#e6d8c8"][i] }}/>{t(label)} · {events.filter(event => event.kind === kind).length}</span>)}</div></div>;
}
