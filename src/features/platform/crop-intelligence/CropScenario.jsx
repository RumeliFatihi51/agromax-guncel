import { useState } from "react";
import { Activity, ArrowRightLeft, Download, Plus, X } from "lucide-react";
import { CropSearchFields, CropSearchResult, searchRequest } from "./CropScheduleSearch";
import ScenarioArchive from "./ScenarioArchive";
import { useCropMutation } from "./queries";
import { describeDate, format, money, moveDay, saveDownload, text } from "./presentation";

function PlanFieldset({ label, entries, setEntries, day, horizon }) {
  const update = (index, key, value) => setEntries(values => values.map((row, rank) => rank === index ? { ...row, [key]: value } : row));
  const next = Array.from({ length: horizon }, (_, index) => moveDay(day, index)).find(candidate => !entries.some(row => row.date === candidate));
  return <fieldset className="crop-plan">
    <legend>{label}</legend>
    {!entries.length && <p>{text("Sulama eklenmedi.", "No irrigation scheduled.")}</p>}
    {entries.map((item, index) => <div className="crop-dose" key={index}>
      <label>{text("Tarih", "Date")}<input type="date" required value={item.date} min={day} max={moveDay(day, horizon - 1)}
        onChange={event => update(index, "date", event.target.value)}/></label>
      <label>{text("Sulama (mm)", "Irrigation (mm)")}<input type="number" required min="0" max="350" step=".1" value={item.grossMm}
        onChange={event => update(index, "grossMm", event.target.value)}/></label>
      <button className="crop-soft" type="button" aria-label={text("Sulama gününü kaldır", "Remove irrigation date")}
        onClick={() => setEntries(values => values.filter((_, i) => i !== index))}><X size={16}/></button>
    </div>)}
    <button type="button" className="crop-soft" disabled={!next}
      onClick={() => setEntries(list => [...list, { date: next, grossMm: "" }])}><Plus size={16}/> {text("Gün ekle", "Add a date")}</button>
  </fieldset>;
}

function TracePlot({ options }) {
  const [index, setIndex] = useState(0);
  const rows = [options.a, options.b];
  const count = options.a.daily.length;
  const selected = Math.min(index, count - 1);
  const max = Math.max(1, ...rows.map(row => row.capacityMm));
  const x = i => count === 1 ? 250 : 49 + (410 * i / (count - 1));
  const y = v => 145 - (120 * v / max);
  const date = options.a.daily[selected]?.date;
  return <figure className="crop-chart">
    <figcaption><Activity size={17}/> {text("Gün sonu su açığı", "End-of-day water depletion")} · mm</figcaption>
    <svg viewBox="0 0 510 192" role="img" aria-label={text("İki sulama planının günlük su açığı", "Daily depletion for the two irrigation plans")}>
      {[0, .25, .5, .75, 1].map(fraction => <g key={fraction}>
        <path d={`M49 ${y(max * fraction)}H459`} stroke="currentColor" opacity=".20"/>
        <text x="44" y={y(max * fraction) + 4} textAnchor="end">{format(max * fraction)}</text>
      </g>)}
      <path className="crop-threshold-line" d={`M49 ${y(options.a.thresholdMm)}H459`}/>
      <path className="crop-cursor-line" d={`M${x(selected)} 23V147`}/>
      {rows.map((row, series) => <g key={series} className={series === 0 ? "crop-series-a" : "crop-series-b"}>
        <polyline points={row.daily.map((item, i) => x(i) + "," + y(item.depletionMm)).join(" ")} fill="none" strokeWidth="2.6"/>
        {row.daily.map((item, i) => <circle key={item.date} cx={x(i)} cy={y(item.depletionMm)} r={selected === i ? 6 : 3.5}/>)}
      </g>)}
      {options.a.daily.map((item, i) => <text key={item.date} x={x(i)} y="174" textAnchor="middle">
        {describeDate(item.date)}
      </text>)}
    </svg>
    <label>{text("Grafikte gün seç", "Select a chart date")}<select value={selected} onChange={event => setIndex(Number(event.target.value))}>
      {options.a.daily.map((item, i) => <option key={item.date} value={i}>{describeDate(item.date, "long")}</option>)}
    </select></label>
    <p><strong>{describeDate(date)}</strong> · A {format(options.a.daily[selected]?.depletionMm)} mm · B {format(options.b.daily[selected]?.depletionMm)} mm</p>
  </figure>;
}

function ScenarioResult({ options, onUse }) {
  const stats = [
    [text("Sulama suyu", "Irrigation volume"), "grossM3", value => format(value) + " m³"],
    [text("Modelde stresli gün", "Modeled stress days"), "stressDays", value => format(value, 0)],
    [text("Girilen fiyatlarla gider", "Cost at entered rates"), "amountMinor", money],
  ];
  return <div className="crop-results">
    <TracePlot options={options}/>
    <div className="crop-columns">{stats.map(([label, key, display]) => <article className="crop-metric" key={key}>
      <h5>{label}</h5>
      <div><span className="crop-tag crop-a">A</span><b>{display(options.a[key])}</b></div>
      <div><span className="crop-tag crop-b">B</span><b>{display(options.b[key])}</b></div>
    </article>)}</div>
    <CropSearchResult search={options.search} onUse={onUse}/>
    <details><summary>{text("Girdi kaynakları, varsayımlar ve hesap dosyası", "Sources, assumptions and calculation file")}</summary>
      <p>{text("Yağış, sulama ve ET₀ değerleri günlük işlenir. ±%10 ET₀ aralığı bir duyarlılık denemesidir.",
        "Rain, irrigation and ET₀ are processed by day. The ±10% ET₀ span is a sensitivity run.")}</p>
      <p>{text("Su hesabı", "Water balance")} · <code>{options.evidence.assessment}</code></p>
      <ul>{options.evidence.weather.map(item => <li key={item.id}><code>{item.id}</code></li>)}</ul>
      <button type="button" className="crop-soft" onClick={() => saveDownload("agromax-sulama-karsilastirmasi.json", JSON.stringify(options, null, 2))}>
        <Download size={16}/> {text("Hesabı indir", "Download calculation")}
      </button>
    </details>
  </div>;
}

export default function CropScenario({ endpoint, scope, view, canWrite, onSaved }) {
  const [horizon, setHorizon] = useState(3);
  const [a, setA] = useState([]);
  const [b, setB] = useState([]);
  const [result, setResult] = useState(null);
  const [version, setVersion] = useState(0);
  const [searchEnabled, setSearchEnabled] = useState(false);
  const [formError, setFormError] = useState("");
  const [saved, setSaved] = useState(null);
  const { post, working, failure } = useCropMutation();
  const archive = <ScenarioArchive {...{endpoint, scope}} revision={saved?.id} renderResult={options => <ScenarioResult options={options}/>}/>;
  if (view.state !== "available") return archive;
  const start = view.day;
  const change = setter => values => { setVersion(value => value + 1); setter(values); };
  function setDays(value) {
    const through = moveDay(start, value - 1);
    setHorizon(value);
    setA(rows => rows.filter(row => row.date <= through));
    setB(rows => rows.filter(row => row.date <= through));
    setVersion(number => number + 1);
  }
  return <><section className="crop-task">
    <header className="crop-heading"><ArrowRightLeft size={19}/><div>
      <h4>{text("İki sulama seçeneğini dene", "Compare two irrigation options")}</h4>
      <p>{text("İki seçenek aynı kök su durumundan ve aynı hava tahmininden başlar.",
        "Both options begin from the same root-water state and the same weather forecast.")}</p>
    </div></header>
    <form onChange={() => setVersion(value => value + 1)} onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const schedule = items => items.map(item => ({ ...item, grossMm: Number(item.grossMm) }));
      const water = form.get("water"), setup = form.get("setup");
      const search = searchRequest(form);
      setFormError(search?.error ?? "");
      if (search?.error) return;
      const input = { ...scope, horizon, a: schedule(a), b: schedule(b),
        ...(water !== "" && setup !== "" && { rates: { waterMinorPerM3: Math.round(Number(water) * 100), setupMinor: Math.round(Number(setup) * 100) } }),
        ...(search?.search && { search: search.search }),
      };
      setSaved(null);
      post(endpoint + "/scenarios", input, payload => setResult({ options: payload.options, version, input }));
    }}>
      <label>{text("Karşılaştırma süresi", "Comparison horizon")}<select value={horizon} onChange={event => setDays(Number(event.target.value))}>
        {[1, 3, 7].map(value => <option key={value} value={value}>{value} {text("gün", "days")}</option>)}
      </select></label>
      <div className="crop-split">
        <PlanFieldset label={text("A · Mevcut plan", "A · Current plan")} entries={a} setEntries={change(setA)} day={start} horizon={horizon}/>
        <PlanFieldset label={text("B · Alternatif", "B · Alternative")} entries={b} setEntries={change(setB)} day={start} horizon={horizon}/>
      </div>
      <details><summary>{text("Su ve hazırlık fiyatları", "Water and setup rates")}</summary>
        <p>{text("İki fiyatı da girersen tahmini farkı gösterebiliriz. Enerji, işçilik ve geçerli tarife için kayıtlı Ekonomi ekranını kullan.",
          "Enter both rates to estimate the difference. The Economics desk holds recorded energy, labor and tariff information.")}</p>
        <div className="crop-split"><label>{text("Su (TL/m³)", "Water (TRY/m³)")}<input name="water" type="number" min="0" max="1000" step=".01"/></label>
          <label>{text("Hazırlık (TL/ziyaret)", "Setup (TRY/visit)")}<input name="setup" type="number" min="0" max="1000000" step=".01"/></label></div>
      </details>
      <CropSearchFields day={start} {...{horizon}} enabled={searchEnabled} setEnabled={setSearchEnabled}/>
      <button className="crop-primary" disabled={working}>{text("Planları karşılaştır", "Compare options")}</button>
    </form>
    {(failure||formError) && <p role="alert" className="crop-error">{failure||formError}</p>}
    {result?.options && result.version === version && <>
      <ScenarioResult options={result.options} onUse={change(setB)}/>
      {canWrite && <button className="crop-soft" type="button" disabled={working} onClick={() =>
        post(endpoint + "/save-scenario", {...result.input,expected:result.options.digest}, value=>{
          setSaved(value.saved);
          onSaved?.(value);
        })}>
        {text("Karşılaştırmayı ve girdileri sakla", "Save comparison and inputs")}
      </button>}
      {saved && <p role="status">{text("Karşılaştırma arşive alındı.", "Comparison saved to the archive.")}</p>}
    </>}
    {result?.options && result.version !== version && <p role="status">{text("Plan değişti. Yeni farkı görmek için karşılaştırmayı çalıştır.", "Inputs changed. Run the comparison again.")}</p>}
  </section>{archive}</>;
}
