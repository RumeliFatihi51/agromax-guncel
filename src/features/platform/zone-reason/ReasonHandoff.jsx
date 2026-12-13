import { useEffect, useState } from "react";
import { ArrowRight, ClipboardList, Download, FileCheck2, ShieldAlert } from "lucide-react";
import { api } from "../../../api";
import { clock, downloadFile, format, localDate, query } from "../zone-twin/presentation";
import { causes, formatPoint, planningBlocks } from "./presentation";

const actions={inspect:"Saha kontrolü",compare_water_options:"Sulama seçeneklerini karşılaştır"};

function HandoffView({ value, protocols, onPoint, onEconomy }) {
  const {scope,study,water,decision,facts,scenario}=value.payload;
  return <div className="reason-handoff-view">
    <div className="reason-section-heading">
      <div><span className="reason-eyebrow">{value.payload.version}</span><h5>{actions[decision.action]}</h5></div>
      <span className="reason-status" data-state={value.active?"supported":"needs_data"}>
        {!value.verified?"Bütünlük doğrulanamadı":value.eligibleForPlanning?"Plan karşılaştırmasına uygun":value.active?"Güncel saha kaydı":"Önceki karar paketi"}
      </span>
    </div>
    <dl className="reason-values">
      <div><dt>Çalışma bölgesi alanı</dt><dd>{format(scope.areaM2/1000,2)} da</dd></div>
      <div><dt>Su açığı / inceleme eşiği</dt><dd>{format(water.depletionMm)} / {format(water.thresholdMm)} mm</dd></div>
      <div><dt>Su dengesi günü</dt><dd>{localDate(water.referenceDate)}</dd></div>
      <div><dt>İnceleme kesimi</dt><dd>{clock(study.cutoff)}</dd></div>
      <div><dt>Kaynaklar / boşluklar</dt><dd>{facts.evidenceIds.length} / {facts.missing.length}</dd></div>
      {decision.leading&&<div><dt>Desteklenen açıklama</dt><dd>{causes[decision.leading]}</dd></div>}
      {decision.proposedProtocol&&<div><dt>Ölçüm önceliği</dt><dd>{protocols[decision.proposedProtocol].title}</dd></div>}
      <div><dt>Karar notu</dt><dd>{decision.reason}</dd></div>
    </dl>
    {scenario?.startingState&&<details className="reason-disclosure">
      <summary>Planlamaya aktarılan başlangıç</summary>
      <dl className="reason-values">
        <div><dt>İlk plan günü</dt><dd>{localDate(scenario.startingState.firstPlanningDay)}</dd></div>
        <div><dt>Bu alana 1 mm uygulama</dt><dd>{format(scenario.unitBasis.volumePerMmM3,3)} m³</dd></div>
        <div><dt>Bağlı günlük uygulama</dt><dd>{scenario.executed.length} gün</dd></div>
        <div><dt>Uygun hava ufukları</dt><dd>{scenario.forecastCoverage.filter(row=>row.available).map(row=>row.days+" gün").join(", ")||"Hava kaydı gerekli"}</dd></div>
      </dl>
    </details>}
    {decision.proposedPoint&&<button type="button" className="reason-icon-action" onClick={()=>onPoint(decision.proposedPoint)}>
      Saha noktası · {formatPoint(decision.proposedPoint)}
    </button>}
    <div className="reason-actions">
      {value.eligibleForPlanning&&onEconomy&&<button type="button" className="reason-pill"
        onClick={()=>onEconomy(value.id)}>Su ve maliyet planına geç <ArrowRight size={16}/></button>}
      <button type="button" className="reason-icon-action" disabled={!value.verified}
        onClick={()=>downloadFile("agromax-bolge-karari-"+value.id+".json",value)}><Download size={15}/> Karar paketini indir</button>
    </div>
  </div>;
}

export default function ReasonHandoff({ run, state, scope, endpoint, canAct, busy, onCommand, onNext, onPoint, onEconomy }) {
  const {result}=run;
  const compare=result.planning.mode==="scenario_ready";
  const allowInspect=Boolean(result.summary.nextProtocol);
  const [choice,setChoice]=useState(compare?"compare_water_options":"inspect");
  const [selected,setSelected]=useState("");
  const [opened,setOpened]=useState({value:null,error:"",loading:false});
  useEffect(()=>{
    if(!selected)return;
    const controller=new AbortController();
    setOpened({value:null,error:"",loading:true});
    api(endpoint+"/handoffs/"+selected+query(scope),undefined,"GET",{signal:controller.signal}).then(value=>{
      if(!controller.signal.aborted)setOpened({value:value.handoff,error:"",loading:false});
    }).catch(error=>{
      if(!controller.signal.aborted)setOpened({value:null,error:error.message,loading:false});
    });
    return ()=>controller.abort();
  },[selected,endpoint,scope.boundary,scope.season,state.cutoff]);

  return <section className="reason-panel" aria-label="Karar paketi">
    <div className="reason-section-heading">
      <div><h4>Karar paketi</h4><p>Bölgeyi, kanıt sürümlerini ve seçtiğin sonraki adımı birlikte kaydet.</p></div>
      <span className="reason-status" data-state={compare?"supported":"needs_data"}>{compare?"Karşılaştırmaya aday":"Saha incelemesi"}</span>
    </div>
    {result.planning.blocks.length>0&&<div className="reason-planning-gate">
      <div><ShieldAlert size={21}/><strong>Sulama seçeneklerini karşılaştırmadan önce</strong></div>
      <ul>{result.planning.blocks.map(code=><li key={code}>{planningBlocks[code]??code}</li>)}</ul>
      {allowInspect&&<button type="button" className="reason-icon-action" onClick={()=>onNext(result.summary.nextProtocol)}>
        Öncelikli ölçümü aç <ArrowRight size={15}/>
      </button>}
    </div>}
    {canAct&&(allowInspect||compare)&&<form className="reason-handoff-form" onSubmit={async event=>{
      event.preventDefault();
      const form=event.currentTarget;
      const value=await onCommand("handoffs",{run:run.id,action:choice,expected:run.resultDigest,
        reason:new FormData(form).get("reason")},"Karar paketi kaydedildi.");
      if(value?.handoff){setSelected(value.handoff.id);form.reset();}
    }}>
      <label>Bir sonraki adım<select value={choice} onChange={event=>setChoice(event.target.value)}>
        <option value="inspect" disabled={!allowInspect}>Saha kontrolünü planla</option>
        <option value="compare_water_options" disabled={!compare}>Sulama seçeneklerini karşılaştır</option>
      </select></label>
      <label>Karar notu<textarea name="reason" required minLength={8} maxLength={250} rows={2}
        placeholder="Bu bölge için seçtiğin adımı belirt."/></label>
      <button className="reason-pill" type="submit" disabled={busy}><FileCheck2 size={16}/> Karar paketini kaydet</button>
    </form>}
    {state.handoffs.length>0&&<div className="reason-handoff-archive">
      <label><ClipboardList size={17}/> Kayıtlı kararlar<select value={selected} onChange={event=>setSelected(event.target.value)}>
        <option value="">Bir karar paketi aç</option>
        {state.handoffs.map(row=><option key={row.id} value={row.id}>{actions[row.action]} · {clock(row.createdAt)}</option>)}
      </select></label>
      {selected&&opened.loading&&<p className="reason-note" role="status">Karar paketi doğrulanıyor…</p>}
      {selected&&opened.error&&<p className="reason-error" role="alert">{opened.error}</p>}
      {selected&&opened.value&&<HandoffView value={opened.value} protocols={state.protocols} {...{onPoint,onEconomy}}/>}
    </div>}
  </section>;
}
