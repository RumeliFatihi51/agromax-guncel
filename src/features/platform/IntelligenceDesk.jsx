import Panorama from "../cinema/Panorama";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowRight, CalendarDays, CloudRain, Download, Layers3, Leaf, Plus, Satellite } from "lucide-react";
import { api } from "../../api";
import { translate as t } from "../../i18n/locale";
import IntelligenceViewer from "../spatial/IntelligenceViewer";
import WaterBalance from "./WaterBalance";
import ClaimsPanel from "./ClaimsPanel";
import LearningPanel from "./LearningPanel";
import DiscoveryDesk from "./DiscoveryDesk";
import VisionSignal from "../architect/VisionSignal";
import { summarizeFieldAnalysis } from "../fields/field-insights";
import { dailyForecast } from "../weather/forecast-data";
import { memorySegments } from "./memory-data";
import "./intelligence-desk.css";

const chapters = ["Durum", "Harita", "Kanıt", "Senaryo", "Takip"];
const metrics = [{ key: "NDVI", color: "#22843f" }, { key: "NDMI", color: "#0879da" }];
const number = value => Number.isFinite(value) ? value.toLocaleString("tr-TR", { maximumFractionDigits: 3 }) : "—";
const date = value => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleDateString("tr-TR", { day: "numeric", month: "short", timeZone: "Europe/Istanbul" }) : "—";
const coverageOf = stat => stat?.coverage ?? stat?.meanCoverage;

function Tabs({ items, value, onChange, label }) {
  return <div className="intel-tabs" role="group" aria-label={t(label)}>
    {items.map(item => <button key={item} type="button" aria-pressed={item === value}
      onClick={() => onChange(item)}>{t(item)}</button>)}
  </div>;
}

function Trend({ rows, threshold }) {
  const [period, setPeriod] = useState("Son 30 gün");
  const [selection, setSelection] = useState("");
  const latest = Date.parse(rows.at(-1)?.date);
  const visible = period === "Sezon" ? rows : rows.filter(row => latest - Date.parse(row.date) <= 30 * 86400000);
  const selected = visible.find(row => row.date === selection) ?? visible.at(-1);
  const valueAt = (row, metric) => coverageOf(row?.stats?.[metric]) >= threshold ? row.stats[metric].mean : null;
  const values = visible.flatMap(row => metrics.map(({ key }) => valueAt(row, key))).filter(Number.isFinite);
  const lower = Math.max(-1, Math.floor((Math.min(.2, ...values) - .04) * 10) / 10);
  const upper = Math.min(1, Math.ceil((Math.max(.8, ...values) + .04) * 10) / 10);
  const first = Date.parse(visible[0]?.date);
  const x = day => first === latest ? 300 : 52 + (Date.parse(day) - first) / (latest - first) * 493;
  const y = value => 205 - (value - lower) / (upper - lower) * 178;
  const ticks = visible.filter((_, index) => index === 0 || index === visible.length - 1 || index % Math.ceil(visible.length / 5) === 0);
  return <figure className="intel-trend">
    <header><h3>{t("Bitki örtüsünün seyri")}</h3><Tabs items={["Son 30 gün", "Sezon"]} value={period}
      onChange={setPeriod} label="Grafik dönemi" /></header>
    {values.length ? <>
      <div className="intel-chart-legend">{metrics.map(({ key, color }) => <span key={key}><i style={{ background: color }} />{key}</span>)}</div>
      <svg viewBox="0 0 600 245" role="img" aria-label={t("Tarihli NDVI ve NDMI gözlemleri")}>
        {Array.from({ length: 7 }, (_, i) => lower + (upper - lower) * i / 6).map(tick =>
          <g key={tick}><path d={`M52 ${y(tick)}H545`} stroke="#d9e4ea" /><text x="43" y={y(tick) + 4} textAnchor="end">{tick.toFixed(2)}</text></g>)}
        {ticks.map(row => <g key={row.date}><path d={`M${x(row.date)} 27V205`} stroke="#e4eaec" />
          <text x={x(row.date)} y="230" textAnchor="middle">{date(row.date)}</text></g>)}
        <path d={`M${x(selected.date)} 27V205`} stroke="#466274" strokeDasharray="4 5" />
        {metrics.map(({ key, color }) => {
          const points = visible.map(row => ({ date: row.date, value: valueAt(row, key) }));
          return <g key={key}>{memorySegments(points).map(segment => {
            const line = segment.map(row => `${x(row.date)},${y(row.value)}`).join(" ");
            return <g key={segment[0].date}>
              {segment.length > 1 && <polygon points={`${x(segment[0].date)},205 ${line} ${x(segment.at(-1).date)},205`} fill={color} opacity=".08" />}
              <polyline points={line} fill="none" stroke={color} strokeWidth="2.6" />
              {segment.map(row => <circle key={row.date} cx={x(row.date)} cy={y(row.value)} r={row.date === selected.date ? 5 : 3.5}
                fill={color} stroke="white" strokeWidth="1.5" />)}
            </g>;
          })}</g>;
        })}
      </svg>
      <div className="intel-trend-values">
        <label>{t("Gözlem tarihi")} <select value={selected.date} onChange={event => setSelection(event.target.value)}>
          {visible.map(row => <option key={row.date} value={row.date}>{date(row.date)}</option>)}
        </select></label>
        {metrics.map(({ key, color }) => <b key={key} style={{ color }}>{key} {number(valueAt(selected, key))}</b>)}
      </div>
    </> : <p className="intel-empty">{t("Grafik için geçerli gözlem yok.")}</p>}
  </figure>;
}

function EvidenceTable({ headers, children }) {
  return <div className="intel-table-scroll" tabIndex={0} role="region" aria-label={t("Ayrıntı tablosu")}>
    <table><thead><tr>{headers.map(label => <th scope="col" key={label}>{t(label)}</th>)}</tr></thead>
      <tbody>{children}</tbody></table>
  </div>;
}

function RainContext({ fieldId, enabled, onOpen }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    const request = new AbortController();
    api("weather?fieldId=" + encodeURIComponent(fieldId), undefined, "GET", { signal: request.signal })
      .then(data => { if (!request.signal.aborted && data.fieldId === fieldId) setResult({ data }); })
      .catch(() => { if (!request.signal.aborted) setResult({ error: true }); });
    return () => request.abort();
  }, [enabled, fieldId]);
  const days = result?.data ? dailyForecast(result.data.points || []) : [];
  const max = Math.max(1, ...days.map(day => day.rain ?? 0));
  return <aside className="intel-rain"><h3><CloudRain size={22} />{t("Yağış tahmini")} · mm</h3>
    {days.some(day => Number.isFinite(day.rain)) ? <div className="intel-rain-bars">
      {days.map(day => <div key={day.day} aria-label={date(day.day) + " · " + number(day.rain)}>
        <b>{number(day.rain)}</b><i style={{ height: (Number.isFinite(day.rain) ? day.rain / max * 100 : 0) + "px" }} /><small>{date(day.day)}</small>
      </div>)}
    </div> : <p role="status">{!enabled ? t("Parsel sınırı gerekli.") : !result ? t("Tahmin yükleniyor…") :
      t("Tam gün yağış tahmini alınamadı.")}</p>}
    {result?.data && <p>{result.data.demo ? t("Sentetik eğitim verisi") : "MET Norway"} · {t("Günlük tahmin")}</p>}
    <button onClick={onOpen}>{t("Hava durumunu aç")} <ArrowRight size={16} /></button>
  </aside>;
}

export default function IntelligenceDesk({
  fields, field, context, records = [], tasks = [], onTask, onField, onNavigate, onNote, onEditNote,
  canWrite, canCalculate, waterBalance, claimsEnabled, commercial, spatialProps, onExport, cropSelection, onFilizVisual,
}) {
  const [analysis, setAnalysis] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [active, setActive] = useState(0);
  const [evidence, setEvidence] = useState("Uydu");
  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setError("");
    setAnalysis(null);
    api("records/" + encodeURIComponent(field.id) + "/analysis", undefined, "GET", { signal: request.signal })
      .then(data => { if (!request.signal.aborted) setAnalysis(data.analysis); })
      .catch(reason => { if (!request.signal.aborted) setError(reason.message); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [field.id, context.geometryHash, context.latestAnalysis?.id, retry]);

  const summary = summarizeFieldAnalysis(analysis);
  const rows = (analysis?.observations || []).flatMap(row => Number.isFinite(Date.parse(row.from))
    ? [{ date: row.from.slice(0, 10), stats: row.stats }] : []).sort((a, b) => a.date.localeCompare(b.date));
  const latest = rows.at(-1);
  const threshold = analysis?.minimumCoverage ?? .7;
  const notes = records.filter(record => record.kind === "observation" && record.status !== "archived" &&
    record.fieldSnapshot?.geometryHash === context.geometryHash);
  const jobs = tasks.filter(task => task.fieldId === field.id).sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const go = page => onNavigate(page, field.id);
  function jump(index) {
    setActive(index);
    const target = document.getElementById("intel-" + index);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }

  function section(index, title, body) {
    return <section id={"intel-" + index} tabIndex={-1} className={"intel-chapter intel-stage-" + index}>
      <header><small>0{index + 1} {t(chapters[index]).toLocaleUpperCase("tr-TR")}</small><h2>{t(title)}</h2></header>
      {body}
    </section>;
  }

  return <div className="intelligence-desk">
    <div className="intel-context">
      <label><Layers3 size={17} /><span className="sr-only">{t("Parsel")}</span><select value={field.id}
        onChange={event => onField(event.target.value)}>{fields.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <span className="intel-date"><CalendarDays size={17} />{date(summary.latestDate)}</span>
      <nav aria-label={t("Tarla zekâsı aşamaları")}>{chapters.map((chapter, index) =>
        <button key={chapter} aria-current={active === index ? "step" : undefined} onClick={() => jump(index)}>{t(chapter)}</button>)}</nav>
    </div>

    {section(0, "Tarlan bugün ne söylüyor?", <>
      {commercial && field.geometry && <DiscoveryDesk key={context.geometryHash} fieldId={field.id} revision={context.geometryHash} canWrite={canWrite}
        selection={cropSelection} onNavigate={onNavigate}/>}
      {commercial && field.geometry && <LearningPanel fieldId={field.id} geometry={field.geometry} canWrite={canWrite} onNavigate={onNavigate} cropSelection={cropSelection} onFilizVisual={onFilizVisual}/>}
      <div className="intel-opening">
        <div className="intel-cover ag-frame">
      <Panorama scene="weather" tone="forest" />
          <small><Leaf size={18} />{t("Bugünün tarla özeti")}</small>
          <h3>{loading ? t("Gözlemler yükleniyor…") : error ? t("Analiz alınamadı") : summary.title}</h3>
          {!loading && !error && <p>{summary.detail}</p>}
          {error && <p role="alert">{error} <button onClick={() => setRetry(count => count + 1)}>{t("Yeniden dene")}</button></p>}
          <button className="intel-gold" onClick={() => jump(1)}>{t("Haritada incele")}<ArrowDown size={17} /></button>
        </div>
        <Trend rows={rows} threshold={threshold} />
      </div>
      <div className="intel-ribbon">
        <span><CalendarDays size={17} />{t("Son gözlem")} <b>{date(summary.latestDate)}</b></span>
        <span><Satellite size={17} />{t("Kaynak")} <b>{analysis?.source || "—"}</b></span>
        <span><Layers3 size={17} />{t("NDVI kapsamı")} <b>{Number.isFinite(coverageOf(latest?.stats?.NDVI))
          ? "%" + number(coverageOf(latest.stats.NDVI) * 100) : "—"}</b></span>
      </div>
    </>)}

    {section(1, "Değişimin yerini gör", <>
      {field.geometry && <div className="agromax-inline-tools">
        <SpatialEntry inline field={field} view="findings" onNavigate={onNavigate}/>
        <SpatialEntry inline field={field} view="drainage" onNavigate={onNavigate}/>
      </div>}
      {field.geometry ? <div className="intel-map-workspace"><IntelligenceViewer {...spatialProps}
        claimsEnabled={claimsEnabled} onInspectNote={canWrite ? onNote : undefined}
        onInspectEvidence={() => jump(2)} /></div> :
        <p>{t("Harita için kayıtlı parsel sınırı gerekiyor.")} <button onClick={() => go("fields")}>{t("Parselleri aç")}</button></p>}
      <details><summary>{t("Saha kayıtları")} · {notes.length}</summary>
        {notes.map(note => <div className="intel-note-row" key={note.id}><span>{note.name} · {date(note.payload?.observedAt)}</span>
          {canWrite && <button onClick={() => onEditNote(note)}>{t("Düzenle")}</button>}</div>)}
        {canWrite && <button onClick={onNote}>{t("Saha notu ekle")}</button>}
      </details>
    </>)}

    {section(2, "Gözlemi kanıtla birlikte oku", <>
      {commercial && <VisionSignal fieldId={field.id} onOpen={() => onNavigate("vision", field.id)}/>}
      <div className="intel-evidence-grid">
        <div><Tabs items={["Uydu", "Hava", "Saha", "Kanıtlar"]} value={evidence} onChange={setEvidence} label="Kanıt kaynakları" />
          {evidence === "Uydu" && <EvidenceTable headers={["Kaynak", "Tarih", "Gösterge", "Kapsama", "Durum"]}>
            {rows.slice(-3).reverse().flatMap(row => metrics.map(({ key }) => {
              const stat = row.stats?.[key];
              const coverage = coverageOf(stat);
              const valid = Number.isFinite(stat?.mean) && coverage >= threshold;
              return <tr key={row.date + key}><th scope="row">{analysis.source || "—"}</th><td>{date(row.date)}</td>
                <td><b>{key}</b> · {number(stat?.mean)}</td>
                <td>{Number.isFinite(coverage) ? <span className="intel-coverage"><span>%{number(coverage * 100)}</span>
                  <meter min={0} max={1} value={coverage} aria-label={t("Geçerli piksel oranı")} /></span> : "—"}</td>
                <td><span className="intel-status" data-ok={valid}>{t(valid ? "Geçerli" : "Eksik veri")}</span></td></tr>;
            }))}
            {!rows.length && <tr><td colSpan={5}>{t("Kayıtlı uydu gözlemi yok.")}</td></tr>}
          </EvidenceTable>}
          {evidence === "Hava" && <p className="intel-empty">{t("Sağdaki yağış tahmini ileri tarihler içindir. Geçmiş gözlemlerin nedenini değerlendirmek için aynı tarihlerdeki hava kayıtlarını kullan.")}</p>}
          {evidence === "Saha" && <EvidenceTable headers={["Saha kaydı", "Tarih", "İşlem"]}>
            {notes.map(note => <tr key={note.id}><th scope="row">{note.name}</th><td>{date(note.payload?.observedAt)}</td>
              <td>{canWrite && <button onClick={() => onEditNote(note)}>{t("Düzenle")}</button>}</td></tr>)}
            {!notes.length && <tr><td colSpan={3}>{t("Bu parsel sınırına bağlı saha kaydı yok.")}</td></tr>}
          </EvidenceTable>}
          {evidence === "Kanıtlar" && (claimsEnabled ? <ClaimsPanel fieldId={field.id} page="intelligence" canWrite={canWrite} />
            : <button onClick={() => go("evidence")}>{t("Kanıtları aç")} ↗</button>)}
          <details><summary>{t("Olası açıklamalar ve eksik girdiler")}</summary>
            <p>{t("Gözlem tarihlerini, bulut maskesini ve saha ölçümlerini birlikte kontrol et.")}</p>
            {context.issues.map((issue, index) => <p key={issue.code + index}>{issue.title || issue.detail || issue.code}</p>)}
            <button onClick={() => go("terra-brain")}>{t("Araştırma çalışma alanı")} ↗</button>
          </details>
        </div>
        <RainContext fieldId={field.id} enabled={!!field.geometry} onOpen={() => go("weather")} />
      </div>
    </>)}

    {section(3, "Sulama planlarını karşılaştır", <>
      {waterBalance && field.geometry ? <WaterBalance compactComparison fieldId={field.id} sowingDate={field.sowingDate}
        canRun={canCalculate} /> : <div className="intel-model-empty"><h3>{t("Kök bölgesi su açığı")} · mm</h3>
        <p>{t(field.geometry ? "Su dengesi bağlantısı bu çalışma alanında etkin değil." : "Senaryo için kayıtlı parsel sınırı gerekiyor.")}</p>
        <EvidenceTable headers={["Ölçüt", "Plan A", "Plan B", "B − A"]}>
          {["Su kullanımı", "Stres günü", "Kayıtlı maliyet"].map(label => <tr key={label}><th scope="row">{t(label)}</th><td>—</td><td>—</td><td>—</td></tr>)}
        </EvidenceTable>
      </div>}
      <div className="intel-actions">
        <button className="intel-gold" onClick={() => go("scenarios")}>{t("Senaryo laboratuvarını aç")} ↗</button>
        <button onClick={() => go("economics")}>{t("Maliyetleri karşılaştır")} ↗</button>
        <button onClick={() => go("twin")}>{t("Dijital ikizde incele")} ↗</button>
      </div>
    </>)}

    {section(4, "Kararı sahaya taşı", <div className="intel-follow">
      <div><EvidenceTable headers={["İş", "Son tarih", "Durum"]}>
        {jobs.map(task => <tr key={task.id}><th scope="row">{task.name}</th><td>{date(task.date)}</td>
          <td><span className="intel-status" data-ok={!!task.done}>{t(task.done ? "Tamamlandı" : "Bekliyor")}</span></td></tr>)}
        {!jobs.length && <tr><td colSpan={3}>{t("Bu parsele bağlı görev yok.")}</td></tr>}
      </EvidenceTable>
      <div className="intel-track" aria-label={t("Saha akışı")}>
        {["Gözlem", "Değerlendirme", "Doğrulama", "Uygulama"].map((label, index) =>
          <button key={label} onClick={() => index < 2 ? jump(index === 0 ? 1 : 2) : go(index === 2 ? "investigation" : "tasks")}>{t(label)}</button>)}
      </div>
      <div className="intel-actions">{canWrite && <button className="intel-gold" onClick={() => onTask(field.id)}><Plus size={16} />{t("Görev oluştur")}</button>}
        <button onClick={() => go(commercial ? "reports" : "mrv")}>{t("Raporu aç")} ↗</button>
        <button onClick={onExport}><Download size={16} />{t("Kaynak paketini indir")}</button></div>
      </div>
      <aside className="intel-filiz"><small><Leaf size={18} /> Filiz</small><h3>{t("Filiz’e sor")}</h3>
        {["Bu değişim ne anlatıyor?", "Hangi veri eksik?"].map(question =>
          <button key={question} onClick={() => onNavigate("assistant", field.id, { question: t(question) })}>{t(question)} <ArrowRight size={17} /></button>)}
        <button className="intel-gold" onClick={() => go("assistant")}>{t("Filiz ile sohbet et")} ↗</button>
      </aside>
    </div>)}
    <details className="intel-sources"><summary>{t("Kaynaklar ve yöntem")}</summary>
      <p>{analysis?.source || t("Kayıtlı analiz kaynağı yok")} · {analysis?.methodVersion || analysis?.algorithmVersion || t("Yöntem sürümü mevcut değil")}</p>
      <p>{t("İndeksler bitki örtüsünden gelen uydu sinyalleridir. Dönem farkı ölçüm, saha doğrulaması ve hava bağlamıyla değerlendirilir.")}</p>
    </details>
  </div>;
}
import SpatialEntry from "../spatial/SpatialEntry";
