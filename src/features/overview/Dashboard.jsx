import {Sparkline,Gauge} from "../../components/ui/BodyVisuals";
import { useActiveFeed } from "../platform/Active";
import SpatialEntry from "../spatial/SpatialEntry";
import { useEffect, useState } from "react";
import { Activity, ArrowDown, ArrowRight, CalendarDays, ClipboardList, CloudRain, CloudSnow, CloudSun, Leaf, MapPin, Plus, Sprout, Sun, Wind } from "lucide-react";
import { api, fetchAnalysisImage } from "../../api";
import { getLocale } from "../../i18n/locale";
import ParcelMap from "../fields/ParcelMap";
import FieldEditor from "../fields/FieldEditor";
import { summarizeFieldAnalysis } from "../fields/field-insights";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import FilizPanel from "./FilizPanel";

const local = (tr, en) => getLocale() === "tr" ? tr : en;
const dateLabel = (date, weekday = false) => new Intl.DateTimeFormat(local("tr-TR", "en-GB"), {
  day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Istanbul",
  ...(weekday && { weekday: "long" }),
}).format(date);

export default function Dashboard({
  user, fields, tasks, workspace, onCreate, onSelect, onNavigate, onTask,
  createRequest, onCreateHandled, onSaved, onCropField, renderFieldStatus, renderFieldTools, initialField,
}) {
  const feed = useActiveFeed();
  const [editing, setEditing] = useState(false);
  const [geometry, setGeometry] = useState(null);
  const [drawing, setDrawing] = useState(false);
  const [notice, setNotice] = useState("");
  const [selectedId, setSelectedId] = useState(initialField??"");
  const [record, setRecord] = useState(null);
  const field = fields.find(item => item.id === selectedId) || fields.find(item => item.geometry) || fields[0];
  const id = field?.id;
  useEffect(() => { if (initialField) setSelectedId(initialField); }, [initialField]);
  useEffect(() => onCropField?.(id || ""), [id, onCropField]);
  const revision = useWorkspaceSync();
  const key = id ? JSON.stringify([id, revision]) : null;
  const current = record?.key === key ? record : null;
  const analysis = current?.analysis;
  const summary = summarizeFieldAnalysis(analysis);
  const ndviSeries=(analysis?.observations??[]).slice().sort((a,b)=>String(a.from).localeCompare(String(b.from))).map(o=>o.stats?.NDVI?.mean);
  const latestNdvi = (analysis?.observations??[]).filter(o=>Number.isFinite(o.stats?.NDVI?.mean)).sort((a,b)=>String(a.from).localeCompare(String(b.from))).at(-1)?.stats.NDVI.mean;
  const guest = !user.name || /^(misafir|guest)$/i.test(user.name.trim());
  const name = guest ? local("misafir", "guest") : user.name.trim().split(/\s+/)[0];
  const pending = tasks.filter(task => !task.done).sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    api("records/" + encodeURIComponent(id) + "/analysis", undefined, "GET", { signal: controller.signal })
      .then(({ analysis }) => { if (!controller.signal.aborted) setRecord({ key, analysis }); })
      .catch(() => { if (!controller.signal.aborted) setRecord({ key, error: true }); });
    return () => controller.abort();
  }, [id, key]);

  useEffect(() => {
    if (!createRequest) return;
    setEditing(true);
    setGeometry(null);
    setDrawing(false);
    setNotice("");
    onCreateHandled?.();
  }, [createRequest, onCreateHandled]);

  function finish(saved) {
    if (saved) {
      onSaved(saved);
      setSelectedId(saved.id);
      setNotice(saved.name + local(" kaydedildi.", " saved."));
    }
    setEditing(false);
  }

  const title = !field ? local("İlk tarlanı birlikte ekleyelim.", "Let’s add your first field.")
    : !current ? local("Son gözleme bakıyorum…", "Checking your latest observation…")
    : current.error ? local("Tarla özetine şu an ulaşamadım.", "I couldn’t load the field summary.")
    : summary.tone === "steady" ? local("Belirgin bir düşüş görünmüyor.", "No notable decline in the latest comparison.")
    : summary.title;
  const detail = !field ? local("Parselini ekleyince uydu gözlemlerini burada takip edebilirsin.", "Add a field to follow its satellite observations here.")
    : current?.error ? local("Parsel ekranından tekrar deneyebilirsin.", "You can try again from the field page.")
    : current ? summary.detail : "";
  const openObservation = () => analysis ? onNavigate("field-insights", id) : onSelect(field);

  return <div className="season-home">
    {notice && <p className="season-home-notice" role="status">{notice}</p>}
    {editing ? <section className="season-home-editor" aria-label={local("Yeni parsel", "New field")}>
      <ParcelMap fields={fields} height="min(64vh, 620px)" editable editSession={createRequest}
        onChange={setGeometry} onDrawing={setDrawing} />
      <FieldEditor field={null} geometry={geometry} drawing={drawing} onCancel={() => finish()} onSaved={finish} />
    </section> : <>
      <header className="os27-overview-heading">
        <div><h1>{local("Genel Bakış & Aktif Zekâ Merkezi", "Overview & Active Intelligence")}</h1><p>{local("Merhaba,", "Hello,")} {name} · {dateLabel(new Date(), true)}</p></div>
        <button className="primary" onClick={onCreate}><Plus size={17}/>{local("Parsel ekle","Add parcel")}</button>
      </header>
      <div className="os27-kpis">
        {[[MapPin,local("Kayıtlı parsel","Registered parcels"),fields.length],[Activity,local("Öncelikli öneri","Priority suggestions"),feed?.rows.length??"—"],[ClipboardList,local("Bekleyen görev","Pending tasks"),pending.length],[Leaf,local("Son NDVI","Latest NDVI")+(analysis?.demo?local(" · Örnek"," · Sample"):""),Number.isFinite(latestNdvi)?new Intl.NumberFormat(getLocale(),{maximumFractionDigits:3,minimumFractionDigits:3}).format(latestNdvi):"—"]].map(([Icon,label,value])=><article key={label} data-visual={Icon===MapPin&&fields.length>0||Icon===ClipboardList&&tasks.length>0||Icon===Leaf&&ndviSeries.some(Number.isFinite)}><Icon size={19}/><small>{label}</small><strong>{value}</strong>{Icon===MapPin&&fields.length>0&&<Gauge value={fields.filter(f=>f.geometry).length} max={fields.length} label="Sınır kayıtlı" format={v=>v+"/"+fields.length}/>}{Icon===ClipboardList&&tasks.length>0&&<Gauge value={tasks.length-pending.length} max={tasks.length} label="Tamamlanan görev" format={v=>v+"/"+tasks.length}/>}{Icon===Leaf&&<Sparkline values={ndviSeries} label="Kayıtlı NDVI eğilimi" format={v=>v.toLocaleString("tr-TR",{maximumFractionDigits:3})}/>}</article>)}
      </div>
      <div className="season-home-field-grid os27-overview-grid">
        <div className="os27-overview-main">
        <section className="os27-priorities">
          <div className="season-home-section-head"><h2>{local("Bugün öncelikli","Today's priorities")}</h2><button onClick={()=>onNavigate("active-ai")}>{local("Tüm öneriler","All suggestions")} <ArrowRight size={15}/></button></div>
          {feed?.rows.length>0&&<div className="os27-priority-labels"><span>{local("Kaynak","Source")}</span><span>{local("Bulgu ve öneri","Finding & action")}</span><span>{local("İşlem","Action")}</span></div>}
          {feed?.rows.length?feed.rows.slice(0,5).map(r=><article key={r.key} className="os27-priority" data-priority={r.priority>=85?"high":"normal"}>
            <span>{r.demo?local("Örnek · ","Sample · "):""}{r.source}</span><div><strong>{r.name}</strong><p>{r.reason}</p></div><button onClick={()=>onNavigate(r.page,r.field,r.options)}>{local("İncele","Review")} <ArrowRight size={14}/></button>
          </article>):<p className="os27-empty">{feed?local("Okunan kaynaklarda öncelikli sinyal yok.","No priority signals in available sources."):workspace?local("Kaynaklar kontrol ediliyor…","Checking sources…"):local("Aktif zekâ işletme çalışma alanında kullanılabilir.","Active intelligence is available in a workspace.")}</p>}
          {feed?.missing.length>0&&<small>{local("Okunamayan kaynaklar","Unavailable sources")} · {feed.missing.join(", ")}</small>}
        </section>
        <section className="season-home-welcome">
          <p className="season-home-date"><CalendarDays size={19} />{dateLabel(new Date(), true)}</p>
          <h2>{local("Parsel özeti", "Parcel summary")}</h2>
          <div aria-live="polite" className="season-home-status">
            <h2><Leaf size={22} aria-hidden="true" /><span>{title}</span></h2>
            {detail && <p>{detail}</p>}
          </div>
          <div className="season-home-hero-actions">
            <button className="season-home-cta" onClick={field ? openObservation : onCreate}>
              {field ? analysis ? local("Son gözleme bak", "See latest observation") : local("Tarlayı aç", "Open field")
                : local("İlk parselini çiz", "Draw your first field")}<ArrowRight size={19} />
            </button>
            {analysis?.demo && <small>{local("Örnek gözlem", "Sample observation")}</small>}
          </div>
        </section>
        <section className="season-home-tasks">
          <div className="season-home-section-head">
            <h2>{local("Sıradaki işler", "Next up")}</h2>
            <button aria-label={local("Görev ekle", "Add task")} onClick={() => onTask()}><Plus size={20} /></button>
          </div>
          {pending.length ? <ul>{pending.slice(0, 3).map(task => <li key={task.id}>
            <button onClick={() => onNavigate("tasks", task.fieldId || id)}><i aria-hidden="true" /><span>{task.name}{task.date && <small>{task.date}</small>}</span><ArrowRight size={17} /></button>
          </li>)}</ul> : <p>{local("Bekleyen iş yok. Yeni bir görev ekleyebilirsin.", "Nothing pending. You can add a new task.")}</p>}
        </section>
        </div>
        <aside className="os27-overview-side">
        <section className="season-home-field">
          <header className="season-home-field-head">
            <div><h2>{local("Tarlalarım", "My fields")}</h2><span>{fields.length} {local("kayıtlı parsel", "saved fields")}</span></div>
            {fields.length > 0 && <label><MapPin size={17} aria-hidden="true"/><select value={id ?? ""}
              aria-label={local("Ana sayfada gösterilen parsel", "Field shown on the home page")} onChange={event => setSelectedId(event.target.value)}>
              {fields.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>}
          </header>
          <div className="season-home-map"><ParcelMap fields={fields} height="var(--season-map-height)" activeFieldId={id}
            onSelect={item => setSelectedId(item.id)} compact /></div>
          <footer>
            <button type="button" className="home-inline-action" onClick={() => onNavigate("fields", id)}>{local("Parselleri aç", "Open parcels")} <ArrowRight size={16}/></button>
            <SpatialEntry inline field={field} onNavigate={onNavigate} selection={{analysis:analysis?.historyId}}/>
          </footer>
        </section>
        <section className="season-home-filiz">
          <div className="season-home-section-head"><h2><Sprout size={27} /> {local("Filiz’e sor", "Ask Filiz")}</h2></div>
          <FilizPanel compact key={id} field={field} workspace={workspace} onNavigate={onNavigate}
            onOpenField={() => field && onSelect(field)} />
        </section>
        </aside>
      </div>
      {renderFieldStatus?.(field)}
      <div className="os27-observations os27-overview-secondary">
        <WeatherStrip key={id} field={field} onOpen={() => onNavigate("weather", id)} />
        <section className="season-home-observations">
          <div className="season-home-section-head">
            <h2>{local("Son gözlemler", "Recent observations")}</h2>
            <button type="button" onClick={() => onNavigate("history", id)}>{local("Geçmiş", "History")} <ArrowRight size={16} /></button>
          </div>
          <ObservationTrend analysis={analysis}/>
          <ObservationCards key={id} field={field} analysis={analysis} loading={!!id && !current} error={current?.error}
            onOpen={openObservation} />
        </section>
      </div>
      {renderFieldTools?.(field)}
    </>}
  </div>;
}

function WeatherStrip({ field, onOpen }) {
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!field?.geometry) return;
    const controller = new AbortController();
    api("weather?fieldId=" + encodeURIComponent(field.id), undefined, "GET", { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setState({ data }); })
      .catch(() => { if (!controller.signal.aborted) setState({ error: true }); });
    return () => controller.abort();
  }, [field]);
  const now = Date.now();
  const points = state?.data?.points?.filter(point => Date.parse(point.time) >= now) || [];
  const point = points[0];
  const symbol = point?.periods?.find(period => period.hours === 1)?.symbol || "";
  const rain = points.slice(0, 8).find(item => item.periods?.some(period =>
    period.hours === 1 && period.values?.precipitation_amount > 0.1));
  const Icon = /snow/.test(symbol) ? CloudSnow : /rain|sleet/.test(symbol) ? CloudRain : symbol.startsWith("clearsky") ? Sun : CloudSun;
  const condition = /snow/.test(symbol) ? local("Kar bekleniyor", "Snow expected")
    : Icon === CloudRain ? local("Yağışlı", "Rainy")
    : Icon === Sun ? local("Açık", "Clear")
    : /partlycloudy|fair/.test(symbol) ? local("Parçalı bulutlu", "Partly cloudy")
    : /cloudy/.test(symbol) ? local("Bulutlu", "Cloudy") : local("Hava tahmini", "Forecast");
  const rainTime = rain && new Intl.DateTimeFormat(local("tr-TR", "en-GB"), {
    hour: "2-digit", minute: "2-digit", timeZone: "Europe/Istanbul", hourCycle: "h23",
  }).format(new Date(rain.time));
  const note = !field?.geometry ? local("Parselini ekleyince yerel tahmini burada görebilirsin.", "Add a field to see its local forecast here.")
    : !point ? state?.error ? local("Tahmine şu an ulaşamadım.", "I couldn’t load the forecast.")
      : state ? local("Şu an güncel tahmin yok.", "No current forecast is available.") : local("Tahmini alıyorum…", "Getting your forecast…")
    : rain ? local("Saat " + rainTime + " civarı yağmur görünüyor.", "Rain looks likely around " + rainTime + ".")
    : points.slice(0, 8).length >= 4 && points.slice(0, 8).every(item => item.periods?.some(period =>
        period.hours === 1 && Number.isFinite(period.values?.precipitation_amount)))
      ? local("Yakın saatlerde belirgin yağış beklenmiyor.", "No notable rain expected over the next few hours.")
      : local("Saatlik tahmini hava ekranında inceleyebilirsin.", "Check the weather page for the hourly outlook.");
  const temperature = point?.values?.air_temperature;
  const wind = point?.values?.wind_speed;
  const humidity = point?.values?.relative_humidity;
  const number = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 1 });
  return <button type="button" className="season-home-weather" onClick={onOpen}>
    <div className="home-weather-heading"><span>{local("Hava durumu", "Weather")}</span><ArrowRight size={19} aria-hidden="true"/></div>
    {field && <small className="home-weather-parcel"><MapPin size={14} aria-hidden="true"/>{field.name}</small>}
    <div className="home-weather-main"><div>{Number.isFinite(temperature) && <strong>{Math.round(temperature)}°</strong>}<span>{condition}</span></div>
      <Icon size={53} strokeWidth={1.65} aria-hidden="true"/></div>
    {(Number.isFinite(wind) || Number.isFinite(humidity)) && <div className="home-weather-facts">
      {Number.isFinite(wind) && <span><Wind size={15} aria-hidden="true"/>{local("Rüzgâr", "Wind")} <b>{number.format(wind)} {local("m/sn", "m/s")}</b></span>}
      {Number.isFinite(humidity) && <span>{local("Nem", "Humidity")} <b>{new Intl.NumberFormat(getLocale(), {style:"percent"}).format(humidity / 100)}</b></span>}
    </div>}
    <p>{note}</p>
    {point && <small className="home-weather-source">{field?.demo ? local("Örnek tahmin", "Sample forecast") : local("Model tahmini", "Model forecast")} · {new Intl.DateTimeFormat(getLocale(), {
      hour:"2-digit", minute:"2-digit", timeZone:"Europe/Istanbul", hourCycle:"h23",
    }).format(new Date(point.time))}</small>}
  </button>;
}

function ObservationTrend({ analysis }) {
  const [picked, pick] = useState(null);
  const entries = new Map();
  for (const item of analysis?.observations ?? []) {
    const time = Date.parse(item.from);
    const value = item.stats?.NDVI?.mean;
    if (Number.isFinite(time) && Number.isFinite(value)) entries.set(time, value);
  }
  const series = [...entries.entries()].sort(([a], [b]) => a - b).slice(-8);
  if (series.length < 2) return null;
  const firstTime = series[0][0], lastTime = series.at(-1)[0];
  const values = series.map(([, value]) => value);
  const min = Math.min(...values), range = Math.max(.03, Math.max(...values) - min);
  const points = series.map(([time,value]) => [8 + 304 * (time - firstTime) / (lastTime - firstTime), 74 - 61 * (value - min) / range]);
  const format = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 3, minimumFractionDigits: 2 });
  const shortDate = time => new Intl.DateTimeFormat(getLocale(), { day:"numeric", month:"short", timeZone:"Europe/Istanbul" }).format(time);
  const index = entries.has(picked) && picked >= firstTime ? series.findIndex(([time]) => time === picked) : series.length - 1;
  const delta = values[index] - values[0];
  return <figure className="home-observation-trend">
    <figcaption><span>{local("Bitki örtüsü", "Vegetation cover")} <small>NDVI</small></span>
      <strong>{format.format(values[index])}</strong>
      <span className="home-trend-period">{delta < 0 && <ArrowDown size={14} aria-hidden="true"/>}{local("Değişim", "Change")} {delta > 0 ? "+" : ""}{format.format(delta)}</span>
    </figcaption>
    <svg viewBox="0 0 320 83" aria-hidden="true">
      <defs><linearGradient id="ag-ndvi" x2="0" y2="1"><stop stopColor="#48ae89" stopOpacity=".42"/><stop offset="1" stopColor="#48ae89" stopOpacity="0"/></linearGradient></defs>
      <polygon points={[[8,82], ...points, [312,82]].map(p => p.join(",")).join(" ")} fill="url(#ag-ndvi)"/>
      <line x1={points[index][0]} x2={points[index][0]} y1="3" y2="82" style={{stroke:"#508876"}}/>
      {[15, 44, 74].map(y => <line key={y} x1="8" x2="312" y1={y} y2={y}/>)}
      <polyline points={points.map(point => point.join(",")).join(" ")}/>
      {points.map(([x,y], i) => <circle key={series[i][0]} cx={x} cy={y} r={index === i ? 5 : 2.6}/>)}
    </svg>
    <div className="ag-samples" role="group" aria-label={local("Gözlem tarihi","Observation date")}>
      {series.map(([time,value],i) => <button key={time} type="button" aria-pressed={i===index}
        aria-label={dateLabel(time)+" · NDVI "+format.format(value)} onClick={()=>pick(time)}>{shortDate(time)}</button>)}
    </div>
    <details><summary>{local("Grafik değerleri", "Chart values")}</summary>
      <dl>{series.map(([time, value]) => <div key={time}><dt>{dateLabel(time)}</dt><dd>{format.format(value)}</dd></div>)}</dl>
    </details>
  </figure>;
}

function ObservationCards({ field, analysis, loading, error, onOpen }) {
  const dates = [...new Set((analysis?.observations || []).map(item => item.from?.slice(0, 10))
    .filter(value => value && Number.isFinite(Date.parse(value))))].sort().reverse().slice(0, 2);
  if (!dates.length) return <p>{error ? local("Gözlemler yüklenemedi.", "Couldn’t load observations.")
    : loading ? local("Gözlemler yükleniyor…", "Loading observations…")
    : local("Bu parselin uydu gözlemleri geldiğinde burada görünecek.", "Satellite observations will appear here when available.")}</p>;
  return <div className="season-home-thumbnails">{dates.map(date =>
    <ObservationCard key={date} field={field} analysis={analysis} date={date} onOpen={onOpen} />)}</div>;
}

function ObservationCard({ field, analysis, date, onOpen }) {
  const [image, setImage] = useState(null);
  useEffect(() => {
    if (!field?.geometry) return;
    const controller = new AbortController();
    let url;
    fetchAnalysisImage(field.id, { date, layer: "NDVI", analysisId: analysis.historyId, signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) URL.revokeObjectURL(result.url);
        else {
          url = result.url;
          setImage(url);
        }
      }).catch(() => {});
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [field, analysis.historyId, date]);
  return <button onClick={onOpen} className="season-home-observation">
    <span className="season-home-thumbnail">{image ? <img src={image} alt="" /> : <Leaf size={24} aria-hidden="true" />}</span>
    <strong>{field.name}</strong><small>{dateLabel(new Date(date))}{analysis.source ? " · " + analysis.source : ""}</small>
  </button>;
}
