import { useState } from "react";
import { Activity, Circle } from "lucide-react";
import { describeDate, format, text } from "./presentation";

const modelTraces = [
  { key: "candidateMm", tr: "Öğrenen aday", en: "Learned candidate", color: "candidate" },
  { key: "physicalMm", tr: "Fiziksel yöntem", en: "Physical baseline", color: "physical" },
  { key: "persistenceMm", tr: "Son ölçüm sabit", en: "Persistence baseline", color: "persistence" },
  { key: "observedMm", tr: "Saha ölçümü", en: "Field observation", color: "observed" },
];

function reliableMeasurements(rows, pending) {
  return rows.map(row => ({
    ...row,
    observedMm: !pending && row.status === "matched" && Number.isFinite(row.observedMm) ? row.observedMm : null,
  }));
}

export default function ForecastQualityPlot({ forecasts, pending }) {
  const [horizon, setHorizon] = useState(1);
  const [selected, setSelected] = useState("");
  const dates = reliableMeasurements(forecasts.filter(row => row.horizon === horizon), pending)
    .sort((a, b) => a.targetDay.localeCompare(b.targetDay));
  if (!forecasts.length) return null;
  const values = dates.flatMap(row => modelTraces.map(trace => row[trace.key]).filter(Number.isFinite));
  const maximum = Math.max(1, Math.ceil(Math.max(...values, 0) / 10) * 10);
  const extent = [...dates].sort((a, b) => a.targetDay.localeCompare(b.targetDay));
  const first = Date.parse(extent[0]?.targetDay);
  const span = Date.parse(extent.at(-1)?.targetDay) - first;
  const x = day => span > 0 ? 51 + ((Date.parse(day) - first) / span) * 460 : 284;
  const y = mm => 144 - (mm / maximum) * 112;
  const point = dates.find(row => row.id === selected) ?? dates.at(-1);
  return <details>
    <summary><Activity size={16}/> {text("Tahminleri ve ölçümleri grafikte izle", "Plot forecasts and observations")}</summary>
    <div className="crop-actions" role="group" aria-label={text("Grafik tahmin ufku", "Chart horizon")}>
      {[1, 3, 7].map(value => <button className="crop-soft" type="button" key={value} aria-pressed={horizon === value}
        onClick={() => { setHorizon(value); setSelected(""); }}>
        {value} {text("gün", "days")}
      </button>)}
    </div>
    {!dates.length ? <p>{text("Bu ufuk için saklanan tahmin yok.", "No archived forecast for this horizon.")}</p> : <figure className="crop-chart crop-forecast-chart">
      <figcaption>{text("Hedef günün kök su açığı", "Target day's root-zone depletion")} · mm</figcaption>
      <svg viewBox="0 0 560 180" aria-label={text("Öğrenen aday, iki referans ve ölçülen kök açığı", "Learned candidate, two baselines and observed depletion")} role="img">
        {[0, .25, .50, .75, 1].map(fraction => <g key={fraction}>
          <path d={`M51 ${y(fraction * maximum)}H511`} stroke="currentColor" opacity=".2"/>
          <text x="45" y={y(fraction * maximum) + 4} textAnchor="end">{format(fraction * maximum)}</text>
        </g>)}
        <path d={`M${x(point.targetDay)} 29V147`} className="crop-cursor-line"/>
        {modelTraces.map(trace => {
          const readings = dates.filter(row => Number.isFinite(row[trace.key]));
          return <g key={trace.key} data-series={trace.color}>
            {trace.key !== "observedMm" && readings.length > 1 &&
              <polyline points={readings.map(row => x(row.targetDay) + "," + y(row[trace.key])).join(" ")} />}
            {readings.map(row => <circle key={row.id} cx={x(row.targetDay)} cy={y(row[trace.key])} r={point.id === row.id ? 5 : 3}>
              <title>{text(trace.tr, trace.en)} · {describeDate(row.targetDay)} · {format(row[trace.key])} mm</title>
            </circle>)}
          </g>;
        })}
        {(dates.length === 1 ? dates : [dates[0], dates.at(-1)]).map(row => <text key={row.id} x={x(row.targetDay)} y="169" textAnchor="middle">
          {describeDate(row.targetDay)}
        </text>)}
      </svg>
      <div className="crop-actions">
        {modelTraces.map(trace => <span className="crop-series-note" data-series={trace.color} key={trace.key}>
          <Circle size={10} aria-hidden="true"/>{text(trace.tr, trace.en)}
        </span>)}
      </div>
      <label>{text("Hedef günü seç", "Select target day")}<select value={point.id} onChange={event => setSelected(event.target.value)}>
        {dates.map(row => <option key={row.id} value={row.id}>{describeDate(row.targetDay, "long")}</option>)}
      </select></label>
      <dl className="crop-definition">
        {modelTraces.map(trace => <div key={trace.key}><dt>{text(trace.tr, trace.en)}</dt>
          <dd>{Number.isFinite(point[trace.key]) ? format(point[trace.key]) + " mm" :
            text("Güncel eşleşme bekleniyor", "Waiting for a current match")}</dd></div>)}
      </dl>
      <p>{text("Noktalar farklı hedef günlerin kayıtlı tahminlerini gösterir. Gölge aday her ölçüm geldiğinde yeniden değerlendirilir.",
        "Points represent frozen forecasts for separate target dates. The shadow candidate is reassessed as observations arrive.")}</p>
    </figure>}
  </details>;
}
