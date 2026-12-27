import {Sparkline} from "../../components/ui/BodyVisuals";
import { useEffect, useState } from "react";
import { api } from "../../api";
import { translate } from "../../i18n/locale";

const variables = {
  soilMoistureVwc: ["Toprak hacimsel nemi", "%", 100],
  soilEcDsM: ["Toprak iletkenliği", "dS/m", 1],
  soilPh: ["Toprak pH", "", 1],
  airTemperatureC: ["Hava sıcaklığı", "°C", 1],
  airHumidityPercent: ["Bağıl nem", "%", 1],
  rainMm: ["Yağış", "mm", 1],
};

function SensorHistory({variables,readings,devices}) {
  const [metric,setMetric]=useState("soilMoistureVwc"), [device,setDevice]=useState("");
  const filtered=readings.filter(row=>!device||row.deviceId===device);
  const [label,unit,scale]=variables[metric];
  const rows=filtered.filter(row=>Number.isFinite(row.values[metric])).map(row=>({
    time:Date.parse(row.measuredAt),value:row.values[metric]*scale,device:row.deviceId,
  })).filter(row=>Number.isFinite(row.time)).sort((a,b)=>a.time-b.time);
  const start=rows[0]?.time,end=rows.at(-1)?.time,min=Math.min(...rows.map(row=>row.value)),max=Math.max(...rows.map(row=>row.value));
  const point=row=>[12+(row.time-start)/Math.max(1,end-start)*476,96-(row.value-min)/Math.max(max-min,0.000001)*78];
  const traces=[...new Set(rows.map(row=>row.device))];
  const colors=["#075c88","#2a794e","#97501b","#8355a1"];
  return <>
    <div className="sensor-overview">{Object.entries(variables).map(([key,[title,unit,multiplier]])=>{
      const latest=filtered.find(row=>Number.isFinite(row.values[key]));
      return <article key={key}><small>{translate(title)}</small>
        <strong>{latest?Number((latest.values[key]*multiplier).toFixed(2))+" "+unit:"—"}</strong>
        {latest&&<Sparkline label={translate(title)} format={v=>v.toLocaleString("tr-TR",{maximumFractionDigits:2})+" "+unit} values={filtered.filter(row=>row.deviceId===latest.deviceId).slice().sort((a,b)=>a.measuredAt.localeCompare(b.measuredAt)).map(row=>Number.isFinite(row.values[key])?row.values[key]*multiplier:null)}/>}
        {latest&&<small>{new Date(latest.measuredAt).toLocaleString()}</small>}</article>;
    })}</div>
    <div className="vision-controls">
      <label>{translate("Grafik ölçüm türü")}<select value={metric} onChange={event=>setMetric(event.target.value)}>
        {Object.entries(variables).map(([id,[title]])=><option key={id} value={id}>{translate(title)}</option>)}
      </select></label>
      <label>{translate("Grafik cihazı")}<select value={device} onChange={event=>setDevice(event.target.value)}>
        <option value="">{translate("Tüm cihazlar")}</option>
        {devices.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>
    </div>
    {rows.length>0?<figure className="sensor-plot">
      <figcaption>{translate(label)} {unit}</figcaption>
      <svg viewBox="0 0 500 112" preserveAspectRatio="none" role="img" aria-label={translate("Zamana göre sensör ölçümleri")}>
        <path d="M12 18H488 M12 57H488 M12 96H488" stroke="#93adb7" fill="none"/>
        {traces.map((id,i)=>{
          const points=rows.filter(row=>row.device===id).map(point),color=colors[i%colors.length];
          return <g key={id}><polyline points={points.map(item=>item.join(",")).join(" ")} fill="none" stroke={color} strokeWidth="2"/>
            {points.map(([x,y],index)=><circle key={index} cx={x} cy={y} r="3" fill={color}/>)}</g>;
        })}
      </svg>
      <p>{new Date(start).toLocaleString()} – {new Date(end).toLocaleString()} · {Number(min.toFixed(2))}–{Number(max.toFixed(2))} {unit}</p>
      <p>{traces.map((id,index)=><span key={id} style={{color:colors[index%colors.length]}}>● {devices.find(row=>row.id===id)?.name??id.slice(0,8)}{"  "}</span>)}</p>
    </figure>:<p>{translate("Seçili ölçüm için grafik verisi yok.")}</p>}
  </>;
}

export default function SensorDesk({fieldId, canWrite, standalone=false}) {
  const [open,setOpen] = useState(standalone);
  const [data,setData] = useState(null);
  const [error,setError] = useState("");
  const [credentials,setCredentials] = useState(null);
  const path = "v1/fields/" + fieldId + "/sensors";
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let timer;
    async function refresh() {
      try {
        const result = await api(path,undefined,"GET",{signal:controller.signal});
        if (!controller.signal.aborted) { setData(result); setError(""); }
      } catch (problem) {
        if (!controller.signal.aborted) setError(problem.message);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh,4000);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [open,path]);
  async function register(event) {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      setCredentials(await api(path,{name:new FormData(form).get("name")},"POST"));
      setData(await api(path));
      form.reset();
    } catch (problem) { setError(problem.message); }
  }
  const body=<div className="vision-content">
      {error && <p role="alert">{error}</p>}
      {!data&&!error&&<p role="status">{translate("Sensör kayıtları yükleniyor…")}</p>}
      {standalone&&data&&<SensorHistory {...{variables}} readings={data.readings} devices={data.devices}/>}
      {canWrite && <form className="vision-controls" onSubmit={register}>
        <label>{translate("Sensör adı")}<input name="name" maxLength={120} required /></label>
        <button className="secondary">{translate("Sensör ekle")}</button>
      </form>}
      {credentials && <div className="vision-row">
        <label>{translate("Cihaz anahtarı, bir kez gösterilir")}<input readOnly value={credentials.token}
          onFocus={event=>event.target.select()} /></label>
        <code>{credentials.ingestPath}</code>
        <button type="button" className="secondary" onClick={()=>setCredentials(null)}>{translate("Kapat")}</button>
      </div>}
      {data?.devices.map(device => <div className="vision-row" key={device.id}>
        <span>{device.name} · {translate(device.revokedAt ? "Bağlantı kapalı" : "Anahtar etkin")}</span>
        {canWrite && !device.revokedAt && <button type="button" className="secondary" onClick={async () => {
          try {
            await api(path + "/" + device.id + "/revoke",{},"POST");
            if (credentials?.id === device.id) setCredentials(null);
            setData(await api(path));
          } catch (problem) { setError(problem.message); }
        }}>{translate("Bağlantıyı kapat")}</button>}
      </div>)}
      {data && !data.readings.length && <p>{translate("Bu parsele henüz sensör ölçümü ulaşmadı.")}</p>}
      {data?.readings.slice(0,20).map(item => <div key={item.deviceId + "/" + item.eventId} className="vision-row">
        <time dateTime={item.measuredAt}>{new Date(item.measuredAt).toLocaleString()}</time>
        <span>{data.devices.find(device => device.id === item.deviceId)?.name}</span>
        {Object.entries(item.values).map(([key,value]) => {
          const [label,unit,scale] = variables[key] ?? [key,"",1];
          return <span key={key}>{translate(label)} {Number((value*scale).toFixed(2))} {unit}</span>;
        })}
      </div>)}
    </div>;
  return standalone?<section className="vision-desk" aria-label={translate("Sensör izleme")}>{body}</section>:
    <details className="vision-desk" onToggle={event=>setOpen(event.currentTarget.open)}>
      <summary className="vision-heading"><strong>{translate("Canlı saha sensörleri")}</strong></summary>{open&&body}
    </details>;
}
