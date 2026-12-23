import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownToLine, Compass, Crosshair, Layers3, Map, Maximize, Orbit, Pause, Play, Radio, Upload } from "lucide-react";
import { api } from "../../api";
import { getLocale } from "../../i18n/locale";
import { metricFrame } from "../../../shared/spatial";
import { qgcPlan } from "../../../shared/qgc-plan";
import { readRehearsalPlan } from "../../../shared/flight-rehearsal";
import GeospatialMap from "../spatial/GeospatialMap";
import { useTerrainSample } from "../spatial/map-terrain";
import { useDroneTerrain } from "../spatial/DroneTerrain";
import { sampleFlight } from "../../../shared/flight-playback";
import { localFlightScan } from "./local-flight-scan";
import "./flight-rehearsal.css";

const RehearsalScene=lazy(()=>import("./RehearsalScene"));
const PhotographicFlightScene=lazy(()=>import("./PhotographicFlightScene"));
const google3d=Boolean(import.meta.env.VITE_CESIUM_ION_TOKEN?.trim());
const fit={type:"top",instant:true};
const numberRate=[0.5,1,2,4];
const noSamples=[];
function rememberedScan(key) {
  try {
    const value=localStorage.getItem(key);
    return value?new URL(value).href:"";
  }catch{return "";}
}
function feature(type,coordinates,color) { return {type:"Feature",geometry:{type,coordinates},properties:{color}}; }
function download(name, data) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  const link=document.createElement("a");link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export default function FlightRehearsal({ field, revision, preview, canWrite, initialRun = "" }) {
  const tr=getLocale()==="tr", say=(a,b)=>tr?a:b;
  const endpoint="v1/fields/"+field.id+"/flight-rehearsals";
  const frame=useMemo(()=>metricFrame(field.geometry),[field.geometry]);
  const [referenceId,setReferenceId]=useState(""),[reference,setReference]=useState(null);
  const [catalog,setCatalog]=useState(null),[run,setRun]=useState(null),[id,setId]=useState(initialRun);
  const [imported,setImported]=useState(null),[inputError,setInputError]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [wind,setWind]=useState("0"),[direction,setDirection]=useState("0");
  const [clock,setClock]=useState(null),[playing,setPlaying]=useState(false),[mode,setMode]=useState("chase");
  const [mapError,setMapError]=useState(false),[cameraError,setCameraError]=useState("");
  const [rate,setRate]=useState(1),[showRoutes,setShowRoutes]=useState(true);
  const [viewSource,setViewSource]=useState("auto");
  const [scanUnavailable,setScanUnavailable]=useState(false);
  const scanKey="agromax.rehearsal.scan:"+field.id+":"+(revision||"");
  const [surveyText,setSurveyText]=useState(()=>rememberedScan(scanKey));
  const [surveyUrl,setSurveyUrl]=useState(()=>rememberedScan(scanKey)),[surveyError,setSurveyError]=useState("");
  const [localScan,setLocalScan]=useState(null);
  useEffect(()=>()=>localScan?.dispose(),[localScan]);
  const stage=useRef(null);
  const [reset,setReset]=useState(0);
  const dem=useTerrainSample(frame, !!run?.samples?.length);
  const usesFieldRaster=viewSource==="auto"||viewSource==="satellite";
  const drone=useDroneTerrain(field.id,revision,frame,!!revision&&usesFieldRaster,mode!=="map");
  const waitingForCatalog=viewSource==="auto"&&!localScan&&!surveyUrl&&!!revision&&!drone.catalog;
  const waitingForDrone=viewSource==="auto"&&(!surveyUrl||scanUnavailable)&&!localScan&&!!drone.selected&&!drone.imagery&&!drone.error;
  const sceneSource=viewSource==="auto"
    ? (localScan||surveyUrl)&&!scanUnavailable?"survey":"satellite"
    : viewSource;
  const fallbackNote=viewSource==="auto"&&scanUnavailable;
  const format=(value,unit="")=>Number.isFinite(value)?new Intl.NumberFormat(tr?"tr-TR":"en-GB",{maximumFractionDigits:1}).format(value)+unit:"—";
  useEffect(()=>{
    const controller=new AbortController();
    api(endpoint,undefined,"GET",{signal:controller.signal}).then(setCatalog).catch(failure=>{
      if(!controller.signal.aborted)setError(failure.message);
    });
    return ()=>controller.abort();
  },[endpoint,reset]);
  useEffect(()=>{
    if(!id) return;
    const controller=new AbortController();
    let timer;
    const tick=async()=>{
      try {
        const value=await api(endpoint+"/"+id,undefined,"GET",{signal:controller.signal});
        if(controller.signal.aborted)return;
        setRun(value);
        if(value.state==="running") timer=setTimeout(tick,650);
        else setReset(value=>value+1);
      } catch(failure) {if(!controller.signal.aborted)setError(failure.message);}
    };
    void tick();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[endpoint,id]);
  useEffect(()=>{
    setReference(null);
    if(!referenceId||referenceId===id)return;
    const controller=new AbortController();
    api(endpoint+"/"+referenceId,undefined,"GET",{signal:controller.signal}).then(result=>{
      if(!controller.signal.aborted)setReference(result);
    }).catch(failure=>{if(!controller.signal.aborted)setError(failure.message);});
    return ()=>controller.abort();
  },[endpoint,referenceId,id]);
  const prepared=useMemo(()=>{
    try {
      const raw=imported?.data||(preview?qgcPlan(field.geometry,preview.geometry,preview.payload):null);
      return raw?{raw,plan:readRehearsalPlan(raw,field.geometry)}:null;
    } catch(failure) {return {error:failure.message};}
  },[imported,preview,field.geometry]);
  const samples=run?.samples||noSamples;
  const end=samples.at(-1)?.t??0;
  useEffect(()=>{
    if(!playing||!end)return;
    let previous=performance.now();
    const timer=setInterval(()=>{
      const now=performance.now();const delta=Math.min(.4,(now-previous)/1000);previous=now;
      setClock(time=>Math.min(end,(time??0)+delta*rate));
    },100);
    return ()=>clearInterval(timer);
  },[playing,end,rate]);
  useEffect(()=>{if(clock!==null&&clock>=end)setPlaying(false);},[clock,end]);
  const live=clock===null&&run?.state==="running";
  const sample=sampleFlight(samples,clock);
  const source=run?.plan||prepared?.plan;
  const paths=useMemo(()=>{
    const path=source?.path;
    const actual=samples.map(row=>[row.lon,row.lat]);
    const prior=reference?.samples?.map(row=>[row.lon,row.lat]);
    return [
      ...(path?.length>1?[feature("LineString",path,"#f8d28e"),feature("Point",path[0],"#f8d28e")]:[]),
      ...(prior?.length>1?[feature("LineString",prior,"#c3a3ff")]:[]),
      ...(actual.length>1?[feature("LineString",actual,"#5fe3e0")]:[]),
    ];
  },[source?.path,samples,reference]);
  function applySurvey(event) {
    event.preventDefault();
    try {
      const url=new URL(surveyText.trim(),window.location.origin);
      if (!surveyText.trim() || url.username || url.password ||
          (url.protocol!=="https:"&&!(url.protocol==="http:"&&(url.origin===window.location.origin||["localhost","127.0.0.1","[::1]"].includes(url.hostname)))) ||
          !/\.json$/i.test(url.pathname)) throw new Error();
      setSurveyError("");setSurveyUrl(url.href);setLocalScan(null);setScanUnavailable(false);setMode("chase");
      try {
        if(url.origin===window.location.origin&&!url.search&&!url.hash)localStorage.setItem(scanKey,url.href);
        else localStorage.removeItem(scanKey);
      }catch{/* Storage access is optional. */}
    } catch {
      setSurveyError(say("HTTPS veya yerel bir 3D Tiles JSON adresi gir.","Enter an HTTPS or local 3D Tiles JSON URL."));
    }
  }
  function applyScanFolder(event) {
    if(!event.target.files?.length)return;
    try {
      setLocalScan(localFlightScan(event.target.files));
      setSurveyError("");setSurveyUrl("");setScanUnavailable(false);setMode("chase");
    }catch{
      setSurveyError(say("Tek bir ana tileset.json içeren tarama klasörünü seç.","Choose the scan folder containing one root tileset.json."));
    }
    event.target.value="";
  }
  async function fullscreen(){
    setCameraError("");
    try {
      if(document.fullscreenElement===stage.current)await document.exitFullscreen();
      else await stage.current.requestFullscreen();
    }catch{setCameraError(say("Tam ekran bu pencerede açılamadı.","Fullscreen is unavailable in this window."));}
  }
  const cameras=[["chase",Crosshair,say("Takip","Chase")],["orbit",Orbit,say("Serbest kamera","Free camera")],
    ["nose",Compass,say("Burun","Nose")],["map",Map,say("Görev haritası","Mission map")]];
  const ground=useMemo(()=>{
    if(!dem?.sample||!source?.home||!run?.report)return null;
    const [lat,lon]=source.home;
    const reference=dem.sample(...frame.local([lon,lat]));
    if(!Number.isFinite(reference))return null;
    let count=0,min=Infinity,total=0;
    for(const row of samples) {
      if(row.relativeM<5)continue;
      total++;
      const value=dem.sample(...frame.local([row.lon,row.lat]));
      if(Number.isFinite(value)){++count;min=Math.min(min,reference+row.relativeM-value);}
    }
    return total?{total,count,resolution:dem.resolution,min:count===total?min:null,source:"Mapzen DEM"}:null;
  },[frame,dem,samples,source?.home,run?.report]);
  async function readFile(event) {
    const file=event.target.files?.[0];if(!file)return;
    event.target.value="";
    setImported(null);setInputError("");
    if(file.size>750000){setInputError(say("Dosya 750 KB sınırını aşıyor.","The file exceeds 750 KB."));return;}
    try {
      const data=JSON.parse(await file.text());
      readRehearsalPlan(data,field.geometry);
      setImported({name:file.name,data});setId("");setRun(null);setClock(null);
    } catch(failure) {setInputError(failure.message);}
  }
  async function start(event) {
    event.preventDefault();setError("");setBusy(true);
    try {
      const value=await api(endpoint,{plan:prepared.raw,geometry:revision,settings:{windMps:Number(wind),windFrom:Number(direction)}},"POST");
      setPlaying(false);setClock(null);setRun(value.run);setId(value.run.id);
    } catch(failure) {setError(failure.message);}
    finally {setBusy(false);}
  }
  const phases={starting:say("Sanal araç hazırlanıyor","Virtual aircraft is starting"),upload:say("Uçuş yazılımı planı alıyor","Uploading the mission"),
    flying:say("Simülasyon uçuşu sürüyor","Simulation flight in progress"),finished:say("Koşum bitti","Run ended")};
  const states={completed:say("Görev tamamlandı, sanal araç indi","Mission completed and virtual aircraft landed"),
    incomplete:say("Görev tamamlanmadı","Mission did not complete"),failed:say("Prova başarısız","Rehearsal failed"),
    interrupted:say("Önceki koşum kesildi","Previous run was interrupted")};
  return <section className="rehearsal" aria-label={say("3D Uçuş provası","3D Flight rehearsal")}>
    <header><div><small><Radio size={15}/> {say("UÇUŞ PROVASI","FLIGHT REHEARSAL")}</small><h2>{say("Planı uçurmadan önce dene.","Rehearse the plan before flying.")}</h2></div>
      <span>{catalog?.available?"ArduCopter SITL":say("Yerel çalışma zamanı","Local runtime")}</span></header>
    <div className="rehearsal-layout">
      <div className="rehearsal-visual">
        <div className="rehearsal-map" ref={stage} data-view={mode}>
          {mode==="map"?(mapError?<p role="alert">{say("Görev haritası açılamadı.","The mission map is unavailable.")}</p>:
            <GeospatialMap {...{field,frame}} command={fit} onError={()=>setMapError(true)} studio mission flat terrain={false}
              studioOverlay={showRoutes?paths:noSamples} quality="high"/>):
            waitingForCatalog||waitingForDrone?<p className="rehearsal-render-status" role="status">
              {say("Parselin görüntü kaynakları kontrol ediliyor…","Checking imagery available for this field…")}
            </p>:sceneSource==="survey"&&!surveyUrl&&!localScan?<p className="rehearsal-render-status" role="status">
              {say("Parselin koordinatlı 3D Tiles taramasını Görüntü kaynağı bölümünden aç.","Open the field’s georeferenced 3D Tiles scan under Scene source.")}
            </p>:<Suspense fallback={<p className="rehearsal-render-status" role="status">{say("3D sahne hazırlanıyor…","Loading the 3D scene…")}</p>}>
              {sceneSource==="satellite"?
                <RehearsalScene {...{frame,samples,clock,playing,live,rate,mode,showRoutes,tr}} geometry={field.geometry} plan={source} reference={reference?.samples} survey={drone.imagery} surveyTerrain={drone.dtm} surveySource={drone.selected} crop={field.crop}/>:
                <PhotographicFlightScene key={field.id+":"+sceneSource} {...{frame,samples,clock,playing,live,rate,mode,showRoutes,tr}}
                  geometry={field.geometry} plan={source} reference={reference}
                  sourceUrl={sceneSource==="survey"?surveyUrl:""} localScan={sceneSource==="survey"?localScan:null}
                  onUnavailable={viewSource==="auto"?()=>setScanUnavailable(true):undefined}
                  onMap={()=>setMode("map")}/>}
            </Suspense>}
          <div className="rehearsal-camera" role="group" aria-label={say("Kamera görünümleri","Camera views")}>
            {cameras.map(([id,Icon,label])=><button key={id} type="button" aria-pressed={mode===id} onClick={()=>{setMapError(false);setMode(id);}}><Icon size={15}/>{label}</button>)}
          </div>
          {sample&&mode!=="map"&&<div className="rehearsal-hud">
            <span><small>{say("KALKIŞA GÖRE","ABOVE HOME")}</small><strong>{format(sample.relativeM)} <em>m</em></strong></span>
            <span><small>{say("YER HIZI","GROUND SPEED")}</small><strong>{format(sample.speedMps)} <em>{say("m/sn","m/s")}</em></strong></span>
            <span><small>{say("YÖN","HEADING")}</small><strong>{format((sample.yaw+360)%360)}<em>°</em></strong></span>
          </div>}
          {sample&&mode==="nose"&&<div className="rehearsal-reticle" aria-hidden="true"><i/><i/><i/><i/></div>}
          <div className="rehearsal-scene-actions"><button type="button" aria-label={say("Rotaları göster","Show route lines")} title={say("Rotalar","Routes")} aria-pressed={showRoutes} onClick={()=>setShowRoutes(value=>!value)}><Layers3 size={17}/></button>
            <button type="button" aria-label={say("Sahneyi tam ekran aç","Fullscreen scene")} title={say("Tam ekran","Fullscreen")} onClick={fullscreen}><Maximize size={17}/></button>
          </div>
          {cameraError&&<p className="rehearsal-camera-error" role="status">{cameraError}</p>}
          {showRoutes&&<div className="rehearsal-map-label"><i/>{say("Plan","Plan")} <i/>{say("SITL izi","SITL trace")}{reference&&<><i/>{say("Karşılaştırma izi","Comparison trace")}</>}</div>}
        </div>
        <div className="rehearsal-timeline">
          <button type="button" aria-label={playing?say("Duraklat","Pause"):say("Oynat","Play")} disabled={samples.length<2} onClick={()=>{
            if(playing){setPlaying(false);return;}
            if(clock===null||clock>=end)setClock(0);setPlaying(true);
          }}>{playing?<Pause size={18}/>:<Play size={18}/>}</button>
          <input aria-label={say("Uçuş zamanı","Flight time")} type="range" min="0" max={end} step=".1" disabled={!end}
            value={clock??end} onChange={event=>{setPlaying(false);setClock(Number(event.target.value));}}/>
          <b>{format(sample?.t," s")}</b>
          <select className="rehearsal-rate" aria-label={say("Oynatma hızı","Playback speed")} value={rate} onChange={event=>setRate(Number(event.target.value))}>
            {numberRate.map(speed=><option key={speed} value={speed}>{speed}×</option>)}
          </select>
          <button type="button" disabled={run?.state!=="running"} onClick={()=>{setPlaying(false);setClock(null);}}>{say("Canlı uçuş","Live trace")}</button>
        </div>
        <div className="rehearsal-telemetry">{[[say("Hız","Speed"),format(sample?.speedMps," m/sn")],
          [say("Kalkışa göre irtifa","Home-relative altitude"),format(sample?.relativeM," m")],[say("Görev öğesi","Mission item"),format(sample?.seq)],
          [say("Yön","Heading"),format(sample?(sample.yaw+360)%360:null,"°")],[say("Sanal gerilim","Simulated voltage"),format(sample?.voltage," V")]].map(([key,value])=>
            <div key={key}><small>{key}</small><b>{value}</b></div>)}</div>
      </div>
      <aside>
        <label>{say("Görüntü kaynağı","Scene source")}
          <select value={viewSource} onChange={event=>{setViewSource(event.target.value);setScanUnavailable(false);if(mode==="map")setMode("chase");}}>
            <option value="auto">{say("Parsel için otomatik","Automatic for this field")}</option>
            {google3d&&<option value="google">{say("Google · Fotogerçekçi 3D","Google · Photorealistic 3D")}</option>}
            <option value="survey">{say("Koordinatlı saha taraması","Georeferenced field scan")}</option>
            <option value="satellite">{say("Arazi simülasyonu · Uydu ve yükselti","Terrain simulation · Imagery and elevation")}</option>
          </select>
        </label>
        {fallbackNote&&<p role="status">{say("Öncelikli 3D kaynak bu parselde açılamadı. Erişilebilir parsel verisi kullanılıyor.","The preferred 3D source could not open. Using available field data.")}</p>}
        {viewSource==="survey"&&<form className="rehearsal-load-scan" onSubmit={applySurvey}>
          <label className="rehearsal-upload"><Upload size={17}/><span>{localScan?.name||say("3D tarama klasörünü seç","Choose 3D scan folder")}</span>
            <input type="file" webkitdirectory="" onChange={applyScanFolder}/>
          </label>
          <label>{say("3D Tiles adresi","3D Tiles URL")}
            <input type="text" required value={surveyText} placeholder="https://…/tileset.json" onChange={event=>setSurveyText(event.target.value)}/>
          </label>
          <button type="submit">{say("Taramayı aç","Open scan")}</button>
          {(surveyUrl||localScan)&&<button type="button" onClick={()=>{
            try{localStorage.removeItem(scanKey);}catch{/* Storage access is optional. */}
            setSurveyUrl("");setSurveyText("");setLocalScan(null);setSurveyError("");setViewSource("auto");
          }}>{say("Bu taramayı kaldır","Remove this scan")}</button>}
          {surveyError&&<p role="alert">{surveyError}</p>}
        </form>}
        <label className="rehearsal-upload"><Upload size={17}/><span>{imported?.name||say(".plan dosyası seç","Choose a .plan file")}</span>
          <input type="file" accept=".plan,application/json" onChange={readFile}/></label>
        {imported&&<button type="button" onClick={()=>{setImported(null);setInputError("");}}>{say("Hazırlanan plana dön","Use planner draft")}</button>}
        {usesFieldRaster&&sceneSource==="satellite"&&drone.ready.length>0&&<label>{say("Arazi görüntüsü","Terrain imagery")}
          <select value={drone.selected?.id||"satellite"} onChange={event=>drone.choose(event.target.value)}>
            <option value="satellite">{say("Uydu görüntüsü","Satellite imagery")}</option>
            {drone.ready.map(dataset=><option key={dataset.id} value={dataset.id}>{dataset.capturedOn} · {dataset.source}</option>)}
          </select></label>}
        {usesFieldRaster&&drone.error&&!drone.imagery&&<p role="status">{say("Drone görüntüsü alınamadı. Uydu görüntüsü açık.","Drone imagery is unavailable. Satellite imagery is active.")}</p>}
        {inputError&&<p role="alert">{inputError}</p>}
        {prepared?.error&&<p role="alert">{prepared.error}</p>}
        {!prepared&&!run&&<p>{say("Önce rota oluştur veya seçili parsele ait bir .plan dosyası aç.","Build a route or open a .plan for this field.")}</p>}
        {catalog?.available===false&&<p>{say("İlk motor AgroMax Windows paketinde çalışır.","The first engine runs in the AgroMax Windows package.")}</p>}
        {prepared?.plan?.firmware==="px4"&&<p>{say("Dosya PX4 için hazırlanmış. Bu pakette ArduCopter motoru etkin.","This file targets PX4. This package includes the ArduCopter engine.")}</p>}
        <form onSubmit={start}><div className="rehearsal-wind">
          <label>{say("Rüzgâr (m/sn)","Wind (m/s)")}<input type="number" value={wind} onChange={event=>setWind(event.target.value)} min="0" max="12" step=".1" required/></label>
          <label>{say("Geldiği yön (°)","From (°)")}<input type="number" value={direction} onChange={event=>setDirection(event.target.value)} min="0" max="359" step="1" required/></label></div>
          <button type="submit" disabled={!canWrite||!catalog?.available||prepared?.plan?.firmware!=="ardupilot"||busy||run?.state==="running"}><Play size={16}/>{say("Provayı başlat","Start rehearsal")}</button>
        </form>
        {error&&<p role="alert">{error}</p>}
        {run&&<p role="status">{run.state==="running"?phases[run.phase]:states[run.state]}{run.message&&" · "+run.message}</p>}
        {run?.report&&<div className="rehearsal-report"><h3>{say("Uçuş özeti","Flight summary")}</h3>
          <p>{say("Koşum rüzgârı","Run wind")} {format(run.settings.windMps," m/sn")} · {format(run.settings.windFrom,"°")}</p>
          <p>{say("Süre","Duration")} {format(run.report.durationS," s")} · {say("İz mesafesi","Trace length")} {format(run.report.distanceM," m")}</p>
          <p>{say("Plan hattına en büyük yatay uzaklık","Maximum lateral distance to planned line")} {format(run.report.maxDeviationM," m")}</p>
          <p>{say("Sınır dışı telemetri örneği","Position samples outside boundary")} {run.report.outsideSamples}</p>
          <p>{say("5 m üzerindeki örneklerde en düşük arazi açıklığı","Minimum terrain clearance in samples above 5 m")} {format(ground?.min," m")}{ground&&" · "+ground.count+"/"+ground.total+" · Mapzen"}</p>
          <button type="button" onClick={()=>download("agromax-prova-"+run.id+".json",{...run,terrainClearance:ground})}><ArrowDownToLine size={16}/>{say("Koşum ve kanıtı indir","Download run and evidence")}</button>
        </div>}
        {run?.telemetryLog&&<a href={"/api/"+endpoint+"/"+run.id+"/telemetry"} download>
          {say("Simülasyon telemetrisini indir (.tlog)","Download simulation telemetry (.tlog)")}</a>}
        {catalog?.records?.length>0&&<label>{say("Arşiv koşumu","Archived run")}<select value={id} onChange={event=>{
          setPlaying(false);setClock(null);setRun(null);setId(event.target.value);
        }}><option value="">{say("Koşum seç","Select a run")}</option>{catalog.records.map(row=>
          <option key={row.id} value={row.id}>{new Date(row.createdAt).toLocaleString(tr?"tr-TR":"en-GB")} · {row.digest.slice(0,8)}</option>)}</select></label>}
        {run?.report&&catalog?.records?.some(row=>row.id!==id&&row.report)&&<label>{say("Başka koşumla karşılaştır","Compare with another run")}
          <select value={referenceId} onChange={event=>setReferenceId(event.target.value)}><option value="">—</option>
            {catalog.records.filter(row=>row.id!==id&&row.report).map(row=><option key={row.id} value={row.id}>{new Date(row.createdAt).toLocaleString(tr?"tr-TR":"en-GB")} · {row.digest.slice(0,8)}</option>)}
          </select></label>}
        {reference?.report&&<p>{say("Karşılaştırma","Comparison")} · {format(reference.settings.windMps," m/sn")} · {format(reference.report.durationS," s")} · {format(reference.report.maxDeviationM," m")}</p>}
        {!!run?.events?.length&&<details><summary>{say("Uçuş olayları","Flight events")}</summary><ul>{run.events.slice(-25).map((event,i)=>
          <li key={i}>{event.text||say("Ulaşılan görev öğesi","Reached mission item")+" "+event.seq}</li>)}</ul></details>}
        <p className="rehearsal-caveat">{say("Fizik modeli düz sanal zeminde çalışır. Arazi açıklığı sonradan örneklenir. Ağaç, tel, kamera kapsaması ve batarya menzili için ayrıca ölçüm veya profil gerekir.","The physics model flies on a flat virtual surface. Terrain clearance is sampled afterward. Trees, wires, camera coverage and battery endurance require additional surveys or profiles.")}</p>
      </aside>
    </div>
  </section>;
}
