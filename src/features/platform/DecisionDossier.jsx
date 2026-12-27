import { currencyFormatter } from "../../i18n/currency.js";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, Download, GitBranch } from "lucide-react";
import { api } from "../../api";
import { impactReasonLabel } from "../../../shared/decision-impact-labels";
import { ImpactSummary } from "./DecisionImpact";
import "./decision-dossier.css";

const names = {
  record: ["Gider kaydı", "Expense record"],
  operation: ["Saha işi", "Fieldwork"],
  analysis: ["Uydu analizi", "Satellite analysis"],
  correction: ["Kaynak düzeltmesi", "Source correction"],
  observation: ["Saha ölçümü", "Field observation"],
  review: ["İnceleme", "Review"],
  archived: ["Arşivde", "Archived"],
  recomputed: ["Yeniden hesaplandı", "Recalculated"],
  unchanged: ["Aynı hesap", "Unchanged"],
  open: ["Açık inceleme", "Open review"],
  in_review: ["İncelemede", "In review"],
  needs_data: ["Veri bekleniyor", "Waiting for data"],
  closed: ["İnceleme kapalı", "Review closed"],
  superseded: ["Yeni sürüm var", "Superseded"],
  approved: ["Onaylı", "Approved"],
  draft: ["Taslak", "Draft"],
  queued: ["Sırada", "Queued"],
  failed: ["İşlenemedi", "Failed"],
  completed: ["İşlendi", "Processed"],
};
const label = (value, tr) => names[value]?.[tr ? 0 : 1] ?? value;
const date = (value,tr) => new Intl.DateTimeFormat(tr?"tr-TR":"en-GB",{
  dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Istanbul",
}).format(new Date(value));
const money = (value,tr,currency="TRY") => value == null ? "—" :
  currencyFormatter(tr?"tr-TR":"en-GB", {currency}).format(value/100);

function download(result) {
  const { enabled:_,...snapshot } = result;
  const blob = new Blob([JSON.stringify(snapshot,null,2)+"\n"],{type:"application/json"});
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = "agromax-karar-zinciri-"+snapshot.digest.slice(0,12)+".json";
  anchor.click();
  setTimeout(()=>URL.revokeObjectURL(href),1000);
}

function Expense({ expense,tr }) {
  if (!expense) return null;
  const {before,after}=expense;
  const versions = tr ? ["Önceki gider", "Yeni gider"] : ["Previous expense","New expense"];
  return <dl className="dossier-values">
    {[before,after].map((row,index)=><div key={versions[index]}>
      <dt>{versions[index]}</dt>
      <dd>{row ? <>{money(row.amountMinor,tr,row.currency)} <small>· {tr?"Sürüm":"Revision"} {row.version} · {row.day}</small></> : "—"}</dd>
    </div>)}
  </dl>;
}

function WorkReview({ entries,tr,fieldId,onNavigate }) {
  if (!entries?.length) return null;
  return <div className="dossier-work">
    <strong>{tr?"Gideri değişen saha işleri":"Fieldwork affected by the expense change"}</strong>
    <ul>
      {entries.map(entry=><li key={entry.id}>
        <div><b>{entry.title}</b><small>{entry.day} · {label(entry.state,tr)} · {tr?"Sürüm":"Revision"} {entry.revision}</small></div>
        <span>{money(entry.originalMinor,tr)} → {money(entry.replacementMinor,tr)}</span>
        <button className="text-button" type="button" onClick={()=>onNavigate("tasks",fieldId,{metric:"memory-operation",analysis:entry.id})}>
          {tr?"Saha işini aç":"Open fieldwork"}<ArrowUpRight size={14}/>
        </button>
      </li>)}
    </ul>
  </div>;
}

function DossierEvent({ entry,tr,fieldId,onNavigate,onEvent,selected }) {
  const {event,effects,impacts,reviews}=entry;
  const t=(a,b)=>tr?a:b;
  const openRun = (kind,run) => onNavigate(kind==="water"?"scenarios":"twin",fieldId,{
    metric:kind==="water"?"dynamic-twin":"season-twin",analysis:run,
  });
  const heading = event.kind==="record"&&event.payload.category!=="cost" ? t("İşletme kaydı","Farm record") : label(event.kind,tr);
  return <article className="dossier-event">
    <header><div><h4>{heading}</h4><small>{date(event.createdAt,tr)}</small></div>
      <span className="memory-tag">{label(event.state,tr)}</span></header>
    {entry.boundary==="historical"&&<p>{t("Önceki parsel sınırı","Previous parcel boundary")}</p>}
    {entry.sourceCoverage==="revision_unavailable"&&<p>{t("Bu eski olayın gider sürümleri arşivde yok.","This legacy event has no archived expense versions.")}</p>}
    <Expense expense={event.payload.expense} tr={tr}/>
    {effects.map(effect=><section key={effect.trackId} className="dossier-effect">
      <h5>{effect.title} · {label(effect.state,tr)}</h5>
      <p>{impactReasonLabel(effect.reason,tr)}</p>
      {effect.evidence.options?.filter(row=>row.cost?.delta!=null).length>0&&<ul className="dossier-options">
        {effect.evidence.options.filter(row=>row.cost?.delta!=null).map(row=><li key={row.key??row.title}>
          {row.title??row.key} <b>{money(row.cost.before,tr)} → {money(row.cost.after,tr)}</b>
        </li>)}
      </ul>}
      <WorkReview entries={effect.evidence.workReview} {...{tr,fieldId,onNavigate}}/>
      {effect.evidence.workReviewLimited&&<p>{t("Saha işi incelemesi kayıt sınırına ulaştı.","The fieldwork review reached its record limit.")}</p>}
      <div className="dossier-actions">
        <button className="text-button" type="button" onClick={()=>openRun(effect.kind,effect.before)}>{t("Önceki hesabı aç","Open previous run")}</button>
        {effect.after&&<button className="text-button" type="button" onClick={()=>openRun(effect.kind,effect.after)}>{t("Yeni hesabı aç","Open new run")}</button>}
      </div>
    </section>)}
    {impacts.map(impact=><ImpactSummary key={impact.trackId} receipt={impact} tr={tr}
      onRun={effects.find(row=>row.trackId===impact.trackId)?run=>openRun(effects.find(row=>row.trackId===impact.trackId).kind,run):undefined}/>)}
    {reviews.length>0&&<ul className="dossier-options">{reviews.map(review=><li key={review.id}>
      <div><strong>{label(review.state,tr)}</strong><p>{impactReasonLabel(review.blocker,tr)}</p></div>
      <button className="text-button" type="button" onClick={()=>onNavigate("intelligence",fieldId,{metric:"decision-memory",analysis:review.track})}>
        {t("İnceleme kuyruğunu aç","Open review queue")}<ArrowUpRight size={14}/>
      </button>
    </li>)}</ul>}
    <div className="dossier-actions">
      {event.kind==="record"&&event.payload.category==="cost"&&selected.source!==event.source&&
        <button className="text-button" type="button" onClick={()=>onNavigate("finance",fieldId,{metric:"memory-expense",analysis:event.source})}>
          {t("Gider kaydına git","Open the expense record")}<ArrowUpRight size={14}/>
        </button>}
      {event.kind==="operation"&&event.payload.operation&&
        <button className="text-button" type="button" onClick={()=>onNavigate("tasks",fieldId,{metric:"memory-operation",analysis:event.payload.operation})}>
          {t("Saha işine git","Open the fieldwork record")}<ArrowUpRight size={14}/>
        </button>}
      {onEvent&&<button className="text-button" type="button" onClick={()=>onEvent(event.id)}>{t("Olay ayrıntısı","Event details")}</button>}
    </div>
  </article>;
}

export default function DecisionDossier({ fieldId,selected,tr,onNavigate,onEvent,revision,initialOpen=false }) {
  const [open,setOpen]=useState(initialOpen);
  const [pages,setPages]=useState([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [reload,setReload]=useState(0);
  const [asOf,setAsOf]=useState(null);
  const [dateError,setDateError]=useState("");
  const active=useRef(null);
  const query=new URLSearchParams({...selected,...asOf&&{asOf}}).toString();
  const endpoint="v1/fields/"+fieldId+"/learning/decision-memory/dossier";
  const t=(a,b)=>tr?a:b;
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);setError("");setPages([]);
    api(endpoint+"?"+query,undefined,"GET",{signal:controller.signal}).then(result=>{
      if(!controller.signal.aborted)setPages([result]);
    }).catch(problem=>{
      if(!controller.signal.aborted)setError(problem.message);
    }).finally(()=>{
      if(!controller.signal.aborted)setBusy(false);
    });
    return ()=>active.current?.abort();
  },[endpoint,query,open,revision,reload]);
  const last=pages.at(-1);
  async function loadMore() {
    if(busy||!last?.next)return;
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);setError("");
    const params=new URLSearchParams(query);
    params.set("before",last.next);
    try {
      const next=await api(endpoint+"?"+params,undefined,"GET",{signal:controller.signal});
      if(!controller.signal.aborted)setPages(previous=>[...previous,next]);
    } catch(problem) {
      if(!controller.signal.aborted)setError(problem.message);
    } finally {
      if(!controller.signal.aborted)setBusy(false);
    }
  }
  return <details className="decision-dossier memory-detail-panel" open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary><GitBranch size={17}/><strong>{t("Kaynak ve karar zinciri","Sources and decision history")}</strong><ChevronDown size={15}/></summary>
    {open&&<div className="dossier-body">
      <form className="dossier-actions" onSubmit={event=>{
        event.preventDefault();
        const value=String(new FormData(event.currentTarget).get("date"));
        const instant=new Date(value+"+03:00");
        if(!value||!Number.isFinite(instant.getTime())||instant.getTime()>Date.now()){
          setDateError(t("Geçmiş bir tarih ve saat seç.","Choose a date and time in the past."));
          return;
        }
        setDateError("");
        setAsOf(instant.toISOString());
      }}>
        <label>{t("O ana kadar · İstanbul","Show as of · Istanbul")}<input name="date" type="datetime-local" required/></label>
        <button type="submit" className="secondary">{t("Tarihe dön","Show saved history")}</button>
        {asOf&&<button type="button" className="text-button" onClick={()=>{setAsOf(null);setDateError("");}}>
          {t("Güncel olaylara dön","Return to latest events")}</button>}
      </form>
      {dateError&&<p role="alert">{dateError}</p>}
      {busy&&<p role="status">{t("Karar kayıtları okunuyor…","Loading decision records…")}</p>}
      {error&&<div><p role="alert">{error}</p><button type="button" className="secondary" onClick={()=>setReload(value=>value+1)}>
        {t("Tekrar dene","Retry")}</button></div>}
      {last?.enabled===false&&<p>{t("Bu işletmede Karar Hafızası kapalı.","Decision Memory is disabled in this workspace.")}</p>}
      {last?.enabled===true&&!pages[0].entries.length&&<p>{t("Bu kaynak için kaydedilmiş karar olayı bulunmadı.","No recorded decision events were found for this source.")}</p>}
      {pages.flatMap(result=>result.entries??[]).map(entry=><DossierEvent key={entry.event.id}
        {...{entry,tr,fieldId,onNavigate,onEvent,selected}}/>)}
      <div className="dossier-actions">
        {last?.next&&<button type="button" className="secondary" onClick={loadMore} disabled={busy}>{t("Daha eski kayıtları getir","Load older records")}</button>}
        {last?.entries?.length>0&&<button type="button" className="text-button" onClick={()=>download(last)}><Download size={15}/>
          {t("Son sayfanın kanıt dosyasını indir","Download the latest page of evidence")}</button>}
      </div>
    </div>}
  </details>;
}
