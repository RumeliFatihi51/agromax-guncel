import { useId } from "react";
import { CalendarDays, CloudRain, Wind } from "lucide-react";
import { translate as t } from "../../i18n/locale.js";
import { number, time, condition } from "./weather-format";
import { forecastSegments, turkeyDay } from "./forecast-data";

export function ForecastRhythm({ points, selected, onTime, metric, onMetric }) {
  const gradient = useId().replaceAll(":", "");
  const key = metric === "wind" ? "wind_speed" : "air_temperature";
  const values = points.map(point => point.values[key]).filter(Number.isFinite);
  const low = values.length ? Math.min(...values) : 0, high = values.length ? Math.max(...values) : 0;
  const min = Math.floor(low - 1), max = Math.max(min + 2, Math.ceil(high + 1));
  const start = Date.parse(points[0]?.time), span = Math.max(3600000, Date.parse(points.at(-1)?.time) - start);
  const x = value => 44 + (Date.parse(value) - start) / span * 580;
  const y = value => 160 - (value - min) / (max - min) * 112;
  const rain = points.flatMap(point => {
    const period = point.periods.find(period => period.hours === 1);
    return period && Number.isFinite(period.values.precipitation_amount) ? [period] : [];
  });
  const rainMax = Math.max(1, ...rain.map(period => period.values.precipitation_amount));
  const selectedVisible = points.some(point => point.time === selected?.time);
  const symbols = points.filter((_, index) => index % Math.max(1, Math.floor(points.length / 4)) === 0).slice(0, 5);
  if (!points.length) return <section className="forecast-rhythm"><h2>{t("Günün ritmi")}</h2><p>{t("Önümüzdeki 24 saatte kayıtlı tahmin noktası yok.")}</p></section>;
  return <section className="forecast-rhythm">
    <header><h2>{t("Günün ritmi")}</h2><div role="group" aria-label="Hava grafiği">
      {[["temperature","Sıcaklık"],["rain","Yağış"],["wind","Rüzgâr"]].map(([id,label]) =>
        <button key={id} aria-pressed={metric === id} onClick={() => onMetric(id)}>{t(label)}</button>)}
    </div></header>
    <div className="forecast-rhythm-scroll" tabIndex="0" role="region" aria-label="24 saatlik grafik alanı">
    <svg viewBox="0 0 650 310" role="group" aria-label="24 saatlik sıcaklık ve yağış grafiği" data-metric={metric}>
      <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#77abc2" stopOpacity=".5"/><stop offset="1" stopColor="#77abc2" stopOpacity=".05"/></linearGradient></defs>
      {symbols.map(point => { const Icon = condition(point.periods[0]?.symbol).Icon; return <Icon key={point.time} x={x(point.time) - 11} y="6" width="23" height="23" color="#637e8b" strokeWidth="1.3"/>; })}
      {[0,1,2,3].map(index => <g key={index}><line className="forecast-grid" x1="44" x2="624" y1={48 + index * 112 / 3} y2={48 + index * 112 / 3}/>
        <text x="36" y={52 + index * 112 / 3} textAnchor="end">{number(max - (max - min) * index / 3)}</text></g>)}
      <text x="7" y="39">{metric === "wind" ? "m/sn" : "°C"}</text>
      {!values.length && <text x="330" y="105" textAnchor="middle">{t("Bu değişken için geçerli tahmin yok.")}</text>}
      {forecastSegments(points, key).map((segment,index) => {
        const line = segment.map(point => x(point.time) + "," + y(point.values[key])).join(" ");
        return <g key={index}><path d={"M" + x(segment[0].time) + ",160 L" + line.replaceAll(" "," L") + " L" + x(segment.at(-1).time) + ",160 Z"} fill={"url(#" + gradient + ")"}/>
          <polyline points={line} fill="none" stroke="#215b6b" strokeWidth="2.5"/></g>;
      })}
      {points.filter(point => Number.isFinite(point.values[key])).map(point => <g key={point.time} role="button" tabIndex="0"
        aria-label={time(point.time) + " · " + number(point.values[key])} onClick={() => onTime(point.time)}
        onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onTime(point.time); } }}>
        <title>{time(point.time)} · {number(point.values[key])}</title><circle cx={x(point.time)} cy={y(point.values[key])} r="11" fill="transparent"/>
        <circle cx={x(point.time)} cy={y(point.values[key])} r={selected?.time === point.time ? 5 : 3} stroke="#f7f7f0" strokeWidth="1.5" fill={selected?.time === point.time ? "#bd906e" : "#215b6b"}/>
      </g>)}
      {[points[0],points[Math.floor(points.length / 2)],points.at(-1)].filter(Boolean).map((point,index) =>
        <text key={index} x={x(point.time)} y="182" textAnchor={index === 0 ? "start" : index === 2 ? "end" : "middle"}>{new Date(point.time).toLocaleTimeString("tr-TR",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/Istanbul"})}</text>)}
      {[0,1,2].map(index => <g key={index}><line className="forecast-grid" x1="44" x2="624" y1={205 + index * 36} y2={205 + index * 36}/>
        <text x="36" y={209 + index * 36} textAnchor="end">{number(rainMax * (1 - index / 2))}</text></g>)}
      <text x="5" y="198">mm/1sa</text>
      {rain.map(period => <rect key={period.from} x={x(period.from) - 3} y={277 - period.values.precipitation_amount / rainMax * 72}
        width="6" height={Math.max(1,period.values.precipitation_amount / rainMax * 72)} fill="#83b5cf"><title>{time(period.from)} · {number(period.values.precipitation_amount)} mm / 1 sa</title></rect>)}
      {!rain.length && <text x="330" y="247" textAnchor="middle">{t("Saatlik yağış verisi yok")}</text>}
      {selectedVisible && <line x1={x(selected.time)} x2={x(selected.time)} y1="35" y2="278" stroke="#c58f66" strokeWidth="1.3"/>}
      {selectedVisible && Number.isFinite(selected.values[key]) && <g><rect x={Math.min(504,Math.max(44,x(selected.time)-55))} y="30" width="120" height="22" rx="5" fill="#b98259"/>
        <text className="forecast-tooltip" x={Math.min(504,Math.max(44,x(selected.time)-55))+60} y="45" textAnchor="middle">{new Date(selected.time).toLocaleTimeString("tr-TR",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/Istanbul"})} · {number(selected.values[key])} {metric === "wind" ? "m/sn" : "°C"}</text></g>}
    </svg></div>
    <p>{t("Çizgi tahmin noktalarını birleştirir. Sütunlar yalnızca 1 saatlik yağış dönemlerini gösterir.")}</p>
    {metric === "rain" && <small>{t("Yağış alt grafikte, sıcaklık üst grafikte aynı saat eksenindedir.")}</small>}
  </section>;
}

export function DailyOutlook({ days, selected, onTime }) {
  const values = days.flatMap(day => [day.low,day.high]).filter(Number.isFinite);
  const min = values.length ? Math.min(...values) : 0, max = Math.max(min + 2, ...values);
  const y = value => 120 - (value - min) / (max - min) * 72;
  return <section className="forecast-days"><h2>{t("Önümüzdeki günler")}</h2><div className="forecast-day-strip" style={{"--forecast-days":Math.max(1,days.length)}}>
    {days.map(day => { const Icon = condition(day.representative.periods[0]?.symbol).Icon; return <button key={day.day}
      aria-pressed={turkeyDay(selected.time) === day.day} onClick={() => onTime(day.representative.time)} aria-label={day.day + " · " + t("Günlük tahmin")}>
      <strong>{new Date(day.day + "T12:00:00Z").toLocaleDateString("tr-TR",{weekday:"short",timeZone:"Europe/Istanbul"})}</strong>
      <time>{new Date(day.day + "T12:00:00Z").toLocaleDateString("tr-TR",{day:"numeric",month:"short",timeZone:"Europe/Istanbul"})}</time>
      <Icon size={31} strokeWidth={1.4}/>
      <svg viewBox="0 0 100 156" aria-label={t("Mevcut tahmin noktalarındaki sıcaklık aralığı")}>
        {Number.isFinite(day.low) && Number.isFinite(day.high) ? <><line x1="32" x2="32" y1={y(day.high)} y2={y(day.low)} stroke="#bf9676" strokeWidth="1.5"/>
          <circle cx="32" cy={y(day.high)} r="4" fill="#c99a6f"/><text x="44" y={y(day.high)-5} fill="#9e633b">{number(day.high)}°</text>
          <circle cx="32" cy={y(day.low)} r="4" fill="#7cacc7"/><text x="44" y={y(day.low)+14} fill="#38627b">{number(day.low)}°</text></> : <text x="50" y="85" textAnchor="middle">—</text>}
      </svg>
      <span><CloudRain size={14}/>{Number.isFinite(day.rain) ? number(day.rain) + " mm" : t("Veri eksik")}</span>
    </button>; })}
  </div><p>{t("Sıcaklık aralıkları mevcut tahmin noktalarından hesaplanır. Günlük yağış, yalnızca 24 saatin tamamı kesintisiz kapsanıyorsa toplanır.")}</p></section>;
}

export function WindCompass({ selected }) {
  const direction = selected.values.wind_from_direction;
  const valid = Number.isFinite(direction);
  return <section className="forecast-compass"><h2>{t("Rüzgârın yönü")}</h2><div>
    <svg viewBox="0 0 260 260" role="img" aria-label={valid ? t("Rüzgârın geldiği yön") + " " + number(direction) + "°" : t("Rüzgâr yönü verisi yok")}>
      <circle cx="130" cy="130" r="91" fill="none" stroke="#b6d0d070"/><circle cx="130" cy="130" r="42" fill="none" stroke="#b6d0d070"/>
      {Array.from({length:32},(_,index) => <line key={index} x1="130" y1={index%4===0 ? 33 : 39} x2="130" y2="48"
        stroke="#d5e2db" strokeWidth={index%4===0 ? 1.3 : .6} transform={"rotate(" + index*11.25 + " 130 130)"}/>)}
      {[["K",130,22],["D",240,137],["G",130,251],["B",20,137]].map(([label,x,y]) => <text key={label} x={x} y={y} textAnchor="middle" className="forecast-compass-cardinal">{label}</text>)}
      {valid && <g transform={"rotate(" + direction + " 130 130)"}><line x1="130" x2="130" y1="51" y2="85" stroke="#85c9ed" strokeWidth="3"/><path d="M130 45L122 62L130 58L138 62Z" fill="#85c9ed"/></g>}
      <text x="130" y="130" textAnchor="middle" className="forecast-compass-speed">{number(selected.values.wind_speed)}</text><text x="130" y="148" textAnchor="middle">m/sn</text>
    </svg>
    <dl><div><dt><CalendarDays size={16}/>{t("Seçili saat")}</dt><dd>{time(selected.time)}</dd></div>
      <div><dt><Wind size={16}/>{t("Geldiği yön")}</dt><dd>{valid ? number(direction) + "°" : t("Veri yok")}</dd></div>
      <div><dt>{t("Hamle")}</dt><dd>{Number.isFinite(selected.values.wind_speed_of_gust) ? number(selected.values.wind_speed_of_gust) + " m/sn" : t("Veri yok")}</dd></div>
    </dl></div><small>{t("Model tahmini · Seçili zamandaki rüzgâr")}</small></section>;
}
