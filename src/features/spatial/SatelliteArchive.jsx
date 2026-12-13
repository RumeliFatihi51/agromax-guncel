import { useId, useMemo } from "react";
import { translate } from "../../i18n/locale.js";
import { measuredCells, summarizeFootprints } from "../../../shared/raster-footprints";

const number = (value, digits = 3) => Number.isFinite(value)
  ? value.toLocaleString("tr-TR", { maximumFractionDigits: digits }) : "—";
const date = value => new Date(value).toLocaleDateString("tr-TR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const colors = ["#8d4ac7", "#c8a9e0", "#d99d85"];

export default function SatelliteArchive({ observations, observation, layer, raster, geometry, scale, onSelect, onField }) {
  const gradient = useId().replaceAll(":", "");
  const rows = useMemo(() => observations.filter(item => item.provider === observation?.provider &&
    item.method === observation?.method).toSorted((a, b) => a.date.localeCompare(b.date)), [observations, observation]);
  const series = rows.filter(item => Number.isFinite(item.metrics?.[layer]));
  const values = series.map(item => item.metrics[layer]);
  const low = Math.min(...values), high = Math.max(...values);
  const pad = Math.max((high - low) * .22, Math.abs(high) * .02, .001);
  const min = low - pad, max = high + pad;
  const first = Date.parse(series[0]?.date), last = Date.parse(series.at(-1)?.date);
  const points = series.map(item => ({
    item,
    x: 62 + (last > first ? (Date.parse(item.date) - first) / (last - first) : .5) * 530,
    y: 215 - (item.metrics[layer] - min) / (max - min) * 180,
  }));
  const line = points.map(({ x, y }) => x + "," + y).join(" ");
  const selected = points.find(point => point.item.date === observation?.date);
  const area = points.length ? "M" + points[0].x + ",215 L" + line.replaceAll(" ", " L") + " L" + points.at(-1).x + ",215 Z" : "";
  const distribution = useMemo(() => {
    if (!raster || !scale) return null;
    return summarizeFootprints(raster, measuredCells(raster, geometry), scale.min, scale.max, 3);
  }, [raster, geometry, scale]);
  return <section className="satellite-archive" aria-labelledby="satellite-archive-title">
    <header className="satellite-section-heading">
      <h2 id="satellite-archive-title">{translate("Gözlem arşivi")}</h2>
      <button className="text-button" onClick={onField}>{translate("Parsel analizini aç")} ↗</button>
    </header>
    <div className="satellite-chart-spread">
      <div className="satellite-series">
        <p>{layer || translate("Analiz katmanı")} <small>· {translate("Parsel ortalaması")}</small></p>
        {points.length ? <svg viewBox="0 0 620 270" role="group" aria-label={(layer || "") + " gözlem tarihleri"}>
          <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#9b68c5" stopOpacity=".25" /><stop offset="1" stopColor="#9b68c5" stopOpacity="0" />
          </linearGradient></defs>
          {[0, 1, 2, 3, 4].map(i => <g key={i}>
            <line x1="62" x2="592" y1={35 + i * 45} y2={35 + i * 45} className="satellite-grid-line" />
            <text x="51" y={40 + i * 45} textAnchor="end">{number(max - i / 4 * (max - min))}</text>
          </g>)}
          <path d={area} fill={"url(#" + gradient + ")"} />
          <polyline points={line} fill="none" stroke="#8848ba" strokeWidth="2.5" />
          {points.map(({ item, x, y }, index) => <g key={item.id + item.date}>
            {item.date === observation?.date && <line x1={x} x2={x} y1={y} y2="215" className="satellite-chart-cursor" />}
            <g role="button" tabIndex="0" aria-pressed={item.date === observation?.date}
              aria-label={date(item.date) + " · " + layer + " " + number(item.metrics[layer])}
              onClick={() => onSelect(item.date)} onKeyDown={event => {
                if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(item.date); }
              }}>
              <title>{date(item.date)} · {number(item.metrics[layer])}</title>
              <circle cx={x} cy={y} r="13" fill="transparent" />
              <circle cx={x} cy={y} r={item.date === observation?.date ? 6 : 4} fill="#8848ba" stroke="#f0eaf6" strokeWidth="2" />
            </g>
            {(index === 0 || index === points.length - 1 || index === Math.floor(points.length / 2)) &&
              <text x={x} y="244" textAnchor="middle">{date(item.date)}</text>}
          </g>)}
          {selected && <g aria-hidden="true">
            <rect x={Math.min(525, Math.max(62, selected.x - 35))} y={Math.max(1, selected.y - 35)} width="70" height="24" rx="5" fill="#30223a" />
            <text x={Math.min(525, Math.max(62, selected.x - 35)) + 35} y={Math.max(1, selected.y - 35) + 17}
              textAnchor="middle" className="satellite-value-label">{number(selected.item.metrics[layer])}</text>
          </g>}
        </svg> : <p className="satellite-empty">{translate("Bu katman için kayıtlı parsel ortalaması yok.")}</p>}
        <p className="satellite-caption">{observation?.provider === "agromax-demo" ? translate("Sentetik gözlem") : observation?.provider} · {observation?.method}</p>
      </div>
      <aside className="satellite-area-widget" aria-label={translate("Değer aralıklarına göre alan")}>
        <h3>{translate("Değer aralıklarına göre alan")}</h3>
        {distribution?.covered > 0 ? <>
          <div className="satellite-arcs">
            <svg viewBox="0 0 200 200" role="img" aria-label={translate("Parsel sınırına kırpılmış geçerli alan dağılımı")}>
              {distribution.buckets.map((bucket, i) => <g key={i} transform="rotate(135 100 100)">
                <circle cx="100" cy="100" r={78 - i * 21} fill="none" stroke="#ffffff16" strokeWidth="14" pathLength="100" strokeDasharray="75 25" />
                <circle cx="100" cy="100" r={78 - i * 21} fill="none" stroke={colors[i]} strokeWidth="14" pathLength="100"
                  strokeDasharray={bucket / distribution.covered * 75 + " 100"} strokeLinecap={bucket > 0 ? "round" : "butt"} />
              </g>)}
            </svg>
            <ul>{distribution.buckets.map((bucket, i) => <li key={i}>
              <i style={{ background: colors[i] }} /><span>{number(scale.min + (scale.max - scale.min) * i / 3)} – {number(scale.min + (scale.max - scale.min) * (i + 1) / 3)}
                <strong>%{number(bucket / distribution.covered * 100, 1)}</strong></span>
            </li>)}</ul>
          </div>
          <p>{number(distribution.covered / 10000, 2)} ha · {translate("Geçerli alan")}</p>
          <small>{translate("Aralıklar gösterim ölçeğine göredir. Tarımsal risk sınıfı değildir.")}</small>
        </> : <p>{translate("Alan dağılımı için geçerli sayısal katman gerekli.")}</p>}
      </aside>
    </div>
    <section className="satellite-observation-register">
      <h3>{translate("Kayıtlı gözlemler")}</h3>
      <div className="satellite-table-scroll"><table>
        <thead><tr><th>{translate("Çekim tarihi")}</th><th>{translate("İndeks")}</th><th>{translate("Parsel ortalaması")}</th><th>{translate("Veri kaynağı")}</th></tr></thead>
        <tbody>{rows.toReversed().map(item => <tr key={item.id + item.date} data-selected={item.date === observation?.date}>
          <td><button aria-pressed={item.date === observation?.date} onClick={() => onSelect(item.date)}>{date(item.date)}</button></td>
          <td>{layer || "—"}</td><td>{number(item.metrics?.[layer])}</td>
          <td>{item.provider === "agromax-demo" ? translate("Sentetik gözlem") : item.provider}</td>
        </tr>)}</tbody>
      </table></div>
      {!rows.length && <p>{translate("Kayıtlı gözlem yok.")}</p>}
    </section>
  </section>;
}
