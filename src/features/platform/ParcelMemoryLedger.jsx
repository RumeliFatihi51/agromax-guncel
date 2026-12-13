import { useEffect, useState } from "react";
import { ArrowUpRight, CalendarDays, Layers3, NotebookPen } from "lucide-react";
import { api } from "../../api";
import { getLocale, translate as t } from "../../i18n/locale";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import { memoryDay } from "./memory-data";
import { sensorMetrics } from "../../../shared/field-observations";

const categories = {
  satellite: "Uydu analizi", weather: "Meteoroloji arşivi", evaluation: "Saha değerlendirmesi", observation: "Saha gözlemi",
  soil: "Toprak ölçümü", sensor: "Sensör ölçümü", irrigation: "Sulama", nutrition: "Besleme",
  protection: "Bitki koruma", flight_plan: "Uçuş planı", laboratory_run: "Simülasyon",
  investigation: "İnceleme", prescription: "Uygulama taslağı", season: "Sezon", drone: "Cihaz profili",
};

function domainEvent(record) {
  const { data, kind, id, version, fieldContext } = record;
  let detail = data.observation || data.notes || data.cropName || "";
  if (kind === "irrigation") detail = [data.volumeM3 + " m³", t(data.state === "applied" ? "Uygulandı" : "Planlandı"), data.notes].filter(Boolean).join(" · ");
  if (kind === "nutrition") detail = [data.amountKg + " kg", t(data.state === "applied" ? "Uygulandı" : "Planlandı"), data.notes].filter(Boolean).join(" · ");
  if (kind === "soil") detail = (data.measurements || []).map(item => [item.parameter, item.value, item.unit].join(" ")).join(" · ");
  return {
    id, kind, version, date: memoryDay(data.date ?? data.sowingDate), detail,
    title: data.name || data.product || data.laboratory || t(categories[kind]),
    geometry: fieldContext?.geometryHash,
    source: fieldContext?.source === "offline_field_note" ? "Çevrimdışı saha notu" : "İşletme kaydı",
  };
}

export default function ParcelMemoryLedger({ context, records, commercial, onNavigate }) {
  const revision = useWorkspaceSync();
  const [remote, setRemote] = useState(null);
  const [category, setCategory] = useState("");
  const [seasonId, setSeasonId] = useState("");
  const [visible, setVisible] = useState(12);
  const [retry, setRetry] = useState(0);
  const [paging, setPaging] = useState(false);
  const fieldId = context.field.id;
  useEffect(() => {
    if (!commercial) return;
    const controller = new AbortController();
    api(`v1/fields/${fieldId}/memory`, undefined, "GET", { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        setRemote(current => {
          if (!current?.earlier?.length || !result.next) return { ...result, headNext: result.next };
          const currentPage = new Set(result.records.map(record => record.id));
          const earlier = current.earlier.filter(record => !currentPage.has(record.id));
          const next = current.headNext === result.next ? current.next : result.next;
          return { ...result, headNext: result.next, next, earlier };
        });
      })
      .catch(error => { if (!controller.signal.aborted) setRemote(previous => ({ ...previous, error: error.message })); });
    return () => controller.abort();
  }, [commercial, fieldId, revision, retry]);
  async function loadEarlier() {
    setPaging(true);
    try {
      const cursor = remote.next;
      const result = await api(`v1/fields/${fieldId}/memory?before=${encodeURIComponent(cursor)}`);
      setRemote(current => {
        if (current?.next !== cursor) return current;
        const known = new Set([...current.records, ...(current.earlier ?? [])].map(record => record.id));
        const earlier = result.records.filter(record => !known.has(record.id));
        return { ...current, next: result.next, error: "", earlier: [...(current.earlier ?? []), ...earlier] };
      });
    } catch (error) {
      setRemote(current => ({ ...current, error: error.message }));
    } finally {
      setPaging(false);
    }
  }
  const seasons = [...(remote?.seasons ?? [])].sort((a, b) => a.data.sowingDate.localeCompare(b.data.sowingDate));
  const domain = [...seasons, ...(remote?.records ?? []), ...(remote?.earlier ?? [])];
  const season = seasons.find(record => record.id === seasonId)?.data;
  const nextSeason = season && seasons.find(record => record.data.sowingDate > season.sowingDate)?.data.sowingDate;
  const localEvents = records.filter(record => categories[record.kind] && record.status !== "archived").map(record => {
    const sensor = record.payload?.sensor;
    const metric = sensor && sensorMetrics[sensor.metric];
    return {
    id: record.id,
    kind: sensor ? "sensor" : record.kind,
    version: record.version,
    date: memoryDay(record.payload?.observedAt || record.createdAt),
    detail: sensor ? [t(metric?.label || sensor.metric), sensor.value + " " + (metric?.unit || ""), sensor.device].filter(Boolean).join(" · ") : record.payload?.notes,
    title: record.name, geometry: record.fieldSnapshot?.geometryHash, source: "Parsel çalışma kaydı",
    };
  });
  const analyses = context.history.filter(job => job.state === "completed").map(job => ({
    id: job.id, kind: "satellite", date: memoryDay(job.range?.to || job.finishedAt),
    geometry: job.geometryHash, title: t("Uydu analizi"), detail: job.source, source: "Analiz arşivi",
  }));
  const archivedWeather = (remote?.weather ?? []).map(item => ({
    id: item.id, kind: "weather", date: memoryDay(item.end), start: memoryDay(item.start),
    title: t("Tarihli hava verisi"), detail: [item.start, item.end].filter(Boolean).join(" – "),
    geometry: item.geometryHash, source: item.source || "NASA POWER",
  }));
  const events = [...domain.map(domainEvent), ...localEvents, ...analyses, ...archivedWeather].filter(event => event.date).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const kinds = [...new Set(events.map(event => event.kind))];
  const filtered = events.filter(event => (!category || category === event.kind) && (!season ||
    (event.date >= season.sowingDate && (season.harvestDate ? (event.start || event.date) <= season.harvestDate : !nextSeason || (event.start || event.date) < nextSeason))));
  const date = value => new Date(value + "T12:00:00Z").toLocaleDateString(getLocale(), { dateStyle: "medium", timeZone: "UTC" });
  return <section className="parcel-memory-ledger" aria-labelledby="parcel-memory-ledger-title">
    <header>
      <div><p className="memory-ledger-kicker"><Layers3 size={16}/> {t("PARSEL GEÇMİŞİ")}</p>
        <h2 id="parcel-memory-ledger-title">{t("Tarlanın kayıt defteri")}</h2>
        <p>{t("Uydu gözlemleri, saha notları ve müdahaleler tek zaman çizelgesinde.")}</p></div>
      {commercial && <button className="secondary" onClick={() => onNavigate("access", fieldId)}>{t("Çevrimdışı saha notları")} <ArrowUpRight size={15}/></button>}
    </header>
    <div className="memory-ledger-tools">
      <label><CalendarDays size={16}/> {t("Sezon")} <select aria-label={t("Sezon")} value={seasonId} onChange={event => { setSeasonId(event.target.value); setVisible(12); }}>
        <option value="">{t("Tüm tarihler")}</option>
        {seasons.map(record => <option value={record.id} key={record.id}>{record.data.name} · {record.data.sowingDate}</option>)}
      </select></label>
      <label>{t("Kayıt türü")} <select aria-label={t("Kayıt türü")} value={category} onChange={event => { setCategory(event.target.value); setVisible(12); }}>
        <option value="">{t("Tüm kaynaklar")}</option>
        {kinds.map(kind => <option value={kind} key={kind}>{t(categories[kind])}</option>)}
      </select></label>
      <span>{filtered.length} {t("kayıt")}</span>
    </div>
    {commercial && !remote && <p role="status">{t("İşletme kayıtları alınıyor…")}</p>}
    {remote?.error && <p role="alert">{remote.error} <button className="text-button" onClick={() => setRetry(value => value + 1)}>{t("Tekrar dene")}</button></p>}
    {filtered.length ? <ol className="memory-ledger-events">
      {filtered.slice(0, visible).map(event => <li key={event.kind + ":" + event.id}>
        <time dateTime={event.date}>{date(event.date)}</time>
        <div><span className="memory-ledger-type">{t(categories[event.kind])}</span>
          <strong>{event.title}</strong>{event.detail && <p>{event.detail}</p>}
          <small>{t(event.source)} · {event.version ? `v${event.version} · ` : ""}{t(!event.geometry ? "Sınır sürümü kaydedilmemiş" : event.geometry === context.geometryHash ? "Güncel sınır" : "Önceki sınır")}</small>
        </div>
        {event.kind === "satellite" && <button className="text-button" onClick={() => onNavigate("field-insights", fieldId, { analysis: event.id })}>{t("Analizi aç")} <ArrowUpRight size={14}/></button>}
      </li>)}
    </ol> : <p className="memory-ledger-empty"><NotebookPen size={22}/> {t("Bu görünümde kayıt yok.")}</p>}
    {filtered.length > visible && <button className="secondary" onClick={() => setVisible(value => value + 12)}>{t("Daha fazla göster")}</button>}
    {remote?.next && <button className="text-button" disabled={paging} onClick={loadEarlier}>{t("Önceki kayıtları yükle")}</button>}
  </section>;
}
