import ChoiceRail from "../../components/ui/ChoiceRail";
import {Donut} from "../../components/ui/BodyVisuals";
import { useEffect, useState } from "react";
import { ArrowRight, Building2, ClipboardList, Clock3, Link2, Radar, RefreshCw, ShieldCheck, UsersRound } from "lucide-react";
import { api } from "../../api";
import { getLocale } from "../../i18n/locale";
import "./cooperative.css";

const base="v1/cooperative";
const t=(tr,en)=>getLocale()==="tr"?tr:en;
const risk={
  urgent:["Öncelikli inceleme","Priority inspection"],inspect:["Saha kontrolü","Field check"],
  needs_data:["Veri gerekli","Needs data"],monitor:["İzlemede","Monitoring"],
};
const reasons={
  no_boundary:["Parsel sınırı eksik","Parcel boundary missing"],no_current_source:["Güncel sınır için kaynak yok","No source for current boundary"],
  paired_decline:["Örtü ve nem indeksi birlikte geriliyor","Vegetation and moisture indices declined together"],
  cover_decline:["Bitki örtüsü indeksi geriliyor","Vegetation index declined"],
  moisture_index_decline:["Nem indeksi geriliyor","Moisture index declined"],
  stale:["Uydu gözlemi eski","Satellite observation is stale"],stable:["Belirgin örtü düşüşü görünmüyor","No clear vegetation decline"],
  insufficient:["Karşılaştırılabilir gözlem yetersiz","Too few comparable observations"],
};
const sla={
  on_track:["Süresi var","On track"],due_soon:["Süre yaklaşıyor","Due soon"],overdue:["Süresi aşıldı","Overdue"],
  met:["Zamanında kapandı","Completed on time"],late:["Geç kapandı","Completed late"],cancelled:["İptal","Cancelled"],
};
const states={assigned:["Atandı","Assigned"],in_progress:["Sahada","In progress"],done:["Tamamlandı","Done"],cancelled:["İptal","Cancelled"]};
const actions={assigned:["Atandı","Assigned"],reassign:["Yeniden atandı","Reassigned"],start:["Başlatıldı","Started"],done:["Tamamlandı","Completed"],cancel:["İptal","Cancelled"]};
const types={erp:"ERP",weather:t("Meteoroloji","Weather"),machine:t("Makine bulutu","Machine cloud")};
const date=value=>value?new Intl.DateTimeFormat(getLocale(),{dateStyle:"medium",timeStyle:"short"}).format(new Date(value)):"—";
const n=value=>Number.isFinite(value)?new Intl.NumberFormat(getLocale(),{maximumFractionDigits:3}).format(value):"—";
const input=(form,name)=>String(form.get(name)??"").trim();
const mutation=()=>crypto.randomUUID().replaceAll("-","");
function useQuery(path,version){
  const [value,setValue]=useState(null),[problem,setProblem]=useState("");
  useEffect(()=>{
    if(!path)return;
    let valid=true;
    const controller=new AbortController();
    api(path,undefined,"GET",{signal:controller.signal})
      .then(result=>{if(valid){setValue({path,result});setProblem("");}})
      .catch(error=>{if(valid)setProblem(error.message);});
    return ()=>{valid=false;controller.abort();};
  },[path,version]);
  return {data:value?.path===path?value?.result:null,problem};
}
function Tile({label,value,tone}) {
  return <div className="coop-tile" data-tone={tone}><span>{label}</span><strong>{value??"—"}</strong></div>;
}
function State({problem,waiting,children}){
  if(problem)return <p className="coop-problem" role="alert">{problem}</p>;
  if(waiting)return <p role="status">{t("Yükleniyor…","Loading…")}</p>;
  return children;
}
function Pager({value,next,onChange}){
  return (value>0||next!==null)&&<div className="coop-pager">
    <button type="button" className="secondary" disabled={!value} onClick={()=>onChange(Math.max(0,value-40))}>{t("Önceki","Previous")}</button>
    <span>{Math.floor(value/40)+1}</span>
    <button type="button" className="secondary" disabled={next===null} onClick={()=>onChange(next)}>{t("Sonraki","Next")} <ArrowRight size={14}/></button>
  </div>;
}
function ReadOnlyCode({label,value}){
  return <label>{label}<input value={value} readOnly onFocus={e=>e.target.select()}/></label>;
}

function Assignment({row,roster,act,onClose}){
  const [key]=useState(mutation);
  return <form className="coop-inline-form" aria-label={t("Saha görevi ata","Assign field task")} onSubmit={event=>{
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    act("/tasks",{farm:row.farm,field:row.field,mutation:key,engineer:input(data,"engineer")||null,
      title:input(data,"title"),notes:input(data,"notes"),slaHours:Number(data.get("hours"))},
    t("Saha görevi atandı.","Field task assigned."),onClose);
  }}>
    <h3>{row.name}</h3>
    <label>{t("Görev adı","Task title")}<input name="title" required minLength={2} maxLength={140}
      defaultValue={t("Parselde saha kontrolü","Field inspection")}/></label>
    <label>{t("Mühendis","Engineer")}<select name="engineer">
      <option value="">{t("İş yüküne göre otomatik seç","Choose by workload")}</option>
      {roster.filter(item=>item.active).map(item=><option key={item.id} value={item.id} disabled={item.open>=item.capacity}>{item.name} · {item.open}/{item.capacity}</option>)}
    </select></label>
    <label>{t("SLA (saat)","SLA (hours)")}<input name="hours" type="number" min="1" max="168" required defaultValue="24"/></label>
    <label>{t("Saha notu","Field note")}<input name="notes" maxLength={1500}/></label>
    <div><button className="primary">{t("Görevi kaydet","Save assignment")}</button>{" "}
      <button type="button" className="secondary" onClick={onClose}>{t("Kapat","Close")}</button></div>
  </form>;
}
function Triage({config,version,act,onNavigate,memberOrganizations,onParcelWorkspace}) {
  const [filter,setFilter]=useState({view:"parcels",farm:"",risk:"",q:"",offset:0});
  const [selected,setSelected]=useState(null);
  const update=item=>setFilter(value=>({...value,offset:0,...item}));
  const args=new URLSearchParams(Object.entries(filter).filter(([,v])=>v!==""&&v!==0));
  const {data,problem}=useQuery(base+"/triage?"+args,version);
  const farms=config.links.filter(row=>row.hub===config.org);
  return <div className="coop-stack">
    <div className="coop-triage-dashboard"><div className="coop-tiles">{Object.entries(risk).map(([key,label])=><Tile key={key} label={t(...label)}
      value={data?.counts[key]} tone={key}/>)}</div>
    {data?.counts&&<div className="coop-risk-composition"><Donut label="Paylaşıma açık risk dağılımı" items={Object.entries(risk).map(([key,label])=>({label:t(...label),value:data.counts[key]}))}/></div>}</div>
    <section className="coop-panel">
      <div className="coop-panel-title"><div><h2>{t("Öncelik sırası","Field priorities")}</h2>
        <p>{t("Güncel parsel sınırındaki uydu gözlemlerine göre sıralanır. İndeks düşüşü saha kontrolü gerektirir.",
          "Ranked by satellite observations on the current parcel boundary. Index decline calls for a field check.")}</p></div><Radar size={26}/></div>
      <div className="coop-filters">
        <ChoiceRail label={t("Sıralama görünümü","Ranking view")} value={filter.view} onChange={view=>update({view})}
          options={[{id:"parcels",label:t("Parseller","Parcels"),icon:Radar},{id:"farms",label:t("Çiftlikler","Farms"),icon:Building2}]}/>
        <label>{t("Çiftlik","Farm")}<select value={filter.farm} onChange={e=>update({farm:e.target.value})}>
          <option value="">{t("Tüm yetkili çiftlikler","All authorized farms")}</option>
          <option value={config.org}>{config.name}</option>
          {farms.map(row=><option key={row.farm} value={row.farm}>{row.farmName}</option>)}
        </select></label>
        <label>{t("Öncelik","Priority")}<select value={filter.risk} onChange={e=>update({risk:e.target.value})}>
          <option value="">{t("Tüm öncelikler","All priorities")}</option>
          {Object.entries(risk).map(([key,label])=><option key={key} value={key}>{t(...label)}</option>)}
        </select></label>
        <label>{t("Parsel veya ürün ara","Find parcel or crop")}<input value={filter.q} maxLength={100} onChange={e=>update({q:e.target.value})}/></label>
      </div>
      <State problem={problem} waiting={!data}>{data&&<>
        {data.truncated&&<p role="status">{t("Görüntüleme sınırına ulaşıldı. Çiftlik seçerek aramayı daralt.","Display limit reached. Select a farm to narrow the view.")}</p>}
        <p className="coop-micro">{n(data.total)} {data.view==="farms"?t("çiftlik","farms"):t("parsel","parcels")}</p>
        {!data.rows.length&&<p>{t("Bu seçimde kayıt bulunamadı.","No records match this selection.")}</p>}
        {data.view==="farms"?<ul className="coop-rows" aria-label={t("Sıralanan çiftlikler","Ranked farms")}>
          {data.rows.map(row=><li key={row.farm}><div className="coop-grid-row">
            <div><h3>{row.name}</h3><p>{n(row.total)} {t("parsel","parcels")}</p></div>
            <div><span className="coop-chip" data-tone={row.risk}>{t(...risk[row.risk])}</span>
              <p>{n(row.counts.urgent+row.counts.inspect)} {t("saha kontrolü gerekli","field checks needed")}</p></div>
            <p>{n(row.counts.needs_data)} {t("parselde veri gerekli","parcels need data")}</p>
            <button type="button" className="secondary" onClick={()=>update({view:"parcels",farm:row.farm})}>{t("Parselleri aç","Open parcels")}</button>
          </div></li>)}
        </ul>:<ul className="coop-rows" aria-label={t("Sıralanan parseller","Ranked parcels")}>
          {data.rows.map(row=><li key={row.field}>
            <div className="coop-grid-row">
              <div><h3>{row.name}</h3><p>{row.farmName}{row.crop?" · "+row.crop:""}</p></div>
              <div><span className="coop-chip" data-tone={row.risk}>{t(...risk[row.risk])}</span><p>{t(...reasons[row.reason])}</p>
                {row.health&&<button className="text-button" onClick={()=>onParcelWorkspace(row.farm,"health-watch",row.field)}>Bitki sağlığı kontrolü</button>}
                {row.hazard&&<button type="button" className="text-button" onClick={()=>onParcelWorkspace(row.farm,"microclimate",row.field)}>{row.hazard==="hail"?t("Dolu uyarısı","Hail alert"):row.hazard==="heat"?t("Yüksek sıcaklık","High temperature"):t("Don riski","Frost risk")}</button>}
                {row.regional&&<button type="button" className="text-button" onClick={()=>onParcelWorkspace(row.farm,"regional-intelligence",row.field)}>
                  {t("Bölgesel su stresi","Regional water stress")} · {t(...risk[row.localRisk])} → {t(...risk[row.risk])}</button>}
              </div>
              <div><span className="coop-micro">{row.latest??"—"}{row.provider?" · "+row.provider:""}</span>
                <p>NDVI {n(row.indices.ndvi)} · NDMI {n(row.indices.ndmi)}</p></div>
              <div className="coop-row-actions">
                {row.farm===config.org&&<button type="button" className="secondary" onClick={()=>onNavigate("fields",row.field)}>{t("Parseli aç","Open parcel")}</button>}
                {memberOrganizations.includes(row.farm)&&<details>
                  <summary>{t("Parsel çalışma alanları","Parcel workspaces")}</summary>
                  {[["twin","Dijital İkiz","Digital Twin"],["application-center","Reçete","Prescriptions"],["vision","Görüntü ve ML","Imagery and ML"]].map(([id,tr,en])=>
                    <button type="button" className="secondary" key={id}
                      onClick={()=>onParcelWorkspace(row.farm,id,row.field)}>{t(tr,en)}</button>)}
                </details>}
                {row.canDispatch?<button type="button" className="secondary" onClick={()=>setSelected(row.field)}>{t("Görev ata","Assign task")}</button>:
                  <span className="coop-micro">{t("Atama kapalı","Assignment unavailable")}</span>}
              </div>
            </div>
            {selected===row.field&&<Assignment row={row} roster={config.engineers} act={act} onClose={()=>setSelected(null)}/>}
          </li>)}
        </ul>}
        <Pager value={filter.offset} next={data.next} onChange={offset=>update({offset})}/>
      </>}</State>
    </section>
  </div>;
}
function TaskHistory({id,version}){
  const {data,problem}=useQuery(base+"/tasks/"+id,version);
  return <State problem={problem} waiting={!data}><ol className="coop-timeline">{data?.events.map(row=><li key={row.revision}>
    <strong>{actions[row.action]?t(...actions[row.action]):row.action}</strong> · {date(row.at)}{row.details.note&&<p>{row.details.note}</p>}
  </li>)}</ol></State>;
}
function TaskCard({row,config,act,version}){
  const [history,setHistory]=useState(false);
  const [action,setAction]=useState("");
  const open=["assigned","in_progress"].includes(row.state);
  const own=row.engineer===config.actor,manager=config.manage&&row.hub===config.org;
  const options=[
    ...(own?[row.state==="assigned"?"start":"done"]:[]),
    ...(manager?["reassign","cancel"]:[]),
  ];
  return <li>
    <div className="coop-grid-row">
      <div><h3>{row.title}</h3><p>{row.farmName} · {row.evidence.name}</p></div>
      <div><strong>{row.engineerName}</strong><p>{t(...states[row.state])} · {row.mode==="auto"?t("Otomatik","Automatic"):t("Manuel","Manual")}</p></div>
      <div><span className="coop-chip" data-tone={row.sla}>{t(...sla[row.sla])}</span><p>{date(row.dueAt)}</p></div>
      <button type="button" className="secondary" aria-expanded={history} onClick={()=>setHistory(v=>!v)}>{t("Geçmiş","History")}</button>
    </div>
    {row.notes&&<p className="coop-task-note">{row.notes}</p>}
    {open&&options.length>0&&<div className="coop-row-actions">{options.map(key=><button type="button" className="secondary"
      key={key} onClick={()=>setAction(action===key?"":key)}>{{
        start:t("Başlat","Start"),done:t("Sonuç gir","Enter outcome"),reassign:t("Yeniden ata","Reassign"),cancel:t("Görevi iptal et","Cancel task"),
      }[key]}</button>)}</div>}
    {open&&action&&<form className="coop-inline-form" onSubmit={event=>{
      event.preventDefault();
      const data=new FormData(event.currentTarget);
      act("/tasks/"+row.id,{revision:row.revision,action,note:input(data,"note"),
        ...(action==="reassign"?{engineer:input(data,"engineer")}:{})},t("Görev güncellendi.","Task updated."),()=>setAction(""));
    }}>
      {action==="reassign"&&<label>{t("Yeni mühendis","New engineer")}<select name="engineer" required>
        <option value="">{t("Seç","Select")}</option>
        {config.engineers.filter(item=>item.active&&item.open<item.capacity&&item.id!==row.engineer)
          .map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
      <label>{action==="done"?t("Saha sonucu","Field outcome"):t("İşlem notu","Action note")}<textarea name="note" maxLength={1500} required={action==="done"}/></label>
      <button className="primary">{t("Onayla","Confirm")}</button>
    </form>}
    {history&&<TaskHistory id={row.id} version={version}/>}
  </li>;
}
function Jobs({config,version,act}) {
  const [filter,setFilter]=useState("open");
  const [offset,setOffset]=useState(0);
  const {data,problem}=useQuery(base+"/tasks?state="+filter+"&offset="+offset,version);
  const counters=[["open",t("Açık görev","Open tasks")],["overdue",t("SLA aşıldı","Overdue")],
    ["onTime",t("Zamanında tamamlandı","Completed on time")],["late",t("Geç tamamlandı","Completed late")]];
  return <div className="coop-stack">
    <div className="coop-tiles">{counters.map(([key,label])=><Tile key={key} label={label} value={data?.counts?.[key]} tone={key}/>)}</div>
    <section className="coop-panel"><h2>{t("Görev kuyruğu ve SLA","Task queue and SLA")}</h2>
      <div className="coop-filters"><label>{t("Görev durumu","Task status")}<select value={filter} onChange={e=>{setOffset(0);setFilter(e.target.value);}}>
        <option value="open">{t("Açık görevler","Open tasks")}</option><option value="overdue">{t("SLA aşımı","Overdue")}</option>
        <option value="closed">{t("Kapalı görevler","Closed tasks")}</option><option value="all">{t("Tüm görevler","All tasks")}</option>
      </select></label></div>
      <State problem={problem} waiting={!data}>{data&&<>
        {!data.rows.length&&<p>{t("Bu görünümde görev yok.","No tasks in this view.")}</p>}
        <ul className="coop-rows">{data.rows.map(row=><TaskCard key={row.id} {...{row,config,act,version}}/>)}</ul>
        <Pager value={offset} next={data.next} onChange={setOffset}/>
      </>}</State>
    </section>
  </div>;
}
function Team({config,act}){
  return <div className="coop-admin-grid">
    <section className="coop-panel">
      <div className="coop-panel-title"><h2>{t("Çiftlik yetkileri","Farm permissions")}</h2><ShieldCheck size={23}/></div>
      <p>{t("Çiftlik yöneticisi merkez kimliğini girip kendi işletmesi için izin verir. Bu izin daha sonra geri alınabilir.",
        "A farm manager grants access to their farm using the hub ID. Access can be revoked later.")}</p>
      <ReadOnlyCode label={t("Merkez kimliği","Hub ID")} value={config.org}/>
      <form className="coop-inline-form" onSubmit={event=>{
        event.preventDefault();
        const data=new FormData(event.currentTarget);
        act("/grants",{hub:input(data,"hub"),scope:input(data,"scope")},t("Çiftlik yetkisi kaydedildi.","Farm permission saved."));
      }}>
        <label>{t("Yetki verilecek merkez","Hub to authorize")}<input name="hub" pattern="[a-f0-9]{32}" required maxLength={32}/></label>
        <label>{t("İzin türü","Permission")}<select name="scope"><option value="monitor">{t("Yalnızca izle","Monitor only")}</option>
          <option value="dispatch">{t("İzle ve görev ata","Monitor and dispatch")}</option></select></label>
        <button className="primary">{t("Yetki ver","Grant access")}</button>
      </form>
      <ul className="coop-mini-list">{config.links.map(row=><li key={row.hub+row.farm}>
        <div><strong>{row.hub===config.org?row.farmName:row.hubName}</strong><p>{row.scope==="dispatch"?t("İzleme ve görev","Monitoring and dispatch"):t("İzleme","Monitoring")}</p></div>
        {row.farm===config.org&&<button className="secondary" onClick={()=>act("/grants",{hub:row.hub,scope:"revoke"},
          t("Merkez yetkisi kaldırıldı.","Hub access revoked."))}>{t("Yetkiyi kaldır","Revoke access")}</button>}
      </li>)}</ul>
    </section>
    <section className="coop-panel">
      <div className="coop-panel-title"><h2>{t("Ziraat ekibi","Agronomy team")}</h2><UsersRound size={23}/></div>
      <p>{t("Mühendis, kendi hesabındaki kimliği seninle paylaşır. Atama sonrasında yalnızca kendisine verilen işleri açabilir.",
        "Engineers share their account ID with you. They can open assignments given to them.")}</p>
      <form className="coop-inline-form" onSubmit={event=>{
        event.preventDefault();
        const data=new FormData(event.currentTarget);
        act("/engineers",{account:input(data,"account"),capacity:Number(data.get("capacity")),active:true},
          t("Ekip güncellendi.","Team updated."));
      }}>
        <label>{t("Mühendis hesap kimliği","Engineer account ID")}<input name="account" required maxLength={160}/></label>
        <label>{t("Azami açık görev","Open task capacity")}<input name="capacity" type="number" min="1" max="50" defaultValue="5" required/></label>
        <button className="primary">{t("Mühendisi kaydet","Save engineer")}</button>
      </form>
      <ul className="coop-mini-list">{config.engineers.map(row=><li key={row.id}>
        <div><strong>{row.name}</strong><p>{row.open}/{row.capacity} {t("açık görev","open tasks")}</p></div>
        <button className="secondary" onClick={()=>act("/engineers",{account:row.id,capacity:row.capacity,active:!row.active},
          t("Mühendis durumu güncellendi.","Engineer status updated."))}>{row.active?t("Atamayı durdur","Deactivate") : t("Etkinleştir","Activate")}</button>
      </li>)}</ul>
    </section>
    <section className="coop-panel coop-wide">
      <div className="coop-panel-title"><div><h2>{t("Otomatik görev kuralı","Automatic dispatch rule")}</h2>
        <p>{t("İzinli parsellerde güncel uydu sinyali çıktığında, kapasitesi uygun mühendise saha kontrolü atanır.",
          "A current satellite signal can open an inspection on an authorized parcel and route it to an available engineer.")}</p></div><Clock3 size={23}/></div>
      <form className="coop-filters" key={JSON.stringify(config.rule)} onSubmit={event=>{
        event.preventDefault();
        const data=new FormData(event.currentTarget);
        act("/rule",{enabled:data.has("enabled"),minRisk:input(data,"risk"),slaHours:Number(data.get("hours"))},
          t("Atama kuralı kaydedildi.","Dispatch rule saved."));
      }}>
        <label className="coop-check workflow-confirm"><input name="enabled" type="checkbox" defaultChecked={config.rule?.enabled}/>{t("Otomatik atamayı etkinleştir","Enable automatic dispatch")}</label>
        <label>{t("Atama eşiği","Dispatch threshold")}<select name="risk" defaultValue={config.rule?.minRisk??"urgent"}>
          <option value="urgent">{t("Öncelikli inceleme","Priority inspection")}</option>
          <option value="inspect">{t("Öncelikli inceleme ve saha kontrolü","Priority inspections and field checks")}</option>
        </select></label>
        <label>{t("Kural SLA (saat)","Rule SLA (hours)")}<input type="number" name="hours" min="1" max="168"
          defaultValue={config.rule?.slaHours??24} required/></label>
        <button className="primary">{t("Kuralı kaydet","Save rule")}</button>
        <button type="button" className="secondary" disabled={!config.rule?.enabled}
          onClick={()=>act("/dispatch",{},value=>t(value.assigned+" yeni görev atandı.",value.assigned+" new tasks assigned."))}>{t("Şimdi tara","Scan now")}</button>
      </form>
    </section>
  </div>;
}
function Integrations({fields,version,act}) {
  const [keys,setKeys]=useState(null);
  const {data,problem}=useQuery(base+"/connectors",version);
  return <div className="coop-admin-grid">
    <section className="coop-panel">
      <div className="coop-panel-title"><h2>{t("Servis erişimi","Service access")}</h2><Link2 size={23}/></div>
      <p>{t("Bağlantı, seçtiğin işletme veya parselle sınırlı okuma ve imzalı olay gönderimi sağlar.",
        "A connector can read parcel references and submit signed events within its farm or parcel scope.")}</p>
      <form className="coop-inline-form" onSubmit={event=>{
        event.preventDefault();
        const form=new FormData(event.currentTarget);
        act("/connectors",{label:input(form,"label"),kind:input(form,"kind"),field:input(form,"field")||null,
          days:Number(form.get("days"))},t("Bağlantı hazır. Anahtarları güvenli bir yere kopyala.","Connector ready. Copy the keys to secure storage."),setKeys);
      }}>
        <label>{t("Bağlantı adı","Connector name")}<input name="label" required minLength={2} maxLength={80}/></label>
        <label>{t("Sistem türü","System type")}<select name="kind">{Object.entries(types).map(([kind,label])=><option key={kind} value={kind}>{label}</option>)}</select></label>
        <label>{t("Parsel kapsamı","Parcel scope")}<select name="field"><option value="">{t("Kendi işletmemdeki parseller","Parcels in my farm")}</option>
          {fields.filter(row=>!row.demo).map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
        </select></label>
        <label>{t("Geçerlilik (gün)","Validity (days)")}<input name="days" type="number" defaultValue="30" min="1" max="90" required/></label>
        <button className="primary">{t("Bağlantı oluştur","Create connector")}</button>
      </form>
      {keys&&<div className="coop-inline-form">
        <h3>{t("Bir kez gösterilen anahtarlar","One-time credentials")}</h3>
        <ReadOnlyCode label="Bearer token" value={keys.token}/>
        <ReadOnlyCode label={t("Webhook imza anahtarı","Webhook signing key")} value={keys.webhookKey}/>
        <ReadOnlyCode label="GET" value={window.location.origin+keys.fieldsPath}/>
        <ReadOnlyCode label="POST" value={window.location.origin+keys.eventsPath}/>
        <button type="button" className="secondary" onClick={()=>setKeys(null)}>{t("Anahtarları gizle","Hide credentials")}</button>
      </div>}
      <State problem={problem} waiting={!data}><ul className="coop-mini-list">{data?.connectors.map(row=><li key={row.id}>
        <div><strong>{row.label}</strong><p>{types[row.kind]} · {row.revokedAt?t("İptal edildi","Revoked"):row.expired?t("Süresi doldu","Expired"):date(row.expiresAt)}</p></div>
        {!row.revokedAt&&!row.expired&&<button type="button" className="secondary" onClick={()=>act("/connectors/"+row.id+"/revoke",{},
          t("Bağlantı iptal edildi.","Connector revoked."),()=>{if(keys?.id===row.id)setKeys(null);})}>{t("İptal et","Revoke")}</button>}
      </li>)}</ul></State>
    </section>
    <section className="coop-panel">
      <div className="coop-panel-title"><h2>{t("Dış veri gelen kutusu","External data inbox")}</h2><ClipboardList size={23}/></div>
      <p>{t("İmzalı ERP, hava ve makine olaylarının kaydı. Bunlar harici kaynak beyanı olarak gösterilir.",
        "Signed ERP, weather and machine events appear as external source records.")}</p>
      <State problem={problem} waiting={!data}>{data?.deliveries.length?<ul className="coop-mini-list">
        {data.deliveries.map(row=><li key={row.connector+row.id}><div><strong>{row.label} · {row.id}</strong>
          <p>{row.event.type} · {date(row.receivedAt)}</p><details><summary>{t("Olay ayrıntısı","Event details")}</summary>
            <pre>{JSON.stringify(row.event,null,2)}</pre></details></div></li>)}
      </ul>:<p>{t("Henüz teslim alınan olay yok.","No events received yet.")}</p>}</State>
    </section>
  </div>;
}

export default function CooperativeDesk({fields,onNavigate,memberOrganizations=[],onParcelWorkspace}) {
  const [version,refresh]=useState(0);
  const [tab,setTab]=useState("");
  const [notice,setNotice]=useState("");
  const [failure,setFailure]=useState("");
  const [busy,setBusy]=useState(false);
  const {data:config,problem}=useQuery(base,version);
  const active=tab||(config?.manage?"triage":"tasks");
  useEffect(()=>{
    const timer=setInterval(()=>{if(!document.hidden)refresh(value=>value+1);},60_000);
    return ()=>clearInterval(timer);
  },[]);
  async function act(path,value,message,done){
    if(busy)return;
    setBusy(true);setFailure("");setNotice("");
    try{
      const result=await api(base+path,value,"POST");
      setNotice(typeof message==="function"?message(result):message);done?.(result);refresh(value=>value+1);
    }catch(error){setFailure(error.message);}
    finally{setBusy(false);}
  }
  const tabs=[
    ["triage",Radar,t("Risk sırası","Risk triage")],["tasks",ClipboardList,t("Görevler ve SLA","Tasks and SLA")],
    ["team",UsersRound,t("Çiftlikler ve ekip","Farms and team")],["integrations",Link2,t("API ve webhook","API and webhooks")],
  ];
  return <div className="coop-desk">
    <header className="coop-hero">
      <div><span><Building2 size={17}/> {t("Çoklu çiftlik merkezi","Multi-farm operations")}</span>
        <h1>{t("Kooperatif Merkezi","Cooperative Center")}</h1>
        <p>{t("Parselleri önceliklendir, saha görevlerini doğru kişiye ulaştır ve süreleri takip et.",
          "Prioritize parcels, route field assignments and track turnaround.")}</p></div>
      <button type="button" className="secondary" onClick={()=>refresh(value=>value+1)}><RefreshCw size={15}/> {t("Yenile","Refresh")}</button>
    </header>
    <State problem={problem} waiting={!config}>{config&&<>
      <div className="coop-toolbar">
      <nav aria-label={t("Kooperatif görünümleri","Cooperative views")} className="coop-tabs">
        {tabs.filter(([id])=>config.manage||id==="tasks").map(([id,Icon,label])=><button type="button"
          aria-pressed={active===id} key={id} onClick={()=>setTab(id)}><Icon size={17}/> {label}</button>)}
      </nav>
      <details className="coop-account"><summary>{t("Hesap kimliğim","My account ID")}</summary>
        <ReadOnlyCode label={t("Kopyalanabilir hesap kimliği","Copyable account ID")} value={config.actor}/></details>
      </div>
      {notice&&<p className="coop-notice" role="status">{notice}</p>}
      {failure&&<p className="coop-problem" role="alert">{failure}</p>}
      <fieldset disabled={busy} className="coop-body">
        {active==="tasks"&&<Jobs {...{config,version,act}}/>}
        {config.manage&&active==="triage"&&<Triage {...{config,version,act,onNavigate,memberOrganizations,onParcelWorkspace}}/>}
        {config.manage&&active==="team"&&<Team {...{config,act}}/>}
        {config.manage&&active==="integrations"&&<Integrations {...{fields,version,act}}/>}
      </fieldset>
    </>}</State>
  </div>;
}
