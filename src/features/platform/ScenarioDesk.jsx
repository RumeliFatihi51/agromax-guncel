import { currencyFormatter } from "../../i18n/currency.js";
import Panorama from "../cinema/Panorama";
import { useEffect, useState } from "react";
import { ArrowDownUp, CalendarDays, Coins, Download, Droplet, Layers3, MessageCircle, Save, Wheat } from "lucide-react";
import { api } from "../../api";
import { translate as t } from "../../i18n/locale";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import { balanceInput, runWaterBalance } from "../../../commercial/simulation/water-balance";
import "./scenario-desk.css";

const number = (value, digits = 1) => new Intl.NumberFormat("tr-TR", { maximumFractionDigits: digits }).format(value);
const money = value => currencyFormatter("tr-TR", { currency: "TRY", maximumFractionDigits: 2 }).format(value);
const dateLabel = (date, year = false) => new Intl.DateTimeFormat("tr-TR", {
  day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC",
}).format(new Date(date));
const basic = { a: 30, b: 20, interval: 7 };

const exampleInput = {
  scope: "trakya-winter-wheat", sowingDate: "2024-10-25",
  weatherSource: "Temsili günlük hava girdileri", soilSource: "Temsili toprak profili",
  soil: { fieldCapacity: .26, wiltingPoint: .12, rootDepthM: .7, initialDepletionMm: 5, depletionFraction: .41 },
  systemEfficiency: .8, baseTemperatureC: 0, waterCostMinorPerM3: 650, maxVolumeM3: 4500, maxCostMinor: 3000000,
  days: Array.from({ length: 30 }, (_, i) => ({
    date: new Date(Date.UTC(2025, 4, i + 1)).toISOString().slice(0, 10),
    et0Mm: 3.5 + (i % 6) * .28, effectiveRainMm: i === 9 || i === 21 ? 10 : 0, cropCoefficient: 1, meanTempC: 16 + i % 7,
  })),
};

function schedule(input, { a, b, interval }) {
  return { ...input, scenarios: [a, b].map((grossMm, index) => ({
    name: index === 0 ? "Plan A" : "Plan B",
    irrigation: grossMm === 0 ? [] : input.days.filter((_, day) => day % interval === 0).map(({ date }) => ({ date, grossMm })),
  })) };
}

const sample = schedule(exampleInput, basic);
const sampleRun = { input: sample, result: runWaterBalance(sample, 18000) };

function DeficitPlot({ plans, input, result, selected, onSelect }) {
  const days = input.days;
  const last = days.length - 1;
  const left = 66, right = 768, top = 18, bottom = 213;
  const max = Math.ceil(Math.max(result.readilyAvailableMm, ...plans.flatMap(plan => plan.days.map(row => row.depletionMm))) / 10) * 10 || 10;
  const x = index => left + (right - left) * index / last;
  const y = mm => bottom - (bottom - top) * mm / max;
  const ticks = [...new Set(Array.from({ length: 7 }, (_, i) => Math.round(last * i / 6)))];
  const tooltipLeft = Math.max(4, Math.min(77, (x(selected) / 800) * 100));
  return <figure className="scn-plot">
    <figcaption><div><h2>{t("Günlük toprak su açığı")}</h2><p>{t("Kök bölgesinin su açığı · mm")}</p></div>
      <ul><li><i className="scn-a"/>Plan A</li><li><i className="scn-b"/>Plan B</li><li><i className="scn-threshold"/>{t("Stres eşiği")} ({number(result.readilyAvailableMm)} mm)</li></ul>
    </figcaption>
    <div className="scn-plot-body">
      <svg viewBox="0 0 800 272" role="img" aria-label={t("A ve B planlarının günlük su açığı ve sulama uygulamaları")}
        onPointerDown={event => {
          const rect = event.currentTarget.getBoundingClientRect();
          onSelect(Math.max(0, Math.min(last, Math.round(((event.clientX - rect.left) * 800 / rect.width - left) * last / (right - left)))));
        }}
        onPointerMove={event => {
          if (event.pointerType !== "mouse") return;
          const rect = event.currentTarget.getBoundingClientRect();
          onSelect(Math.max(0, Math.min(last, Math.round(((event.clientX - rect.left) * 800 / rect.width - left) * last / (right - left)))));
        }}>
        {Array.from({ length: 6 }, (_, i) => max * i / 5).map(mm => <g key={mm}>
          <line className="scn-gridline" x1={left} x2={right} y1={y(mm)} y2={y(mm)}/><text x={left - 11} y={y(mm) + 4} textAnchor="end">{number(mm)}</text>
        </g>)}
        <defs>
          <linearGradient id="deficit-band" x2="0" y2="1">
            <stop stopColor="#3485b9" stopOpacity=".25"/><stop offset="1" stopColor="#3485b9" stopOpacity=".04"/>
          </linearGradient>
        </defs>
        <rect x={left} y={top} width={right-left} height={Math.max(0,y(result.readilyAvailableMm)-top)} fill="#e8b975" opacity=".13"/>
        <path fill="url(#deficit-band)" fillRule="evenodd" d={"M"+plans[0].days.map((row,i)=>x(i)+","+y(row.depletionMm)).join(" L")+" L"+plans[1].days.map((row,i)=>x(i)+","+y(row.depletionMm)).reverse().join(" L")+" Z"}/>
        <line className="scn-axis" x1={left} x2={left} y1={top} y2={bottom}/>
        <line className="scn-axis" x1={left} x2={right} y1={bottom} y2={bottom}/>
        <line className="scn-plot-threshold" x1={left} x2={right} y1={y(result.readilyAvailableMm)} y2={y(result.readilyAvailableMm)}/>
        <line className="scn-cursor" x1={x(selected)} x2={x(selected)} y1={top} y2={bottom}/>
        {plans.map((plan, index) => <g key={index} className={index ? "scn-b" : "scn-a"}>
          <polyline points={plan.days.map((row, i) => x(i) + "," + y(row.depletionMm)).join(" ")}/>
          <circle cx={x(selected)} cy={y(plan.days[selected].depletionMm)} r="5"/>
          {plan.days.map((row, i) => row.grossIrrigationMm > 0 && <line key={row.date} className="scn-irrigation" x1={x(i)} x2={x(i)} y1={246 + index * 13} y2={255 + index * 13}/>)}
        </g>)}
        {ticks.map(index => <text key={index} x={x(index)} y={233} textAnchor="middle">{dateLabel(days[index].date)}</text>)}
        <text x="5" y="257">{t("Sulama")}</text>
      </svg>
      <div className="scn-tooltip" style={{ left: tooltipLeft + "%" }} aria-hidden="true">
        <strong>{dateLabel(days[selected].date)}</strong>
        {plans.map((plan,index) => <span key={index}><i className={index ? "scn-b" : "scn-a"}/>Plan {index ? "B" : "A"} · {number(plan.days[selected].depletionMm)} mm</span>)}
      </div>
    </div>
    <label className="scn-day">{t("Günü incele")}<input type="range" min="0" max={last} value={selected}
      aria-valuetext={dateLabel(days[selected].date) + " · A " + number(plans[0].days[selected].depletionMm) + " mm · B " + number(plans[1].days[selected].depletionMm) + " mm"}
      onChange={event => onSelect(Number(event.target.value))}/></label>
  </figure>;
}

const metrics = [
  { label: "Su kullanımı", description: "Dönem toplamı · sulama suyu", icon: Droplet, value: plan => plan.volumeM3, format: value => number(value) + " m³" },
  { label: "Stresli günler", description: "Modelde su stresinin hesaplandığı günler", icon: CalendarDays, value: plan => plan.stressDays, format: value => number(value, 0) + " gün" },
  { label: "Tahmini maliyet", description: "Dönem toplamı · yalnızca sulama suyu", icon: Coins, value: plan => plan.costMinor / 100, format: money },
];

function Outcomes({ plans }) {
  return <section className="scn-outcomes" aria-labelledby="scn-outcomes">
    <p className="scn-step">02</p><h2 id="scn-outcomes">{t("Farkı açıkça görün.")}</h2>
    <div className="scn-outcome-grid">{metrics.map(({ label, description, icon: Icon, value, format }, metricIndex) => {
      const values = plans?.map(value);
      const max = Math.max(1, ...(values || []));
      const delta = values && values[1] - values[0];
      const period = plans?.[0].days.length ?? 0;
      const dotCount = Math.min(30, period);
      return <article key={label}>
        <header><Icon size={25}/><div><h3>{t(label)}</h3><p>{t(description)}</p></div></header>
        {values ? <>
          {values.map((amount, i) => <div className="scn-meter" key={i}>
            <span>Plan {i ? "B" : "A"}</span><div className={metricIndex === 1 ? "scn-dots" : "scn-meter-track"} aria-hidden="true">
              {metricIndex === 1 ? Array.from({ length: dotCount }, (_, dot) => <i key={dot} className={dot < Math.round(amount / period * dotCount) ? "filled" : ""}/>) :
                <i className={i ? "scn-b" : "scn-a"} style={{ width: (amount / max * 100) + "%" }}/>}
            </div><strong>{format(amount)}</strong>
          </div>)}
          <div className="scn-delta"><strong>{delta === 0 ? t("Fark yok") : (delta < 0 ? "−" : "+") + format(Math.abs(delta))}</strong><span>{t("Plan B − Plan A")}</span></div>
        </> : <p className="scn-empty">{t("Karşılaştırma bekleniyor.")}</p>}
      </article>;
    })}</div>
  </section>;
}

function downloadReport(input, result, example) {
  const safe = value => '"' + String(value).replace(/^([=+\-@\t\r])/, "'$1").replaceAll('"','""') + '"';
  const lines = [
    ["Durum", example ? "Temsili senaryo" : "Saha doğrulaması bekleyen model çıktısı"],
    ["Yöntem", result.methodVersion], ["Hava kaynağı", input.weatherSource], ["Toprak kaynağı", input.soilSource],
    ["Tarih","Yağış (mm)","Plan A sulama (mm)","Plan B sulama (mm)","Plan A su açığı (mm)","Plan B su açığı (mm)"],
    ...input.days.map((row,i) => [row.date, row.effectiveRainMm, ...result.scenarios.slice(0,2).map(plan => plan.days[i].grossIrrigationMm),
      ...result.scenarios.slice(0,2).map(plan => plan.days[i].depletionMm)]),
    ...metrics.map(metric => [metric.label, ...result.scenarios.slice(0,2).map(plan => metric.value(plan))]),
  ];
  const url = URL.createObjectURL(new Blob(["\uFEFF", lines.map(line => line.map(safe).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = example ? "agromax-temsili-senaryo.csv" : "agromax-sulama-karsilastirmasi.csv";
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ScenarioDesk({ fields, activeId, field, enabled, preferField, canSave, error, refresh, onField, onNavigate, onRefresh, onFilizVisual, spatialTool, children }) {
  const revision = useWorkspaceSync();
  const [saved, setSaved] = useState(null);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(enabled);
  const [example, setExample] = useState(!enabled && !preferField);
  const [parameters, setParameters] = useState(basic);
  const [calculation, setCalculation] = useState(null);
  const [day, setDay] = useState(example ? 16 : 0);
  const [saving, setSaving] = useState(false);
  const path = `v1/fields/${activeId}/water-balance`;
  useEffect(() => {
    if (!enabled) return;
    const request = new AbortController();
    api(path, undefined, "GET", { signal: request.signal }).then(response => {
      const data = response.run?.data;
      if (!request.signal.aborted) setSaved(data && data.geometryVersion === response.geometryVersion ? data : null);
    }).catch(err => { if (!request.signal.aborted) setStatus(err.message); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [enabled, path, revision, refresh]);

  const live = example ? sampleRun : saved;
  const current = calculation ?? live;
  const result = current?.result;
  const input = current?.input;
  const plans = result?.scenarios.slice(0, 2);
  const modelReady = example || !!saved;
  useEffect(() => {
    const a = result?.scenarios?.[0], b = result?.scenarios?.[1];
    onFilizVisual?.(a && b && (example || calculation) ? {
      type: "scenario", fieldId: activeId, sample: example, volume: b.volumeM3 - a.volumeM3,
      stress: b.stressDays - a.stressDays, cost: (b.costMinor - a.costMinor) / 100,
    } : null);
    return () => onFilizVisual?.(null);
  }, [activeId, calculation, example, onFilizVisual, result]);
  const detailsId = "scn-details";
  function showInputs() {
    const details = document.getElementById(detailsId);
    if (details) { details.open = true; details.scrollIntoView({ block: "start" }); details.querySelector("summary")?.focus({ preventScroll: true }); }
  }
  function changeExample() {
    setExample(!example); setCalculation(null); setDay(example ? 0 : 16); setStatus("");
  }
  function compare(event) {
    event.preventDefault();
    const validated = balanceInput.safeParse(schedule(example ? exampleInput : saved.input, parameters));
    if (!validated.success) { setStatus(validated.error.issues[0].message); return; }
    setCalculation({ input: validated.data, result: runWaterBalance(validated.data, example ? 18000 : saved.areaM2), geometryVersion: saved?.geometryVersion, parameters });
    setDay(Math.floor(validated.data.days.length / 2)); setStatus("");
  }
  async function save() {
    setSaving(true); setStatus("");
    try {
      const response = await api(path, calculation.input, "POST", { headers: { "X-Geometry-Version": calculation.geometryVersion } });
      setSaved(response.run.data); setCalculation(null);
      setStatus(t("Karşılaştırma bu parselin model geçmişine kaydedildi."));
    } catch (err) { setStatus(err.message); }
    finally { setSaving(false); }
  }
  const deltaWater = plans && plans[1].volumeM3 - plans[0].volumeM3;
  const deltaStress = plans && plans[1].stressDays - plans[0].stressDays;
  const summary = !plans ? t("İki planı aynı koşullarda dene.") :
    deltaWater < 0 && deltaStress > 0 ? t("B planı daha az su kullanıyor, ancak stresli günler artıyor.") :
      t("B planı, A planına göre") + " " + (deltaWater === 0 ? t("aynı miktarda su kullanıyor") : number(Math.abs(deltaWater)) + " m³ " + (deltaWater < 0 ? t("daha az su kullanıyor") : t("daha fazla su kullanıyor"))) + ".";
  return <div className="scenario-desk" aria-busy={loading || saving}>
    <header className="scn-hero ag-frame">
      <Panorama scene="economics" />
      <p className="scn-step">01 <span>{t("Senaryo atölyesi")}</span></p>
      <h1>{t("Bir karar. İki olası gelecek.")}</h1><p>{t("Aynı tarlada iki sulama planını karşılaştır.")}</p>
      <div className="scn-context">
        <label><Wheat size={18}/><select aria-label={t("Parsel")} value={example ? "" : activeId} disabled={!fields.length} onChange={event => {
          if (example) changeExample();
          onField(event.target.value);
        }}>
          {example && <option value="" disabled>{t("Örnek · Trakya kışlık buğdayı")}</option>}
          {!example && !fields.length && <option value="">{t("Henüz parsel yok")}</option>}{fields.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <span><CalendarDays size={17}/>{input ? dateLabel(input.days[0].date) + " – " + dateLabel(input.days.at(-1).date, true) : t("Model dönemi seçilmedi")}</span>
        <button type="button" className="scn-mode" onClick={changeExample}>{example ? t("Parsel verisine dön") : t("Temsili örneği aç")}</button>
        {spatialTool}
      </div>
    </header>
    {error && <p className="scn-notice" role="alert">{error} <button onClick={onRefresh}>{t("Yeniden dene")}</button></p>}
    {example && <p className="scn-notice">{t("Temsili senaryo · Hesaplar örnek toprak, hava ve alan girdilerine dayanır.")}</p>}
    {!example && !enabled && <p className="scn-notice">{t("Su dengesi modeli bu işletmede etkin değil. Kayıtlı planlara ve örnek karşılaştırmaya erişebilirsin.")}</p>}
    <div className="scn-main">
      <form className="scn-controls" onSubmit={compare}>
        {[["a", "Mevcut plan"], ["b", "Alternatif plan"]].map(([key,label],i) => <label key={key} className={i ? "scn-b" : "scn-a"}>
          <span><b>{i ? "B" : "A"}</b><strong>{t(label)}</strong><output>{number(parameters[key])} mm</output></span>
          <small>{t("Uygulama başına sulama")}</small>
          <input aria-label={t(label) + " · mm"} type="range" min="0" max="60" step="1" value={parameters[key]} disabled={!modelReady || saving}
            onChange={event => setParameters({ ...parameters, [key]: Number(event.target.value) })}/>
        </label>)}
        <label className="scn-interval"><CalendarDays size={17}/>{t("Uygulama sıklığı")}
          <select value={parameters.interval} onChange={event => setParameters({ ...parameters, interval: Number(event.target.value) })} disabled={!modelReady}>
            {[1,3,5,7,10,14].map(value => <option key={value} value={value}>{t("Her")} {value} {t("gün")}</option>)}
          </select>
        </label>
        <button className="scn-primary" type="submit" disabled={!modelReady || saving}><ArrowDownUp size={18}/>{t("Planları karşılaştır")}</button>
        {!modelReady && enabled && !loading && <button type="button" onClick={showInputs}>{t("Model girdilerini aç")}</button>}
        {modelReady && <small>{t("Karşılaştır düğmesi, bu miktar ve sıklıkla yeni bir takvim hesaplar.")}</small>}
        {!example && saved && !calculation && <small>{t("Grafikte parselin son kayıtlı çalışması gösteriliyor.")}</small>}
        {calculation && calculation.parameters !== parameters && <small role="status">{t("Grafik son çalıştırmaya ait. Yeni ayarları karşılaştırmak için düğmeye bas.")}</small>}
      </form>
      <div className="scn-chart-area">
        {plans ? <DeficitPlot {...{ plans, input, result }} selected={Math.min(day, input.days.length - 1)} onSelect={setDay}/> :
          <div className="scn-plot scn-placeholder"><Droplet size={26}/><h2>{t("Günlük toprak su açığı")}</h2><p role="status">{loading ? t("Model kayıtları yükleniyor…") : t("Bu parselin güncel sınırına ait bir su dengesi çalışması bekleniyor.")}</p></div>}
        <p className="scn-caption"><Droplet size={22}/><strong>{summary}</strong><small>{example ? t("Temsili sonuç") : t("Model tahmini")}</small></p>
      </div>
    </div>
    <Outcomes plans={plans}/>
    <section className="scn-callout">
      <div className="scn-leaf"><Wheat size={34}/></div>
      <div><h2>{summary}</h2><p>{t("Sulama kararından önce su bütçesini, stresli günleri ve saha koşullarını birlikte değerlendir.")}</p>
        {plans && !plans[1].feasible && <p>{t("B planı kayıtlı su veya maliyet sınırını aşıyor.")}</p>}</div>
      <div className="scn-actions">
        <button className="scn-primary" disabled={!canSave || example || !calculation || calculation.parameters !== parameters || saving} onClick={save}><Save size={17}/>{saving ? t("Kaydediliyor…") : t("Bu planı kaydet")}</button>
        <button disabled={!field} onClick={() => onNavigate("twin", activeId)}><Layers3 size={17}/>{t("Dijital ikizde incele")}</button>
      </div>
      <button className="scn-filiz" onClick={() => onNavigate("assistant", activeId)}><MessageCircle size={19}/>{t("Filiz’e sor")}</button>
    </section>
    {status && <p className="scn-notice" role="status">{status}</p>}
    <div className="scn-footer">
      <details id={detailsId}>
        <summary>{t("Günlük değerler, kaynaklar ve hesap ayrıntıları")}</summary>
        {plans && <><p>{input.weatherSource} · {input.soilSource} · {result.methodVersion}</p><div className="scn-table">
          <table><thead><tr>{["Tarih", "Yağış (mm)", "Plan A sulama (mm)", "Plan B sulama (mm)", "Plan A açık (mm)", "Plan B açık (mm)"].map(label => <th key={label} scope="col">{t(label)}</th>)}</tr></thead>
            <tbody>{input.days.map((row,i) => <tr key={row.date}><th scope="row">{dateLabel(row.date)}</th>
              <td>{number(row.effectiveRainMm)}</td>{plans.map(plan => <td key={plan.name + "-water"}>{number(plan.days[i].grossIrrigationMm)}</td>)}
              {plans.map(plan => <td key={plan.name + "-deficit"}>{number(plan.days[i].depletionMm)}</td>)}</tr>)}</tbody>
          </table></div></>}
        {children}
      </details>
      <button className="scn-download" disabled={!result} onClick={() => downloadReport(input, result, example)}><Download size={17}/>{t("Raporu indir")}</button>
    </div>
    <footer className="scn-end"><span>{t("FAO-56 araştırma modeli · Saha doğrulaması gerekli")}</span><span>{example ? t("Temsili senaryo") : t("Parsel modeli")}</span></footer>
  </div>;
}
