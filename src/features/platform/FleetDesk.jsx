import { Tractor, Navigation, RadioTower, Droplets, Truck, Clock3, Sprout, Ruler, BatteryCharging } from "lucide-react";
import ChoiceRail from "../../components/ui/ChoiceRail";
import {canShowDesktopDemoArchive} from "./desktopDemoArchive.js";
import {useEffect,useState} from "react";
import {api,apiBinary} from "../../api";
import {getLocale} from "../../i18n/locale";
import FleetTimeline,{operationLabel} from "./FleetTimeline";
import "./fleet-desk.css";

const t=(tr,en)=>getLocale()==="tr"?tr:en;
const kinds={
  survey_drone:["Keşif drone’u","Survey drone"],spray_drone:["İlaçlama drone’u","Spray drone"],
  tractor:["Traktör","Tractor"],rover:["Otonom yer aracı","Ground rover"],pivot:["Pivot","Pivot"],
};
const names={field:["Parsel","Parcel"],recipe:["2A Reçete","2A prescription"],scout:["3.2 Keşif","3.2 scout"],physics:["4.1 Fizik İkizi","4.1 Physics Twin"]};
const measures=[
  ["areaPerHour","İş kapasitesi (ha/saat)","Work rate (ha/hour)",4,.001,10000,.001],
  ["waterTank","Su kapasitesi (m³)","Water capacity (m³)",20,0,1000000,.01],
  ["waterFlow","Su debisi (m³/saat)","Water flow (m³/hour)",60,0,1000000,.01],
  ["liquidTank","Sıvı kapasitesi (L)","Liquid capacity (L)",60,0,1000000,.01],
  ["liquidFlow","Sıvı debisi (L/saat)","Liquid flow (L/hour)",80,0,1000000,.01],
  ["energyCapacity","Enerji kapasitesi","Energy capacity",15,.001,10000,.001],
  ["reserve","Enerji rezervi","Energy reserve",2,0,1000000,.001],
  ["drainPerHour","Saatlik enerji tüketimi","Energy per hour",5,.001,10000,.001],
  ["transit","Tek yön transfer (dk)","One-way transit (min)",4,0,180,1],
  ["service","Dolum / şarj (dk)","Refill / charge (min)",12,1,360,1],
  ["maxWind","Rüzgâr sınırı (m/sn)","Wind limit (m/s)",8,0,80,.1],
  ["maxRain","Yağış sınırı (mm/saat)","Rain limit (mm/hour)",0,0,100,.1],
];
const number=(form,name)=>Number(form.get(name));
const ktitle=kind=>t(...kinds[kind]);
const getStart=()=>new Date(Date.now()+3600000).toLocaleString("sv-SE").replace(" ","T").slice(0,16);

function Num({label,name,value=0,min=0,max=1000000,step=1,disabled}){
  return <label>{label}<input type="number" required name={name} defaultValue={value} {...{min,max,step,disabled}}/></label>;
}
function AssetEditor({fields,asset,onSave,busy}){
  const [kind,setKind]=useState(asset?.kind??"tractor");
  return <form className="fleet-editor" onSubmit={event=>{
    event.preventDefault();
    const f=new FormData(event.currentTarget),picked=f.getAll("fields");
    if(kind==="pivot"&&!picked.length){
      event.currentTarget.elements.fields.setCustomValidity(t("Pivot parselini seç.","Select the pivot parcel."));
      event.currentTarget.reportValidity();return;
    }
    const values=Object.fromEntries(measures.map(([key])=>[key,key==="transit"&&kind==="pivot"?0:number(f,key)]));
    onSave({...(asset?{id:asset.id,expected:asset.version}:{}),data:{...values,kind,name:f.get("name"),energyUnit:f.get("energyUnit"),
      fields:picked,availability:f.get("availability"),enabled:f.has("enabled")&&f.get("availability")==="available"}});
  }}>
    <div className="fleet-grid">
      <label>{t("Araç adı","Vehicle name")}<input name="name" minLength={2} maxLength={80} required defaultValue={asset?.name}/></label>
      <ChoiceRail label={t("Araç türü","Vehicle type")} value={kind} onChange={setKind}
        options={Object.keys(kinds).map(id=>({id,label:ktitle(id),icon:vehicleIcons[id]}))}/>

      <label>{t("Enerji birimi","Energy unit")}<select name="energyUnit" defaultValue={asset?.energyUnit??"L"}><option>L</option><option>kWh</option></select></label>
      <label>{t("İzinli parseller","Authorized parcels")}
        <select name="fields" key={kind==="pivot"?"single":"multiple"} multiple={kind!=="pivot"} required={kind==="pivot"}
          defaultValue={kind==="pivot"?asset?.fields[0]??fields[0]?.id:asset?.fields??[]} onChange={event=>event.currentTarget.setCustomValidity("")}>
          {fields.map(field=><option key={field.id} value={field.id}>{field.name}</option>)}
        </select>
      </label>
    </div>
    <div className="fleet-grid">{measures.map(([key,tr,en,value,min,max,step])=><Num name={key} key={key} label={t(tr,en)}
      value={asset?.[key]??value} {...{min,max,step}} disabled={key==="transit"&&kind==="pivot"}/>)}</div>
    <label>Uygunluk<select name="availability" defaultValue={asset?.availability??"available"}><option value="available">Kullanılabilir</option><option value="maintenance">Bakımda</option><option value="fault">Arızalı</option></select></label><label className="fleet-check"><input type="checkbox" name="enabled" defaultChecked={asset?.enabled??true}/>
      {t("Araç planlamaya açık","Available for planning")}</label>
    <button className="primary" disabled={busy}>{t("Aracı kaydet","Save vehicle")}</button>
  </form>;
}
function TargetEditor({fields,preferred,index,report,onRemove}){
  const [field,setField]=useState(preferred),[options,setOptions]=useState([]),[choice,select]=useState("field"),[manual,setManual]=useState("inspect");
  const [error,setError]=useState("");
  useEffect(()=>{
    if(!field)return;
    const controller=new AbortController();
    api("v1/fleet/fields/"+field,undefined,undefined,{signal:controller.signal})
      .then(data=>setOptions(data.items)).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[field]);
  const item=options.find(o=>o.source+"/"+o.reference+"/"+o.entry===choice);
  const operation=item?.operation??manual;
  useEffect(()=>report(index,{field,source:item?.source??"field",reference:item?.reference,entry:item?.entry,operation}),[field,item,operation,index,report]);
  return <fieldset>
    <legend>{t("Hedef","Target")} {index+1}</legend>
    <div className="fleet-grid">
      <label>{t("Parsel","Parcel")}<select value={field} onChange={event=>{setOptions([]);select("field");setError("");setField(event.target.value);}}>
        {fields.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      <label>{t("Hedef kaynağı","Target source")}<select value={choice} onChange={event=>select(event.target.value)}>
        <option value="field">{t("Parsel sınırı","Parcel boundary")}</option>
        {options.map(o=><option key={o.source+o.reference+o.entry} value={o.source+"/"+o.reference+"/"+o.entry}>{t(...names[o.source])} · {o.name}</option>)}
      </select></label>
      {item?<label>{t("Kaynak işi","Source task")}<span>{operationLabel(operation)} · {item.areaHa.toFixed(3)} ha</span></label>:
        <label>{t("İş türü","Task type")}<select value={manual} onChange={event=>setManual(event.target.value)}>
          {["inspect","water","protect"].map(op=><option key={op} value={op}>{operationLabel(op)}</option>)}</select></label>}
      {operation==="water"&&(!item?<Num label={t("İstenen su (m³)","Requested water (m³)")} name={"water"+index} value={10} step={.01}/>:
        <label>{t("Reçetedeki su","Prescription water")}<span>{item.waterM3??"—"} m³</span></label>)}
      {operation==="protect"&&<Num label={t("Operatörün verdiği sıvı miktarı (L)","Operator-entered liquid quantity (L)")} name={"liquid"+index} value={10} step={.01}/>}
      <Num label={t("Öncelik (1–5)","Priority (1–5)")} name={"priority"+index} value={3} min={1} max={5}/>
    </div>
    {error&&<p role="alert">{error}</p>}
    {onRemove&&<button type="button" className="text-button" onClick={onRemove}>{t("Hedefi kaldır","Remove target")}</button>}
  </fieldset>;
}
function IntentEditor({fields,preferred,assets,busy,onCompile}){
  const [parts,setParts]=useState([0]),[extra,setExtra]=useState(0),[horizon,setHorizon]=useState(360);
  const [targets,setTargets]=useState({});
  function report(index,target){setTargets(values=>{
    const before=values[index];
    return before&&Object.keys(target).every(key=>before[key]===target[key])?values:{...values,[index]:target};
  });}
  return <form className="fleet-sheet fleet-editor" onSubmit={event=>{
    event.preventDefault();const f=new FormData(event.currentTarget);
    const weather=Array.from({length:extra+1},(_,i)=>({from:number(f,"from"+i),to:number(f,"to"+i),wind:number(f,"wind"+i),rain:number(f,"rain"+i)}));
    onCompile({assets:f.getAll("asset"),intent:{title:f.get("title"),start:new Date(String(f.get("start"))).toISOString(),minutes:horizon,
      waterM3:number(f,"totalWater"),liquidL:number(f,"totalLiquid"),weather,targets:parts.map((_,i)=>({...targets[i],
        waterM3:number(f,"water"+i),liquidL:number(f,"liquid"+i),priority:number(f,"priority"+i)}))}});
  }}>
    <h2>{t("Niyet ve kısıtlar","Intent and constraints")}</h2>
    <div className="fleet-grid">
      <label>{t("Operasyon hedefi","Operation objective")}<input name="title" required minLength={3} maxLength={120}
        placeholder={t("Yağmurdan önce seçili parselleri kontrol et","Inspect the selected parcels before rain")}/></label>
      <label>{t("Başlangıç","Start time")}<input type="datetime-local" name="start" defaultValue={getStart()} required/></label>
      <label>{t("Süre / son tarih (dk)","Duration / deadline (min)")}<input type="number" min="15" max="10080" value={horizon}
        required onChange={event=>setHorizon(Number(event.target.value))}/></label>
      <Num label={t("Su bütçesi (m³)","Water budget (m³)")} name="totalWater" value={120} step={.01}/>
      <Num label={t("Sıvı bütçesi (L)","Liquid budget (L)")} name="totalLiquid" value={200} step={.01}/>
    </div>
    <fieldset><legend>{t("Bu provaya katılan araçlar","Vehicles in this rehearsal")}</legend>
      <div className="fleet-assets-pick">{assets.filter(a=>a.enabled).map((a,i)=><label key={a.id} className="fleet-check">
        <input type="checkbox" name="asset" value={a.id} defaultChecked={i<16}/>{a.name} · {ktitle(a.kind)}</label>)}</div>
    </fieldset>
    <details open><summary>{t("Hava pencereleri (senaryo girdisi)","Weather windows (scenario input)")}</summary>
      {Array.from({length:extra+1},(_,i)=><div className="fleet-grid fleet-weather-row" key={i}>
        <Num label={t("İlk dakika","From minute")} name={"from"+i} value={i?120:0} max={horizon}/>
        {i===0&&extra===0?<label>{t("Son dakika","To minute")}<input type="number" name="to0" value={horizon} readOnly/></label>:
          <Num label={t("Son dakika","To minute")} name={"to"+i} value={horizon} max={horizon}/>}
        <Num label={t("Rüzgâr (m/sn)","Wind (m/s)")} name={"wind"+i} value={4} max={80} step={.1}/>
        <Num label={t("Yağış (mm/saat)","Rain (mm/hour)")} name={"rain"+i} max={100} step={.1}/>
      </div>)}
      <div className="fleet-actions">{extra<7&&<button type="button" className="text-button" onClick={()=>setExtra(extra+1)}>{t("Hava penceresi ekle","Add weather window")}</button>}
        {extra>0&&<button type="button" className="text-button" onClick={()=>setExtra(extra-1)}>{t("Son hava penceresini kaldır","Remove last weather window")}</button>}</div>
    </details>
    {parts.map((key,index)=><TargetEditor key={key} {...{fields,preferred,index,report}}
      onRemove={parts.length>1?()=>setParts(parts.filter(item=>item!==key)):undefined}/>)}
    <div className="fleet-actions">
      {parts.length<20&&<button type="button" className="secondary" onClick={()=>setParts([...parts,Math.max(...parts)+1])}>{t("Hedef ekle","Add target")}</button>}
      <button className="primary" disabled={busy}>{t("Görev planını derle","Compile task plan")}</button>
    </div>
  </form>;
}
function IncidentEditor({record,busy,onReplan}){
  const [kind,setKind]=useState("failure");
  const {manifest,result}=record,max=manifest.intent.minutes;
  const next=result.segments.find(s=>s.state==="scheduled"),minute=Math.min(max-1,Math.max(result.minute,(next?.workFrom??result.minute)+2));
  return <form className="fleet-sheet fleet-editor" onSubmit={event=>{
    event.preventDefault();
    const f=new FormData(event.currentTarget),at=number(f,"minute"),asset=f.get("asset");
    onReplan(kind==="weather"?{kind,at,until:number(f,"until"),wind:number(f,"wind"),rain:number(f,"rain")}:
      kind==="battery"?{kind,at,asset,remaining:number(f,"remaining")}:{kind,at,asset});
  }}>
    <h2>{t("Operasyon sırasında yeniden planla","Mid-mission replanning")}</h2>
    <div className="fleet-grid">
      <label>{t("Simüle olay","Simulated incident")}<select value={kind} onChange={e=>setKind(e.target.value)}>
        <option value="failure">{t("Araç arızası","Vehicle failure")}</option>
        <option value="battery">{t("Enerji düşüşü","Energy drop")}</option>
        <option value="weather">{t("Rüzgâr veya yağış","Wind or rain")}</option>
      </select></label>
      <Num label={t("Olay dakikası","Incident minute")} name="minute" value={minute} min={result.minute} max={max-1}/>
      {kind!=="weather"&&<label>{t("Etkilenen araç","Affected vehicle")}<select name="asset" defaultValue={next?.asset??manifest.assets[0]?.id}>
        {manifest.assets.map(a=><option key={a.id} value={a.id}>{a.name} · {a.energyUnit}</option>)}</select></label>}
      {kind==="battery"&&<Num label={t("Kalan enerji · araç birimi","Remaining energy · vehicle unit")} name="remaining" step={.01}/>}
      {kind==="weather"&&<>
        <Num label={t("Havanın düzeleceği dakika","Weather change ends at minute")} name="until" value={Math.min(max,minute+40)} min={1} max={max}/>
        <Num label={t("Yeni rüzgâr (m/sn)","New wind (m/s)")} name="wind" value={14} max={80} step={.1}/>
        <Num label={t("Yeni yağış (mm/saat)","New rain (mm/hour)")} name="rain" value={2} max={100} step={.1}/>
      </>}
    </div>
    <button className="primary" disabled={busy}>{t("Olayı simüle et ve yeniden planla","Simulate incident and replan")}</button>
  </form>;
}
async function download(url,name){
  const blob=await apiBinary(url),link=document.createElement("a");
  const file=URL.createObjectURL(blob);link.href=file;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(file),3000);
}
const vehicleIcons={survey_drone:Navigation,spray_drone:RadioTower,tractor:Tractor,rover:Truck,pivot:Droplets};
const availabilityLabels={available:["Kullanılabilir","Available"],maintenance:["Bakımda","Maintenance"],fault:["Arızalı","Fault"]};
const fleetNumber=value=>Number(value??0).toLocaleString(getLocale(),{maximumFractionDigits:2});
function VehicleCard({asset:a,edit}) {
  const Icon=vehicleIcons[a.kind]??Truck;
  const format=(value,unit)=>fleetNumber(value)+" "+unit;
  const payload=a.kind==="survey_drone"?[BatteryCharging,t("Enerji kapasitesi","Energy capacity"),format(a.energyCapacity,a.energyUnit)]:
    a.kind==="spray_drone"?[Droplets,t("Sıvı tankı","Liquid tank"),format(a.liquidTank,"L")]:
    a.kind==="pivot"?[Droplets,t("Su debisi","Water flow"),format(a.waterFlow,"m³/sa")]:
    a.kind==="tractor"?[Sprout,t("Sıvı uygulama debisi","Application flow"),format(a.liquidFlow,"L/sa")]:
    [Ruler,t("Hava rüzgâr sınırı","Wind limit"),format(a.maxWind,"m/sn")];
  const rows=[[Ruler,t("İş kapasitesi","Work rate"),format(a.areaPerHour,"ha/sa")],payload,[Clock3,t("Servis süresi","Service time"),format(a.service,"dk")]];
  return <article className="fleet-vehicle-card" data-kind={a.kind}>
    <div className="fleet-asset-top"><span className="fleet-asset-icon"><Icon size={28} strokeWidth={1.6}/></span>
      <div><small>{ktitle(a.kind)}</small><strong>{a.name}</strong></div>
      <span className="fleet-asset-state" data-active={a.enabled&&a.availability==="available"}>{a.enabled?t(...(availabilityLabels[a.availability]??availabilityLabels.available)):t("Devre dışı","Disabled")}</span>
    </div>
    <dl>{rows.map(([Symbol,label,value])=><div key={label}><dt><Symbol size={14} aria-hidden="true"/>{label}</dt><dd>{value}</dd></div>)}</dl>
    {edit&&<button type="button" className="text-button" onClick={edit}>{t("Düzenle","Edit")}</button>}
  </article>;
}

export default function FleetDesk({fields,location}){
  const choices=fields.filter(f=>f.geometry&&(!f.demo || canShowDesktopDemoArchive())),preferred=choices.find(f=>f.id===location.field)?.id??choices[0]?.id;
  const [data,setData]=useState(null),[selected,select]=useState(null),[edit,setEdit]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    api("v1/fleet",undefined,undefined,{signal:controller.signal}).then(setData).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[]);
  async function action(work){
    setError("");setBusy(true);
    try{await work();}catch(e){setError(e.message);}finally{setBusy(false);}
  }
  const compile=body=>action(async()=>{select(await api("v1/fleet/plans",body,"POST"));setData(await api("v1/fleet"));});
  return <div className="fleet-desk">
    <header className="fleet-hero"><div><h1>{t("Filo İşletim Sistemi","Fleet Operations")}</h1>
      <p>{t("İş hedefini, bütçeyi ve hava sınırlarını gir. Araçların iş, transfer ve dolum zamanlarını aynı provada gör.",
        "Set your objective, budget and weather limits. Review work, transit and replenishment in one rehearsal.")}</p></div>
      <strong>{t("Planlama ve simülasyon","Planning and rehearsal")}</strong></header>
    {error&&<p role="alert" className="fleet-error">{error}</p>}
    {!data&&!error&&<p role="status">{t("Filo envanteri okunuyor…","Reading fleet inventory…")}</p>}
    {data&&<>
      <section className="fleet-sheet fleet-inventory">
        <header><h2>{t("Filo envanteri","Fleet inventory")}</h2><p>{data.assets.filter(x=>x.enabled).length} {t("planlanabilir araç","available vehicles")}</p></header>
        <div className="fleet-capacity-summary"><div><b>{data.assets.length}</b><span>{t("Kayıtlı araç","Registered vehicles")}</span></div><div><b>{data.assets.filter(a=>a.enabled).length}</b><span>{t("Etkin araç","Active vehicles")}</span></div><div><b>{data.items.length}</b><span>{t("Kayıtlı plan","Saved plans")}</span></div></div>
        {!data.assets.length&&<div className="fleet-empty-inventory"><figure className="fleet-editorial-photo"><img src="/visuals/workspace-quality/fleet.webp" alt={t("Temsili tarım makinesi","Illustrative farm vehicle")}/><figcaption>{t("Temsili görsel","Illustration")}</figcaption></figure><div><h3>{t("Filo envanterini oluştur","Build your fleet inventory")}</h3><p>{t("Tanımladığın araçların iş kapasitesi, dolum süreleri ve çalışma sınırları görev planlayıcısında kullanılır.","The work rate, replenishment interval and operating limits of registered vehicles feed the mission planner.")}</p></div></div>}
        <div className="fleet-cards">{data.assets.map(asset=><VehicleCard key={asset.id} asset={asset} edit={data.canManage?()=>setEdit(asset):null}/>)}</div>
        {data.canManage&&<details open={edit?true:undefined} onToggle={event=>{if(!event.currentTarget.open)setEdit(null);}}>
          <summary>{t("Filo aracı ekle veya düzenle","Add or edit a fleet vehicle")}</summary>
          <AssetEditor key={edit?.id??"new"} fields={choices} asset={edit} busy={busy} onSave={cmd=>action(async()=>{
            await api("v1/fleet/assets",cmd,"POST");setData(await api("v1/fleet"));setEdit(null);
          })}/>
        </details>}
      </section>
      {data.canPlan&&preferred&&data.assets.some(a=>a.enabled)?
        <IntentEditor fields={choices} assets={data.assets} {...{preferred,busy}} onCompile={compile}/>:
        <p>{t("Plan için sınırı kayıtlı parsel, etkin araç ve hesaplama yetkisi gerekli.","Planning needs a saved parcel boundary, an active vehicle and calculation access.")}</p>}
      {data.items.length>0&&<details className="fleet-sheet"><summary>{t("Arşiv ve plan sürümleri","Plan archive and versions")}</summary>
        <ul>{data.items.map(item=><li key={item.id}><button className="text-button" type="button"
          onClick={()=>action(async()=>select(await api("v1/fleet/plans/"+item.id)))}>{item.title}</button></li>)}</ul>
      </details>}
      {selected&&<>
        <FleetTimeline key={"timeline:"+selected.id} record={selected}
          onExport={()=>action(()=>download("v1/fleet/plans/"+selected.id+"/export","agromax-filo-prova.json"))}
          onRecipe={target=>action(()=>download("v1/fields/"+target.field+"/application-plans/"+target.reference+"/report?format=geojson","agromax-onayli-recete.geojson"))}/>
        {data.canPlan&&(selected.result.state==="scheduled"||selected.result.events.length>0)&&<IncidentEditor key={"incident:"+selected.id}
          record={selected} busy={busy} onReplan={incident=>action(async()=>{
            select(await api("v1/fleet/plans/"+selected.id+"/replan",incident,"POST"));setData(await api("v1/fleet"));
          })}/>}
      </>}
    </>}
  </div>;
}
