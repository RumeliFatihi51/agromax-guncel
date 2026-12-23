import Panorama from "../cinema/Panorama";
import { lazy, Suspense, useState } from "react";
import { ArrowDown, ArrowUpRight, CalendarDays, CloudSun, Droplets, FlaskConical, Layers3, Leaf, Plus, Satellite } from "lucide-react";
import { translate as t, getLocale } from "../../i18n/locale.js";
import FieldDataGuidance from "../assistant/FieldDataGuidance";
import { useAreaFormat } from "../../components/PreferenceProvider";
import SimulationConsole from "./SimulationConsole";
import TwinInputs from "./TwinInputs";
import WaterBalance from "./WaterBalance";
import { TwinExamples, TwinRecommendations } from "./TwinStudio";
import "./twin-workbench.css";

const SpatialWorkbench = lazy(() => import("../spatial/SpatialWorkbench"));
const TerrainFlow = lazy(() => import("../spatial/TerrainFlow"));
const day = value => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleDateString("tr-TR", { dateStyle: "medium", timeZone: "Europe/Istanbul" }) : "—";
const steps = [["twin-setup", "İkizi kur"], ["twin-simulation", "Senaryoyu dene"], ["twin-validation", "Sahada doğrula"]];

function moveTo(id) {
  const target = document.getElementById(id);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
}

function Measurements({ notes }) {
  const devices = [...new Set(notes.map(row => row.payload.sensor.device))];
  const [device, setDevice] = useState("");
  const current = devices.includes(device) ? device : devices[0];
  const points = notes.filter(row => row.payload.sensor.device === current);
  const min = Date.parse(points[0]?.payload.observedAt);
  const max = Date.parse(points.at(-1)?.payload.observedAt);
  return <div className="twin-measurements">
    <h3>{t("Saha ölçümleri · toprak nemi")}</h3>
    {!points.length ? <p className="twin-empty">{t("Bu parsel sınırı için kayıtlı toprak nemi ölçümü yok.")}</p> : <>
      <label>{t("Sensör")} <select value={current} onChange={event => setDevice(event.target.value)}>
        {devices.map(name => <option key={name}>{name}</option>)}
      </select></label>
      <svg viewBox="0 0 560 168" role="img" aria-label={t("Sensör bazında kaydedilmiş hacimsel toprak nemi")}>
        {[0,25,50,75,100].map(value => <g key={value}><line x1="42" x2="535" y1={135 - value} y2={135 - value} />
          <text x="34" y={139 - value} textAnchor="end">{value}%</text></g>)}
        {points.map(row => <circle key={row.id} cx={min === max ? 289 : 42 + (Date.parse(row.payload.observedAt) - min) / (max - min) * 493}
          cy={135 - row.payload.sensor.value} r="5"><title>{day(row.payload.observedAt)} · %{row.payload.sensor.value}</title></circle>)}
        <text x="42" y="158">{day(points[0].payload.observedAt)}</text>
        {min !== max && <text x="535" y="158" textAnchor="end">{day(points.at(-1).payload.observedAt)}</text>}
      </svg>
      <details><summary>{t("Ölçüm tablosu")}</summary><table><thead><tr><th>{t("Tarih")}</th><th>{t("Nem · % hacim")}</th></tr></thead>
        <tbody>{points.map(row => <tr key={row.id}><td>{day(row.payload.observedAt)}</td><td>{row.payload.sensor.value}</td></tr>)}</tbody></table></details>
    </>}
    <p>{t("Kök bölgesi modeliyle doğrulama için ölçüm tarihi, yöntem ve derinlik profili Araştırma’da eşleştirilir.")}</p>
  </div>;
}

export default function TwinWorkbench({ fields, field, context, activeId, records = [], error, commercial, canWrite, canCalculate,
  waterBalance, spatialProps, spatialTool, onField, onNavigate, onRefresh, onMeasurement, onCopy }) {
  const area = useAreaFormat();
  const [mapMode, setMapMode] = useState("terrain");
  const [modelRefresh, setModelRefresh] = useState(0);
  const go = (page, options) => onNavigate(page, field?.id, options);
  const current = records.filter(record => record.status !== "archived" && record.fieldSnapshot?.geometryHash === context?.geometryHash);
  const soil = current.filter(record => record.kind === "observation" && record.payload?.category === "soil");
  const moisture = current.filter(record => record.kind === "observation" && record.payload?.sensor?.metric === "soilMoisture" &&
    Number.isFinite(record.payload.sensor.value) && Number.isFinite(Date.parse(record.payload.observedAt)))
    .sort((a,b) => Date.parse(a.payload.observedAt) - Date.parse(b.payload.observedAt));
  const last = moisture.at(-1);
  const scenarios = current.filter(record => record.kind === "scenario");
  const modelEnabled = !!waterBalance && !!field?.geometry;
  function openModelInputs() {
    const details = document.getElementById("twin-base-inputs") || document.getElementById("twin-record-inputs");
    if (details) { details.open = true; moveTo(details.id); }
  }

  return <div className="twin-workbench">
    <header className="twin-workbench-hero ag-frame">
      <Panorama scene="twin" />
      <div><h1>{t("Tarlanın dijital ikizi")}</h1><p>{t("Girdileri kur, senaryoyu dene, sahada doğrula.")}</p></div>
      <label><span>{t("Tarla / Parsel")}</span><select value={activeId} disabled={!fields.length} onChange={event => onField(event.target.value)}>
        {!fields.length && <option value="">{t("Henüz parsel yok")}</option>}
        {fields.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <nav aria-label={t("Dijital ikiz adımları")}>{steps.map(([id, label]) => <button key={id} onClick={() => moveTo(id)} disabled={!context}>
        {t(label)} <ArrowDown size={15} /></button>)}</nav>
      {spatialTool && <div className="agromax-inline-tools">{spatialTool}</div>}
    </header>
    {error && <p className="twin-empty" role="alert">{error} <button onClick={onRefresh}>{t("Yeniden dene")}</button></p>}
    {commercial && field && <FieldDataGuidance key={field.id+":"+getLocale()} fieldId={field.id}
      locale={getLocale()} canWrite={canWrite} onOpen={page=>go(page)} onMeasure={onMeasurement}/>}
    {!fields.length ? <p className="twin-empty">{t("İlk dijital ikizin için bir parsel oluştur.")} <button onClick={() => go("fields")}>{t("Parsellere git")}</button></p>
      : !context ? !error && <p className="twin-empty" role="status">{t("Dijital ikiz yükleniyor…")}</p> : <>
      <section className="twin-band twin-setup" id="twin-setup" tabIndex={-1}>
        <header><Layers3 /><h2>{t("İkizi kur")}</h2><p>{t("Parseli ve modelde kullanılacak kaynakları incele.")}</p></header>
        <div className="twin-setup-grid">
          <div className="twin-geo">
            {field.geometry ? <>
              <div className="twin-geo-tools">
                <button aria-pressed={mapMode === "terrain"} onClick={() => setMapMode("terrain")}><Satellite size={16} />{t("Arazi görünümü")}</button>
                <button aria-pressed={mapMode === "flow"} onClick={() => setMapMode("flow")}><Droplets size={16} />{t("Yüzey akışı")}</button>
                <button onClick={() => go("field-studio")}>{t("İmza 3D")} <ArrowUpRight size={15} /></button>
              </div>
              <Suspense fallback={<p className="twin-empty" role="status">{t("Arazi hazırlanıyor…")}</p>}>
                {mapMode === "terrain" ? <SpatialWorkbench {...spatialProps} compactDesk /> :
                  <TerrainFlow field={field} geometryHash={context.geometryHash} commercial={commercial} />}
              </Suspense>
            </> : <p className="twin-empty">{t("Haritayı açmak için parsel sınırı kaydet.")} <button onClick={spatialProps.onField}>{t("Parseli aç")}</button></p>}
          </div>
          <aside className="twin-input-ledger">
            <h3>{t("Model girdileri")}</h3>
            <details open><summary><Leaf size={18} />{t("Ürün ve sezon")}</summary>
              <p>{field.crop || t("Ürün kaydı yok")} · {t("Ekim")} {day(field.sowingDate)}</p>
              <button onClick={spatialProps.onField}>{t("Parsel kaydını aç")} ↗</button>
            </details>
            <details><summary><Layers3 size={18} />{t("Toprak ve sensör kayıtları")} <span>{soil.length + moisture.length}</span></summary>
              <p>{t("Toprak gözlemi")} · {soil.length} / {t("Toprak nemi ölçümü")} · {moisture.length}</p>
              <button onClick={() => moveTo("twin-validation")}>{t("Saha kayıtlarını gör")} ↗</button>
            </details>
            <details><summary><CloudSun size={18} />{t("Meteoroloji")}</summary>
              <p>{t("Parsel tahminini ve modelde kullanılan hava kaynağını ayrı incele.")}</p>
              <button onClick={() => go("weather")}>{t("Hava durumunu aç")} ↗</button>
            </details>
            <details><summary><Droplets size={18} />{t("Sulama ve senaryo kayıtları")}</summary>
              <p>{scenarios.length} {t("kayıtlı senaryo")}</p>
              <button onClick={() => go("scenarios")}>{t("Senaryoları aç")} ↗</button>
            </details>
            <details id="twin-record-inputs" tabIndex={-1}><summary>{t("Tüm kaynak kayıtları")}</summary>
              <TwinInputs context={context} records={records} onNavigate={onNavigate} onField={spatialProps.onField} />
            </details>
          </aside>
        </div>
        <div className="twin-context-strip"><span><Layers3 size={18} />{field.name} · {area.format(field.area)}</span>
          <span><CalendarDays size={17} />{t("Ekim")} {day(field.sowingDate)}</span>
          <button onClick={openModelInputs}>{t("Model girdilerini aç")} <ArrowUpRight size={16} /></button></div>
        {modelEnabled && <details id="twin-base-inputs" tabIndex={-1} className="twin-extra">
          <summary>{t("Toprak, hava ve temel sulama planı")}</summary>
          <WaterBalance fieldId={field.id} sowingDate={field.sowingDate} canRun={canCalculate}
            onSaved={() => setModelRefresh(value => value + 1)} />
        </details>}
      </section>
      <section className="twin-band twin-experiment" id="twin-simulation" tabIndex={-1}>
        <header><FlaskConical /><h2>{t("Senaryoyu dene")}</h2><p>{t("İki sulama takvimini aynı başlangıç koşullarında karşılaştır.")}</p></header>
        <SimulationConsole desk field={field} geometryVersion={context.geometryHash} enabled={modelEnabled}
          canSetInputs={canCalculate} refresh={modelRefresh} onInputs={openModelInputs} />
        <div className="twin-link-row"><button onClick={() => go("scenarios")}>{t("Kayıtlı senaryolar")} ↗</button>
          <button onClick={() => go("economics")}>{t("Ekonomik karşılaştırma")} ↗</button></div>
        <details className="twin-extra"><summary>{t("Senaryo fikirleri ve örnekler")}</summary>
          <TwinRecommendations context={context} onNavigate={onNavigate} onField={spatialProps.onField} />
          <TwinExamples field={field} canCopy={canWrite} onCopy={onCopy} />
        </details>
      </section>
      <section className="twin-band twin-validation" id="twin-validation" tabIndex={-1}>
        <header><Leaf /><h2>{t("Sahada doğrula")}</h2><p>{t("Modeli değerlendirirken saha kaydına ve ölçüm yöntemine dön.")}</p></header>
        <div className="twin-validation-grid"><Measurements notes={moisture} /><aside className="twin-input-ledger">
          <h3>{t("Saha ölçümü")}</h3>
          <dl className="twin-readings"><div><dt>{t("Son ölçüm")}</dt><dd>{day(last?.payload.observedAt)}</dd></div>
            <div><dt>{t("Kaynak")}</dt><dd>{last?.payload.sensor.device || "—"}</dd></div>
            <div><dt>{t("Derinlik profili")}</dt><dd>{t("Bu kayıtta belirtilmemiş")}</dd></div></dl>
          {canWrite && <button onClick={onMeasurement}><Plus size={17} />{t("Ölçüm ekle")}</button>}
          {commercial && <button onClick={() => go("terra-brain", { metric: "latest" })}>{t("Araştırmada model ve ölçümü karşılaştır")} ↗</button>}
        </aside></div>
        <div className="twin-context-strip"><span>{t("Parsel sınırı")} · {context.geometryHash?.slice(0, 12) || "—"}</span>
          <span>{t("Saha ölçümleri")} · {moisture.length}</span><button onClick={() => go(commercial ? "reports" : "mrv")}>{t("Raporu aç")} ↗</button></div>
      </section>
    </>}
  </div>;
}
