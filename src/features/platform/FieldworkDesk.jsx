import { useEffect,useState } from "react";
import { CalendarCheck,ClipboardList,MapPin } from "lucide-react";
import { api } from "../../api";

const root="v1/field-learning/fieldwork";
const labels={
  regional_audit:"Eşli saha kontrolü",survey_review:"Sayım incelemesi",repeat_profile:"Kök profili ölçümü",
  inspect_region:"Bölge incelemesi",observe_canopy:"Bitki örtüsü kontrolü",
  refresh_inputs:"Eksik kaydı tamamla",plan_followup:"Sulama takvimi doğrulaması",
};
const eventName={open:"Açık",observed:"Kanıt bağlandı",unavailable:"Ölçüm alınamadı",dismissed:"Plana alınmadı",reopen:"Yeniden açıldı"};
const evidenceLabels={paired_measurement:"Eşli ölçüm",survey_decision:"Sayım kararı",field_observation:"Saha gözlemi",
  irrigation_comparison:"Sulama karşılaştırması",moisture:"Kök nemi",weather:"Hava verisi",soil:"Toprak profili",
  forecast_weather:"Hava tahmini",irrigation:"Sulama kaydı",satellite_observation:"Uydu kaydı"};
const skipReasons={dates:"Uygun tarih bulunmadı",capacity:"Günlük kapasite doldu",field_already_planned:"Aynı parselin günlük ziyareti planlanmış"};
const displayDay=new Intl.DateTimeFormat("tr-TR",{dateStyle:"medium",timeZone:"UTC"});
const date=value=>displayDay.format(new Date(value));

function TaskCard({task,canWrite,onRefresh,onField}) {
  const [choices,setChoices]=useState(null);
  const [editing,setEditing]=useState(false);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const [state,setState]=useState(task.state==="open"?"observed":"reopen");
  const work=task.snapshot;
  const endpoint=root+"/tasks/"+task.id;
  useEffect(()=>{
    if (!editing||!task.currentGeometry||task.state!=="open")return;
    const ctl=new AbortController();
    api(endpoint,undefined,"GET",{signal:ctl.signal}).then(value=>{
      if (!ctl.signal.aborted) {
        setChoices(value.evidence);
        if (!value.evidence.length)setState("unavailable");
      }
    }).catch(error=>{if (!ctl.signal.aborted)setError(error.message);});
    return ()=>ctl.abort();
  },[editing,task.currentGeometry,task.revision,task.state,endpoint]);
  async function record(event) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    setPending(true);setError("");
    try {
      await api(endpoint,{state,reason:form.get("reason"),revision:task.revision,
        ...(state==="observed"&&{sourceId:form.get("source")})});
      setEditing(false);
      await onRefresh();
    } catch(error) {
      setError(error.message);
      if (error.status===409) await onRefresh();
    } finally {
      setPending(false);
    }
  }
  return <article className="fieldwork-task">
    <div><small>{work.name} · {labels[work.kind]}</small><h5>{work.title}</h5></div>
    <p>{work.reason}</p>
    <p><strong>{eventName[task.state]}</strong> · {date(task.scheduledOn)}
      {!task.currentGeometry&&" · Önceki parsel sınırı"}</p>
    {task.currentGeometry&&<button type="button" className="text-button" onClick={()=>onField(work)}><MapPin size={15}/> Parselde aç</button>}
    {canWrite&&(task.currentGeometry||task.state==="open")&&<button type="button" onClick={()=>{
      setEditing(newValue=>!newValue);setState(task.state==="open"?(task.currentGeometry?"observed":"dismissed"):"reopen");
    }}>{editing?"Kapat":task.state==="open"?"Saha sonucunu işle":"Görevi yeniden aç"}</button>}
    {editing&&<form onSubmit={record}>
      {task.state==="open"&&<label>Görev sonucu<select value={state} onChange={event=>setState(event.target.value)}>
        {task.currentGeometry&&<option value="observed" disabled={!choices?.length}>Kayıtlı kanıt bağla</option>}
        <option value="unavailable">Ölçüm alınamadı</option><option value="dismissed">Plana alınmadı</option>
      </select></label>}
      {state==="observed"&&<label>Parsel veya ölçüm kaydı<select name="source" required>
        <option value="">{choices?"Bir kayıt seç":"Ölçüm kayıtları alınıyor…"}</option>
        {choices?.map(item=><option key={item.id} value={item.id}>{date(item.day)} · {evidenceLabels[item.kind]??item.kind} · {item.id.slice(0,8)}</option>)}
      </select></label>}
      {task.state==="open"&&choices?.length===0&&<p>Bu görevle eşleşen saha kaydı henüz yok.</p>}
      <label>Sonuç notu<textarea name="reason" minLength={8} maxLength={800} required/></label>
      <button type="submit" disabled={pending||state==="observed"&&!choices?.length}>Saha sonucunu kaydet</button>
    </form>}
    {error&&<p role="alert">{error}</p>}
    {!!task.events?.length&&<details><summary>Saha görevi kaydı</summary><ul>{task.events.map(item=><li key={item.id}>
      {eventName[item.state]} · {new Date(item.recordedAt).toLocaleString("tr-TR")}<p>{item.reason}</p>
      {item.evidence&&<small>{evidenceLabels[item.evidence.kind]??item.evidence.kind} · {date(item.evidence.day)}</small>}
    </li>)}</ul></details>}
  </article>;
}

export default function FieldworkDesk({fieldId,canWrite,onNavigate,onRegion}) {
  const [open,setOpen]=useState(false);
  const [scope,setScope]=useState("field");
  const [items,setItems]=useState(null);
  const [campaigns,setCampaigns]=useState([]);
  const [selected,setSelected]=useState([]);
  const [preview,setPreview]=useState(null);
  const [working,setWorking]=useState(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [tick,setTick]=useState(0);
  useEffect(()=>{
    if (!open)return;
    const ctl=new AbortController();
    Promise.all([
      api(root+(scope==="field"?"?field="+fieldId:""),undefined,"GET",{signal:ctl.signal}),
      api(root+"/campaigns",undefined,"GET",{signal:ctl.signal}),
    ]).then(([next,history])=>{
      if(!ctl.signal.aborted){setItems(next);setCampaigns(history.campaigns??[]);}
    }).catch(error=>{if(!ctl.signal.aborted)setError(error.message);});
    return ()=>ctl.abort();
  },[open,scope,fieldId,tick]);
  async function forecast(event) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const setup={title:form.get("title"),startsOn:form.get("start"),days:Number(form.get("days")),
      maxFieldVisitsPerDay:Number(form.get("on_site")),maxDeskChecksPerDay:Number(form.get("desk")),
      fields:scope==="field"?[fieldId]:[],selected,allowed:Object.keys(labels)};
    setBusy(true);setError("");
    try {setPreview((await api(root+"/campaigns",{action:"preview",setup})).preview);}
    catch(error){setError(error.message);}
    finally{setBusy(false);}
  }
  async function save() {
    setBusy(true);setError("");
    try {
      const {campaign}=await api(root+"/campaigns",{action:"save",setup:preview.setup,digest:preview.digest});
      setPreview(null);setSelected([]);setTick(value=>value+1);
      setWorking(await api(root+"/campaigns/"+campaign.id));
    } catch(error){
      setError(error.message);
      if(error.status===409){setPreview(null);setTick(value=>value+1);}
    } finally {setBusy(false);}
  }
  async function read(id) {
    setBusy(true);setError("");
    try {setWorking(await api(root+"/campaigns/"+id));}
    catch(error){setError(error.message);}
    finally{setBusy(false);}
  }
  function openField(row) {
    if(row.field===fieldId&&row.context.job&&row.context.region) {
      onRegion({job:row.context.job,id:row.context.region});
      const details=document.getElementById("learning-spatial-evidence");
      if(details){details.open=true;details.scrollIntoView({block:"start"});}
    } else if(row.field===fieldId&&row.kind==="repeat_profile") {
      const details=document.getElementById("water-pilot-measurement");
      if(details){details.open=true;details.scrollIntoView({block:"start"});}
    } else {
      onNavigate("intelligence",row.field);
    }
  }
  const loaded=items?.enabled;
  return <details className="fieldwork-desk" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><ClipboardList size={17}/> Öncelikli saha işleri</summary>
    <p>Uydu gözlemleri, eksik ölçümler ve araştırma kontrolleri tek listede. Uygun olanları bir çalışma takvimine yerleştir.</p>
    {error&&<p role="alert">{error}</p>}
    {open&&!items&&!error&&<p role="status">Saha işleri aranıyor…</p>}
    {loaded&&<>
      <label>Parsel kapsamı<select value={scope} disabled={busy} onChange={event=>{
        setScope(event.target.value);setSelected([]);setPreview(null);setItems(null);setError("");
      }}><option value="field">Seçili parsel</option><option value="org">İşletmenin parselleri</option></select></label>
      {items.next&&<p>İşletme listesi kısmi. Takvim kaydetmek için bir parsel seç.</p>}
      {!items.opportunities.length&&<p>Bu kapsamda yeni kontrol veya veri talebi bulunmuyor.</p>}
      {!!items.opportunities.length&&<ul className="fieldwork-queue">{items.opportunities.slice(0,36).map(row=><li key={row.key}>
        {items.manage&&<input type="checkbox" checked={selected.includes(row.key)} disabled={busy}
          aria-label={row.name+" · "+row.title+" seç"} onChange={event=>{
            setPreview(null);
            setSelected(list=>event.target.checked?[...list,row.key]:list.filter(key=>key!==row.key));
          }}/>}
        <div><strong>{row.title}</strong><p>{row.name} · {row.reason}</p>
          <small>{row.category==="on_site"?"Saha ziyareti":"Kayıt kontrolü"} · Son gün {date(row.last)}</small></div>
        <button type="button" className="text-button" onClick={()=>openField(row)}>Parseli aç</button>
      </li>)}</ul>}
      {items.opportunities.length>36&&<p>Daha dar bir parsel kapsamıyla ek işleri açabilirsin.</p>}
      {items.manage&&items.opportunities.length>0&&<details><summary><CalendarCheck size={17}/> Saha çalışma takvimi</summary>
        <form onSubmit={forecast} onChange={()=>setPreview(null)}>
          <label>Çalışma adı<input name="title" minLength={3} maxLength={100} required disabled={busy} placeholder="Haftanın saha kontrolleri"/></label>
          <div className="irrigation-settings">
            <label>Başlangıç günü<input type="date" name="start" min={items.day} defaultValue={items.day} required disabled={busy}/></label>
            <label>Çalışma süresi (gün)<input type="number" name="days" min="1" max="7" defaultValue="3" required disabled={busy}/></label>
            <label>Günlük saha ziyareti<input type="number" name="on_site" min="0" max="8" defaultValue="2" required disabled={busy}/></label>
            <label>Günlük kayıt kontrolü<input type="number" name="desk" min="0" max="10" defaultValue="3" required disabled={busy}/></label>
          </div>
          <p>{selected.length?selected.length+" iş seçildi.":"Görünen kapsamdaki uygun işler değerlendirilir."}</p>
          <button type="submit" disabled={busy}>Takvimi hazırla</button>
        </form>
        {preview&&<>
          <p role="status">{preview.tasks.length} görev için uygun zaman bulundu.</p>
          <ul>{preview.tasks.map(({day,opportunity})=><li key={opportunity.key}>{date(day)} · {opportunity.name} · {opportunity.title}</li>)}</ul>
          {!!preview.skipped.length&&<details><summary>Takvime yerleşemeyen işler</summary>
            <ul>{preview.skipped.map(row=><li key={row.key}>{row.name} · {row.title} · {skipReasons[row.reason]}</li>)}</ul>
          </details>}
          {!!preview.missing.length&&<p>Seçilen işlerden bazıları değişmiş. Listeyi yenileyip takvimi tekrar hazırla.</p>}
          <button type="button" disabled={busy||!preview.tasks.length||preview.missing.length>0||preview.incomplete} onClick={save}>Bu takvimi kaydet</button>
        </>}
      </details>}
    </>}
    {!!campaigns.length&&<details open={!!working}><summary>Kayıtlı saha takvimleri</summary><ul>
      {campaigns.map(row=><li key={row.id}><button type="button" className="text-button" disabled={busy} onClick={()=>read(row.id)}>
        {row.name} · {row.open} açık · {row.completed} kanıtlı görev
      </button></li>)}
    </ul></details>}
    {working&&<section aria-label="Kayıtlı saha takvimi" className="fieldwork-plan">
      <h4>{working.campaign.name}</h4>
      <div>{working.tasks.map(task=><TaskCard key={task.id+"/"+task.revision} task={task} {...{canWrite}}
        onField={openField} onRefresh={async()=>{setTick(value=>value+1);await read(working.campaign.id);}}/>)}</div>
    </section>}
  </details>;
}
