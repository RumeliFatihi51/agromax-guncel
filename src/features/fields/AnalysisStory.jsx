import { useEffect, useMemo, useState } from "react";
import { ArrowRight, CalendarDays, Download, FileText, Layers3, Leaf, MapPin, TrendingUp } from "lucide-react";
import { api, fetchAnalysisImage } from "../../api";
import { getLocale, translate } from "../../i18n/locale.js";
import { indices } from "../../../shared/metrics";
import { compareRasters } from "../../../shared/spatial";
import { colorScale, rgb } from "../spatial/colors";
import { rasterImage } from "../spatial/raster-image";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import ParcelMap from "./ParcelMap";
import AnalysisReport from "./AnalysisReport";
import { summarizeFieldAnalysis } from "./field-insights.js";
import "./analysis-story.css";
import FarmerGuide from "./FarmerGuide";

const t = (tr, en) => getLocale() === "tr" ? tr : en;
const format = value => Number.isFinite(value)
  ? value.toLocaleString(t("tr-TR", "en-GB"), { maximumFractionDigits: 3 })
  : t("Veri yok", "No data");
const label = value => new Intl.DateTimeFormat(t("tr-TR", "en-GB"), {
  day: "numeric", month: "short", timeZone: "UTC",
}).format(new Date(value));

export default function AnalysisStory({ fields, fieldId, archiveId, onNavigate, onFieldChange, onTask }) {
  const field = fields.find(item => item.id === fieldId) || (!fieldId && fields.find(item => item.geometry)) || (!fieldId && fields[0]);
  const id = field?.id;
  const revision = useWorkspaceSync();
  const [retry, setRetry] = useState(0);
  const [record, setRecord] = useState(null);
  const key = JSON.stringify([id, archiveId, revision, retry]);
  const current = record?.key === key ? record : null;

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const path = archiveId ? "analyses/" + encodeURIComponent(archiveId) : "records/" + encodeURIComponent(id) + "/analysis";
    api(path, undefined, "GET", {signal: controller.signal}).then(payload => {
      if (controller.signal.aborted) return;
      const job = payload.job;
      if (archiveId && (job?.field?.id !== id || job.state !== "completed" || !job.analysis)) throw Error("Analysis unavailable");
      setRecord({key, analysis: archiveId ? job.analysis : payload.analysis, geometry: archiveId ? job.field.geometry : field.geometry});
    }).catch(() => { if (!controller.signal.aborted) setRecord({key, error:true}); });
    return () => controller.abort();
  }, [id, archiveId, key, field?.geometry]);

  return <StoryContent key={JSON.stringify([id,archiveId])} {...{fields, field, archiveId, current, onFieldChange, onNavigate, onTask, revision}}
    onRetry={() => setRetry(value => value + 1)} />;
}

function StoryContent({ fields, field, archiveId, current, onFieldChange, onNavigate, onTask, onRetry, revision }) {
  const analysis = current?.analysis;
  const geometry = archiveId ? current?.geometry : field?.geometry;
  const mapFields = useMemo(() => field && geometry ? [{...field, geometry}] : [], [field, geometry]);
  const [index, setIndex] = useState("NDVI");
  const [selection, setSelection] = useState("");
  const [mode, setMode] = useState("image");
  const threshold = analysis?.minimumCoverage ?? .7;
  const observations = useMemo(() => [...new Map((analysis?.observations || []).flatMap(item => {
    const day = item.from?.slice(0, 10);
    return day && Number.isFinite(Date.parse(day)) ? [[day, {...item, day}]] : [];
  })).values()].sort((a,b) => a.day.localeCompare(b.day)), [analysis]);
  const known = indices.filter(metric => analysis?.comparison?.[metric.id] || observations.some(item => item.stats?.[metric.id]));
  const activeMetric = known.find(metric => metric.id === index) || known[0];
  const valid = (item, id) => {
    const stat = item?.stats?.[id];
    return stat?.coverage >= threshold && Number.isFinite(stat.mean) ? stat : null;
  };
  const points = observations.filter(item => valid(item, activeMetric?.id));
  const last = points.find(item => item.day === selection) || points.at(-1);
  const previous = last && points[points.indexOf(last)-1];
  const historyId = archiveId || analysis?.historyId;
  const layer = useStoryLayer(field?.id, geometry, historyId, activeMetric?.id, last?.day, previous?.day, mode);
  const rows = known.map(metric => {
    const before = valid(previous, metric.id), after = valid(last, metric.id);
    return {metric, before, after, delta: before && after ? after.mean - before.mean : null,
      coverage: last?.stats?.[metric.id]?.coverage, points: observations.filter(item => valid(item, metric.id)).slice(-6)};
  });
  const focus = rows.find(row => row.metric.id === activeMetric?.id);
  const pair = !!previous && !!last;
  const title = !field ? t("Bir parsel seçerek başlayalım.", "Let’s start with a field.")
    : !current ? t("Gözlemlerini açıyorum…", "Opening your observations…")
    : current.error ? t("Analizi şu an açamadım.", "I couldn’t open the analysis.")
    : !pair ? t("Henüz karşılaştırılabilir iki gözlem yok.", "Two comparable observations aren’t available yet.")
    : focus.delta < -0.001 ? t("Bu tarlaya bir göz at.", "Take a closer look at this field.")
    : t("Son iki gözlem yan yana.", "Your last two observations, side by side.");
  const detail = pair ? t("Parsel genelinde ", "Across the field, ") + focus.metric.id +
    t(" ortalaması ", " averaged ") + format(focus.before.mean) + " → " + format(focus.after.mean) + "."
    : analysis ? summarizeFieldAnalysis(analysis).detail : t("Uydu analizleri kaydedildikçe sonuçları burada görebilirsin.", "Saved satellite analyses will appear here.");
  const source = analysis?.source || t("Kaynak belirtilmemiş", "Source unspecified");
  const range = last ? [previous?.day, last.day].filter(Boolean).map(label).join(" → ") : t("Geçerli gözlem yok", "No valid observation");
  const technical = () => onNavigate("fields", field?.id || "");
  const exportCsv = () => {
    const safe = value => {
      const text = typeof value === "number" ? String(Number(value.toFixed(6))) : String(value ?? "");
      return '"' + (typeof value === "string" && /^[\s\uFEFF]*[=+@-]/.test(text) ? "'" : "") + text.replaceAll('"','""') + '"';
    };
    const heading = getLocale() === "tr"
      ? ["Parsel", "Kaynak", "Yöntem", "Önceki tarih", "Son tarih", "İndeks", "Birim", "Önceki", "Son", "Fark", "Son kapsama (%)"]
      : ["Field", "Source", "Method", "Earlier date", "Latest date", "Index", "Unit", "Earlier", "Latest", "Change", "Latest coverage (%)"];
    const records = rows.map(({metric,before,after,delta,coverage}) => [field.name, source, analysis.method,
      previous?.day, last?.day, metric.id, metric.unit, before?.mean, after?.mean, delta, Number.isFinite(coverage) ? coverage * 100 : null]);
    const url = URL.createObjectURL(new Blob(["\ufeff", [heading,...records].map(row => row.map(safe).join(",")).join("\r\n")], {type:"text/csv;charset=utf-8"}));
    const link = document.createElement("a");
    link.href = url; link.download = "agromax-indeksler-" + last.day + ".csv"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return <div className="field-insights analysis-story">
    <p className="analysis-story-print-title">{t("AgroMax · Parsel analiz raporu", "AgroMax · Field analysis report")} · {field?.name} · {range}</p>
    <div className="analysis-story-controls">
      <label><MapPin size={18} />{t("Tarla", "Field")}<select value={field?.id || ""} onChange={event => onFieldChange(event.target.value)}>
        {!field && <option value="">{t("Parsel seç", "Select a field")}</option>}
        {fields.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label><CalendarDays size={18} />{t("Gözlem aralığı", "Observation range")}<select disabled={!points.length}
        value={last?.day || ""} onChange={event => setSelection(event.target.value)}>
        {!points.length && <option value="">{range}</option>}
        {points.map((item,i) => <option key={item.day} value={item.day}>{i > 0 ? label(points[i-1].day) + " → " : ""}{label(item.day)}</option>)}
      </select></label>
      {archiveId && field && <button className="secondary" onClick={() => onFieldChange(field.id)}>{t("Son analize dön", "Back to latest analysis")}</button>}
    </div>
    {!archiveId && field?.geometry && <FarmerGuide key={field.id} id={field.id} revision={revision}/>}
    <section className="analysis-story-hero">
      <div className="analysis-story-map">
        <ParcelMap fields={mapFields} activeFieldId={field?.id} focusInset={0.38} compact height="var(--story-map-height)" image={layer.image} />
        <div className="analysis-story-map-tools" role="group" aria-label={t("Harita katmanı", "Map layer")}>
          <button aria-pressed={mode==="image"} onClick={() => setMode("image")}>{t("Görüntü","Image")}</button>
          <button aria-pressed={mode==="change"} disabled={!pair || !historyId || !geometry} onClick={() => setMode("change")}>{t("Değişim","Change")}</button>
        </div>
        {layer.status && <span className="analysis-story-map-status" role="status">{layer.status}</span>}
        {mode === "change" && layer.image?.legend && <div className="analysis-story-map-key">
          <span>{t("Azalış", "Decrease")} {format(layer.image.legend.min)}</span><i style={{background:"linear-gradient(90deg,"+layer.image.legend.palette.map(rgb).join(",")+")"}} />
          <span>{t("Artış", "Increase")} {format(layer.image.legend.max)}</span>
        </div>}
      </div>
      <div className="analysis-story-brief" aria-live="polite">
        <p className="analysis-story-kicker">{t("Son gözlemin özeti", "Latest observation summary")}</p>
        <h1>{title}</h1><p>{detail}</p>
        {analysis?.demo && <p className="analysis-story-demo">{t("Sentetik gözlem", "Synthetic observation")}</p>}
        {current?.error ? <button className="primary" onClick={onRetry}>{translate("Tekrar dene")}</button>
          : pair && onTask ? <button className="primary" onClick={() => onTask(field.id)}><MapPin size={17} />{t("Saha kontrolü oluştur","Create field check")}<ArrowRight size={17} /></button>
          : <button className="primary" onClick={technical}>{field ? t("Parseli aç", "Open field") : t("Parselleri aç", "Open fields")}<ArrowRight size={17} /></button>}
      </div>
    </section>
    {analysis && <>
      <section className="analysis-story-explanation">
        <div>
          <h2>{t("Tarlada ne değişti?", "What changed in the field?")}</h2>
          <p>{detail}</p>
          <div className="analysis-story-chart">
            <header><h3><TrendingUp size={20} />{t("Sezon boyunca değişim", "Change over the season")}</h3>
              <select aria-label={t("Grafik indeksi", "Chart index")} value={activeMetric?.id || ""} onChange={event => {
                setIndex(event.target.value); setSelection(""); setMode("image");
              }}>{known.map(metric => <option key={metric.id}>{metric.id}</option>)}</select></header>
            <Trend points={points} metric={activeMetric?.id} earlier={previous} latest={last} />
          </div>
        </div>
        <aside className="analysis-story-evidence">
          <article><h3>{t("Ne gördük?", "What did we see?")}</h3><p>{detail}</p></article>
          <article><h3><Layers3 size={18} /> {t("Neye dayanıyor?", "What’s the evidence?")}</h3><p>{source} · {range}</p></article>
          <article><h3><Leaf size={18} /> {t("Sahada neye bakmalı?", "What should I check?")}</h3>
            <p>{t("Değişiklik gördüğün alanı sahada karşılaştır. Uydu sinyali değişimin nedenini tek başına göstermez.", "Check any area of change in the field. Satellite signals alone cannot identify the cause.")}</p></article>
          <button className="secondary" onClick={technical}>{t("Teknik ayrıntıları aç", "Open technical details")}<ArrowRight size={16} /></button>
        </aside>
      </section>
      <section className="analysis-story-indices">
        <h2>{t("Tüm indeksler", "All indices")}</h2>
        <p>{t("Seçili gözlemlerdeki parsel ortalamaları ve son görüntünün geçerli veri kapsamı.", "Field averages at the selected dates and valid coverage of the latest observation.")}</p>
        <div className="analysis-story-table"><table>
          <thead><tr>{[t("İndeks","Index"),t("Ne anlatır?","What it shows"),t("Önceki","Earlier"),t("Son","Latest"),
            t("Fark","Change"),t("Kapsama","Coverage"),t("Son gözlemler","Recent trend")].map(text => <th key={text} scope="col">{text}</th>)}</tr></thead>
          <tbody>{rows.map(({metric,before,after,delta,coverage,points}) => <tr key={metric.id}>
            <th scope="row"><span>{metric.id}</span></th><td>{getLocale()==="tr" ? metric.description : translate(metric.description)}</td>
            <td>{format(before?.mean)}</td><td>{format(after?.mean)}</td><td>{format(delta)}</td>
            <td>{Number.isFinite(coverage) ? format(coverage * 100) + "%" : "—"}</td><td><Trend points={points} metric={metric.id} compact /></td>
          </tr>)}</tbody>
        </table></div>
        <p className="analysis-story-source">{source}{analysis.method && " · "+analysis.method} · {t("Geçerli kapsama eşiği","Minimum valid coverage")} {format(threshold * 100)}%</p>
        {analysis.report && <details className="analysis-story-extra"><summary>{t("Kayıtlı ayrıntılı açıklama", "Saved detailed explanation")}</summary>
          <AnalysisReport analysis={analysis} onAssistant={() => onNavigate("assistant", field.id)} />
        </details>}
      </section>
      <section className="analysis-story-export">
        <Download size={26} /><div><h2>{t("Analizi dışa aktar", "Export analysis")}</h2><p>{field.name} · {range}</p></div>
        <button className="primary" onClick={() => window.print()} disabled={!last}><FileText size={18} />{t("Analiz raporu · PDF / Yazdır","Analysis report · PDF / Print")}</button>
        <button className="secondary" onClick={exportCsv} disabled={!last || !rows.length}><Download size={18} />{t("İndeks değerleri · CSV","Index values · CSV")}</button>
      </section>
    </>}
  </div>;
}

function useStoryLayer(id, geometry, historyId, metric, day, earlier, mode) {
  const [result, setResult] = useState(null);
  const enabled = !!(id && geometry && historyId && metric && day && (mode !== "change" || earlier));
  const key = enabled ? JSON.stringify([id,historyId,metric,day,earlier,mode]) : "";
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    let url;
    const opts = {signal: controller.signal};
    const raster = date => api("records/" + encodeURIComponent(id) + "/image",
      {format:"values", date, layer:metric, analysisId:historyId}, "POST", opts);
    const request = mode === "image" ? fetchAnalysisImage(id, {date: day, layer:metric, analysisId:historyId, ...opts})
      : Promise.all([raster(day), raster(earlier)]).then(([after,before]) => {
        const change = compareRasters(after,before);
        if (!change?.values.some(Number.isFinite)) throw Error("No comparable cells");
        const scale = colorScale(change,null,true);
        const {url,coordinates} = rasterImage(change,geometry,scale);
        return {url, bounds:[coordinates[0][0],coordinates[2][1],coordinates[2][0],coordinates[0][1]], legend:scale};
      });
    request.then(image => {
      if (controller.signal.aborted) { if (image.url.startsWith("blob:")) URL.revokeObjectURL(image.url); return; }
      url = image.url;
      setResult({key,image});
    }).catch(() => { if (!controller.signal.aborted) setResult({key,error:true}); });
    return () => { controller.abort(); if (url?.startsWith("blob:")) URL.revokeObjectURL(url); };
  }, [key, id, geometry, historyId, metric, day, earlier, mode]);
  if (!key) return {};
  return result?.key === key ? {image:result.image, status:result.error ? t("Katman yüklenemedi veya uygun veri yok.", "Layer unavailable or insufficient data.") : null}
    : {status:t("Katman yükleniyor…", "Loading layer…")};
}

function Trend({ points, metric, earlier, latest, compact = false }) {
  if (!points.length) return compact ? "—" : <p>{t("Grafik için geçerli gözlem yok.", "No valid observation to chart.")}</p>;
  const width = compact ? 130 : 680, height = compact ? 33 : 260;
  const left = compact ? 4 : 52, right = width - (compact ? 4 : 40), top = compact ? 4 : 40, bottom = height - (compact ? 4 : 36);
  const values = points.map(point => point.stats[metric].mean);
  const times = points.map(point => Date.parse(point.day));
  const low = Math.min(...values), high = Math.max(...values), pad = (high-low)*.12 || .02;
  const x = i => times[0] === times.at(-1) ? (left+right)/2 : left+(times[i]-times[0])/(times.at(-1)-times[0])*(right-left);
  const y = value => bottom - (value-low+pad)/(high-low+2*pad)*(bottom-top);
  const path = values.map((v,i) => x(i)+","+y(v)).join(" ");
  const start = points.indexOf(earlier), end = points.indexOf(latest);
  return <svg className={compact ? "analysis-story-spark" : "analysis-story-trend"} viewBox={`0 0 ${width} ${height}`}
    role="img" aria-label={metric+" · "+points.map((p,i) => label(p.day)+" "+format(values[i])).join(", ")}>
    {!compact && [0,.25,.5,.75,1].map(part => <g key={part}><line x1={left} x2={right} y1={top+(bottom-top)*part} y2={top+(bottom-top)*part} stroke="#dacfb8" />
      <text x={left-8} y={top+(bottom-top)*part+4} textAnchor="end">{format(high+pad-(high-low+2*pad)*part)}</text></g>)}
    {!compact && start >= 0 && end > start && <rect x={x(start)} y={top} width={x(end)-x(start)} height={bottom-top} fill="#efbc6650" />}
    <polygon points={x(0)+","+bottom+" "+path+" "+x(values.length-1)+","+bottom} fill="#8fa48142" />
    <polyline points={path} fill="none" stroke="#23513b" strokeWidth={compact ? 1.5 : 2.7} />
    {points.map((point,i) => <g key={point.day}>
      <circle cx={x(i)} cy={y(values[i])} r={compact ? 2.2 : i===end || i===start ? 5 : 3.5} fill={i===end ? "#a56611" : "#23513b"} stroke="#fff8e8" strokeWidth="1.2"><title>{label(point.day)} · {format(values[i])}</title></circle>
      {!compact && (i===0 || i===end || i===points.length-1) && <text x={x(i)} y={bottom+22} textAnchor="middle">{label(point.day)}</text>}
      {!compact && (i === start || i === end) && <text x={x(i)} y={y(values[i])-12} textAnchor="middle">{format(values[i])}</text>}
    </g>)}
  </svg>;
}
