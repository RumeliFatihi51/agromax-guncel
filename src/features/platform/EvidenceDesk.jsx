import Panorama from "../cinema/Panorama";
import { useState } from "react";
import { ArrowUpRight, CalendarDays, Download, GitCompare, Layers3, List, MapPin, RefreshCw, Satellite } from "lucide-react";
import { translate as t } from "../../i18n/locale.js";
import ParcelMap from "../fields/ParcelMap";
import ClaimsPanel from "./ClaimsPanel";
import "./evidence-desk.css";

const views = [["chart", "Fark grafiği", GitCompare], ["table", "Dönem tablosu", List], ["sources", "Kaynaklar ve yöntem", Layers3]];
const num = value => Number.isFinite(value) ? value.toLocaleString("tr-TR", { maximumFractionDigits: 3 }) : "—";
const day = value => value && Number.isFinite(Date.parse(value))
  ? new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium", timeZone: "Europe/Istanbul" }).format(new Date(value))
  : "—";

export default function EvidenceDesk({ fields, field, context, activeId, busy, error, exportNotice, claimsEnabled,
  canWrite, onField, onRefresh, onExport, onNavigate }) {
  const [view, setView] = useState("chart");
  const [metric, setMetric] = useState("");
  const analysis = context?.latestAnalysis;
  const range = analysis?.range;
  const go = page => onNavigate(page, activeId);
  const activeMetric = context?.comparison.some(row => row.metric === metric) ? metric : "";
  return <div className="evidence-desk">
    <header className="evidence-hero ag-frame">
      <Panorama scene="fields" tone="forest" />
      <div><span className="evidence-eyebrow"><Layers3 size={16} /> Architect / {t("Kanıtlar")}</span>
        <h1>{t("Kanıt ve doğrulama")}</h1>
        <p>{t("Gözlenen değişimleri kaynak, dönem ve kalite bilgisiyle incele.")}</p>
      </div>
      <div className="evidence-hero-actions">
        <button type="button" onClick={onRefresh} disabled={busy}><RefreshCw size={16} />{t("Yenile")}</button>
        <button className="evidence-primary" type="button" onClick={onExport} disabled={busy || !context}>
          <Download size={17} />{t("Kaynak paketini indir")}
        </button>
      </div>
    </header>
    <div className="evidence-toolbar">
      <label><MapPin size={17} /> <span className="sr-only">{t("Parsel")}</span>
        <select aria-label="Platform parseli" value={activeId} disabled={!fields.length} onChange={event => onField(event.target.value)}>
          {!fields.length && <option value="">{t("Henüz parsel yok")}</option>}
          {fields.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <div className="evidence-tabs" role="group" aria-label={t("Kanıt görünümü")}>
        {views.map(([id, title, Icon]) => <button type="button" key={id} aria-pressed={view === id} aria-controls="evidence-view"
          onClick={() => setView(id)}><Icon size={17} />{t(title)}</button>)}
      </div>
    </div>
    {error && <p role="alert" className="evidence-alert">{error}</p>}
    {exportNotice && <p role="status" className="evidence-alert">{exportNotice}</p>}
    {!fields.length ? <div className="evidence-empty"><p>{t("Kanıtları incelemek için önce bir parsel ekle.")}</p>
      <button type="button" onClick={() => go("fields")}>{t("Parselleri aç")} <ArrowUpRight size={15} /></button></div>
      : !context ? !error && <p className="evidence-empty" role="status">{t("Parsel kaynakları yükleniyor…")}</p>
      : <div className="evidence-layout">
        <aside className="evidence-map">
          {field.geometry ? <ParcelMap geometry={field.geometry} height="290px" compact /> :
            <p className="evidence-empty">{t("Haritada gösterilecek kayıtlı sınır yok.")}</p>}
          <div className="evidence-map-body">
            <span className="evidence-eyebrow"><MapPin size={15} />{t("Parsel ve gözlem bağlamı")}</span>
            <h2>{field.name}</h2>
            <dl><div><dt>{t("Kayıtlı analizler")}</dt><dd>{context.history.length}</dd></div>
              <div><dt>{t("İnceleme işaretleri")}</dt><dd>{context.issues.length}</dd></div></dl>
            <button type="button" onClick={() => go("intelligence")}>{t("Tarla zekâsını aç")} <ArrowUpRight size={16} /></button>
          </div>
        </aside>
        <article className="evidence-analysis" id="evidence-view">
          <header className="evidence-analysis-head">
            <div><h2>{t(views.find(([id]) => id === view)[1])}</h2>
              <p><Satellite size={15} />{analysis ? analysis.source + " · " + analysis.observationCount + " " + t("gözlem")
                : t("Bu parsel sınırına bağlı tamamlanmış analiz yok.")}</p>
            </div>
            {view !== "sources" && context.comparison.length > 0 && <label>
              <span className="sr-only">{t("Gösterge")}</span>
              <select value={activeMetric} onChange={event => setMetric(event.target.value)}>
                <option value="">{t("Tüm indeksler")}</option>
                {context.comparison.map(row => <option key={row.metric}>{row.metric}</option>)}
              </select>
            </label>}
          </header>
          {range && <div className="evidence-period"><CalendarDays size={16} /><span>{t("Karşılaştırma dönemi")}</span>
            <strong>{day(range.from)} → {day(range.split)} → {day(range.to)}</strong></div>}
          {view !== "sources" ? <EvidenceComparison context={context} view={view} metric={activeMetric} /> :
            <div className="evidence-sources">
              <dl><div><dt>{t("Analiz kaynağı")}</dt><dd>{analysis?.source || "—"}</dd></div>
                <div><dt>{t("Yöntem")}</dt><dd>{t("Kayıtlı analizde güncel ve önceki dönem ortalamalarının farkı")}</dd></div>
                <div><dt>{t("Kayıt tarihi")}</dt><dd>{day(analysis?.fetchedAt)}</dd></div>
                <div><dt>{t("Parsel sınırı sürümü")}</dt><dd><code>{context.geometryHash || "—"}</code></dd></div></dl>
              {claimsEnabled && <ClaimsPanel fieldId={field.id} page="evidence" canWrite={canWrite} />}
              <button type="button" onClick={() => go("integrations")}>{t("Veri bağlantıları")} <ArrowUpRight size={16} /></button>
            </div>}
        </article>
        <div className="evidence-footnote"><p>{t("Dönem farkını yorumlarken gözlem sayısını, veri kalitesini ve saha doğrulamasını birlikte değerlendir.")}</p></div>
      </div>}
  </div>;
}

function EvidenceComparison({ context, view, metric }) {
  const comparison = context.comparison.filter(row => !metric || row.metric === metric);
  const plotted = comparison.filter(({ delta }) => Number.isFinite(delta));
  const extent = plotted.reduce((largest, { delta }) => Math.max(largest, Math.abs(delta)), 0);
  const signed = value => Number.isFinite(value) && value > 0 ? '+' + num(value) : num(value);
  return <section className="evidence-register">
    {view === "chart" && !plotted.length && <p className="evidence-empty">{t("Grafik için karşılaştırılabilir dönem verisi yok.")}</p>}
    {view === "chart" && plotted.length > 0 && <figure className="evidence-change-plot">
      <figcaption>{t("İndeks farkı")}<small>{t("Güncel − önceki")}</small></figcaption>
      <div className="evidence-plot-axis" aria-hidden="true"><span>{extent ? '−'+num(extent) : ''}</span><span>0</span><span>{extent ? '+'+num(extent) : ''}</span></div>
      <ul>{plotted.map(({ metric, delta }) => <li key={metric} data-sign={Math.sign(delta)}>
        <span>{metric}</span>
        <span className="evidence-delta" aria-hidden="true"><i data-direction={delta < 0 ? 'negative' : 'positive'}
          style={{ width: `${extent ? Math.abs(delta) / extent * 50 : 0}%` }} /></span>
        <strong>{signed(delta)}</strong>
      </li>)}</ul>
    </figure>}
    {view === "table" && (comparison.length ? <div className="px-table-wrap evidence-values" role="region" tabIndex={0} aria-label={t("Dönem karşılaştırma tablosu")}>
      <table><caption>{t("Dönem karşılaştırma tablosu")}</caption>
      <thead><tr>{["Gösterge","Önceki dönem","Güncel dönem","İndeks farkı"].map(label => <th key={label} scope="col">{t(label)}</th>)}</tr></thead>
      <tbody>{comparison.map(({ metric, previous, current, delta }) => <tr key={metric}>
        <th scope="row">{metric}</th><td>{num(previous)}</td><td>{num(current)}</td>
        <td data-sign={Number.isFinite(delta) ? Math.sign(delta) : undefined}>{signed(delta)}</td>
      </tr>)}</tbody></table>
    </div> : <div className="px-empty-inline">{t("Karşılaştırılabilir iki dönem için yeterli gözlem yok. Eksik değerler sıfır gösterilmez.")}</div>)}
  </section>;
}
