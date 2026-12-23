
import {useEffect,useState} from "react";
import {Activity,CloudHail,Database,Download,Layers3,Snowflake,Wind} from "lucide-react";
import {api} from "../../api";
import {t} from "./TradePassportView";
import "./environment-desk.css";

const sources={optical:["Optik uydu","Optical satellite"],sar:["SAR radar","SAR radar"],drone:["Drone ve ML","Drone and ML"],sensor:["Saha sensörü","Field sensor"]};
const channels={
 ndvi:["NDVI","NDVI",""],ndmi:["NDMI","NDMI",""],soilVwc:["Toprak nemi","Soil moisture","m³/m³"],
 sarVvDb:["SAR · VV","SAR · VV","dB"],canopyFraction:["Bitki örtüsü oranı","Canopy fraction",""],
 weedFraction:["Yabancı ot örtüsü","Weed fraction",""],temperatureC:["Hava sıcaklığı","Air temperature","°C"],
 humidityPercent:["Bağıl nem","Relative humidity","%"],
};
const f=(x,d=1)=>x==null?"—":Number(x).toLocaleString(t("tr-TR","en-US"),{maximumFractionDigits:d});
const time=x=>x?new Date(x).toLocaleString(t("tr-TR","en-US"),{dateStyle:"medium",timeStyle:"short"}):"—";
const name=key=>sources[key]?t(...sources[key]):key;
const layerName=key=>channels[key]?t(channels[key][0],channels[key][1]):key;
const url=id=>"v1/fields/"+id+"/environment";
const titles={microclimate:["Mikro-İklim & Don Savunma","Microclimate & Frost Defense"],"data-cube":["Veri Birleştirme Küpü","Data Assimilation Cube"]};
const saveJson=(value,filename)=>{
  const object=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));
  const a=document.createElement("a");a.href=object;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(object),1000);
};

function CellMap({surface,cell,setCell,draw,description,outline}){
  if(!surface)return <p className="environment-empty">{t("Harita hücreleri için önce 4D Fizik İkizi’nde yüzeyi kaydet.","Save a surface in the 4D Physics Twin to map cells.")}</p>;
  const {cols,rows,cells}=surface;
  return <div className="environment-map">
    <svg viewBox={`0 0 ${cols} ${rows}`} role="group" aria-label={description}>
      {cells.map((item,i)=>item?<rect key={i} x={i%cols+.035} y={Math.floor(i/cols)+.035} width=".93" height=".93" rx=".12"
        fill={draw(i)} stroke={i===cell?"#fff":"none"} strokeWidth=".09"
        tabIndex={i===cell?0:-1} role="button" aria-label={t("Hücre","Cell")+" "+(i+1)}
        onClick={()=>setCell(i)} onKeyDown={event=>{
          const move={ArrowLeft:-1,ArrowRight:1,ArrowUp:-cols,ArrowDown:cols}[event.key];
          if(move===undefined)return;event.preventDefault();
          if(cells[i+move]){setCell(i+move);event.currentTarget.parentElement.querySelectorAll("rect")[cells.slice(0,i+move+1).filter(Boolean).length-1]?.focus();}
        }}/>:null)}
    </svg>
    <div className="environment-map-caption"><span>{outline}</span><span>↑ {t("Kuzey","North")}</span></div>
  </div>;
}

function Trend({series,timeIndex,kind}){
  const points=series.flatMap(row=>row.filter(Number.isFinite));
  if(!points.length)return <p className="environment-empty">{t("Grafik için yeterli örnek yok.","Insufficient data for the chart.")}</p>;
  const min=Math.floor(Math.min(...points)),max=Math.max(min+1,Math.ceil(Math.max(...points)));
  const x=i=>36+i/Math.max(1,series[0].length-1)*350,y=n=>101-(n-min)/(max-min)*76;
  const colors=kind==="wet"?["#2c8b8e"]:["#055a69","#96632a"];
  return <svg className="environment-trend" viewBox="0 0 410 116" role="img"
    aria-label={kind==="wet"?t("Yaprak ıslaklığı grafiği","Leaf wetness trend"):t("Sıcaklık ve çiğ noktası grafiği","Air temperature and dew point trend")}>
    {[0,.33,.66,1].map(v=><g key={v}><line x1="36" x2="386" y1={y(min+(max-min)*v)} y2={y(min+(max-min)*v)} stroke="#d0dfdf" strokeDasharray="3 4"/>
      <text x="1" y={y(min+(max-min)*v)+3} fontSize="9" fill="#526a71">{f(min+(max-min)*v)}</text></g>)}
    {series.map((row,k)=><path key={k} d={row.reduce((str,v,i)=>v==null?str:str+(i>0&&row[i-1]!=null?"L":"M")+x(i)+" "+y(v)+" ","")}
      stroke={colors[k]} strokeWidth="2" fill="none" strokeLinecap="round"/>)}
    <line x1={x(timeIndex)} x2={x(timeIndex)} y1="18" y2="104" stroke="#ac6e27" strokeDasharray="4 3"/>
  </svg>;
}
function ClimateResult({data,field,onNavigate}){
  const {result,record,current}=data,surface=record.manifest.input.surface;
  const [step,setStep]=useState(0),[cell,setCell]=useState(()=>result.cells.findIndex(Boolean));
  const [scheme,setScheme]=useState("risk"),[playing,setPlaying]=useState(false);
  useEffect(()=>{
    if(!playing)return;
    const timer=setInterval(()=>setStep(i=>(i+1)%result.frames.length),850);
    return ()=>clearInterval(timer);
  },[playing,result.frames.length]);
  const frame=result.frames[step],value=frame?.values[cell],location=result.cells[cell];
  const frost=result.frost,draw=i=>{
    const value=frame?.values[i];
    if(scheme==="basin")return (result.cells[i]?.basin??0)>.25?"#9c83c7":"#446873";
    if(!value)return "#597177";
    return value.risk==="high"?"#e1a34c":value.risk==="watch"?"#89b9e2":"#3d817d";
  };
  const temp=result.frames.map(row=>row.values[cell]?.temp??null);
  const dew=result.frames.map(row=>row.values[cell]?.dew??null);
  const wet=result.frames.map(row=>row.values[cell]?.wetness==null?null:row.values[cell].wetness*100);
  const rehearse=()=>{
    const locationIds=frost?.cells??(result.firstHail?result.cells.filter(Boolean).map(c=>c.id):[]);
    saveJson({schemaVersion:1,run:record.id,geometry:record.geometry,field:field.id,kind:"decision-rehearsal",
      simulationOnly:true,current,period:frost?{from:frost.from,until:frost.until}:null,hailFrom:result.firstHail,
      cells:locationIds.map(id=>result.cells[id]),review:["measure-canopy-temperature","inspect-field"],
      options:frost?["review-wind-machine","review-frost-irrigation","prepare-thermal-observation"]:["review-after-hail"]},
      "agromax-prova-"+record.id+".json");
  };
  return <>
    <div className="environment-flags">
      <span>{record.manifest.synthetic?t("Prova verisi","Rehearsal data"):t("Araştırma tahmini","Research forecast")}</span>
      <span>{f(result.resolution.cellM)} m {t("hesap hücresi","grid cell")}</span>
      <span>{t("DEM örneklemesi","DEM sampling")} {f(result.resolution.sampleM)} m · {t("Yerel kaynak çözünürlüğü","Source native resolution")} {result.resolution.nativeM==null?t("bildirilmedi","unreported"):f(result.resolution.nativeM)+" m"}</span>
      <span>{t("15 dk zaman adımı · rüzgâr bölgesel","15 min model steps · regional wind")}</span>
      {!current&&<span>{t("Eski sınır sürümü","Archived boundary")}</span>}
    </div>
    <div className="environment-layout">
      <section className="environment-card environment-map-card">
        <div className="environment-card-head"><h2>{t("Parsel hücreleri","Field grid")}</h2>
          <select aria-label={t("Harita katmanı","Map layer")} value={scheme} onChange={e=>setScheme(e.target.value)}>
            <option value="risk">{t("Don riski","Frost risk")}</option><option value="basin">{t("Soğuk hava çukuru","Cold-air basin")}</option>
          </select>
        </div>
        <CellMap {...{surface,cell,setCell,draw}} description={t("Mikro-iklim hücre haritası","Microclimate grid map")} outline={scheme==="basin"?
          t("Mor · potansiyel çukur","Purple · potential basin"):t("Amber · eşik altı · Mavi · izle · Gri · veri yok","Amber · below threshold · Blue · watch · Gray · no data")}/>
        <div className="environment-time">
          <button type="button" onClick={()=>setPlaying(v=>!v)}>{playing?t("Duraklat","Pause"):t("Oynat","Play")}</button>
          <label>{time(frame?.at)}<input type="range" min="0" max={result.frames.length-1} value={step}
            onChange={e=>{setPlaying(false);setStep(Number(e.target.value));}} aria-label={t("15 dakikalık zaman çubuğu","15-minute timeline")}/></label>
        </div>
      </section>
      <section className="environment-card">
        <h2>{t("Hücre","Cell")} {cell+1}</h2>
        <dl className="environment-metrics">
          <div><dt>{t("Sıcaklık","Temperature")}</dt><dd>{f(value?.temp)} °C</dd></div>
          <div><dt>{t("Çiğ noktası","Dew point")}</dt><dd>{f(value?.dew)} °C</dd></div>
          <div><dt>{t("İnversiyon farkı","Inversion offset")}</dt><dd>{f(value?.inversion)} °C</dd></div>
          <div><dt>{t("Bölgesel rüzgâr","Regional wind")}</dt><dd>{f(value?.wind)} m/s</dd></div>
          <div><dt>{t("Çukur derinliği","Potential depression")}</dt><dd>{f(location?.basin,2)} m</dd></div>
          <div><dt>{t("Araştırma belirsizliği","Heuristic uncertainty")}</dt><dd>± {f(value?.uncertaintyC)} °C</dd></div>
        </dl>
        <p className="environment-legend">{t("Sıcaklık (mavi) · çiğ noktası (kehribar), °C","Temperature (blue) · dew point (amber), °C")}</p>
        <Trend series={[temp,dew]} timeIndex={step}/>
        <p className="environment-legend">{t("Yaprak ıslaklığı göstergesi, % · model tahmini","Leaf wetness indicator, % · model estimate")}</p>
        <Trend series={[wet]} kind="wet" timeIndex={step}/>
      </section>
    </div>
    <section className="environment-card environment-plan">
      <div className="environment-card-head"><h2><Snowflake size={20}/>{t("Kontrol ve prova planı","Field checks and rehearsal")}</h2>
        <button type="button" disabled={!frost&&!result.firstHail||!current} onClick={rehearse}><Download size={16}/>{t("Prova planını indir","Download rehearsal plan")}</button>
      </div>
      {frost?<><p><strong>{t("Don eşiği altında hücreler","Cells below frost threshold")} · {frost.cells.length}</strong> · {time(frost.from)} – {time(frost.until)}</p>
        <ul><li>{t("İşaretli çukurda bitki seviyesinde sıcaklığı ve daha yukarıda inversiyonu ölç.","Measure crop-height temperature and check for inversion above it in the highlighted depression.")}</li>
          <li>{t("Rüzgâr makinesi ve don önleme sulamasını uzmanla değerlendir. Plan uygulama oranı veya başlatma emri içermez.","Review wind-machine and frost-irrigation options with a specialist. The plan contains no operating rate or start command.")}</li></ul></>:
        <p>{result.minC==null?t("Tahmin girdisi yetersiz.","Insufficient forecast input."):t("Kapsanan zamanlarda seçili don eşiği aşılmadı.","The selected frost threshold was not crossed in the covered times.")}</p>}
      {result.heatFrom&&<p>{t("Yüksek sıcaklık inceleme penceresi","High temperature review window")} · {f(result.peakC)} °C · {time(result.heatFrom)} – {time(result.heatUntil)}</p>}
      <p>{result.firstHail?t("Dolu uyarısı penceresi","Hail alert window")+" · "+time(result.firstHail):
        t("Yerel dolu teşhisi yok. Dolu için sağlayıcının uyarı kaydı gerekir.","Local hail diagnosis unavailable. Hail requires a provider alert.")}</p>
      <p>{t("Kaynak","Source")} · {record.manifest.source} · {record.manifest.version} · {result.stationUsed?t("Yerel sıcaklık düzeltmesi kullanıldı","Local temperature correction applied"):t("Yerel sıcaklık düzeltmesi yok","No local temperature correction")}</p>
      <p>{t("Fiziksel donanım yürütmesi açık saha kabulünde.","Physical actuation remains a field acceptance item.")}</p>
      <div className="environment-actions">
        <button type="button" onClick={()=>onNavigate("assistant",field.id,{view:"assessment"})}>{t("Filiz ile kontrol et","Review with Filiz")}</button>
        <button type="button" onClick={()=>onNavigate("live-scout",field.id)}>{t("3.2 Termal keşif hazırlığı","3.2 Thermal survey preparation")}</button>
        <button type="button" onClick={()=>onNavigate("application-center",field.id)}>{t("2A Reçete incelemesi","2A Prescription review")}</button>
      </div>
    </section>
  </>;
}
function CubeResult({data,field,onNavigate}){
  const {record,result}=data,surface=record.manifest.surface;
  const [step,setStep]=useState(result.days.length-1),[cell,setCell]=useState(()=>surface?.cells.findIndex(Boolean)??-1);
  const [channel,setChannel]=useState("soilVwc"),[mode,setMode]=useState("coverage");
  const layers=result.layers.filter(item=>item.channel===channel);
  const parcel=layers.find(item=>item.cell===null)?.daily[step];
  const cellResults=new Map(layers.filter(item=>item.cell!==null).map(item=>[item.cell,item.daily[step]]));
  const maxSigma=Math.max(.001,...Array.from(cellResults.values(),value=>value?.sigma??0));
  const selected=cellResults.get(cell);
  const unit=channels[channel]?.[2]??"";
  const availability=i=>{const value=cellResults.get(i);
    if(value?.value==null)return "#49606a";
    if(mode==="uncertainty")return "hsl("+Math.round(178-145*(value.sigma??0)/maxSigma)+" 54% 56%)";
    return value.status==="carried"?"#d3a66d":"#72c5aa";
  };
  return <>
    <div className="environment-flags">
      <span>{record.manifest.synthetic?t("Örnek parsel","Example parcel"):t("Parsel kanıtı","Parcel evidence")}</span>
      <span>{t("Kesit","As of")} {time(record.manifest.asOf)}</span>
      {surface&&<span>{f(surface.dx)} m {t("hesap hücresi","grid cell")}</span>}
      <span>{t("Ölçüm türleri ayrı hesaplanır","Units fused within matching channels")}</span>
    </div>
    <div className="environment-layout">
      <section className="environment-card environment-map-card">
        <div className="environment-card-head"><h2>{t("Kaynak kapsaması","Source coverage")}</h2>
          <select value={mode} aria-label={t("Harita görünümü","Map view")} onChange={e=>setMode(e.target.value)}>
            <option value="coverage">{t("Kapsama","Coverage")}</option><option value="uncertainty">{t("Belirsizlik","Uncertainty")}</option>
          </select>
        </div>
        <CellMap {...{surface,cell,setCell}} draw={availability} description={t("Küp hücre kapsaması","Cube cell coverage")}
          outline={mode==="uncertainty"?t("Turkuaz düşük · kehribar yüksek σ · gri yetersiz","Teal low · amber high σ · gray insufficient"):t("Yeşil · gözlem · Kehribar · geçmişten · Gri · veri yetersiz","Green · observed · Amber · carried · Gray · insufficient")}/>
        <div className="environment-time"><label>{result.days[step]}<input type="range" min="0" max={result.days.length-1} value={step}
          onChange={e=>setStep(Number(e.target.value))} aria-label={t("Günlük zaman çizelgesi","Daily timeline")}/></label></div>
        <p>{t("Parsel ortalaması ve konumsuz sensörler hücrelere kopyalanmaz.","Parcel means and sensors without coordinates are not copied across cells.")}</p>
      </section>
      <section className="environment-card">
        <div className="environment-card-head"><h2>{t("Günlük durum","Daily state")}</h2>
          <select aria-label={t("Ölçüm katmanı","Signal layer")} value={channel} onChange={e=>setChannel(e.target.value)}>
            {Object.keys(channels).map(key=><option key={key} value={key}>{layerName(key)}</option>)}
          </select>
        </div>
        <dl className="environment-metrics">
          <div><dt>{t("Parsel / nokta özeti","Parcel / point summary")}</dt><dd>{parcel?.value==null?t("Veri yetersiz","Insufficient data"):f(parcel.value,3)+" "+unit}</dd></div>
          <div><dt>{t("Belirsizlik (σ)","Uncertainty (σ)")}</dt><dd>{f(parcel?.sigma,3)} {unit}</dd></div>
          <div><dt>{t("Seçili hücre","Selected cell")} {cell>=0&&cell+1}</dt><dd>{selected?.value==null?"—":f(selected.value,3)+" "+unit}</dd></div>
          <div><dt>{t("Hücre belirsizliği (σ)","Cell uncertainty (σ)")}</dt><dd>{f(selected?.sigma,3)} {unit}</dd></div>
        </dl>
        {(parcel?.status==="carried"||selected?.status==="carried")&&<p>{t("Geçmişten taşınan durum. Ölçüm yaşı arttıkça belirsizlik büyür.","Carried state. Uncertainty grows as observations age.")}</p>}
        <h3>{t("Kullanılan kaynak ağırlıkları","Source weights")}</h3>
        <ul className="environment-weights">{(selected?.sources.length?selected:parcel)?.sources.map(row=><li key={row.source}>
          <span>{name(row.source)}</span><meter min="0" max="1" value={row.weight}/><strong>{f(row.weight*100)}%</strong>
        </li>)??null}</ul>
        <Trend series={[layers.find(item=>item.cell===null)?.daily.map(day=>day.value)??[]]} timeIndex={step}/>
      </section>
    </div>
    <section className="environment-card">
      <div className="environment-card-head"><h2>{t("Dondurulan kaynak kayıtları","Frozen source records")}</h2>
        <button type="button" onClick={()=>saveJson({record,result},"agromax-kup-"+record.id+".json")}><Download size={16}/>{t("Raporu indir","Download report")}</button>
      </div>
      <div className="environment-actions">
        <button type="button" onClick={()=>onNavigate("intelligence",field.id)}>{t("Tarla Zekâsı","Field Intelligence")}</button>
        <button type="button" onClick={()=>onNavigate("calibration",field.id)}>{t("Hibrit Kalibrasyon","Hybrid Calibration")}</button>
      </div>
      <details><summary>{record.manifest.observations.length} {t("kaynak kaydı","source records")}</summary>
        <ul className="environment-provenance">{record.manifest.observations.slice(-40).map((row,i)=><li key={row.id+row.channel+i}>
          <strong>{name(row.source)} · {layerName(row.channel)}</strong><span>{time(row.at)} · {f(row.resolutionM)} m · {t("Kapsama","Coverage")} {f(row.coverage*100)}%</span>
          <small>{row.version}</small></li>)}</ul>
      </details>
    </section>
  </>;
}
function ImportSource({root,geometry,onImported}){
  const [error,setError]=useState(""),[busy,setBusy]=useState(false);
  const submit=async event=>{
    event.preventDefault();setBusy(true);setError("");
    try{
      const form=new FormData(event.currentTarget),read=k=>String(form.get(k)??"").trim();
      const lon=read("lon"),lat=read("lat");
      if((lon&&!lat)||(!lon&&lat))throw new Error(t("Boylam ve enlemi birlikte gir.","Enter longitude and latitude together."));
      await api(root+"/observation",{geometry,source:read("source"),channel:read("channel"),product:read("product"),
        version:read("version"),observedAt:new Date(read("observedAt")).toISOString(),value:Number(read("value")),
        resolutionM:Number(read("resolution")),sigma:Number(read("sigma")),quality:Number(read("quality"))/100,
        coverage:Number(read("coverage"))/100,...(read("calibration")?{calibration:read("calibration")}:{}) ,
        ...(lon&&lat?{point:[Number(lon),Number(lat)]}:{})});
      onImported();
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  return <details className="environment-card environment-import"><summary>{t("İşlenmiş SAR / İHA gözlemi ekle","Import processed SAR / UAV observation")}</summary>
    <p>{t("Sahneden işlenmiş ölçüyü aktar. Toprak nemi için saha kalibrasyonunu belirt. Koordinat girilirse yalnızca ilgili hücreye yazılır.","Import a processed measurement. Soil moisture requires a field calibration reference. Coordinates restrict it to one cell.")}</p>
    <form onSubmit={submit}>
      <label>{t("Kaynak","Source")}<select name="source"><option value="sar">SAR</option><option value="drone">{t("İHA","UAV")}</option></select></label>
      <label>{t("Ölçü","Measure")}<select name="channel">{["sarVvDb","soilVwc","canopyFraction","ndvi","ndmi"].map(key=><option key={key} value={key}>{layerName(key)} {channels[key][2]}</option>)}</select></label>
      <label>{t("Ürün / sağlayıcı","Product / provider")}<input name="product" required minLength="3" maxLength="120"/></label>
      <label>{t("Sahne / model sürümü","Scene / model version")}<input name="version" required maxLength="120"/></label>
      <label>{t("Gözlem zamanı","Observed at")}<input name="observedAt" type="datetime-local" required/></label>
      <label>{t("Ölçüm","Value")}<input type="number" step="any" name="value" required/></label>
      <label>{t("Çözünürlük (m)","Resolution (m)")}<input type="number" step="any" min=".01" max="10000" name="resolution" required/></label>
      <label>{t("Belirsizlik (σ)","Uncertainty (σ)")}<input type="number" step="any" min=".0001" max="100" name="sigma" required/></label>
      <label>{t("Kalite (%)","Quality (%)")}<input type="number" min="0" max="100" defaultValue="80" name="quality" required/></label>
      <label>{t("Kapsama (%)","Coverage (%)")}<input type="number" min="0" max="100" defaultValue="90" name="coverage" required/></label>
      <label>{t("Boylam (isteğe bağlı)","Longitude (optional)")}<input type="number" step="any" name="lon"/></label>
      <label>{t("Enlem (isteğe bağlı)","Latitude (optional)")}<input type="number" step="any" name="lat"/></label>
      <label>{t("Kalibrasyon referansı","Calibration reference")}<input name="calibration" maxLength="240"/></label>
      <button type="submit" disabled={busy}>{t("Gözlemi kaydet","Save observation")}</button>
    </form>
    {error&&<p role="alert">{error}</p>}
  </details>;
}

function RunDesk({page,field,onNavigate}){
  const climate=page==="microclimate",kind=climate?"climate":"cube";
  const [meta,setMeta]=useState(null),[result,setResult]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [enabled,setEnabled]=useState(Object.keys(sources));
  const root=url(field.id);
  const refresh=()=>api(root+"/"+kind).then(setMeta);
  useEffect(()=>{
    let active=true;
    api(root+"/"+kind).then(async value=>{
      if(!active)return;setMeta(value);
      const prior=value.archive.find(row=>row.geometry===value.geometry);
      if(prior){const saved=await api(root+"/"+kind+"/"+prior.id);if(active)setResult(saved);}
    }).catch(e=>{if(active)setError(e.message)});
    return ()=>{active=false;};
  },[root,kind]);
  async function run(fn){
    setBusy(true);setError("");setNotice("");
    try{setResult(await fn());await refresh();}catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <>
    <form className="environment-card environment-controls" onSubmit={e=>{
      e.preventDefault();const f=new FormData(e.currentTarget);
      if(!meta?.canRun)return;
      run(()=>api(root+"/"+kind,climate?{geometry:meta.geometry,hours:Number(f.get("hours")),threshold:Number(f.get("threshold")),
        terrain:f.get("terrain"),...(f.get("rehearsal")?{rehearsal:f.get("rehearsal")}:{})}:
        {geometry:meta.geometry,days:Number(f.get("days")),sources:enabled,...(f.get("cutoff")?{cutoff:new Date(f.get("cutoff")).toISOString()}:{})}));
    }}>
      <div className="environment-card-head"><h2>{t("Çalıştır ve kaydet","Run and save")}</h2>
        <button type="submit" disabled={busy||!meta?.canRun||(!climate&&!enabled.length)}>{busy?t("Hesaplanıyor…","Computing…"):climate?t("Mikro-iklimi hesapla","Compute microclimate"):t("Küpü hesapla","Build cube")}</button></div>
      {climate?<div className="environment-form">
        <label>{t("Yükseklik yüzeyi","Elevation surface")}<select name="terrain"><option value="archive">{t("Kayıtlı 4D yüzey / DEM","Saved 4D surface / DEM")}</option>
          <option value="dem">{t("Güncel bölgesel DEM","Current regional DEM")}</option>{meta?.surfaces.map(row=><option key={row.id} value={row.id}>{row.label} · {row.date}</option>)}</select></label>
        <label>{t("Zaman ufku (saat)","Horizon (hours)")}<input name="hours" type="number" min="3" max="24" defaultValue="12" required/></label>
        <label>{t("Don inceleme eşiği (°C)","Frost review threshold (°C)")}<input name="threshold" type="number" min="-10" max="8" step=".1" defaultValue="0" required/></label>
        <label>{t("Çalışma türü","Run mode")}<select name="rehearsal" defaultValue={field.demo?"frost":""}>
          {!field.demo&&<option value="">{t("Güncel hava tahmini","Current weather forecast")}</option>}
          <option value="frost">{t("Don provası","Frost rehearsal")}</option><option value="hail">{t("Dolu provası","Hail rehearsal")}</option>
        </select></label>
      </div>:<div className="environment-form">
        <label>{t("Geçmiş gün sayısı","Days to reconstruct")}<input name="days" type="number" min="1" max="14" defaultValue="7" required/></label>
        <label>{t("Veri kesiti (isteğe bağlı)","As of (optional)")}<input type="datetime-local" name="cutoff"/></label>
        <fieldset><legend>{t("Etkin kaynak katmanları","Enabled source layers")}</legend>
          {Object.keys(sources).map(key=><label key={key}><input type="checkbox" checked={enabled.includes(key)}
            onChange={e=>setEnabled(values=>e.target.checked?[...values,key]:values.filter(v=>v!==key))}/>{name(key)}</label>)}
        </fieldset>
      </div>}
      {meta&&<label className="environment-archive">{t("Kayıtlı koşular","Saved runs")}
        <select value={result?.record.id??""} onChange={e=>{const id=e.target.value;if(id)run(()=>api(root+"/"+kind+"/"+id));}}>
          <option value="">{t("Koşu seç","Select a run")}</option>
          {meta.archive.map(row=><option key={row.id} value={row.id}>{time(row.createdAt)} · {row.id.slice(0,8)}
            {row.geometry!==meta.geometry?" · "+t("Eski sınır","Archived boundary"):""}</option>)}
        </select>
      </label>}
    </form>
    {error&&<p role="alert" className="environment-error">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {!climate&&meta?.canRun&&!meta.sample&&<ImportSource root={root} geometry={meta.geometry}
      onImported={()=>setNotice(t("Gözlem kaydedildi. Küpü yeniden çalıştırarak dahil et.","Observation saved. Rebuild the cube to include it."))}/>}
    {result&&(climate?<ClimateResult key={result.record.id} data={result} {...{field,onNavigate}}/>:
      <CubeResult key={result.record.id} data={result} {...{field,onNavigate}}/>)}
  </>;
}
export default function EnvironmentDesk({page,location,fields,onNavigate}){
  const climate=page==="microclimate",Icon=climate?Wind:Layers3;
  const parcels=fields.filter(row=>row.geometry),field=parcels.find(row=>row.id===location.field)??parcels[0];
  return <div className="environment-desk">
    <header className="environment-header">
      <div><span className="environment-icon"><Icon size={23}/></span><h1>{t(...titles[page])}</h1>
        <p>{climate?t("Soğuk hava birikimini, sıcaklığı ve saha kontrolünü aynı parselde izle.","Follow cold-air pooling, temperature and field checks on the same parcel."):
          t("Uydu, radar, İHA ve saha ölçümlerini zaman ve kapsama bilgisiyle incele.","Review optical, radar, UAV and field measurements with dates and coverage.")}</p></div>
      <div className="environment-entry">
        <label>{t("Parsel","Parcel")}<select value={field?.id??""} onChange={e=>onNavigate(page,e.target.value)}>
          {!field&&<option value="">{t("Parsel seç","Select parcel")}</option>}{parcels.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
        <button type="button" disabled={!field} onClick={()=>onNavigate(climate?"data-cube":"microclimate",field?.id)}>
          {climate?<Database size={18}/>:<CloudHail size={18}/>} {climate?t("Veri küpünü aç","Open data cube"):t("Mikro-iklimi aç","Open microclimate")}</button>
      </div>
    </header>
    {field?<RunDesk key={page+field.id} {...{page,field,onNavigate}}/>:<p className="environment-empty"><Activity size={18}/> {t("Sınırı kayıtlı bir parsel seç.","Select a parcel with a saved boundary.")}</p>}
  </div>;
}

