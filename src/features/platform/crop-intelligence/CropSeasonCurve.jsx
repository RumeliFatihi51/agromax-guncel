import { useState } from "react";
import { Sprout, TrendingUp } from "lucide-react";
import { cropChartPoints, evaluateCropStage } from "../../../../shared/crop-curve";
import { describeDate, format, moveDay, stageLabel, text } from "./presentation";

function seasonLabel(key) {
  return ({
    sowing: text("Ekim", "Sowing"),
    development: text("Gelişme", "Development"),
    mid: text("Tam örtü", "Full cover"),
    late: text("Olgunlaşma", "Maturation"),
    end: text("Sezon sonu", "Season end"),
  })[key];
}

export default function CropSeasonCurve({ view }) {
  const { profile, day } = view;
  const { calendar, kc } = profile;
  const points = cropChartPoints(calendar, kc);
  const length = points.at(-1).offset;
  const cursor = Number.isFinite(Date.parse(day)) ? Math.min(length, Math.max(0, Math.round((Date.parse(day) - Date.parse(calendar.sowing)) / 86400000))) : 0;
  const [selected, setSelected] = useState(null);
  const offset = selected === null ? cursor : Math.min(length, selected);
  const inspectDay = moveDay(calendar.sowing, offset);
  const stage = evaluateCropStage(calendar, kc, inspectDay);
  const peak = Math.max(1, kc.initial, kc.mid, kc.final) + .1;
  const x = point => 55 + (point / length) * 460;
  const y = value => 146 - value / peak * 113;
  const line = points.map(point => x(point.offset) + "," + y(point.coefficient)).join(" ");
  const ticks = [0, .3, .6, .9, 1.2].filter(value => value <= peak);
  return <details className="crop-task">
    <summary><TrendingUp size={17}/> {text("Sezon boyunca su tüketimi katsayısı", "Water-use coefficient across the season")}</summary>
    <figure className="crop-chart crop-season-chart">
      <figcaption><Sprout size={16}/> {text("FAO‑56 ürün eğrisi", "FAO‑56 crop curve")} · Kc</figcaption>
      <svg viewBox="0 0 560 170" role="img" aria-label={text("Bitki büyüme evrelerinde değişen Kc", "Kc through crop growth stages")}>
        {ticks.map(value => <g key={value}>
          <path d={`M54 ${y(value)}H516`} stroke="currentColor" opacity=".2"/>
          <text x="46" y={y(value) + 4} textAnchor="end">{format(value, 2)}</text>
        </g>)}
        <polygon points={`55,146 ${line} 515,146`} className="crop-kc-area"/>
        <polyline points={line} className="crop-kc-curve"/>
        {points.map(point => <circle key={point.key} cx={x(point.offset)} cy={y(point.coefficient)} r="4" className="crop-kc-point">
          <title>{seasonLabel(point.key)} · {describeDate(point.date)} · {format(point.coefficient, 2)}</title>
        </circle>)}
        <path className="crop-cursor-line" d={`M${x(offset)} 30V148`}/>
        <circle cx={x(offset)} cy={y(stage.coefficient)} r="5" className="crop-kc-cursor"/>
      </svg>
      <label>{text("Ekimden sonra seçilen gün", "Selected day after sowing")}
        <input type="range" min="0" max={length} value={offset} onChange={event => setSelected(Number(event.target.value))}
          aria-valuetext={describeDate(inspectDay) + " · Kc " + format(stage.coefficient, 2)}/>
      </label>
      <p><strong>{describeDate(inspectDay, "long")}</strong> · {stageLabel(stage.key)} · Kc {format(stage.coefficient, 3)}</p>
      <p>{text("Eğri, kayıtlı tarihlerdeki referans Kc değerlerini gösterir. Toprak ve hava kayıtları günün su bütçesinde ayrıca kullanılır.",
        "The curve shows reference Kc on recorded stage dates. Soil and weather also enter each day's water balance.")}</p>
    </figure>
  </details>;
}
