import { formatTry } from "../../i18n/currency.js";
import { useEffect, useState } from "react";
import { Activity, ArrowUpRight, CirclePause, History, RefreshCw, Sprout } from "lucide-react";
import { api } from "../../api";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import { getLocale } from "../../i18n/locale";
import { ProvenancePanel, ResourceCalendar, ResourcePanel, WorkspaceMemory } from "./DecisionMemoryDetails";
import DecisionMemoryHistory from "./DecisionMemoryHistory";
import DecisionImpact, { ImpactSummary } from "./DecisionImpact";
import DecisionReviewQueue from "./DecisionReviewQueue";
import DecisionRegionMemory from "./DecisionRegionMemory";
import DecisionDossier from "./DecisionDossier";
import { impactReasonLabel } from "../../../shared/decision-impact-labels";
import "./decision-memory.css";

const text={
  field:["Parsel kaydı","Field record"],record:["Saha ve gider kaydı","Field and cost record"],analysis:["Uydu analizi","Satellite analysis"],
  weather:["Meteoroloji kaydı","Weather record"],dataset:["Araştırma veri sürümü","Research dataset version"],correction:["Kaynak düzeltmesi","Source correction"],
  observation:["Saha gözlemi","Field observation"],pilot:["Tarla Zekâsı değerlendirmesi","Field intelligence assessment"],operation:["Saha işi","Fieldwork"],
  harvest:["Hasat kaydı","Harvest record"],pilot_outcome:["Ölçüm eşleşmesi","Measurement match"],water_outcome:["İkiz saha doğrulaması","Twin field verification"],
  task:["Takvim görevi","Calendar task"],review:["Yeniden inceleme isteği","Review request"],
  discovery:["Discovery saha bulgusu","Discovery field finding"],signal:["Sinyal","Signal"],check:["Saha kontrolü","Field check"],assessment:["Bulgu değerlendirmesi","Finding assessment"],
  region_measurement:["Eşli bölge ölçümü","Paired region measurement"],zone_boundary:["Bölge sınırı arşivi","Zone boundary archive"],
  zone_input:["Bölge saha verisi","Zone field input"],zone_check:["Bölge kontrol sonucu","Zone check outcome"],
  zone_reason_publication:["Bölge değerlendirmesi yayımlandı","Zone assessment published"],
  recovery:["Olay kurtarma","Event recovery"],resource_change:["Ekip veya ekipman takvimi","Team or equipment schedule"],
  manual_run:["Kullanıcı yeni koşum kaydetti","User saved a new run"],
  resource_check:["Plan uygunluk denetimi","Plan availability review"],
  pause:["İzleme duraklatıldı","Watching paused"],resume:["İzleme sürdürüldü","Watching resumed"],retry:["Kurtarma sıraya alındı","Recovery queued"],
  watching:["İzleniyor","Watching"],paused:["Duraklatıldı","Paused"],archived:["Arşivde","Archived"],waiting:["Kaynak bekleniyor","Waiting for data"],
  queued:["Sırada","Queued"],completed:["İşlendi","Processed"],failed:["İşlenemedi","Processing failed"],recomputed:["Yeniden hesaplandı","Recalculated"],
  unchanged:["Aynı sonuç","Unchanged"],
  boundary_changed:["Parsel sınırı değişti","The field boundary changed"],water_replayed:["Su hesabı güncel kaynakla çalıştı","The water calculation used a new source"],
  season_replayed:["Sezon güncel kaynaklarla yeniden hesaplandı","The season was recalculated with updated sources"],
  same_water_sources:["Su hesabının dayanağı değişmedi","The water basis is unchanged"],same_season_sources:["Sezon dayanağı değişmedi","The season basis is unchanged"],
  forecast_stale:["Güncel hava koşumu gerekli","A current forecast run is needed"],season_water_stale:["Bağlı su koşumu güncel değil","The linked water run is stale"],
  season_water_schedule_changed:["Bağlı sulama planı değişti. Takvimi kontrol et.","The linked irrigation schedule changed. Review the calendar."],
  calendar_outside_window:["Önceki uygulama tarihleri yeni tahmin penceresine sığmıyor","Previous irrigation dates fall outside the new forecast window"],
  review_required:["Tarla Zekâsı değerlendirmesi gerekli","A Field Intelligence assessment is needed"],
  source_conflict:["Kaynaklar çelişiyor","Sources disagree"],source_changed:["Kaynak sürümü değişti","The source version changed"],
  forecast_required:["Hava ve kök bölgesi verisi gerekli","Weather and root-zone inputs are needed"],
  source_review_required:["Bağlı kaynağı kontrol et","Review the linked source"],finding_not_current:["Bağlı saha bulgusu güncel değil","The linked finding is stale"],
  season_changed:["Yeni sezon için planı aç","Open a plan for the new season"],origin_changed:["Örnek ve gerçek kayıt kapsamı farklı","Sample and field scopes differ"],
  cost:["Gider","Cost"],soil:["Toprak","Soil"],irrigation:["Sulama","Irrigation"],season:["Sezon","Season"],nutrition:["Besleme","Nutrition"],
  moisture:["Nem ölçümü","Moisture measurement"],forecast_weather:["Hava tahmini","Forecast"],records:["Kayıtlar","Records"],
  analyses:["Uydu analizleri","Satellite analyses"],decision:["Ortak tarla kararı","Shared field decision"],findings:["Bulgular","Findings"],datasets:["Araştırma verisi","Research data"],
  thermal:["Isı toplamı","Thermal inputs"],water:["Su","Water"],truncated:["Kaynak kapsamı","Source coverage"],
  created:["Taslak açıldı","Draft created"],schedule:["Onaylandı","Approved"],observe:["Gözlem kaydedildi","Observation recorded"],
  edit:["Taslak düzenlendi","Draft edited"],cancel:["İptal edildi","Cancelled"],resolve:["Sonuç onaylandı","Outcome approved"],
  baseline:["Referans","Reference"],none:["Sulamasız","No irrigation"],manual:["Kullanıcı planı","User plan"],split:["Bölünmüş uygulama","Split application"],
};

export default function DecisionMemory({fieldId,selection,page,canWrite,onNavigate}) {
  const tr=getLocale()==="tr";
  const t=(a,b)=>tr?a:b;
  const label=key=>text[key]?.[tr?0:1]??key;
  const state=value=>value==="review"?t("İnceleme gerekli","Review needed"):label(value);
  const kind=value=>value==="water"?t("Sulama karşılaştırması","Irrigation comparison"):t("Sezon İkizi","Season Twin");
  const fmt=value=>value==null?"—":new Intl.NumberFormat(tr?"tr-TR":"en-GB",{maximumFractionDigits:2,signDisplay:"exceptZero"}).format(value);
  const date=value=>new Intl.DateTimeFormat(tr?"tr-TR":"en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Istanbul"}).format(new Date(value));
  const external=selection?.field===fieldId&&selection.metric==="decision-memory"?selection.analysis:"";
  const selected=selection?.field===fieldId&&selection.analysis;
  const eventLink=selected&&selection.metric==="memory-event"?selected:"";
  const expenseLink=selected&&selection.metric==="memory-expense"?selected:"";
  const operationLink=selected&&selection.metric==="memory-operation"?selected:"";
  const runLink=selected&&["season-twin","dynamic-twin"].includes(selection.metric)?selected:"";
  const [picked,setPicked]=useState("");
  const filter=external||picked;
  const primary=page==="intelligence"||!!(external||eventLink||expenseLink||operationLink);
  const [open,setOpen]=useState(primary);
  const [data,setData]=useState(null),[older,setOlder]=useState([]),[next,setNext]=useState(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [chosen,setChosen]=useState(""),[reload,setReload]=useState(0);
  const [confirmRetry,setConfirmRetry]=useState("");
  const [focusedEvent,setFocusedEvent]=useState(null);
  const [regionEvent,setRegionEvent]=useState("");
  useEffect(()=>{
    if(focusedEvent)document.getElementById("decision-event-"+focusedEvent.id)?.focus();
  },[focusedEvent]);
  const url="v1/fields/"+fieldId+"/learning/decision-memory";
  const revision=useWorkspaceSync();
  useEffect(()=>{
    const controller=new AbortController();
    api(url+(filter?"?track="+encodeURIComponent(filter):""),undefined,"GET",{signal:controller.signal}).then(value=>{
      if(controller.signal.aborted)return;
      setError("");setData(value);setOlder([]);setNext(value.next);
    }).catch(problem=>{if(!controller.signal.aborted)setError(problem.message);});
    return ()=>controller.abort();
  },[url,filter,revision,reload]);
  useEffect(()=>{
    if(!open||older.length)return;
    const timer=setInterval(()=>{
      if(document.visibilityState==="visible"&&navigator.onLine)setReload(value=>value+1);
    },30_000);
    return ()=>clearInterval(timer);
  },[open,older.length]);
  if(data?.enabled===false)return null;

  async function send(command) {
    if(busy)return;
    setBusy(true);setError("");setNotice("");
    try {
      await api(url,{...command,mutation:crypto.randomUUID().replaceAll("-","")});
      setReload(value=>value+1);
      setConfirmRetry("");
      setNotice(command.action==="status"&&command.pause?t("İzleme duraklatıldı.","Watching paused."):
        t("İstek kaydedildi. İşçi sıradaki olaylarla birlikte değerlendirecek.","Request saved. The worker will process it in order."));
    }catch(problem){setError(problem.message);}
    finally{setBusy(false);}
  }
  async function more() {
    if(!next||busy)return;
    const query=new URLSearchParams({before:next,...filter&&{track:filter}});
    setBusy(true);
    try {
      const result=await api(url+"?"+query);
      setOlder(old=>[...old,...result.events]);setNext(result.next);
    }catch(problem){setError(problem.message);}
    finally{setBusy(false);}
  }
  const watchables=data?.candidates?.filter(item=>!data.tracks.some(track=>track.kind===item.kind&&(track.anchor===item.id||track.currentRun===item.id)))??[];
  const links=(run,kindValue,label)=>run&&<button type="button" className="text-button" onClick={()=>onNavigate(kindValue==="water"?"scenarios":"twin",fieldId,
    {metric:kindValue==="water"?"dynamic-twin":"season-twin",analysis:run})}>{label}<ArrowUpRight size={14}/></button>;
  const slice=[...data?.events??[],...older];
  const filtered=filter?data?.tracks?.filter(track=>track.id===filter)??[]:data?.tracks??[];
  const recovered=new Map((data?.actions??[]).filter(row=>row.action==="retry").map(row=>[row.eventId,row.queuedEvent]));
  const update=()=>setReload(value=>value+1);
  const panelRefresh=String(revision)+":"+reload;
  const dossier=eventLink?{event:eventLink}:expenseLink?{source:expenseLink,kind:"expense"}:
    operationLink?{source:operationLink,kind:"operation"}:runLink?{run:runLink}:filter?{track:filter}:null;
  async function openEvent(id) {
    try {
      const doc=await api(url+"?event="+encodeURIComponent(id));
      setFocusedEvent({...doc.event,effects:doc.effects,impacts:doc.impacts});
    } catch (problem) {
      setError(problem.message);
    }
  }
  const shownEvents=focusedEvent?[focusedEvent]:slice;
  function deltas(effect) {
    const options=effect.evidence.options;
    if(!Array.isArray(options))return null;
    return options.slice(0,12).map(row=> {
      const pieces=[
        row.water?.delta!=null ? t("Su","Water")+" "+fmt(row.water.delta)+" m³":null,
        row.cost?.delta!=null ? t("Gider","Cost")+" "+formatTry(row.cost.delta/100,true):null,
        row.worstStress?.delta!=null ? t("Stres günü","Stress days")+" "+fmt(row.worstStress.delta):null,
        row.margin?.delta!=null ? t("Marj","Margin")+" "+formatTry(row.margin.delta/100,true):null,
      ].filter(Boolean);
      return pieces.length>0&&<p key={row.key||row.title}>{row.title||label(row.key)} · {pieces.join(" · ")}</p>;
    });
  }
  return <details className="decision-memory" open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary><History size={22}/><span><strong>{t("Karar Hafızası","Decision Memory")}</strong>
      <small>{data?.tracks?.filter(item=>["watching","review"].includes(item.state)).length??0} {t("izlenen plan","tracked plans")}</small></span>
      <span className="decision-memory-count">{data?.summary?.queued??0} {t("sırada","queued")}</span></summary>
    <div className="decision-memory-body">
      <p>{t("Kaynak değişimlerini, önceki ve yeni hesabı, saha uygulamalarını ve sonraki ölçümleri izle.",
        "Follow source changes, previous and new calculations, field operations and later measurements.")}</p>
      {error&&<p role="alert">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
      {data?.summary?.failed>0&&<p role="status">{data.summary.failed} {t("olay son 30 günde işlenemedi. Olay listesinden durumu incele.","events failed in the last 30 days. Review the timeline.")}</p>}
      {data?.summary?.waitingRetry>0&&<p className="memory-muted">{data.summary.waitingRetry} {t("olay otomatik yeniden denemeyi bekliyor.","events are waiting for an automatic retry.")}</p>}
      {data?.summary?.oldestQueued&&<p className="memory-muted">{t("Sıradaki en eski olay","Oldest pending event")} · {date(data.summary.oldestQueued)}</p>}
      <div className="decision-memory-actions">
        <button type="button" className="secondary" onClick={()=>setReload(value=>value+1)}><RefreshCw size={15}/>{t("Yenile","Refresh")}</button>
        {canWrite&&<button type="button" className="secondary" disabled={busy} onClick={()=>send({action:"review",...(filter&&{track:filter})})}>
          <Activity size={15}/>{t("Yeniden değerlendirmeyi sıraya al","Queue a review")}</button>}
        {canWrite&&watchables.length>0&&<form onSubmit={event=>{
          event.preventDefault();
          const candidate=watchables.find(row=>row.id===chosen);
          if(candidate)void send({action:"watch",kind:candidate.kind,run:candidate.id});
        }}><label>{t("İzlenecek kayıt","Run to watch")}<select value={chosen} onChange={event=>setChosen(event.target.value)}>
          <option value="">{t("Kayıt seç","Select a run")}</option>
          {watchables.map(row=><option key={row.id} value={row.id}>{kind(row.kind)} · {row.title}</option>)}
        </select></label>
        <button type="submit" className="primary" disabled={busy||!chosen}>{t("İzlemeye al","Start watching")}</button></form>}
      </div>
      {!data&&!error&&<p role="status">{t("Karar hafızası okunuyor…","Loading decision memory…")}</p>}
      {data?.enabled&&<ResourceCalendar url={url} tr={tr} onChange={update}/>}
      {data?.enabled&&primary&&<WorkspaceMemory url={url} refresh={panelRefresh} tr={tr} onNavigate={onNavigate}/>}
      {data?.enabled&&dossier&&<DecisionDossier key={JSON.stringify(dossier)} selected={dossier} {...{tr,fieldId,onNavigate}}
        revision={panelRefresh} initialOpen={!!(eventLink||expenseLink||operationLink)}
        onEvent={openEvent}/>}
      {data?.enabled&&primary&&<DecisionRegionMemory key={url} {...{url,tr,fieldId,onNavigate}} revision={panelRefresh}
        event={regionEvent} onClearEvent={()=>setRegionEvent("")} onSource={openEvent}/>}
      {data?.enabled&&<DecisionReviewQueue url={url} track={filter} tr={tr} canWrite={canWrite} revision={panelRefresh} onEvent={openEvent}/>}
      {data?.enabled&&<DecisionMemoryHistory key={filter||fieldId} url={url} field={fieldId} track={filter} tr={tr}
        eventLabel={label} onNavigate={onNavigate} onSelectEvent={openEvent}/>}
      {focusedEvent&&primary&&<button className="text-button" type="button" onClick={()=>setRegionEvent(focusedEvent.id)}>
        {t("Bu olayın bölgeye etkisini gör","See this event’s regional impact")}</button>}
      {focusedEvent&&<button className="text-button" type="button" onClick={()=>setFocusedEvent(null)}>
        {t("Seçili olayı kapat","Close selected event")}</button>}
      {filtered.length>0&&<div className="decision-memory-tracks">
        {filtered.map(track=><article key={track.id}>
          <div><h3>{track.title}</h3><small>{kind(track.kind)} · {track.geometry===data.geometry?state(track.state):t("Önceki sınır","Previous boundary")}</small></div>
          <div className="decision-memory-actions">
            {links(track.currentRun,track.kind,t("Geçerli koşumu aç","Open current run"))}
            {links(track.currentRun!==track.anchor?track.anchor:"",track.kind,t("İlk koşum","First run"))}
            <button type="button" className="text-button" onClick={()=>{
              if(external)onNavigate("intelligence",fieldId,{metric:"decision-memory",analysis:track.id});
              else setPicked(filter===track.id?"":track.id);
            }}>{t("Kararın olayları","Decision events")}</button>
            <button type="button" className="text-button" onClick={()=>onNavigate("assistant",fieldId,{
              assistantContext:{screen:"intelligence",memoryTrack:track.id},
              question:t("Bu kararın neden değiştiğini ve önceki koşuma göre farkı açıkla.","Explain why this decision changed and compare it with the prior run."),
            })}><Sprout size={15}/>Filiz</button>
            {canWrite&&track.geometry===data.geometry&&track.state!=="archived"&&<button type="button" className="text-button" disabled={busy}
              onClick={()=>send({action:"status",track:track.id,pause:track.state!=="paused"})}><CirclePause size={15}/>
              {track.state==="paused"?t("Sürdür","Resume"):t("Duraklat","Pause")}</button>}
          </div>
          <ProvenancePanel key={track.id+":sources"} url={url} track={track} refresh={panelRefresh} tr={tr} fieldId={fieldId} onNavigate={onNavigate}/>
          <DecisionImpact url={url} track={track} revision={panelRefresh} tr={tr} onEvent={openEvent}/>
          {track.kind==="season"&&<ResourcePanel key={track.id+":resources"} url={url} track={track} refresh={panelRefresh} tr={tr} onNavigate={onNavigate}/>}
        </article>)}
      </div>}
      {filter&&<button type="button" className="text-button" onClick={()=>{
        setPicked("");if(external)onNavigate("intelligence",fieldId);
      }}>{t("Tüm olaylara dön","Back to all events")}</button>}
      {shownEvents.length>0&&<ol className="decision-memory-events">
        {shownEvents.map(event=><li key={event.id} id={"decision-event-"+event.id} tabIndex={focusedEvent?-1:undefined}>
          <details {...(focusedEvent&&{open:true})}>
            <summary><span><strong>{label(event.kind)}</strong> <small>{event.payload.category&&" · "+label(event.payload.category)}</small></span>
              <small>{date(event.createdAt)} · {state(event.state)}</small></summary>
            <p>{t("Kaynak","Source")} · <code>{event.source}</code></p>
            {event.payload.day&&<p>{t("Saha tarihi","Field date")} · {event.payload.day}</p>}
            {event.payload.action&&<p>{label(event.payload.action)}</p>}
            {event.payload.actual&&<p>{t("Planlanan → gerçekleşen","Planned → actual")} · {fmt(event.payload.planned?.minutes)} → {fmt(event.payload.actual.minutes)} {t("dk","min")}
              {" · "+fmt(event.payload.planned?.water)+" → "+fmt(event.payload.actual.water)+" m³"}
              {" · "+formatTry(event.payload.planned?.cost)+" → "+formatTry(event.payload.actual.cost)}</p>}
            {event.payload.before&&<p>{t("Önceki kaynak","Previous source")} · {event.payload.before} → {event.payload.after}</p>}
            {event.errorCode&&<p>{event.errorCode} · {event.attempts} {t("deneme","attempts")}</p>}
            {event.kind==="recovery"&&<p>{t("İlk olay","Original event")} · <code>{event.payload.root}</code></p>}
            {recovered.has(event.id)&&<p>{t("Kurtarma kaydı","Recovery event")} · <code>{recovered.get(event.id)}</code></p>}
            {event.state==="failed"&&data.canRecover&&!recovered.has(event.id)&&<div className="decision-memory-actions">
              <button type="button" className="secondary" disabled={busy}
                onClick={()=>confirmRetry===event.id?send({action:"retry",event:event.id}):setConfirmRetry(event.id)}>
                {confirmRetry===event.id?t("Kurtarmayı onayla","Confirm recovery"):t("Yeniden sıraya al","Queue a retry")}</button>
              {confirmRetry===event.id&&<button type="button" className="text-button" onClick={()=>setConfirmRetry("")}>{t("Vazgeç","Cancel")}</button>}
            </div>}
            {event.kind==="analysis"&&<button type="button" className="text-button" onClick={()=>onNavigate("field-insights",fieldId,{analysis:event.source})}>{t("Analizi aç","Open analysis")}</button>}
            {event.kind==="operation"&&<button type="button" className="text-button" onClick={()=>onNavigate("tasks",fieldId,{metric:"memory-operation",analysis:event.payload.operation})}>{t("Saha işini aç","Open fieldwork")}</button>}
            {event.kind==="pilot"&&<button type="button" className="text-button" onClick={()=>onNavigate("intelligence",fieldId,{decision:event.source})}>{t("Değerlendirmeyi aç","Open assessment")}</button>}
            {event.kind==="discovery"&&event.payload.study&&<button type="button" className="text-button" onClick={()=>onNavigate("field-studio",fieldId,{view:"findings",analysis:event.payload.study})}>{t("Bulguya git","Open finding")}</button>}
            {event.impacts?.map(receipt=><ImpactSummary key={receipt.trackId} receipt={receipt} tr={tr} onRun={
              data.tracks.some(track=>track.id===receipt.trackId)?run=>{
                const track=data.tracks.find(item=>item.id===receipt.trackId);
                onNavigate(track.kind==="water"?"scenarios":"twin",fieldId,{metric:track.kind==="water"?"dynamic-twin":"season-twin",analysis:run});
              }:undefined}/>)}
            {event.effects.map(effect=><article key={effect.trackId}>
              <strong>{effect.title} · {state(effect.state)}</strong>
              <p>{text[effect.reason]?label(effect.reason):impactReasonLabel(effect.reason,tr)}</p>
              {Array.isArray(effect.evidence.changed)&&<p>{t("Değişen kaynaklar","Changed sources")} · {effect.evidence.changed.map(label).join(", ")}</p>}
              {effect.evidence.sameDates===false&&<p>{t("Tahmin tarihleri farklı. Toplamlar karşılaştırılmadı.","Forecast dates differ. Totals were kept separate.")}</p>}
              {effect.evidence.measured?.observedMm!=null&&<p>{t("Bağlı kök nemi ölçümünden hesaplanan su açığı","Root depletion calculated from the linked measurement")}
                {" · "+effect.evidence.measured.day+" · "+fmt(effect.evidence.measured.observedMm)+" mm"}</p>}
              {deltas(effect)}
              <div className="decision-memory-actions">
                {links(effect.before,effect.kind,t("Önceki koşum","Previous run"))}
                {links(effect.after,effect.kind,t("Yeni koşum","New run"))}
                <button type="button" className="text-button" onClick={()=>onNavigate("intelligence",fieldId,{metric:"memory-event",analysis:event.id})}>
                  {t("Karar zincirini aç","Open decision history")}</button>
              </div>
            </article>)}
          </details>
        </li>)}
      </ol>}
      {data&&slice.length===0&&<p>{t("Bu seçim için olay kaydı yok.","There are no events for this selection.")}</p>}
      {next&&<button type="button" className="secondary" disabled={busy} onClick={more}>{t("Daha eski olaylar","Older events")}</button>}
      {data?.actions?.length>0&&<details className="memory-detail-panel memory-audit">
        <summary><History size={16} aria-hidden="true"/><strong>{t("İzleme ve kurtarma geçmişi","Watch and recovery history")}</strong></summary>
        <ul className="memory-resource-list">{data.actions.map(row=><li key={row.id}>
          <strong>{label(row.action)}</strong><span>{date(row.createdAt)}{row.title?" · "+row.title:""}</span>
          {row.queuedEvent&&<code title={row.queuedEvent}>{row.queuedEvent.slice(0,10)}</code>}
        </li>)}</ul>
      </details>}
    </div>
  </details>;
}
