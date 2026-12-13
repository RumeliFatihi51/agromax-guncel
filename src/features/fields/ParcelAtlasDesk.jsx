import { useEffect, useState } from "react";
import { ArrowRight, CalendarDays, ChevronRight, Leaf, MapPin, Search } from "lucide-react";
import { getLocale } from "../../i18n/locale.js";
import { fetchAnalysisImage } from "../../api";
import { useAreaFormat } from "../../components/PreferenceProvider";
import ParcelMap from "./ParcelMap";
import ParcelPreview from "./ParcelPreview";
import { summarizeFieldAnalysis } from "./field-insights.js";

export const parcelText = (tr, en) => getLocale() === "tr" ? tr : en;
const t = parcelText;
const shortDate = date => new Intl.DateTimeFormat(t("tr-TR", "en-GB"), {
  day: "numeric", month: "long", timeZone: "UTC",
}).format(new Date(date));

export default function ParcelAtlasDesk({ fields, tasks, cache, view, selectedId, onSelect, onOpen, onCompare, onTask, onEdit, onDelete, onInsights, onCreate }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState(false);
  const [observation, setObservation] = useState(null);
  const area = useAreaFormat();
  const pending = new Set(tasks.filter(task => !task.done && task.fieldId).map(task => task.fieldId));
  const matches = fields.filter(field => (!filter || pending.has(field.id)) &&
    [field.name, field.crop, field.location].join(" ").toLocaleLowerCase(t("tr", "en")).includes(query.toLocaleLowerCase(t("tr", "en")).trim()));
  const selected = matches.find(field => field.id === selectedId) || matches[0];
  const analysis = cache[selected?.id];
  const summary = summarizeFieldAnalysis(analysis);
  const sceneDates = new Set((analysis?.scenes || []).map(scene => scene.properties?.datetime?.slice(0, 10)));
  const dates = [...new Set((analysis?.observations || []).filter(item => Number.isFinite(item.stats?.NDVI?.mean))
    .map(item => item.from?.slice(0, 10)).filter(date => date && Number.isFinite(Date.parse(date)) && sceneDates.has(date)))].sort().reverse().slice(0, 4);
  const date = observation && observation.id === selected?.id && dates.includes(observation.date)
    ? observation.date : dates[0];
  const image = useObservationImage(selected, analysis, date);
  const earlier = dates.find(value => value < date);
  const showAtlas = view === "atlas";

  return <div className="parcel-desk" data-view={view}>
    <aside className="parcel-desk-rail" aria-label={t("Parsel listesi", "Field list")}>
      <label className="parcel-desk-search"><Search size={18} /><input aria-label={t("Parsel ara", "Search fields")}
        placeholder={t("Parsel ara", "Search fields")} value={query} onChange={event => setQuery(event.target.value)} /></label>
      <div className="parcel-desk-filters"><button aria-pressed={!filter} onClick={() => setFilter(false)}>{t("Tümü", "All")}</button>
        <button aria-pressed={filter} onClick={() => setFilter(true)}>{t("Görev bekliyor", "Pending tasks")}</button></div>
      <ul>{matches.map(field => <li key={field.id}><button aria-pressed={selected?.id === field.id} onClick={() => onSelect(field.id)}>
        <ParcelPreview geometry={field.geometry} /><span><strong>{field.name}</strong>
          <small>{area.format(field.area)}{field.crop && " · " + field.crop}</small></span>
        {pending.has(field.id) && <i aria-label={t("Bekleyen görev", "Pending task")} />}<ChevronRight size={16} />
      </button></li>)}</ul>
      {!matches.length && <p>{fields.length ? t("Aramana uygun tarla yok.", "No matching fields.")
        : t("İlk parselini çizerek başlayabilirsin.", "Draw your first field to get started.")}</p>}
      <footer>{matches.length} {t("parsel", "fields")}</footer>
    </aside>
    <div className="parcel-desk-center">
      <div className="parcel-desk-map"><ParcelMap fields={matches} activeFieldId={selected?.id}
        onSelect={field => onSelect(field.id)} image={image} height="var(--parcel-desk-map-height)" workbench compact={showAtlas} />
        {!fields.length && <button className="primary parcel-desk-map-cta" onClick={onCreate}>{t("İlk parselini çiz", "Draw your first field")}</button>}
      </div>
      {showAtlas && <section className="parcel-desk-observations">
        <header><h2>{t("Son gözlemler", "Recent observations")}</h2>
          <button disabled={!earlier || !selected?.geometry || !analysis?.historyId} onClick={() => onCompare?.(selected.id, date, earlier, analysis.historyId)}>{t("Karşılaştır", "Compare")}</button></header>
        {dates.length ? <div className="parcel-desk-dates">{dates.map(value => <Observation key={selected.id + value}
          field={selected} analysis={analysis} date={value} active={date === value}
          onClick={() => setObservation({id: selected.id, date: value})} />)}</div>
          : <p>{t("Kayıtlı uydu görüntüleri geldiğinde burada görünecek.", "Saved satellite imagery will appear here.")}</p>}
      </section>}
    </div>
    <aside className="parcel-desk-inspector" aria-label={t("Seçili parsel", "Selected field")}>
      {selected ? <>
        <span className="parcel-desk-inscription"><MapPin size={15} />{selected.location || t("Seçili parsel", "Selected field")}</span>
        <h2>{selected.name}</h2>
        <p>{selected.crop || t("Ürün belirtilmemiş", "Crop unspecified")} · <strong>{area.format(selected.area)}</strong></p>
        <div className="parcel-desk-portrait">{image ? <img src={image.url} alt={t("Kayıtlı NDVI katmanı", "Saved NDVI layer")} /> : <ParcelPreview geometry={selected.geometry} />}</div>
        <p className="parcel-desk-inscription"><CalendarDays size={17} />{summary.latestDate
          ? t("Son gözlem", "Latest observation") + " · " + shortDate(summary.latestDate)
          : t("Kayıtlı gözlem yok", "No saved observation")}</p>
        {analysis?.demo && <p>{t("Sentetik gözlem", "Synthetic observation")}</p>}
        {analysis && <button className="parcel-desk-insight" onClick={() => onInsights(selected.id)}><Leaf size={17} />{summary.title}<ChevronRight size={15} /></button>}
        <button className="primary parcel-desk-open" onClick={() => onOpen(selected.id)}>{t("Parseli aç", "Open field")}<ArrowRight size={17} /></button>
        <button className="secondary" onClick={() => onTask?.(selected.id)}>{t("Saha görevi ekle", "Add field task")}</button>
        <div className="parcel-desk-links"><button onClick={() => onEdit(selected)}>{t("Düzenle", "Edit")}</button>
          <button onClick={() => onDelete(selected)}>{t("Kaldır", "Remove")}</button></div>
      </> : <><h2>{t("Parsel özeti", "Field summary")}</h2><p>{t("Bir tarla seçtiğinde bilgileri burada açılır.", "Select a field to see its details here.")}</p></>}
    </aside>
  </div>;
}

function useObservationImage(field, analysis, date) {
  const [result, setResult] = useState(null);
  const id = field?.id;
  const historyId = analysis?.historyId;
  const key = JSON.stringify([id, historyId, date]);
  useEffect(() => {
    if (!id || !date || !historyId) return;
    const controller = new AbortController();
    let url;
    fetchAnalysisImage(id, {date, layer: "NDVI", analysisId: historyId, signal: controller.signal}).then(image => {
      if (controller.signal.aborted) URL.revokeObjectURL(image.url);
      else {
        url = image.url;
        setResult({key, image});
      }
    }).catch(() => {});
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, historyId, date, key]);
  return result?.key === key ? result.image : null;
}

function Observation({field, analysis, date, active, onClick}) {
  const image = useObservationImage(field, analysis, date);
  return <button aria-pressed={active} onClick={onClick}>
    {image ? <img src={image.url} alt="" /> : <ParcelPreview geometry={field.geometry} />}
    <span>{shortDate(date)}</span>
  </button>;
}
