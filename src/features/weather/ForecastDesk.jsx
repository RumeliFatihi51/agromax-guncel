import Panorama from "../cinema/Panorama";
import { useEffect, useState } from "react";
import { CalendarDays, Cloud, CloudRain, Droplets, LoaderCircle, RefreshCw, Snowflake, Wind, Download } from "lucide-react";
import { translate as t } from "../../i18n/locale.js";
import { api } from "../../api";
import { labels, units, number, time, condition } from "./weather-format";
import { dailyForecast } from "./forecast-data";
import { DailyOutlook, ForecastRhythm, WindCompass } from "./ForecastVisuals";
import "./forecast-desk.css";

function CombinedForecast({points,selected,onTime}){
 const series=[["Sıcaklık","°C","#d97706",p=>p.values.air_temperature],["Rüzgâr","m/sn","#326e82",p=>p.values.wind_speed],["Yağış","mm","#16816d",p=>p.periods.find(row=>row.hours===1)?.values.precipitation_amount]];
 const width=760,x=i=>20+720*i/Math.max(1,points.length-1),current=Math.max(0,points.findIndex(p=>p.time===selected.time));
 if(!points.length)return null;
 return <figure className="la-weather-combined"><figcaption>24 saat · sıcaklık, rüzgâr ve yağış</figcaption><svg viewBox="0 0 760 210" role="img" aria-label="Birleşik hava tahmin grafiği" onPointerMove={e=>{if(e.pointerType==="mouse"){const rect=e.currentTarget.getBoundingClientRect();const i=Math.max(0,Math.min(points.length-1,Math.round(((e.clientX-rect.left)/rect.width*width-20)/720*(points.length-1))));onTime(points[i].time)}}}>
 {series.map(([label,unit,color,read],j)=>{const vals=points.map(read),usable=vals.filter(Number.isFinite);if(!usable.length)return null;const lo=Math.min(...usable),hi=Math.max(...usable),y=v=>j*64+45-(v-lo)/Math.max(.001,hi-lo)*27;
 return <g key={label}><text x="20" y={j*64+12} fill={color} fontSize="11">{label} · {number(read(points[current]))} {unit}</text><path d={"M20 "+(j*64+50)+"H740"} stroke="#dce8e3"/><path d={vals.reduce((d,v,i)=>Number.isFinite(v)?d+(Number.isFinite(vals[i-1])?" L":" M")+x(i)+" "+y(v):d,"")} stroke={color} fill="none" strokeWidth="2.5"/>{Number.isFinite(vals[current])&&<circle cx={x(current)} cy={y(vals[current])} r="4" fill={color}/>}</g>})}
 <path d={"M"+x(current)+" 14V182"} stroke="#12464b" strokeDasharray="4 4"/><text x="20" y="207" fontSize="11">{time(points[0].time)}</text><text x="740" y="207" textAnchor="end" fontSize="11">{time(points.at(-1).time)}</text></svg><label>Seçili saat · {time(points[current].time)}<input aria-label="Birleşik hava grafiği saati" type="range" min="0" max={points.length-1} value={current} onChange={e=>onTime(points[+e.target.value].time)}/></label></figure>;
}
export default function ForecastDesk({ fields, onNavigate, initialFieldId = "", onCropField }) {
  const drawn = fields.filter(field => field.geometry);
  const [fieldId,setFieldId]=useState(initialFieldId), [forecast,setForecast]=useState(null), [error,setError]=useState("");
  const [loading,setLoading]=useState(false), [reload,setReload]=useState(0), [selectedTime,setSelectedTime]=useState("");
  const [hours,setHours]=useState(1), [metric,setMetric]=useState("temperature"), [clock,setClock]=useState(Date.now());
  const activeId = drawn.some(field => field.id===fieldId) ? fieldId : drawn[0]?.id || "";
  useEffect(()=>onCropField?.(activeId),[activeId,onCropField]);
  useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),60000);return()=>clearInterval(timer);},[]);
  useEffect(()=>{
    setForecast(null);setError("");setSelectedTime("");
    if(!activeId){setLoading(false);return;}
    const controller=new AbortController();
    setLoading(true);
    api("weather?fieldId="+encodeURIComponent(activeId),undefined,"GET",{signal:controller.signal})
      .then(result=>{
        if(controller.signal.aborted)return;
        if(result.fieldId!==activeId)throw new Error(t("Tahminin parsel bilgisi eşleşmiyor."));
        setForecast(result);setClock(Date.now());
      })
      .catch(error=>{if(!controller.signal.aborted)setError(error.message);})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[activeId,reload]);
  const data=forecast?.fieldId===activeId?forecast:null;
  const points=data?.points.filter(point=>Date.parse(point.time)>=clock)||[];
  const selected=points.find(point=>point.time===selectedTime)||points[0];
  const period=selected?.periods.find(period=>period.hours===hours)||selected?.periods[0];
  const nextDay=points.filter(point=>Date.parse(point.time)<=clock+24*3600000);
  const days=dailyForecast(points);
  const weather=condition(period?.symbol), Icon=weather.Icon;
  const allKeys=[...new Set(points.flatMap(point=>Object.keys(point.values)))];
  const selectedRain=period?.values.precipitation_amount;
  const hourlyRain=nextDay.flatMap(point=>point.periods.filter(period=>period.hours===1&&Number.isFinite(period.values.precipitation_amount)));
  const wet=hourlyRain.find(period=>period.values.precipitation_amount>0);
  const winds=nextDay.map(point=>point.values.wind_speed).filter(Number.isFinite);
  const temperatures=nextDay.map(point=>point.values.air_temperature).filter(Number.isFinite);
  const minimum=temperatures.length?Math.min(...temperatures):null;
  function exportForecast(){
    if(!data)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
    const link=document.createElement("a");link.href=url;link.download="agromax-hava-"+activeId+".json";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const status=!activeId?"empty":loading?"loading":error?"error":data&&!selected?"expired":null;
  return <div className="forecast-desk">
    <header className="forecast-heading ag-frame">
      <Panorama scene="weather" /><div><h1>{t("Hava durumu")}</h1><p>{t("Gökyüzünü oku, gününü planla.")}</p></div>
      <div className="forecast-heading-controls">
        <label><span className="sr-only">{t("Meteoroloji için parsel seç")}</span><select aria-label="Meteoroloji için parsel seç" value={activeId} disabled={!drawn.length} onChange={e=>setFieldId(e.target.value)}>
          {!drawn.length&&<option value="">{t("Önce parsel sınırı ekle")}</option>}{drawn.map(field=><option key={field.id} value={field.id}>{field.name}</option>)}
        </select></label>
        <span className="forecast-date"><CalendarDays size={16}/>{new Date(selected?.time||clock).toLocaleDateString("tr-TR",{day:"numeric",month:"long",year:"numeric",timeZone:"Europe/Istanbul"})}</span>
        <button aria-label="Hava tahminini güncelle" disabled={loading||!activeId} onClick={()=>setReload(n=>n+1)}><RefreshCw size={18} className={loading?"spin":""}/></button>
      </div>
    </header>
    {status&&<section className="forecast-status" role={status==="error"?"alert":"status"}>
      {status==="loading"?<LoaderCircle size={32} className="spin"/>:<Cloud size={34}/>}
      <h2>{t({empty:"Tahmini, kendi tarlan için aç.",loading:"Gökyüzünün bilgisi geliyor.",error:"Tahmin şu an alınamadı.",expired:"Bu tahminin geçerli saatleri sona erdi."}[status])}</h2>
      <p>{status==="error"?error:t(status==="empty"?"Konumu belli bir tahmin için haritada parsel sınırını çiz.":"Parseline ait güncel tahmini burada inceleyebilirsin.")}</p>
      {status!=="loading"&&<button onClick={()=>status==="empty"?onNavigate("fields"):setReload(n=>n+1)}>{t(status==="empty"?"Tarlalarıma git":"Yeniden dene")} ↗</button>}
    </section>}
    {data&&selected&&!loading&&!error&&<>
      <div className="forecast-opening">
        <section className="forecast-hero"><Icon size={55} strokeWidth={1.2}/><strong>{number(selected.values.air_temperature)}<span>°C</span></strong>
          <h2>{weather.label}</h2><time>{time(selected.time)}</time>
          <label><span className="sr-only">{t("Tahmin zamanını seç")}</span><select aria-label="Tahmin zamanını seç" value={selected.time} onChange={e=>setSelectedTime(e.target.value)}>
            {points.map(point=><option key={point.time} value={point.time}>{time(point.time)}</option>)}</select></label>
          <small>{data.demo?t("Sentetik hava senaryosu"):t("Model tahmini")}</small>
        </section>
        <ForecastRhythm {...{selected,metric,onMetric:setMetric}} points={nextDay} onTime={setSelectedTime}/>
      </div>
      <section className="forecast-ribbon" aria-label="Seçili saatin hava özeti">
        {[[Droplets,"Bağıl nem",selected.values.relative_humidity,"%"],[Wind,"Rüzgâr",selected.values.wind_speed,"m/sn"],
          [CloudRain,"Yağış",selectedRain,period?"mm / "+period.hours+" sa":""],[Cloud,"Bulutluluk",selected.values.cloud_area_fraction,"%"]].map(([Symbol,label,value,unit])=>
          <div key={label}><Symbol size={28} strokeWidth={1.3}/><span><small>{t(label)}</small><strong>{Number.isFinite(value)?number(value):t("Veri yok")}<em>{Number.isFinite(value)?unit:""}</em></strong></span></div>)}
        <small className="forecast-ribbon-source">{data.demo?t("Sentetik senaryo"):"MET Norway · "+t("Tahmin")}</small>
      </section>
      <CombinedForecast points={nextDay} selected={selected} onTime={setSelectedTime}/>
      <DailyOutlook days={days} selected={selected} onTime={setSelectedTime}/>
      <div className="forecast-field-planning">
        <WindCompass selected={selected}/>
        <section className="forecast-field-notes"><h2>{t("Sahaya çıkmadan önce")}</h2><p><CalendarDays size={16}/>{time(selected.time,{year:"numeric"})}</p>
          <ul>
            <li><CloudRain size={26}/><div><strong>{t("Yağış saatlerini incele")}</strong><p>{wet?
              time(wet.from)+" · "+number(wet.values.precipitation_amount)+" mm / 1 sa":
              t(hourlyRain.length?"Mevcut 1 saatlik dönemlerde yağış öngörülmüyor. Eksik saatleri tabloda kontrol et.":"Bu aralıkta 1 saatlik yağış tahmini bulunmuyor.")}</p></div></li>
            <li><Wind size={26}/><div><strong>{t("Rüzgârı görev öncesi kontrol et")}</strong><p>{winds.length?
              t("Mevcut tahmin noktalarında")+" "+number(Math.min(...winds))+" – "+number(Math.max(...winds))+" m/sn.":
              t("Rüzgâr tahmini bulunmuyor.")}</p></div></li>
            <li><Snowflake size={26}/><div><strong>{t("Don göstergelerini takip et")}</strong><p>{minimum!==null?
              t("Önümüzdeki 24 saatte hava sıcaklığı tahmini en az")+" "+number(minimum)+" °C. "+t("Toprak ve bitki yüzeyi koşullarını sahada kontrol et."):
              t("Bu aralık için sıcaklık tahmini eksik.")}</p></div></li>
          </ul>
          <footer><button onClick={()=>document.getElementById("forecast-hourly")?.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"})}>{t("Saatlik ayrıntılar")} ↗</button>
            <button onClick={()=>onNavigate("tasks",activeId)}>{t("Saha görevlerine git")} ↗</button></footer>
        </section>
      </div>
      <section className="forecast-hourly" id="forecast-hourly"><header><h2>{t("Saatlik tahmin defteri")}</h2><button onClick={exportForecast}><Download size={16}/>{t("Tahmini indir")}</button></header>
        <div className="forecast-table-scroll" tabIndex="0" role="region" aria-label="Meteoroloji tahmin tablosu"><table><thead><tr>
          <th>{t("Saat")}</th><th>{t("Sıcaklık")}</th><th>{t("Yağış")}</th><th>{t("Rüzgâr")}</th><th>{t("Nem")}</th>
        </tr></thead><tbody>{points.map(point=>{
          const rain=point.periods.find(period=>period.hours===1);
          return <tr key={point.time} data-selected={point.time===selected.time}>
            <th><button aria-pressed={point.time===selected.time} onClick={()=>setSelectedTime(point.time)}>{time(point.time)}</button></th>
            <td>{number(point.values.air_temperature)} {Number.isFinite(point.values.air_temperature)&&"°C"}</td>
            <td>{Number.isFinite(rain?.values.precipitation_amount)?number(rain.values.precipitation_amount)+" mm / 1 sa":t("Veri yok")}</td>
            <td>{number(point.values.wind_speed)} {Number.isFinite(point.values.wind_speed)&&"m/sn"}</td>
            <td>{number(point.values.relative_humidity)} {Number.isFinite(point.values.relative_humidity)&&"%"}</td>
          </tr>;
        })}</tbody></table></div>
      </section>
      <details className="forecast-full-data"><summary>{t("Tüm değişkenler, dönemler ve kaynak bilgileri")}</summary>
        <div className="forecast-period-controls"><h3>{t("Seçili saatin yağış dönemi")}</h3>
          {selected.periods.map(item=><button key={item.hours} aria-pressed={item.hours===period?.hours} onClick={()=>setHours(item.hours)}>{t("Sonraki")} {item.hours} {t("saat")}</button>)}
        </div>
        {period?<><p>{time(period.from)} – {time(period.to)} · {Number.isFinite(selectedRain)?number(selectedRain)+" mm":t("Veri yok")}</p>
          <dl>{Object.entries(period.values).map(([key,value])=><div key={key}><dt>{labels[key]||key}</dt><dd>{number(value)} {Number.isFinite(value)&&(units[data.units[key]]??data.units[key])}</dd></div>)}</dl></>:<p>{t("Bu saat için dönem özeti yok.")}</p>}
        <div className="forecast-table-scroll"><table><thead><tr><th>{t("Tahmin zamanı")}</th>{allKeys.map(key=><th key={key}>{labels[key]||key}<small>{units[data.units[key]]??data.units[key]}</small></th>)}</tr></thead>
          <tbody>{points.map(point=><tr key={point.time}><th>{time(point.time)}</th>{allKeys.map(key=><td key={key}>{number(point.values[key])}</td>)}</tr>)}</tbody></table></div>
        <dl><div><dt>{t("Sağlayıcı güncellemesi")}</dt><dd>{time(data.updatedAt,{year:"numeric"})}</dd></div>
          <div><dt>{t("Son kaynak kontrolü")}</dt><dd>{time(data.checkedAt)}</dd></div>
          <div><dt>{t("Tahmin noktası")}</dt><dd>{data.point.lat.toFixed(4)}, {data.point.lon.toFixed(4)}</dd></div>
          <div><dt>{t("Model yüksekliği")}</dt><dd>{number(data.modelElevationM)} {Number.isFinite(data.modelElevationM)&&"m"}</dd></div></dl>
        <p>{data.pointMethod}</p>
      </details>
      <footer className="forecast-attribution">{data.demo?t("Sentetik tahmin verileri"):<> <a href={data.sourceUrl} target="_blank" rel="noreferrer">MET Norway</a> · <a href={data.licenseUrl} target="_blank" rel="noreferrer">CC BY 4.0</a> · {t("Model tahmini · yerinde ölçüm değildir.")}</>}
        <span>{t("Tüm saatler Türkiye saati · UTC+3")}</span></footer>
    </>}
  </div>;
}
