import { translate } from "../../i18n/locale.js";
import SceneHeaderMedia from "../cinema/SceneHeaderMedia";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import { Fragment, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  RefreshCw,
  Satellite,
  CalendarDays,
  ShieldCheck,
  Info,
  Download,
} from "lucide-react";
import ObservationPlot from "./ObservationPlot";
import { api, requestAnalysis } from "../../api";
import { useAreaFormat } from "../../components/PreferenceProvider";
import {
  indices,
  metrics,
  unavailable,
  observationAngles,
  metricAvailability,
} from "../../../shared/metrics";
import SatelliteScene, { sceneDatesFor } from "./SatelliteScene";
import AnalysisReport from "./AnalysisReport";
import { FieldStatus } from "./FieldInsights";
import { openSentinelMetrics, openSentinelProvider } from "../../../shared/open-sentinel";
export const number = (value) =>
  Number.isFinite(value)
    ? value.toLocaleString("tr-TR", {
        minimumFractionDigits: 3,
        maximumFractionDigits: 3,
      })
    : "—";
export const date = (value) =>
  value
    ? new Date(value).toLocaleDateString("tr-TR", {
        timeZone: "Europe/Istanbul",
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";
function download(data, name, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
function ParcelRevisions({ fieldId }) {
  const [revisions, setRevisions] = useState(null);
  const [error, setError] = useState("");
  const controller = useRef(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function load() {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setError("");
    try {
      const response = await api("records/" + fieldId + "/revisions", undefined, "GET", { signal: request.signal });
      if (!request.signal.aborted) setRevisions(response.revisions);
    } catch (failure) {
      if (!request.signal.aborted) setError(failure.message);
    } finally {
      controller.current = null;
    }
  }
  const actions = { snapshot: translate("İlk kayıt"), created: translate("Oluşturuldu"), update: translate("Düzenlendi"), delete: translate("Kaldırıldı"), restore: translate("Geri alındı") };
  return <details className="parcel-report-details" onToggle={event => {
    if (event.currentTarget.open && revisions === null && !error) void load();
  }}>
    <summary>{translate("Parsel değişiklik geçmişi")}</summary>
    {error ? <p role="alert">{error} <button className="text-button" onClick={load}>{translate("Tekrar dene")}</button></p> :
      revisions === null ? <p role="status">{translate("Geçmiş yükleniyor…")}</p> :
      revisions.length ? <div className="table-wrap"><table><thead><tr><th>{translate("Sürüm")}</th><th>{translate("İşlem")}</th><th>{translate("Tarih")}</th><th>{translate("Geometri özeti")}</th></tr></thead>
        <tbody>{revisions.map(item => <tr key={item.version}><th scope="row">v{item.version}</th>
          <td>{actions[item.action]}</td><td>{item.changedAt ? date(item.changedAt) : "—"}</td>
          <td><code title={item.geometryVersion}>{item.geometryVersion?.slice(0, 12)}</code></td></tr>)}</tbody>
      </table></div> : <p>{translate("Parsel sürüm geçmişi henüz kaydedilmemiş.")}</p>}
  </details>;
}

export default function FieldAnalysis({
  field,
  onBack,
  onEdit,
  onAnalysis,
  initialAnalysis = null,
  archiveId,
  embedded = false,
  selectedMetric,
  onSelectMetric,
  satellite,
  canAnalyze = true,
  onConnections,
  onAssistant,
  onInsights,
  parcelDesk = false,
  workspaceActions,
}) {
  const areaFormat = useAreaFormat();
  const Heading = embedded ? "h2" : "h1";
  const DetailGroup = parcelDesk ? "div" : Fragment;
  const request = useRef(null);
  const [analysis, setAnalysis] = useState(initialAnalysis),
    [status, setStatus] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [localMetric, setMetricId] = useState("NDVI"),
    [selectedDate, setSelectedDate] = useState(""),
    [mapMetric, setMapMetric] = useState(null),
    [group, setGroup] = useState("Tümü"),
    [job, setJob] = useState(null);
  useEffect(
    () => () => {
      request.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (initialAnalysis) {
      setAnalysis(initialAnalysis);
      api("satellite/status")
        .then(setStatus)
        .catch((e) => setError(e.message));
      return;
    }
    let active = true;
    setAnalysis(null);
    setError("");
    api("records/" + field.id + "/analysis")
      .then((data) => {
        if (active) {
          setAnalysis(data.analysis);
          setStatus(data.status);
          onAnalysis?.(field.id, data.analysis);
        }
      })
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [field.id, initialAnalysis]);
  const connection = status ?? satellite;
  const openSource = connection?.provider === openSentinelProvider;
  async function retryConnection() {
    try {
      setError("");
      setStatus(await api("satellite/status"));
    } catch (error) {
      setError(error.message);
    }
  }
  async function refresh() {
    if (!connection?.configured || !canAnalyze || busy || !field.geometry) return;
    setBusy(true);
    setError("");
    request.current?.abort();
    request.current = new AbortController();
    try {
      const data = await requestAnalysis(field.id, {
        signal: request.current.signal,
        onJob: setJob,
      });
      setAnalysis(data.analysis);
      setStatus(data.status);
      onAnalysis?.(field.id, data.analysis);
    } catch (e) {
      if (e.name !== "AbortError") setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const syncRevision=useWorkspaceSync();
  useEffect(()=>{
    if(!syncRevision||initialAnalysis||busy)return;
    const controller=new AbortController();
    api(`records/${field.id}/analysis`,undefined,'GET',{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted){setAnalysis(value.analysis);setStatus(value.status);}})
      .catch(error=>{if(!controller.signal.aborted)setError(error.message);});
    return ()=>controller.abort();
  },[syncRevision,field.id,initialAnalysis,busy]);
  const sceneDates = sceneDatesFor(analysis);
  const imageDate = sceneDates.includes(selectedDate) ? selectedDate : sceneDates[0];
  const catalog = [...metrics, ...observationAngles];
  const metricId = catalog.some((metric) => metric.id === selectedMetric) ? selectedMetric : localMetric;
  const provider = analysis?.provider || status?.provider || "cdse";
  const availability = (id) => analysis?.demo && !analysis.comparison?.[id] ? translate("Bu katman örnek veri setinde yok.") : provider === openSentinelProvider
    ? analysis?.availableMetrics && !analysis.availableMetrics.includes(id) ? translate("Bu kayıt bu katmanı içermiyor.")
      : openSentinelMetrics.some(metric => metric.id === id) ? null : translate("Bu katman açık Sentinel-2 arşivi analizinde yok.")
    : metricAvailability(id, provider);
  const layers = provider === openSentinelProvider ? openSentinelMetrics.filter(({ id }) => !availability(id)).map(({ id }) => ({ id, label: id })) : [
    ...(analysis?.demo ? [] : [{ id: "RGB", label: translate("Doğal renk (RGB)") }]),
    ...catalog.filter(({ id }) => !availability(id))
      .map(({ id }) => ({ id, label: id })),
  ];
  function selectMetric(id) {
    if (onSelectMetric) onSelectMetric(id);
    else setMetricId(id);
    if (layers.some((layer) => layer.id === id)) setMapMetric(id);
  }
  const metric = catalog.find((m) => m.id === metricId),
    comparison = analysis?.comparison?.[metricId];
  const observations =
    analysis?.observations?.filter((o) => o.stats[metricId]) || [];
  const canCompare = comparison?.current && comparison?.previous;
  const filteredMetrics = catalog.filter(
    (m) => group === "Tümü" || m.group === group,
  );
  const exportCsv = () => {
    const rows = [
      [
        translate("Gösterge"),
        "Bu ay ortalama",
        translate("Geçen ay ortalama"),
        "Mutlak fark",
        translate("Geçerli gözlem bu ay"),
        translate("Geçerli gözlem önceki ay"),
      ],
      ...catalog.map((m) => {
        const c = analysis?.comparison?.[m.id];
        return [
          m.id,
          c?.current?.mean ?? "",
          c?.previous?.mean ?? "",
          c?.delta ?? "",
          c?.current?.observations ?? "",
          c?.previous?.observations ?? "",
        ];
      }),
    ];
    download(
      "\uFEFF" + rows.map((r) => r.join(";")).join("\r\n"),
      "agromax-analiz.csv",
      "text/csv;charset=utf-8",
    );
  };
  const showConnectionWarning = !initialAnalysis && connection && !connection.configured;
  const connectionTitle = connection?.unavailable
    ? translate("Uydu bağlantı durumu alınamadı.")
    : translate("Uydu analizi için kaynak ayarı gerekli.");
  const connectionActions = showConnectionWarning && <>
    {onConnections && <button className="text-button" onClick={onConnections}>{translate("Veri bağlantılarını aç")}</button>}
    <button className="text-button" onClick={retryConnection}>{translate("Bağlantıyı yeniden kontrol et")}</button>
  </>;
  return (
    <div className={parcelDesk ? "analysis-page parcel-detail" : "analysis-page"}>
      <DetailGroup {...(parcelDesk ? { className: "parcel-detail-nav" } : {})}>
        <button className="text-button" onClick={onBack}>
          <ArrowLeft size={17} />
          {initialAnalysis ? translate("Analiz geçmişine dön") : translate("Tarlalara dön")}
        </button>
        {workspaceActions && <div className="parcel-detail-actions">{workspaceActions}</div>}
      </DetailGroup>
      <header className={parcelDesk ? "parcel-detail-heading" : "analysis-heading"}>
        <div>
          <span className="eyebrow">{translate("PARSEL ANALİZİ")}</span>
          <Heading>{field.name}</Heading>
          <p>
            {field.crop || "Ürün belirtilmedi"} ·{" "}
            {areaFormat.format(field.area)} ·{" "}
            {field.location || "Konum belirtilmedi"}
            {field.sowingDate && " · Ekim " + date(field.sowingDate)}
          </p>
        </div>
        <div className={parcelDesk ? "parcel-detail-controls" : undefined}>
          {onEdit && (
            <button className="secondary" onClick={onEdit}>{translate("Sınırı düzenle")}</button>
          )}
          {!initialAnalysis && (
            <button
              className="primary"
              onClick={refresh}
              disabled={!connection?.configured || !canAnalyze || busy || !field.geometry}
            >
              <RefreshCw size={17} className={busy ? "spin" : ""} />
              {busy
                ? job?.state === "queued"
                  ? "Kuyrukta…"
                  : translate("Gerçek veriler işleniyor…")
                : translate("Uydu verilerini güncelle")}
            </button>
          )}
        </div>
        {!parcelDesk && <SceneHeaderMedia />}
      </header>
      {!parcelDesk && onInsights && <FieldStatus field={field} analysis={analysis} onOpen={onInsights} />}
      {!parcelDesk && !initialAnalysis && <ParcelRevisions key={field.id + ":" + (field.version || 1)} fieldId={field.id} />}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!initialAnalysis && !canAnalyze && (
        <p className="data-warning"><Info size={19} />{translate("Yeni analiz için çalışma alanı yetkisi ve hesabın gerektirdiği e-posta doğrulaması gerekli.")}</p>
      )}
      {initialAnalysis && (
        <div className="data-warning">{translate("Geçmiş analiz kaydı ·")}{(archiveId || analysis.historyId)?.slice(0, 8)}{translate("· Bu ekran, analizin kaydedildiği parsel sınırını ve sonuç sürümünü gösterir.")}</div>
      )}
      {busy && job && (
        <div className="data-warning" role="status">{translate("İşlem kaydı:")}{job.id.slice(0, 8)} ·{" "}
          {job.state === "queued" ? "Kuyrukta" : translate("İşleniyor")}{translate(". Sayfadan ayrılsanız da işlem analiz geçmişinde takip edilir.")}</div>
      )}
      {!field.geometry && (
        <div className="data-warning">
          <Info size={19} />{translate("Bu kayıtta sınır bulunmuyor. Uydu analizi için “Sınırı düzenle” ile parselinizi çizin.")}</div>
      )}
      {showConnectionWarning && (!parcelDesk || !analysis) && (
        <div className="data-warning">
          <Satellite size={20} />
          <div>
            <strong>{connectionTitle}</strong>
            <p>{translate("Bağlantı hazır olduğunda yeni bir uydu analizi başlatabilirsin.")}</p>
            {connectionActions}
          </div>
        </div>
      )}
      {!initialAnalysis && openSource && (!parcelDesk || !analysis) && <div className="data-warning" role="status">
        <Satellite size={20} />
        <div><strong>{translate("Analiz kaynağı · Sentinel‑2 L2A / Earth Search")}</strong>
          <p>{analysis?.provider === openSentinelProvider
            ? "Son doğrulanmış parsel analizi " + date(analysis.fetchedAt) + "."
            : translate("Açık uydu arşivi seçili. İlk ölçüm için uydu verilerini güncelle.")}
          </p></div>
      </div>}
      <div className="analysis-top-grid">
        <SatelliteScene
          field={field} analysis={analysis} archiveId={archiveId} dates={sceneDates} day={imageDate}
          onDay={setSelectedDate} layer={layers.some(({ id }) => id === (mapMetric || metricId)) ? (mapMetric || metricId) : layers[0]?.id} layers={layers}
          onLayer={(id) => id === "RGB" ? setMapMetric(id) : selectMetric(id)}
          compact={false}
        />
        <DetailGroup {...(parcelDesk ? { className: "parcel-detail-side" } : {})}>
        {parcelDesk && onInsights && <FieldStatus field={field} analysis={analysis} onOpen={onInsights} />}
        {parcelDesk && analysis && showConnectionWarning && (
          <details className="parcel-report-details parcel-detail-connection">
            <summary>{connectionTitle}</summary>
            <p>{translate("Bağlantı hazır olduğunda yeni bir uydu analizi başlatabilirsin.")}</p>
            {connectionActions}
          </details>
        )}
        <aside className="panel evidence-card" aria-label={translate("Analiz kaynağı ve yöntem")}>
          <span className="stat-icon purple">
            <ShieldCheck size={22} />
          </span>
          <span className="eyebrow">{translate("KAYNAK DOSYASI")}</span>
          <h2>{translate("Ölçümün dayanağı")}</h2>
          <dl>
            <dt>{translate("Kaynak")}</dt>
            <dd>{analysis?.source || "Henüz veri alınmadı"}</dd>
            <dt>{translate("Son işleme")}</dt>
            <dd>
              {analysis
                ? new Date(analysis.fetchedAt).toLocaleString("tr-TR", {
                    timeZone: "Europe/Istanbul",
                  })
                : "—"}
            </dd>
            <dt>{translate("Bu ay")}</dt>
            <dd>
              {analysis
                ? `${date(analysis.range.split)} – ${date(analysis.range.to)} (kısmi ay)`
                : "—"}
            </dd>
            <dt>{translate("Geçen ay")}</dt>
            <dd>
              {analysis
                ? `${date(analysis.range.from)} – ${date(new Date(Date.parse(analysis.range.split) - 1))} (tam ay)`
                : "—"}
            </dd>
            <dt>{translate("Analiz ızgarası")}</dt>
            <dd>
              {analysis
                ? `${analysis.resolution ?? 20} m · ${analysis.nativeResolution || "bant çözünürlüğü 10/20/60 m"}`
                : "—"}
            </dd>
            <dt>{translate("Yöntem")}</dt>
            <dd>{analysis?.method || "—"}</dd>
            <dt>{translate("Koordinat sistemi")}</dt>
            <dd>{field.geometry ? "EPSG:4326 · GeoJSON" : "—"}</dd>
            <dt>{translate("Parsel kaydı")}</dt>
            <dd>{date(field.createdAt)}</dd>
          </dl>
          <p>{translate("Bu göstergeler uydu yansıtımından türetilir. Hastalık, gübre eksikliği veya toprak nem yüzdesi teşhisi değildir.")}</p>
          {analysis && <small>{analysis.mask}</small>}
        </aside>
        </DetailGroup>
      </div>
      {analysis && <AnalysisReport analysis={analysis} onAssistant={onAssistant && (() => onAssistant(field.id))} />}
      {parcelDesk && !initialAnalysis && <ParcelRevisions key={field.id + ":" + (field.version || 1)} fieldId={field.id} />}
      <details className="parcel-report-details" open={selectedMetric ? true : undefined}>
      <summary>{translate("İndeks grafikleri, çekimler ve teknik ayrıntılar")}</summary>
      <section className="analysis-trend" aria-labelledby="analysis-trend-title">
        <div>
          <span className="eyebrow">{translate("ZAMAN SERİSİ")}</span>
          <h2 id="analysis-trend-title">{metric.id} · {metric.label}</h2>
          <p>{translate("Çekim tarihi harita ve grafikte birlikte seçilir. Kapsama eşiğini geçen ölçümler ayrı noktalar olarak görünür.")}</p>
        </div>
        <ObservationPlot observations={observations} metric={metric} selectedDate={imageDate} showEmpty />
      </section>
      {field.notes && (
        <section className="panel metric-explanation">
          <h2>{translate("Tarla notların")}</h2>
          <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {field.notes}
          </p>
        </section>
      )}
      <section className="panel comparison-panel">
        <div className="panel-head">
          <div>
            <h2>{translate("Geçen aya göre ne değişti?")}</h2>
            <p>{translate("İndekslerde değişim indeks puanı, bantlarda kendi birimi ve açılarda derece cinsindendir. Yüzde değişim veya otomatik “iyi/kötü” sınıflaması değildir.")}</p>
          </div>
          <select
            aria-label={translate("Gösterge grubu")}
            value={group}
            onChange={(e) => setGroup(e.target.value)}
          >
            {["Tümü", ...new Set(catalog.map((m) => m.group))].map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </div>
        <div className="analysis-table-wrap">
          <table className="analysis-table">
            <thead>
              <tr>
                <th>{translate("Gösterge")}</th>
                <th>{translate("Bu ay ort.")}</th>
                <th>{translate("Geçen ay ort.")}</th>
                <th>{translate("Fark")}</th>
                <th>{translate("Gözlem (bu / önceki)")}</th>
                <th>{translate("Doğal çöz.")}</th>
              </tr>
            </thead>
            <tbody>
              {filteredMetrics.map((m) => {
                const c = analysis?.comparison?.[m.id];
                return (
                  <tr
                    key={m.id}
                    className={metricId === m.id ? "selected" : ""}
                    onClick={() => selectMetric(m.id)}
                  >
                    <td>
                      <button
                        className="metric-link"
                        aria-pressed={metricId === m.id}
                        onClick={(event) => { event.stopPropagation(); selectMetric(m.id); }}
                      >
                        {m.id}
                      </button>
                      <small>
                        {m.label} · {m.unit}
                      </small>
                    </td>
                    <td>{number(c?.current?.mean)}</td>
                    <td>{number(c?.previous?.mean)}</td>
                    <td>
                      <span
                        className={
                          Number.isFinite(c?.delta) ? "delta-value" : ""
                        }
                      >
                        {Number.isFinite(c?.delta)
                          ? `${c.delta > 0 ? "+" : ""}${number(c.delta)}`
                          : availability(m.id)
                            ? "Kaynakta sunulmuyor"
                            : "Veri yetersiz"}
                      </span>
                    </td>
                    <td>
                      {c?.current?.observations ?? "—"} /{" "}
                      {c?.previous?.observations ?? "—"}
                    </td>
                    <td>{m.resolution} m</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="table-actions">
          <span>
            {catalog.length}{translate("tanımlı katman ·")}{status?.metrics ?? "—"}{translate("kaynakta desteklenen ·")}{indices.length}{translate("indeks · İki dönemde de yeterli kaliteli gözlem gerekir.")}</span>
          <button
            className="text-button"
            disabled={!analysis}
            onClick={exportCsv}
          >
            <Download size={15} />{translate("CSV indir")}</button>
          <button
            className="text-button"
            disabled={!analysis}
            onClick={() =>
              download(
                JSON.stringify(analysis, null, 2),
                "agromax-kaynakli-analiz.json",
                "application/json",
              )
            }
          >
            <Download size={15} />{translate("Kaynak JSON")}</button>
        </div>
      </section>
      <section className="panel metric-detail">
        <div className="panel-head">
          <div>
            <span className="eyebrow">{translate("GÖSTERGEYİ TANIYIN")}</span>
            <h2>
              {metric.id} · {metric.label}
            </h2>
          </div>
          <CalendarDays size={20} />
        </div>
        <div className="metric-explanation">
          <p>{metric.description}</p>
          {availability(metricId) && (
            <p className="data-warning">
              {availability(metricId)}
            </p>
          )}
          <code>{metric.formula.replaceAll("s.", "")}</code>
          <p>
            {canCompare
              ? `Bu ayın kaliteli gözlemlerinden hesaplanan ortalama ${number(comparison.current.mean)}, önceki ay ${number(comparison.previous.mean)}. Mutlak fark ${number(comparison.delta)} (${metric.unit}). Gözlem tarihleri, örtü evresi ve iki dönemin farklı kapsamı birlikte değerlendirilmelidir.`
              : translate("İki dönemde de en az %70 geçerli piksel kapsamına sahip gözlem bulunmadan karşılaştırma üretilemez. Eksik veri sıfır olarak gösterilmez.")}
          </p>
        </div>
        {observations.length > 0 ? (
          <div className="analysis-table-wrap">
            <table className="analysis-table">
              <thead>
                <tr>
                  <th>{translate("Günlük mozaik aralığı")}</th>
                  <th>{translate("Ortalama")}</th>
                  <th>{translate("Min.")}</th>
                  <th>{translate("Maks.")}</th>
                  <th>{translate("Std. sapma")}</th>
                  <th>{translate("P10 / P50 / P90")}</th>
                  <th>{translate("Kapsam")}</th>
                </tr>
              </thead>
              <tbody>
                {observations.map((o) => {
                  const s = o.stats[metricId];
                  return (
                    <tr key={o.from}>
                      <td>{date(o.from)}</td>
                      <td>{number(s.mean)}</td>
                      <td>{number(s.min)}</td>
                      <td>{number(s.max)}</td>
                      <td>{number(s.stDev)}</td>
                      <td>
                        {number(
                          s.percentiles?.["10.0"] ?? s.percentiles?.["10"],
                        )}{" "}
                        /{" "}
                        {number(
                          s.percentiles?.["50.0"] ?? s.percentiles?.["50"],
                        )}{" "}
                        /{" "}
                        {number(
                          s.percentiles?.["90.0"] ?? s.percentiles?.["90"],
                        )}
                      </td>
                      <td>
                        {(s.coverage * 100).toFixed(1)}%{" "}
                        {s.coverage < 0.7 ? translate("· Ortalamaya alınmadı") : ""}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">
            <Satellite size={28} />
            <h3>
              {analysis
                ? translate("Bu gösterge için geçerli ölçüm yok")
                : translate("Henüz doğrulanmış gözlem yok")}
            </h3>
            <p>
              {analysis
                ? availability(metricId) ||
                  "Seçilen aralıkta veri eksik, bulutlu veya hesaplama için yetersiz olabilir. Eksik ölçüm sıfır kabul edilmez."
                : translate("Gerçek uydu analizi tamamlandığında günlük ölçümler burada yer alacak.")}
            </p>
          </div>
        )}
      </section>
      <section className="panel coverage-panel">
        <div className="panel-head">
          <div>
            <h2>{translate("Diğer veri kaynakları")}</h2>
            <p>{translate("Optik bantlardan çıkarılamayan bilgiler ayrıca izlenir.")}</p>
          </div>
        </div>
        <div className="source-needs">
          {unavailable.map(([title, source, text]) => (
            <div key={title}>
              <strong>{title}</strong>
              <span>{source}</span>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>
      {analysis && (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>{translate("Çekim kaydı ve kalite izi")}</h2>
              <p>{translate("Bulut yüzdesi sahne düzeyindedir; parselin geçerli piksel kapsamından farklıdır.")}</p>
            </div>
          </div>
          <div className="analysis-table-wrap">
            <table className="analysis-table">
              <thead>
                <tr>
                  <th>{translate("Çekim zamanı")}</th>
                  <th>{translate("Sahne ID")}</th>
                  <th>{translate("Bulut (%)")}</th>
                  <th>{translate("Platform")}</th>
                </tr>
              </thead>
              <tbody>
                {analysis.scenes.map((s) => (
                  <tr key={s.id}>
                    <td>{s.properties?.datetime}</td>
                    <td>{s.id}</td>
                    <td>{s.properties?.["eo:cloud_cover"] ?? "—"}</td>
                    <td>{s.properties?.platform || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {analysis.catalogTruncated && (
            <p className="data-warning">{translate("Katalog ilk 100 kayıtla sınırlı; istatistikler tüm istek dönemini işler.")}</p>
          )}
        </section>
      )}
      </details>
    </div>
  );
}
