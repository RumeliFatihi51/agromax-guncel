
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ClipboardList, FlaskConical, Plus, Sprout } from "lucide-react";
import { api } from "../../../api";
import { getLocale } from "../../../i18n/locale";
import StudyMap from "./StudyMap";
import StudyProtocol from "./StudyProtocol";
import StudyObservations from "./StudyObservations";
import StudyReport from "./StudyReport";
import StudyModels from "./StudyModels";
import StudySynthesis from "./StudySynthesis";
import StudyActions from "./StudyActions";
import { armKeys, choose, formatter, kindLabel, uid } from "./format";
import "./field-study.css";

function StudyOverview({detail,t,canManage,canWrite,busy,command,onNavigate,field}) {
  const {study}=detail;
  const {protocol,source}=study;
  const [closing,setClosing]=useState(false);
  const [approval,setApproval]=useState(false);
  const actionable=detail.current&&canManage&&study.state==="proposed";
  const point=Object.fromEntries(armKeys.map(arm=>[arm,protocol[arm].point]));
  return <section className="field-study-card">
    <div className="field-study-section-head">
      <div><h2>{protocol.title}</h2><p>{protocol.question}</p></div>
      <span className="field-study-chip">{kindLabel(study.state,t)}</span>
    </div>
    {!detail.current&&<p className="field-study-alert">{t("Parsel sınırı değişti. Önceki protokol arşivden okunabilir.","The parcel boundary changed. The previous protocol remains in the archive.")}</p>}
    <div className="field-study-timeline">
      {[["baselineDay",t("Başlangıç","Baseline")],["interventionDay",t("Uygulama","Intervention")],["followupDay",t("İzleme","Follow-up")]].map(([name,label])=>
        <div key={name}><span>{label}</span><strong>{protocol[name]}</strong></div>)}
    </div>
    <p>{protocol.depthCm} cm · {protocol.replicates} {t("tekrar","readings")} · {t("Başarı eşiği","Success threshold")} {protocol.minGainPp} pp · {t("En fazla ek su","Maximum additional water")} {protocol.maxWaterExtraM3} m³</p>
    {detail.current&&<StudyMap geometry={field.geometry} points={point} t={t}/>}
    <div className="field-study-site-grid">
      {armKeys.map(arm=><article className={"field-study-site is-"+arm} key={arm}>
        <h3>{kindLabel(arm,t)}</h3><p>{protocol[arm].practice}</p><small>{protocol[arm].point.join(", ")}</small>
      </article>)}
    </div>
    <div className="field-study-actions">
      {source.discovery&&<button type="button" className="secondary" onClick={()=>onNavigate("intelligence",field.id,{metric:"discovery",analysis:source.discovery.id})}>
        {t("Discovery bulgusunu aç","Open Discovery finding")}<ArrowRight size={16}/>
      </button>}
      {source.portfolio&&<button type="button" className="secondary" onClick={()=>onNavigate("economics",field.id,{metric:"farm-portfolio",analysis:source.portfolio.id})}>
        {t("Kaynak işletme planı","Source farm plan")}<ArrowRight size={16}/>
      </button>}
      {source.forecast&&<button type="button" className="secondary" onClick={()=>onNavigate("twin",field.id,{metric:"dynamic-twin",analysis:source.forecast.run})}>
        {t("Kaynak su tahmini","Source water forecast")}<ArrowRight size={16}/>
      </button>}
      {actionable&&!approval&&<button type="button" className="primary" onClick={()=>setApproval(true)}>
        {t("Protokolü onayla","Approve protocol")}
      </button>}
    </div>
    {approval&&actionable&&<form className="field-study-form is-inline" onSubmit={async event=>{
      event.preventDefault();
      const data=new FormData(event.currentTarget);
      const [hours,minutes]=String(data.get("start")).split(":").map(Number);
      if(await command("approve",{team:data.get("team"),start:60*hours+minutes,minutes:Number(data.get("minutes"))}))setApproval(false);
    }}>
      <fieldset disabled={busy}>
        <legend>{t("Saha’da dört ölçüm işi oluştur","Create four measurement jobs in Fieldwork")}</legend>
        <p>{t("İşler taslak olarak açılır. Saha takviminden ayrı ayrı onaylanır.",
          "Jobs open as drafts. Schedule each one in Fieldwork.")}</p>
        <div className="field-study-grid">
          <label>{t("Ekip","Crew")}<input name="team" required maxLength={120}/></label>
          <label>{t("İlk ölçüm saati","First measurement time")}<input name="start" type="time" min="06:00" max="18:00" defaultValue="08:00" required/></label>
          <label>{t("Ölçüm başına dakika","Minutes per visit")}<input name="minutes" type="number" min={15} max={60} defaultValue={30} required/></label>
        </div>
      </fieldset>
      <button type="submit" className="primary" disabled={busy}>{t("Onayla ve taslakları aç","Approve and open drafts")}</button>
    </form>}
    {detail.operations.length>0&&<div className="field-study-subsection">
      <h3>{t("Ölçüm işleri","Measurement jobs")}</h3>
      <ul className="field-study-history">{detail.operations.map(row=><li key={row.id}>
        <strong>{row.title}</strong><small>{row.day} · {kindLabel(row.state,t)}</small>
        <button type="button" className="text-button" onClick={()=>onNavigate("tasks",field.id,{metric:"memory-operation",analysis:row.id})}>
          {t("Saha işini aç","Open fieldwork")}<ArrowRight size={15}/>
        </button>
      </li>)}</ul>
    </div>}
    {detail.closing&&<p>{t("Arşiv nedeni","Archive reason")} · {detail.closing.reason}</p>}
    {canWrite&&canManage&&study.state!=="closed"&&<div className="field-study-subsection">
      {closing?<form className="field-study-form is-inline" onSubmit={async event=>{
        event.preventDefault();
        if(await command("close",{reason:new FormData(event.currentTarget).get("reason")}))setClosing(false);
      }}>
        <label>{t("Arşiv nedeni","Archive reason")}<input name="reason" minLength={8} maxLength={500} required/></label>
        <button disabled={busy} type="submit" className="secondary">{t("Arşivi doğrula","Confirm archival")}</button>
      </form>:<button className="text-button" type="button" onClick={()=>setClosing(true)}>{t("Deneyi arşivle","Archive study")}</button>}
    </div>}
  </section>;
}

export default function FieldStudyDesk({page,location,fields,workspace,onNavigate}) {
  const locale=getLocale();
  const t=choose(locale);
  const format=formatter(locale,t);
  const field=fields.find(row=>row.id===location.field && row.geometry && !row.demo);
  const fieldId=field?.id;
  const id=location.analysis;
  const reportId=location.view;
  const endpoint="v1/fields/"+fieldId+"/learning/field-evidence";
  const canWrite=workspace.role!=="viewer";
  const canManage=["owner","manager"].includes(workspace.role);
  const [data,setData]=useState(null);
  const [library,setLibrary]=useState(null);
  const [options,setOptions]=useState(null);
  const [enabled,setEnabled]=useState(true);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [mode,setMode]=useState(id?"study":location.priorAnalysis||location.decision?"create":"library");
  const lastWrite=useRef(null);
  const writePending=useRef(false);
  const route=(next,query={})=>onNavigate(next,fieldId,{metric:"field-evidence",...query});
  useEffect(()=>{
    if(!fieldId){
      setLoading(false);
      return;
    }
    const controller=new AbortController();
    setLoading(true);
    setError("");
    const signal={signal:controller.signal};
    Promise.all([
      api(endpoint,undefined,"GET",signal),
      id?api(endpoint+"/"+id+(reportId?"?report="+reportId:""),undefined,"GET",signal):
        api(endpoint+"/options",undefined,"GET",signal),
    ]).then(([list,detail])=>{
      if(controller.signal.aborted)return;
      setEnabled(list.enabled!==false);
      setLibrary(list.studies??[]);
      if(id)setData(detail);
      else setOptions(detail.options??null);
    }).catch(problem=>{if(!controller.signal.aborted)setError(problem.message);})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[endpoint,fieldId,id,reportId]);

  async function write(path,payload) {
    if(writePending.current)return null;
    writePending.current=true;
    setBusy(true);
    setError("");
    const {mutation:_mutation,...rest}=payload;
    const signature=JSON.stringify([path,rest]);
    if(lastWrite.current?.signature!==signature)lastWrite.current={signature,id:uid()};
    try {
      return await api(path,{...rest,mutation:lastWrite.current.id});
    } catch (problem) {
      setError(problem.message);
      return null;
    } finally {
      writePending.current=false;
      setBusy(false);
    }
  }
  async function execute(action,body) {
    const saved=await write(endpoint+"/"+id+"/"+action,{...body,expected:data.version});
    if(!saved)return false;
    if(saved.preview)return saved;
    setData(saved);
    if(reportId)route(page,{analysis:id});
    return saved;
  }
  async function save(input) {
    const saved=await write(endpoint,input);
    if(saved?.study)route(page,{analysis:saved.study.id});
  }
  return <section className="field-study" aria-labelledby="field-study-title">
    <header className="field-study-hero">
      <button type="button" className="text-button" onClick={()=>onNavigate(page,fieldId)}>
        <ArrowLeft size={17}/>{t("Çalışma alanına dön","Back to workspace")}
      </button>
      <div>
        <div>
          <span>{field?.name??t("Araştırma","Research")}</span>
          <h1 id="field-study-title">{t("Saha Deneyleri","Field Studies")}</h1>
          <p>{t("Bir bulguyu saha ölçümüyle sınayıp neyin işe yaradığını kaydet.",
            "Test a finding with field measurements and record what worked.")}</p>
        </div>
        <FlaskConical className="field-study-hero-icon" size={58} strokeWidth={1.4} aria-hidden="true"/>
      </div>
    </header>
    <div className="field-study-content">
      <nav aria-label={t("Deney ekranları","Study views")} className="field-study-nav">
        {id&&<button type="button" className="text-button" onClick={()=>route(page)}>
          <ArrowLeft size={16}/>{t("Tüm deneyler","All studies")}
        </button>}
        {!id&&<button type="button" className="text-button" aria-current={mode==="library"?"page":undefined} onClick={()=>setMode("library")}>
          <ClipboardList size={16}/>{t("Deney arşivi","Study archive")}
        </button>}
        {!id&&canWrite&&<button type="button" className="text-button" aria-current={mode==="create"?"page":undefined} onClick={()=>setMode("create")}>
          <Plus size={16}/>{t("Yeni protokol","New protocol")}
        </button>}
        {!id&&canManage&&field&&<button type="button" className="text-button" aria-current={mode==="models"?"page":undefined} onClick={()=>setMode("models")}>
          <Sprout size={16}/>{t("Model sınaması","Model validation")}
        </button>}
        {!id&&field&&<button type="button" className="text-button" aria-current={mode==="synthesis"?"page":undefined} onClick={()=>setMode("synthesis")}>
          <FlaskConical size={16}/>{t("İşletme özeti","Farm study summary")}
        </button>}
      </nav>
      {!field&&<section className="field-study-card"><h2>{t("Parsel seç","Select a parcel")}</h2>
        <label>{t("Sınırı kayıtlı parsel","Parcel with a saved boundary")}
          <select value="" onChange={event=>onNavigate(page,event.target.value,{metric:"field-evidence"})}>
            <option value="">{t("Parsel seç","Select a parcel")}</option>
            {fields.filter(item=>item.geometry&&!item.demo).map(item=><option value={item.id} key={item.id}>{item.name}</option>)}
          </select>
        </label>
      </section>}
      {error&&<p role="alert" className="field-study-alert">{error}</p>}
      {loading&&<p role="status">{t("Saha deneyleri okunuyor…","Loading field studies…")}</p>}
      {!enabled&&<p className="field-study-alert">{t("Tarla Zekâsı bu çalışma alanında kapalı.","Field Intelligence is disabled in this workspace.")}</p>}
      {field&&enabled&&!loading&&mode==="library"&&<section className="field-study-card">
        <h2>{t("Kayıtlı deneyler","Saved studies")}</h2>
        {!library?.length&&<p>{t("Bu parsel için henüz deney kaydı yok.","This parcel has no study records yet.")}</p>}
        <ul className="field-study-library">
          {library?.map(row=><li key={row.id}>
            <div><strong>{row.title}</strong><small>{row.followupDay} · {kindLabel(row.state,t)}</small></div>
            <button type="button" className="secondary" onClick={()=>route(page,{analysis:row.id})}>
              {t("Deneyi aç","Open study")}<ArrowRight size={16}/>
            </button>
          </li>)}
        </ul>
      </section>}
      {field&&enabled&&mode==="create"&&options&&canWrite&&<StudyProtocol {...{options,field,t,busy}}
        prefill={{discovery:location.decision,portfolio:location.priorAnalysis}} onSave={save} onCancel={()=>setMode("library")}/>}
      {field&&enabled&&mode==="models"&&canManage&&<StudyModels {...{endpoint,t,format,onNavigate}} field={fieldId} today={options?.today}/>}
      {field&&enabled&&mode==="synthesis"&&<StudySynthesis {...{endpoint,t,format,onNavigate}}/>}
      {data?.study&&field&&<>
        <nav className="field-study-nav" aria-label={t("Ortak saha kaydı","Shared field study")}>
          {[["intelligence",t("Architect","Architect")],["twin",t("Dijital İkiz","Digital Twin")],
            ["economics",t("Ekonomi","Economics")],["tasks",t("Saha","Fieldwork")]].map(([next,label])=>
            <button key={next} type="button" className="text-button" aria-current={next===page?"page":undefined}
              onClick={()=>route(next,{analysis:id,...reportId&&{view:reportId}})}>{label}</button>)}
        </nav>
        <StudyOverview detail={data} command={execute} {...{t,canWrite,canManage,busy,onNavigate,field}}/>
        <StudyActions detail={data} field={fieldId} {...{t,onNavigate}}/>
        <StudyObservations detail={data} command={execute} {...{t,format,canWrite,busy}}/>
        <StudyReport detail={data} command={execute} {...{t,format,canWrite,busy,onNavigate,page}} field={fieldId}
          onOpenReport={view=>route(page,{analysis:id,view})}/>
      </>}
    </div>
  </section>;
}
