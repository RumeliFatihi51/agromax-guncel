import ChoiceRail from "../../components/ui/ChoiceRail";
import FileIntake from "../../components/ui/FileIntake";
import { formatTry } from "../../i18n/currency.js";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { CalendarDays, ClipboardCheck, Radio, Sparkles, MapPin, CloudRain, ArrowUpRight, WifiOff } from "lucide-react";
import { api } from "../../api";
import VisionSignal from "../architect/VisionSignal";
import { cacheOperation, readOperationCopy, syncOperationCopy } from "../../sync/farm-offline";
import { translate as t } from "../../i18n/locale";
import "./farm-operations.css";

const LiveTelemetry=lazy(()=>import("../missions/LiveTelemetry"));
const FlightRehearsal=lazy(()=>import("../missions/FlightRehearsal"));
const endpoint = "v1/farm-operations";
const states = {draft:"Taslak",approved:"Onaylı",completed:"Tamamlandı",cancelled:"İptal"};
const kinds = {inspection:"Saha kontrolü",irrigation:"Sulama",drone:"Drone incelemesi",desk:"Kayıt kontrolü"};
const findings = {inconclusive:"Belirsiz",visible_difference:"Fark gözlendi",no_visible_difference:"Fark gözlenmedi",
  water_delivery_issue:"Su iletim sorunu görüldü",no_delivery_issue:"Su iletim sorunu görülmedi"};
const dayAdd=(day,n)=>new Date(Date.parse(day+"T12:00:00Z")+n*86400000).toISOString().slice(0,10);
const time = n => String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
const minute = str => Number(str.slice(0,2))*60+Number(str.slice(3,5));
const id = () => crypto.randomUUID().replaceAll("-","");
const number = (data,key) => data.get(key)===""?null:Number(data.get(key));
const show = (value,unit) => value==null?"—":unit==="₺"?formatTry(Number(value)):Number(value).toLocaleString(undefined,{maximumFractionDigits:2})+" "+unit;
const slotLabel = slot => slot.day+" · "+time(slot.start);

async function jpeg(file) {
  if (!file?.size) return null;
  if (!file.type.startsWith("image/") || file.size>18_000_000) throw new Error("En fazla 18 MB boyutunda bir fotoğraf seç.");
  const bitmap=await createImageBitmap(file);
  try {
    const ratio=Math.min(1,900/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(bitmap.width*ratio));
    canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
    canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);
    for(const quality of [.8,.6,.4,.22]) {
      const value=canvas.toDataURL("image/jpeg",quality);
      if(value.length<=200_000)return value;
    }
    throw new Error("Bu fotoğraf çok büyük. Daha küçük bir dosya seç.");
  } finally {bitmap.close();}
}

function DraftForm({board,field,study,earthRun,workType,create,busy,editing}) {
  const initial=editing?.plan;
  function submit(e) {
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    create({field:data.get("field"),...(study&&{study,point:workType.endsWith("-reference")?"reference":"target"}),...(earthRun&&{earthRun}),
      plan:{title:data.get("title"),kind:data.get("kind"),day:data.get("day"),start:minute(data.get("start")),
        minutes:Number(data.get("minutes")),team:data.get("team"),equipment:data.get("equipment"),
        priority:Number(data.get("priority")),dependency:data.get("dependency")||null,
        water:number(data,"water"),cost:number(data,"cost"),maxRain:number(data,"rain"),notes:data.get("notes")}});
  }
  return <form className="ops-form" onSubmit={submit}>
    <div className="ops-fields">
      <label className="ops-span">{t("İş adı")}<input name="title" maxLength={150} required defaultValue={initial?.title??(earthRun?t("Tarla Ağı saha kontrolü"):study?t("Discovery saha ölçümü"):"")}/></label>
      <label>{t("Parsel")}<select name="field" defaultValue={editing?.field_id||field||board.fields[0]?.id} disabled={!!editing} required>{board.fields.filter(item=>!(study||earthRun)||item.id===field).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>{t("İş türü")}<select name="kind" defaultValue={initial?.kind}>{Object.entries(kinds).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}</select></label>
      <ChoiceRail label={t("Öncelik")} name="priority" defaultValue={String(initial?.priority??(study?"3":"2"))}
        options={[{id:"1",label:t("Düşük")},{id:"2",label:t("Normal")},{id:"3",label:t("Yüksek")}]}/>

      <label>{t("Plan günü")}<input type="date" name="day" required defaultValue={initial?.day??board.today} min={board.today}/></label>
      <label>{t("Başlangıç")}<input type="time" name="start" required min="06:00" max="19:00" defaultValue={initial?time(initial.start):"09:00"}/></label>
      <label>{t("Süre (dk)")}<input type="number" name="minutes" required min="15" max="600" defaultValue={initial?.minutes??60}/></label>
      <label>{t("Ekip / sorumlu")}<input name="team" defaultValue={initial?.team} maxLength={150} required /></label>
      <label>{t("Ekipman")}<input name="equipment" defaultValue={initial?.equipment} maxLength={150} /></label>
      <label>{t("Bağlı iş")}<select name="dependency" defaultValue={initial?.dependency??""}><option value="">{t("Yok")}</option>{board.rows.filter(row=>row.id!==editing?.id&&row.state!=="cancelled"&&row.current).map(row=><option value={row.id} key={row.id}>{row.plan.title}</option>)}</select></label>
      <label>{t("Planlanan su (m³)")}<input name="water" defaultValue={initial?.water??""} type="number" min="0" step=".01"/></label>
      <label>{t("Planlanan maliyet (₺)")}<input name="cost" defaultValue={initial?.cost??""} type="number" min="0" step=".01"/></label>
      <label>{t("Yağış sınırı (mm/gün)")}<input name="rain" defaultValue={initial?.maxRain??""} type="number" min="0" step=".1"/></label>
      <label className="ops-span">{t("Kontrol notu")}<textarea name="notes" defaultValue={initial?.notes} rows="2" maxLength={2000}/></label>
    </div>
    <button className="primary" disabled={busy||!board.fields.length}>{t(editing?"Taslağı güncelle":"Taslağı oluştur")}</button>
  </form>;
}

function ObservationForm({today,onSave,busy}) {
  async function submit(e) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    await onSave(async()=>({
      observedOn:data.get("day"),observation:data.get("observation"),finding:data.get("finding"),
      minutes:number(data,"minutes"),water:number(data,"water"),cost:number(data,"cost"),
      moisture:number(data,"moisture"),depthCm:number(data,"depth"),
      checklist:{site:data.has("site"),measurement:data.has("measurement")},photo:await jpeg(data.get("photo")),
    }));
  }
  return <form className="ops-form" onSubmit={submit}>
    <div className="ops-fields">
      <label>{t("Gözlem tarihi")}<input name="day" type="date" defaultValue={today} max={today} required/></label>
      <label>{t("Sahada ne görüldü?")}<select name="finding">{Object.entries(findings).map(([key,label])=><option value={key} key={key}>{t(label)}</option>)}</select></label>
      <label>{t("Gerçek süre (dk)")}<input type="number" name="minutes" min="0" step="1"/></label>
      <label>{t("Gerçek su (m³)")}<input type="number" name="water" min="0" step=".01"/></label>
      <label>{t("Gerçek maliyet (₺)")}<input type="number" name="cost" min="0" step=".01"/></label>
      <label>{t("Toprak nemi (%)")}<input type="number" name="moisture" min="0" max="100" step=".1"/></label>
      <label>{t("Derinlik (cm)")}<input type="number" name="depth" min="1" max="300" step=".1"/></label>
      <label className="workflow-confirm"><input type="checkbox" name="site"/>{t("Konum kontrol edildi")}</label>
      <label className="workflow-confirm"><input type="checkbox" name="measurement"/>{t("Ölçüm alındı")}</label>
      <label className="ops-span">{t("Saha gözlemi")}<textarea name="observation" minLength={8} maxLength={750} required rows={3}/></label>
      <FileIntake className="ops-span" label={t("Saha fotoğrafı")} hint={t("Saha fotoğrafını seç")} kind="image" name="photo" accept="image/*"/>
    </div>
    <button className="primary" disabled={busy}>{t("Saha sonucunu kaydet")}</button>
  </form>;
}

function DroneReadiness({field,onNavigate}) {
  const [data,setData]=useState(null);
  const [device,setDevice]=useState("");
  const [telemetry,setTelemetry]=useState(null);
  const [telemetryOpen,setTelemetryOpen]=useState(false);
  const [replay,setReplay]=useState("");
  useEffect(()=>{
    if(!field)return;
    const ctl=new AbortController();
    const get=path=>api(path,undefined,"GET",{signal:ctl.signal});
    Promise.allSettled([get("platform/fields/"+field.id),get("v1/fields/"+field.id+"/flight-rehearsals")]).then(([bundle,archive])=>{
      if(!ctl.signal.aborted)setData({profiles:bundle.status==="fulfilled"?(bundle.value.records??[]).filter(row=>row.kind==="drone"):[],
        profilesAvailable:bundle.status==="fulfilled",context:bundle.status==="fulfilled"?bundle.value.context:null,archive:archive.status==="fulfilled"?archive.value:null});
    });
    return ()=>ctl.abort();
  },[field]);
  if(!field)return <p className="ops-empty">{t("Önce bir parsel seç.")}</p>;
  const profile=data?.profiles.find(item=>item.id===device);
  const run=data?.archive?.records?.[0];
  return <>
    <header><h2>{t("Drone hazırlığı")}</h2><p>{field.name} · {t("Cihaz profili, canlı durum ve prova")}</p></header>
    {!data?<p role="status">{t("Prova arşivi ve cihaz profilleri okunuyor…")}</p>:<>
      {data.profiles.length>0&&<label className="ops-form">{t("Cihaz profili")} <select value={device} onChange={e=>setDevice(e.target.value)}><option value="">{t("Profil seç")}</option>{data.profiles.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      <div className="ops-stats">
        <div className="ops-metric"><small>{t("Cihaz")}</small><b>{profile?.payload?.model||"—"}</b><small>{profile?.payload?.vendor?.toUpperCase()||t(data.profilesAvailable?"Profil seçilmedi":"Profil kaynağı açılamadı")}</small></div>
        <div className="ops-metric"><small>{t("Canlı bağlantı")}</small><b>{t(telemetry?.state==="ready"?"Sinyal alınıyor":telemetry?.state==="stale"?"Telemetri eski":"Doğrulanmadı")}</b><small>{telemetry?.position?.receivedAt?new Date(telemetry.position.receivedAt).toLocaleTimeString():t("Son konum paketi yok.")} · {t("Bakım kaydı doğrulanmadı.")}</small></div>
        <div className="ops-metric"><small>{t("Son prova")}</small><b>{run?t(run.state==="completed"?"Tamamlandı":"Kontrol et"):"—"}</b><small>{run?new Date(run.createdAt).toLocaleString():t(data.archive?.available?"Arşiv kaydı yok":"Yerel prova motoru erişilemedi")}</small></div>
      </div>
      {profile?.payload?.notes&&<p className="ops-source">{profile.payload.notes}</p>}
      <p>{t("Uyumluluk ve gerçek cihaz durumu QGroundControl’da doğrulanır.")}</p>
    </>}
    <details onToggle={event=>setTelemetryOpen(event.currentTarget.open)}><summary>{t("Canlı telemetriyi incele")}</summary>
      {telemetryOpen&&<Suspense fallback={<p>{t("Telemetri paneli açılıyor…")}</p>}><LiveTelemetry onSample={setTelemetry}/></Suspense>}
    </details>
    {run&&data.context?.field&&<div className="ops-actions"><button className="secondary" onClick={()=>setReplay(replay?"":run.id)}>{t(replay?"Provayı kapat":"Son provayı burada aç")}</button></div>}
    {replay&&data.context?.field&&<Suspense fallback={<p>{t("Uçuş provası açılıyor…")}</p>}>
      <FlightRehearsal key={replay} field={data.context.field} revision={data.context.geometryHash} canWrite={false} initialRun={replay}/>
    </Suspense>}
    <div className="ops-actions"><button className="primary" onClick={()=>onNavigate("flight",field.id)}>{t("Uçuş planı ve 3D prova")}</button>
      <button className="secondary" onClick={()=>onNavigate("drone-control",field.id)}>{t("Drone Kontrol’ü aç")}</button>
      <VisionSignal fieldId={field.id} onOpen={()=>onNavigate("vision",field.id)}/>
      <button className="secondary" onClick={()=>onNavigate("drones",field.id)}>{t("Cihaz kayıtları")}</button></div>
  </>;
}

export default function FarmOperations({workspace,userId,initialField,initialOperation,study,earthRun,workType,onNavigate}) {
  const [board,setBoard]=useState(null),[review,setReview]=useState(null),[detail,setDetail]=useState(null);
  const [editing,setEditing]=useState(null);
  const [tab,setTab]=useState((study||earthRun)&&workspace.role!=="viewer"?"draft":"agenda"),[selected,setSelected]=useState(initialOperation||""),[days,setDays]=useState(7);
  const [fieldFilter,setFieldFilter]=useState(initialField||""),[limits,setLimits]=useState({water:null,cost:null});
  const [error,setError]=useState(""),[status,setStatus]=useState(""),[busy,setBusy]=useState(false);
  const scope={user:userId,org:workspace.id};
  const canWrite=workspace.role!=="viewer";
  const reload=useCallback(async()=>{const next=await api(endpoint);setBoard(next);return next;},[]);
  useEffect(()=>{reload().catch(e=>setError(e.message));},[reload]);
  useEffect(()=>{
    const sync=()=>syncOperationCopy({user:userId,org:workspace.id}).then(result=>{
      if(!result.sent)return;
      setStatus(result.alternate?t("Gözlem eşitlendi ve karşılaştırma için ayrıca saklandı."):t("Çevrimdışı gözlem eşitlendi."));
      reload().catch(e=>setError(e.message));
      if(selected) api(endpoint+"/"+selected).then(setDetail).catch(e=>setError(e.message));
    }).catch(e=>setError(e.message));
    sync(); window.addEventListener("online",sync);
    return ()=>window.removeEventListener("online",sync);
  },[userId,workspace.id,reload,selected]);
  useEffect(()=>{
    if (!selected) return;
    const ctl=new AbortController();
    api(endpoint+"/"+selected,undefined,"GET",{signal:ctl.signal}).then(setDetail).catch(e=>{if(!ctl.signal.aborted)setError(e.message);});
    return ()=>ctl.abort();
  },[selected]);
  useEffect(()=>{if(initialOperation)setSelected(initialOperation);},[initialOperation]);
  async function run(action,success) {
    setBusy(true);setError("");setStatus("");
    try {const result=await action();if(success)setStatus(success);return result;}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  function change(action,data,message) {
    return run(async()=>{
      const result=await api(endpoint,{action,mutation:id(),...data});
      setSelected(result.row.id);
      setDetail(await api(endpoint+"/"+result.row.id));
      setTab("agenda");setEditing(null);setReview(null);
      await reload();
      if(result.alternate)setStatus(t("İşin sürümü değişti. Gözlem karşılaştırma için saklandı."));
      else setStatus(message);
    });
  }
  const row=detail?.row?.id===selected?board?.rows.find(item=>item.id===selected):null;
  const activeField=board?.fields.find(item=>item.id===(row?.field_id||fieldFilter))??board?.fields[0];
  const today=board?.today;
  const relevant = board?.rows.filter(item=>(!fieldFilter||item.field_id===fieldFilter) &&
    (item.plan.day<dayAdd(today,days)||item.id===selected)) ?? [];
  const planned=relevant.filter(item=>item.state==="approved");
  const closed=relevant.filter(item=>item.state==="completed");
  const warnings=review?.review.filter(item=>item.issues.length)??[];
  const score=review?.review.find(item=>item.id===row?.id);
  const outcomes=detail?.events.filter(event=>["observe","alternate","resolve"].includes(event.kind))??[];
  const final=outcomes.find(event=>event.kind!=="alternate")?.payload?.observation;
  const compare=(item,key,unit)=>[show(item.plan[key],unit),show(item.outcome?.[key],unit),
    item.outcome?.[key]==null||item.plan[key]==null?"—":show(item.outcome[key]-item.plan[key],unit)];
  const canSchedule=board?.canApprove&&row?.current&&["draft","approved"].includes(row.state);
  const tabs=[["agenda","İş planı",CalendarDays],["filiz","Filiz vardiya özeti",Sparkles],["drone","Drone hazırlığı",Radio]];
  if(canWrite) tabs.push(["draft","Yeni iş",ClipboardCheck]);
  function pick(item) {setSelected(item.id);setDetail(null);setTab("agenda");}
  function refreshPlan() {return run(async()=>{setReview(await api(endpoint+"/review",{days,limits}));},t("Plan yeniden değerlendirildi."));}
  return <section className="farm-ops" aria-label={t("Saha operasyon merkezi")}>
    <header className="ops-cover"><div><small>{t("AgroMax / Saha")}</small><h1>{t("Saha operasyonları")}</h1>
      <p>{t("Parsel kontrolünden gün sonu raporuna. İşleri planla, çakışmaları gör ve saha sonucunu aynı kayda bağla.")}</p></div>
      <aside className="ops-cover-aside"><small>{today||t("Günün planı")}</small><strong>{planned.length} {t("onaylı iş")}</strong><p>{closed.length} {t("tamamlanan iş")} · {relevant.filter(item=>item.state==="draft").length} {t("taslak")}</p></aside>
    </header>
    <div role="navigation" className="ops-tabs" aria-label={t("Saha araçları")}>{tabs.map(([key,label,Icon])=><button key={key} type="button" aria-pressed={tab===key} onClick={()=>{if(key==="draft")setEditing(null);setTab(key);}}><Icon size={17}/>{t(label)}</button>)}</div>
    {status&&<p className="ops-status" role="status">{status}</p>}{error&&<p className="ops-alert" role="alert">{error}</p>}
    {!board?<p role="status">{t("Saha kayıtları yükleniyor…")}</p>:tab==="draft"?<article className="ops-block"><header><h2>{t(editing?"Taslağı düzenle":study?"Bulgudan saha işi":"Yeni saha işi")}</h2>{study&&<p>{t("Araştırmanın konumu ve kaynak sürümü kayıt sırasında doğrulanır.")}</p>}</header>
      <DraftForm key={editing?.id||earthRun||study||fieldFilter} {...{board,study,earthRun,workType,busy,editing}} field={fieldFilter} create={data=>editing?change("edit",{id:editing.id,revision:editing.revision,plan:data.plan},t("Taslak güncellendi.")):change("create",data,t("Taslak kaydedildi."))}/>
    </article>:tab==="drone"?<article className="ops-block"><DroneReadiness key={activeField?.id} field={activeField} onNavigate={onNavigate}/></article>:tab==="filiz"?<article className="ops-block">
      <header><h2>{t("Filiz vardiya özeti")}</h2><p>{t("İşletmenin kayıtlı görevleri ve son plan incelemesi")}</p></header>
      <div className="ops-stats">
        <div className="ops-metric"><small>{t("Sabah · Bugün")}</small><b>{planned.filter(item=>item.plan.day===today).length}</b><p>{planned.filter(item=>item.plan.day===today).sort((a,b)=>a.plan.start-b.plan.start).map(item=>time(item.plan.start)+" "+item.plan.title).join(" · ")||t("Bugün onaylanmış iş yok.")}</p></div>
        <div className="ops-metric"><small>{t("Gün içinde · Karar")}</small><b>{review?warnings.length:"—"}</b><p>{warnings[0]?.issues[0]??t(review?"İncelenen planda açık engel yok.":"Güncel hava ve çakışmalar için planı değerlendir.")}</p></div>
        <div className="ops-metric"><small>{t("Akşam · Sonuç")}</small><b>{closed.filter(item=>item.outcome?.observedOn===today).length}</b><p>{closed.find(item=>item.outcome?.observedOn===today)?.outcome?.learning??t("Bugün saha sonucu paylaşılmadı.")}</p></div>
      </div>
      {warnings.map(item=>{const target=board.rows.find(candidate=>candidate.id===item.id);return target&&<p key={item.id}><button className="text-button" onClick={()=>pick(target)}>{target.plan.title}</button> · {item.issues.join(" · ")}{item.proposal&&" → "+slotLabel(item.proposal)}</p>;})}
      <div className="ops-actions"><button className="secondary" disabled={busy} onClick={refreshPlan}><CloudRain size={16}/>{t("Planı yeniden değerlendir")}</button>
        {row&&<button className="primary" onClick={()=>onNavigate("assistant",row.field_id,{assistantContext:{screen:"tasks",farmOperation:row.id},question:"Bu saha işi neden planlandı, son durumu ve gerçekleşen maliyet farkı nedir?"})}>{t("Seçili işi Filiz’e sor")}</button>}</div>
    </article>:<div className="ops-columns">
      <article className="ops-block">
        <header><h2>{t("Saha takvimi")}</h2><p>{t("Onaylı işleri ve karar bekleyen taslakları incele.")}</p></header>
        <div className="ops-choices" aria-label={t("Zaman aralığı")}>{[1,7].map(value=><button key={value} aria-pressed={days===value} onClick={()=>{setDays(value);setReview(null);}}>{t(value===1?"Bugün":"7 gün")}</button>)}</div>
        <form className="ops-form" onSubmit={e=>{e.preventDefault();refreshPlan();}}><div className="ops-fields">
          <label>{t("Parsel filtresi")}<select value={fieldFilter} onChange={e=>setFieldFilter(e.target.value)}><option value="">{t("Tüm parseller")}</option>{board.fields.map(item=><option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
          <label>{t("Günlük su sınırı (m³)")}<input type="number" min="0" step=".01" value={limits.water??""} onChange={e=>{setReview(null);setLimits({...limits,water:e.target.value===""?null:Number(e.target.value)});}}/></label>
          <label>{t("Günlük bütçe (₺)")}<input type="number" min="0" step=".01" value={limits.cost??""} onChange={e=>{setReview(null);setLimits({...limits,cost:e.target.value===""?null:Number(e.target.value)});}}/></label>
        </div><div className="ops-actions"><button className="secondary" disabled={busy}><CloudRain size={16}/>{t("Planı değerlendir")}</button></div></form>
        {relevant.length?<ul className="ops-list">{[...relevant].sort((a,b)=>slotLabel(a.plan).localeCompare(slotLabel(b.plan))).map(item=><li key={item.id}>
          <button aria-pressed={selected===item.id} onClick={()=>pick(item)}><span><strong>{item.plan.title}</strong><small>{board.fields.find(field=>field.id===item.field_id)?.name} · {slotLabel(item.plan)}</small></span>
          <em>{item.current?t(states[item.state]):t("Önceki sınır")}</em></button>
        </li>)}</ul>:<p className="ops-empty">{t("Bu aralıkta saha işi yok.")}</p>}
      </article>
      <article className="ops-block">
        {!row?<><h2>{t("İş ayrıntısı")}</h2><p className="ops-empty">{t("Konumunu, hazırlığını ve sonuçlarını görmek için listeden bir iş seç.")}</p></>:<>
          <header><h2>{row.plan.title}</h2><p>{t(kinds[row.plan.kind])} · {row.plan.team} · {slotLabel(row.plan)} · {t(states[row.state])}</p></header>
          <div className="ops-actions"><button className="secondary" onClick={()=>onNavigate("field-studio",row.field_id,row.plan.source?{view:"findings",analysis:row.plan.source.study}:{})}><MapPin size={16}/>{t("Haritada aç")}</button>
            <button className="secondary" onClick={()=>onNavigate("assistant",row.field_id,{assistantContext:{screen:"tasks",farmOperation:row.id},question:"Bu saha işini, gerekçesini ve kayıtlı ölçümleri açıkla."})}><Sparkles size={16}/>Filiz</button>
            {row.plan.kind==="drone"&&<button className="secondary" onClick={()=>setTab("drone")}><Radio size={16}/>{t("Drone hazırlığı")}</button>}</div>
          {row.plan.source&&<div className="ops-source"><p>{row.plan.source.instruction}</p><small>{row.plan.source.coordinates.join(", ")} · {row.plan.source.day} · {row.plan.source.synthetic?t("Örnek bulgu"):"Discovery"} · {row.plan.source.analysis}</small></div>}
          {row.plan.earthRun&&<button className="text-button" onClick={()=>onNavigate("earth-network",row.field_id,{analysis:row.plan.earthRun})}>{t("Tarla Ağı incelemesini aç")}</button>}
          {row.plan.portfolio&&<button className="text-button" type="button"
            onClick={()=>onNavigate("tasks",row.field_id,{metric:"farm-portfolio",analysis:row.plan.portfolio.id})}>
            {t("Onaylı işletme planına git")}<ArrowUpRight size={15}/></button>}
          {row.plan.fieldStudy&&<button className="text-button" type="button"
            onClick={()=>onNavigate("tasks",row.field_id,{metric:"field-evidence",analysis:row.plan.fieldStudy.id})}>
            {t("Saha deneyine git")}<ArrowUpRight size={15}/></button>}
          {row.plan.cropDecision&&<button className="text-button" type="button"
            onClick={()=>onNavigate("tasks",row.field_id,{metric:"decision-chain",analysis:row.plan.cropDecision.id})}>
            {t("Sürümlü tarla kararına git")}<ArrowUpRight size={15}/></button>}
          {row.plan.seasonTwin&&<button className="text-button" type="button"
            onClick={()=>onNavigate("tasks",row.field_id,{metric:"memory-operation",analysis:row.id})}>{t("Karar zincirini aç")}<ArrowUpRight size={15}/></button>}
          {row.plan.seasonTwin&&<button className="text-button" onClick={()=>onNavigate("twin",row.field_id,{metric:"season-twin",analysis:row.plan.seasonTwin.run})}>
            {t("Kaynak sezon planını aç")}</button>}
          {row.plan.notes&&<p>{row.plan.notes}</p>}
          {row.plan.equipment&&<p>{t("Ekipman")} · {row.plan.equipment}</p>}
          {!row.current&&<p className="ops-alert">{t("Parsel sınırı değişti. Eski kayıt arşivde tutuluyor.")}</p>}
          {score?.issues.length>0&&<ul className="ops-issues">{score.issues.map(issue=><li key={issue}>{t(issue)}</li>)}</ul>}
          {review?.weather[row.field_id]&&<small>{review.weather[row.field_id].source} · {new Date(review.weather[row.field_id].updatedAt).toLocaleString()}</small>}
          {canSchedule&&<div className="ops-actions">
            {row.state==="draft"&&!row.plan.cropDecision&&<button className="secondary" disabled={busy} onClick={()=>{setEditing(row);setTab("draft");}}>{t("Taslağı düzenle")}</button>}
            {row.state==="draft"&&<button className="primary" disabled={busy} onClick={()=>change("schedule",{id:row.id,revision:row.revision,slot:{day:row.plan.day,start:row.plan.start},limits},t("Plan onaylandı."))}>{t("Planı onayla")}</button>}
            {score?.proposal&&(score.proposal.day!==row.plan.day||score.proposal.start!==row.plan.start)&&
              <button className="secondary" disabled={busy} onClick={()=>change("schedule",{id:row.id,revision:row.revision,slot:score.proposal,limits},t("Yeni saat onaylandı."))}>{t("Yeni saati onayla")} · {slotLabel(score.proposal)}</button>}
            <button className="secondary" disabled={busy} onClick={()=>change("cancel",{id:row.id,revision:row.revision},t("İş iptal edildi."))}>{t("İşi iptal et")}</button>
          </div>}
          {canWrite&&row.current&&row.state==="approved"&&<>
            <div className="ops-actions"><button className="secondary" disabled={busy} onClick={()=>run(()=>cacheOperation(scope,row,board.fields.find(item=>item.id===row.field_id)),t("Bu cihazda çevrimdışı açılabilir."))}><WifiOff size={16}/>{t("Çevrimdışı kopyala")}</button>
              {readOperationCopy()?.row.id===row.id&&<a href="/agromax-offline.html">{t("Çevrimdışı ekranı aç")}</a>}</div>
            <details><summary>{t("Saha sonucunu işle")}</summary><ObservationForm key={row.id} today={today} busy={busy} onSave={body=>run(async()=>{
              const outcome=await body();
              const result=await api(endpoint,{action:"observe",id:row.id,mutation:id(),revision:row.revision,outcome});
              setDetail(await api(endpoint+"/"+row.id));await reload();setReview(null);
              setStatus(t(result.alternate?"Gözlem karşılaştırma için saklandı.":"Saha sonucu kaydedildi."));
            })}/></details>
          </>}
          {row.outcome&&<div className="ops-detail"><h3>{t("Planlanan ve gerçekleşen")}</h3>
            <div className="ops-stats">{[["minutes","dk","Süre"],["water","m³","Su"],["cost","₺","Maliyet"]].map(([key,unit,label])=>{
              const [plan,actual,delta]=compare(row,key,unit);
              return <div key={key} className="ops-metric"><small>{t(label)}</small><b>{actual}</b><small>{t("Plan")} {plan} · {t("Fark")} {delta}</small></div>;
            })}</div><p>{row.outcome.observation}</p><small>{row.outcome.learning}</small>{final?.photo&&<img className="ops-photo" src={final.photo} alt={t("Görev saha fotoğrafı")}/>}</div>}
          {detail?.estimate&&(detail.estimate.minutes.estimate!=null||detail.estimate.cost.estimate!=null)&&<p className="ops-source">{t("Aynı parseldeki benzer işler")} · {show(detail.estimate.minutes.estimate,"dk")} ({detail.estimate.minutes.count}) · {show(detail.estimate.cost.estimate,"₺")} ({detail.estimate.cost.count})</p>}
          <details className="ops-archive"><summary>{t("İş ve gözlem geçmişi")} · {detail?.events.length??0}</summary>
            {detail?.events.map(event=><div className="ops-detail" key={event.id}><small>{new Date(event.created_at).toLocaleString()} · v{event.revision}</small>
              <p>{t(({created:"Taslak oluşturuldu",edit:"Taslak güncellendi",schedule:"Plan onaylandı",observe:"Saha sonucu",alternate:"Çakışan saha gözlemi",resolve:"Sonuç düzeltildi",cancel:"İptal edildi"})[event.kind]||event.kind)}</p>
              {event.payload.observation&&<p>{event.payload.observation.observation}</p>}
              {event.kind==="alternate"&&event.payload.observation.photo&&<img className="ops-photo" src={event.payload.observation.photo} alt={t("Çakışan gözlemin fotoğrafı")}/>}
              {event.kind==="alternate"&&board.canApprove&&row.current&&["approved","completed"].includes(row.state)&&<button className="secondary" disabled={busy} onClick={()=>change("resolve",{id:row.id,revision:row.revision,observation:event.id},t("Bu gözlem güncel sonuç olarak seçildi."))}>{t("Bu gözlemi kullan")}<ArrowUpRight size={15}/></button>}
            </div>)}
          </details>
        </>}
      </article>
    </div>}
  </section>;
}
