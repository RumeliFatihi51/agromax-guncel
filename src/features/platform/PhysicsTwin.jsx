import {usePlaybackKeys} from "../../components/ui/BodyVisuals";
import {canShowDesktopDemoArchive} from "./desktopDemoArchive.js";
import { useEffect,useState } from "react";
import { api } from "../../api";
import { getLocale } from "../../i18n/locale";
import { SoilSection,TerrainScene } from "./PhysicsTerrain";
import "./physics-twin.css";

const t=(tr,en)=>getLocale()==="tr"?tr:en;
const fmt=(value,digits=2)=>new Intl.NumberFormat(getLocale(),{maximumFractionDigits:digits}).format(value);
const tomorrow=()=>new Date(Date.now()+86400000).toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"});
const profiles=[
  {depthCm:30,wilting:.13,capacity:.29,saturation:.45,conductivity:8,initial:.24},
  {depthCm:70,wilting:.17,capacity:.32,saturation:.48,conductivity:4,initial:.27},
];
const layerInputs=[
  ["depthCm","Kalınlık (cm)","Thickness (cm)",5,300,1],
  ["wilting","Solma θ","Wilting θ",0,.65,.01],
  ["capacity","Tarla kapasitesi θ","Field capacity θ",.01,.7,.01],
  ["saturation","Doygunluk θ","Saturation θ",.02,.8,.01],
  ["conductivity","İletkenlik (mm/saat)","Conductivity (mm/hour)",0,350,.1],
  ["initial","Başlangıç θ","Initial θ",0,.8,.01],
];
function Num({label,name,value,min=0,max,step=1}){
  return <label>{label}<input name={name} type="number" required defaultValue={value} {...{min,max,step}}/></label>;
}
function Pulse({id,title,value,hour,duration}){
  return <fieldset><legend>{title}</legend>
    <Num label={t("Miktar (mm)","Amount (mm)")} name={id+"Mm"} value={value} max={350} step={.1}/>
    <Num label={t("Başlangıç saati","Start hour")} name={id+"Hour"} value={hour} max={71}/>
    <Num label={t("Süre (saat)","Duration (hours)")} name={id+"Duration"} value={duration} min={1} max={72}/>
  </fieldset>;
}
function StudyForm({overview,onRun,busy}){
  const [layers,setLayers]=useState(2);
  return <form className="physics-form physics-box" onSubmit={event=>{
    event.preventDefault();
    const data=new FormData(event.currentTarget), number=name=>Number(data.get(name));
    const pulse=id=>({hour:number(id+"Hour"),duration:number(id+"Duration"),mm:number(id+"Mm")});
    const initial=data.get("measurement");
    onRun({geometry:overview.geometry,terrain:data.get("terrain"),start:data.get("start"),hours:number("hours"),
      etMmDay:number("et"),rootCm:number("root"),rain:pulse("rain"),plans:[pulse("a"),pulse("b")],
      layers:Array.from({length:layers},(_,i)=>Object.fromEntries(layerInputs.map(([key])=>[key,number(key+i)]))),
      ...(initial?{initialMeasurement:initial}:{})});
  }}>
    <h2>{t("Senaryo ve başlangıç koşulları","Scenario and starting conditions")}</h2>
    <div className="physics-inputs">
      <label>{t("Yükseklik kaynağı","Elevation source")}<select name="terrain" defaultValue={overview.terrain[0]?.id??"dem"}>
        <option value="dem">Mapzen DEM</option>
        {overview.terrain.map(row=><option key={row.id} value={row.id}>{row.source} · {row.date} · {fmt(Number(row.resolution))} m</option>)}
      </select></label>
      <label>{t("Başlangıç günü","Start date")}<input name="start" type="date" required defaultValue={tomorrow()}/></label>
      <Num name="hours" label={t("Hesap süresi (saat)","Window (hours)")} value={72} min={24} max={72}/>
      <Num name="et" label={t("Günlük ET talebi (mm)","Daily ET demand (mm)")} value={4} step={.1} max={20}/>
      <Num name="root" label={t("Kök derinliği (cm)","Root depth (cm)")} value={80} min={5} max={300}/>
      {!!overview.measurements.length&&<label>{t("Başlangıç nem kaydı","Initial moisture record")}<select name="measurement">
        <option value="">{t("Katman girişlerini kullan","Use layer inputs")}</option>
        {overview.measurements.map(row=><option key={row.id} value={row.id}>{row.label} · {row.date}</option>)}
      </select></label>}
    </div>
    <div className="physics-pulses">
      <Pulse id="rain" title={t("Ortak yağış","Shared rainfall")} value={25} hour={0} duration={5}/>
      <Pulse id="a" title={t("A · İlk sulama planı","A · First irrigation plan")} value={18} hour={9} duration={4}/>
      <Pulse id="b" title={t("B · İkinci sulama planı","B · Second irrigation plan")} value={12} hour={28} duration={4}/>
    </div>
    <details>
      <summary>{t("Toprak katmanları ve varsayımlar","Soil layers and assumptions")}</summary>
      <p>{t("Ön tanımlı katman değerleri araştırma varsayımıdır. Ölçtüğün katmanları gir. θ, hacimsel nem oranıdır (m³/m³).","Preset layer values are research assumptions. Enter measured layers where available. θ is volumetric water content (m³/m³).")}</p>
      <label>{t("Katman sayısı","Number of layers")}<select value={layers} onChange={event=>setLayers(Number(event.target.value))}>
        {[1,2,3,4].map(i=><option key={i}>{i}</option>)}
      </select></label>
      {Array.from({length:layers},(_,i)=><fieldset key={i} className="physics-inputs"><legend>{t("Katman","Layer")} {i+1}</legend>
        {layerInputs.map(([key,tr,en,min,max,step])=><Num key={key} name={key+i} label={t(tr,en)}
          value={(profiles[i]??{...profiles[1],depthCm:25})[key]} {...{min,max,step}}/>)}
      </fieldset>)}
    </details>
    <button className="primary" disabled={busy}>{busy?t("Su bütçesi hesaplanıyor…","Computing water balance…"):t("İki planı çalıştır","Run both plans")}</button>
  </form>;
}
const budgetKeys=[
  ["rain","Yağış","Rain"],["irrigation","Sulama","Irrigation"],["soil","Toprakta kalan","Soil storage"],
  ["surface","Yüzeyde kalan","Surface storage"],["deep","Derine süzülme","Deep drainage"],
  ["et","ET","ET"],["runoff","Parsel dışına akış","Boundary runoff"],
];
function Results({study,field,onNavigate}){
  const {record,result,current}=study,{surface,input}=record.manifest;
  const valid=surface.cells.flatMap((cell,i)=>cell?[i]:[]);
  const [selected,setSelected]=useState(valid[Math.floor(valid.length/2)]);
  const [hour,setHour]=useState(1),[playing,play]=useState(false);
  const [azimuth,turn]=useState(25),[flat,setFlat]=useState(false),[metric,setMetric]=useState("pond");
  const [cameraPose,setCameraPose]=useState(null);
  useEffect(()=>{
    if(!playing)return;
    if(hour>=input.hours){play(false);return;}
    const timer=setTimeout(()=>setHour(hour+1),350);
    return ()=>clearTimeout(timer);
  },[playing,hour,input.hours]);
  usePlaybackKeys({seek:j=>{play(false);setHour(j)},current:hour,max:input.hours,toggle:()=>{if(hour===input.hours)setHour(0);play(value=>!value)}});
  const cell=surface.cells[selected],route=result.topology[selected];
  const frames=result.runs.map(run=>run.frames[hour]);
  const date=new Date(Date.parse(input.start)+hour*3600000).toISOString().slice(0,16).replace("T"," ");
  return <section className="physics-results" aria-label={t("4D plan karşılaştırması","4D plan comparison")}>
    <div className="physics-box physics-time">
      <div><h2>{t("Arazide suyun izi","Water across the terrain")}</h2><p>{fmt(surface.dx)} × {fmt(surface.dy)} m · {valid.length} {t("hücre","cells")} · {surface.source.label}</p></div>
      <div className="physics-scrubber"><label htmlFor="physics-model-hour">{t("Model saati","Model hour")}</label>
        <output htmlFor="physics-model-hour">{hour} / {input.hours} · {date}</output>
        <input id="physics-model-hour" type="range" min="0" max={input.hours} value={hour}
          onChange={event=>setHour(Number(event.target.value))}/></div>
      <button className="secondary" type="button" onClick={()=>{if(hour===input.hours)setHour(0);play(!playing);}}>
        {playing?t("Duraklat","Pause"):t("Oynat","Play")}</button>
    </div>
    {!current&&<p role="status">{t("Bu çalışma önceki parsel sınırına ait.","This run uses a previous field boundary.")}</p>}
    <div className="physics-toolbar">
      <label>{t("Renk katmanı","Color layer")}<select value={metric} onChange={event=>setMetric(event.target.value)}>
        <option value="pond">{t("Yüzeydeki su","Surface water")}</option><option value="deficit">{t("Kök su açığı","Root-zone deficit")}</option>
      </select></label>
      <label>{t("Bakış açısı","Camera angle")}<input type="range" min="0" max="360" value={azimuth} onChange={event=>turn(Number(event.target.value))}/></label>
      <button type="button" className="secondary" aria-pressed={flat} onClick={()=>setFlat(!flat)}>
        {flat?t("3D arazi","3D terrain"):t("Üstten görünüm","Top view")}</button>
      <span>{metric==="pond"?t("Uydu zemini · mavi göllenme, açık mavi akış","Aerial base · blue ponding, light blue flow"):t("Yeşil · düşük açık / Turuncu · yüksek açık","Green · low deficit / Orange · high deficit")}</span>
    </div>
    <div className="physics-pair">{frames.map((frame,i)=><article key={i} className="physics-scene">
      <header><h3>{i===0?t("A · İlk plan","A · First plan"):t("B · İkinci plan","B · Second plan")}</h3>
        <span>{fmt(input.plans[i].mm)} mm</span></header>
      <TerrainScene {...{surface,frame,metric,azimuth,flat}} geometry={current?field.geometry:undefined} topology={result.topology} cameraPose={cameraPose} onCamera={setCameraPose} capacity={result.capacity} selected={selected} onSelect={setSelected}
        label={i===0?t("A planının 3D arazisi","Plan A 3D terrain"):t("B planının 3D arazisi","Plan B 3D terrain")}/>
      <SoilSection {...{surface,frame,selected}} layers={input.layers}/>
    </article>)}</div>
    <section className="physics-box physics-point">
      <h2>{t("Seçili hücre ve kaynakları","Selected cell and sources")}</h2>
      <label>{t("Hücre","Cell")}<select value={selected} onChange={event=>setSelected(Number(event.target.value))}>
        {valid.map(i=><option key={i} value={i}>{i+1} · {surface.cells[i].lat.toFixed(5)}, {surface.cells[i].lon.toFixed(5)}</option>)}
      </select></label>
      <dl className="physics-numbers">
        <div><dt>{t("Yükseklik","Elevation")}</dt><dd>{fmt(cell.elevation)} m</dd></div>
        <div><dt>{t("Eğim","Slope")}</dt><dd>%{fmt(route.slopePct)}</dd></div>
        <div><dt>{t("Akış yönü","Flow bearing")}</dt><dd>{route.bearing!==null?fmt(route.bearing,0)+"°":route.target===-1?t("Sınır çıkışı","Boundary outlet"):t("Kapalı / belirsiz","Closed / uncertain")}</dd></div>
        <div><dt>{t("Çukur derinliği","Depression depth")}</dt><dd>{route.depressionMm===null?"—":fmt(route.depressionMm)+" mm"}</dd></div>
      </dl>
      <p>{frames.map((frame,i)=>(i?"B":"A")+" · "+t("Yüzey ","Surface ")+fmt(frame.pond[selected])+" mm · "+t("Kök açığı ","Root deficit ")+fmt(frame.deficit[selected])+" mm").join(" / ")}</p>
      <p>{t("Kaynak pikseli","Source pixel")} {fmt(surface.source.sampleM)} m · {surface.source.nativeM===null?t("Yerel DEM üretim çözünürlüğü bilinmiyor.","Local DEM production resolution is unknown."):
        t("DTM doğal çözünürlük ","Native DTM resolution ")+fmt(surface.source.nativeM)+" m."}
        {" "}{record.manifest.initialSource?t("Başlangıç nemi: ","Initial moisture: ")+record.manifest.initialSource.label:
          t("Başlangıç nemi katman girdilerinden alındı.","Initial moisture comes from the layer inputs.")}</p>
      {current&&<button className="secondary" onClick={()=>onNavigate("assistant",field.id,{
        assistantContext:{screen:"physics-twin",physics:{id:record.id,cell:selected,hour}},
      })}>{t("Bu noktayı Filiz ile incele","Review this point with Filiz")}</button>}
      <details><summary>{t("Kaynak sürümleri ve çalışma özeti","Source versions and run digests")}</summary>
        <small>{record.manifest.method} · {record.resultDigest}</small>
        <ul>{surface.source.versions.map(v=><li key={v}>{v}</li>)}</ul>
      </details>
    </section>
    <section className="physics-box">
      <h2>{t("Saatlik su bütçesi","Hourly water budget")}</h2>
      <p>{t("Akışlar seçilen saate, depolar saat sonuna aittir. Hacimler m³ olarak gösterilir.","Flows are for the selected hour and stores are for its end. Volumes are shown in m³.")}</p>
      <div className="physics-table"><table><thead><tr><th>{t("Bileşen","Component")}</th><th>A</th><th>B</th></tr></thead><tbody>
        {budgetKeys.map(([key,tr,en])=><tr key={key}><th scope="row">{t(tr,en)}</th>{frames.map((frame,i)=><td key={i}>{fmt(frame.budget[key],3)}</td>)}</tr>)}
        <tr><th>{t("Denge kalanı (m³)","Balance residual (m³)")}</th>{frames.map((frame,i)=><td key={i}>{frame.budget.residual.toExponential(2)}</td>)}</tr>
        <tr><th>{t("En büyük saatlik hata (mm)","Maximum hourly error (mm)")}</th>{result.runs.map((run,i)=><td key={i}>{run.worstMm.toExponential(2)}</td>)}</tr>
        </tbody></table></div>
    </section>
    <section className="physics-box">
      <h2>{t("Saha ölçümüyle kıyas","Field observation comparison")}</h2>
      {!result.runs[0].validation.length?<p>{t("Bu zaman aralığında kök derinliğini kesintisiz kapsayan saha kaydı bulunamadı.","No eligible continuous root-depth observation matched this period.")}</p>:
        <div className="physics-table"><table><thead><tr><th>{t("Gün","Date")}</th><th>{t("Ölçülen açık","Observed deficit")}</th><th>{t("A · hata","A · error")}</th><th>{t("B · hata","B · error")}</th></tr></thead>
          <tbody>{result.runs[0].validation.map((row,i)=><tr key={row.id+row.date}><th scope="row">{row.date}</th><td>{fmt(row.observed)} mm</td>
            <td>{fmt(row.error)} mm</td><td>{fmt(result.runs[1].validation[i].error)} mm</td></tr>)}</tbody></table></div>}
    </section>
  </section>;
}
function ParcelTwin({field,archiveId,onNavigate}){
  const [overview,setOverview]=useState(null),[study,setStudy]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const root="v1/fields/"+field.id+"/physics-twin";
  useEffect(()=>{
    const controller=new AbortController();
    setStudy(null);
    async function load(){
      try {
        const value=await api(root,undefined,undefined,{signal:controller.signal});
        if(controller.signal.aborted)return;
        setOverview(value);
        const latest=archiveId||value.archive.find(row=>row.geometry===value.geometry)?.id;
        if(latest){
          const saved=await api(root+"/"+latest,undefined,undefined,{signal:controller.signal});
          if(!controller.signal.aborted)setStudy(saved);
        }
      } catch(e){if(!controller.signal.aborted)setError(e.message);}
    }
    load();
    return ()=>controller.abort();
  },[root,archiveId]);
  async function run(input){
    setBusy(true);setError("");
    try{
      const value=await api(root,input,"POST");
      setStudy(value);
      setOverview(await api(root));
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <>
    {error&&<p className="physics-error" role="alert">{error}</p>}
    {!overview&&!error&&<p role="status">{t("Arazi ve saha kayıtları okunuyor…","Reading terrain and field records…")}</p>}
    {study&&<Results key={study.record.id} {...{study,field,onNavigate}}/>}
    {overview?.canRun&&<StudyForm {...{overview,busy}} onRun={run}/>}
    {overview&&!overview.canRun&&<p>{t("Yeni senaryo başlatmak için hesaplama yetkisi gerekir.","Calculation permission is required to start a new scenario.")}</p>}
    {overview?.archive.length>0&&<details className="physics-box"><summary>{t("Kayıtlı çalışmalar","Archived runs")}</summary>
      <ul>{overview.archive.map(row=><li key={row.id}><button type="button" className="text-button"
        onClick={()=>onNavigate("physics-twin",field.id,{analysis:row.id})}>{row.start} · {row.id.slice(0,8)}</button></li>)}</ul>
    </details>}
  </>;
}
export default function PhysicsTwin({fields,location,onNavigate}){
  const eligible=fields.filter(field=>field.geometry&&(!field.demo || canShowDesktopDemoArchive()));
  const field=eligible.find(f=>f.id===location.field)??(!location.field?eligible[0]:null);
  return <div className="physics-twin">
    <header className="physics-hero">
      <div><h1>{t("4D Fizik İkizi","4D Physics Twin")}</h1>
        <p>{t("Yağış ve iki sulama planının yüzeyde ve kök bölgesinde bıraktığı izi saat saat izle.","Follow rainfall and two irrigation plans through the surface and root zone, hour by hour.")}</p></div>
    </header>
    {field?<ParcelTwin key={field.id} {...{field,onNavigate}} archiveId={location.analysis}/>:
      <p>{t("Sınırı kayıtlı bir işletme parseli seç.","Choose a workspace parcel with a saved boundary.")}</p>}
  </div>;
}
