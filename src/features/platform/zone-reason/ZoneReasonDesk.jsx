import { useEffect, useRef, useState } from "react";
import { ClipboardCheck, Database, FileStack, History, RefreshCw, Search, Workflow } from "lucide-react";
import { api } from "../../../api";
import { clock, format, query } from "../zone-twin/presentation";
import { ReasonGaps, ReasonMatrix, ReasonSources, ReasonSummary } from "./ReasonEvidence";
import ReasonChecks from "./ReasonChecks";
import ReasonTimeline from "./ReasonTimeline";
import ReasonHandoff from "./ReasonHandoff";
import ReasonContext from "./ReasonContext";
import ReasonHistorySetup from "./ReasonHistorySetup";
import ReasonDependency from "./ReasonDependency";
import "./zone-reason.css";

const pages=[
  ["findings","Bulgular",Search],["checks","Ölçüm sırası",ClipboardCheck],
  ["sources","Kaynaklar",Database],["timeline","Sürümler",History],["handoff","Karar paketi",FileStack],
];

function Readiness({ assessment, state, onWater }) {
  const {currentAssessment,staleReason}=state;
  const mismatch=currentAssessment!==assessment?.id;
  return <div className="reason-empty">
    <span className="reason-empty-icon"><Workflow size={26}/></span>
    <div><h4>{currentAssessment?"Bölgenin neden analizini oluştur":"Önce bölgenin su durumunu kaydet"}</h4>
      <p>{currentAssessment?
        "Su hesabı, kayıtlı uydu görüntüleri ve varsa saha sonuçları aynı sınır sürümünde birlikte değerlendirilecek.":
        "İlk inceleme su durumundaki kayıt ve boşluklardan başlar. Su durumu sekmesinden ilk hesabı oluşturabilirsin."}</p>
      {staleReason&&<small>{staleReason}</small>}
      {!currentAssessment&&<button className="reason-icon-action" type="button" onClick={onWater}>Su durumuna dön</button>}
      {mismatch&&currentAssessment&&<small>İnceleme, sunucuda kayıtlı en güncel su hesabıyla hazırlanır.</small>}
    </div>
  </div>;
}

function AutoReview({ value, run }) {
  if(!value)return null;
  const failed=value.state==="blocked";
  const label=failed?"Son otomatik denetim tamamlanamadı":value.reasoning!==run.id?
    "Önceki sürüm otomatik denetlendi":value.state==="refreshed"?
      "Yeni veriyle otomatik güncellendi":"Otomatik denetim güncel sürümü doğruladı";
  return <details className={"reason-disclosure "+(failed?"reason-warning":"reason-note")}>
    <summary>{label}</summary>
    <p>Son denetim · {clock(value.checkedAt)}</p>
    {failed&&<p>Su durumu ve kaynak kayıtlarını kontrol edip analizi yeniden çalıştırabilirsin.</p>}
  </details>;
}

function WaterStrip({ run }) {
  const {water}=run.manifest;
  return <dl className="reason-strip" aria-label="Su dengesi bağlamı">
    <div><dt>Model su açığı</dt><dd>{water.depletionMm==null?"—":format(water.depletionMm)+" mm"}</dd></div>
    <div><dt>İnceleme eşiği</dt><dd>{water.thresholdMm==null?"—":format(water.thresholdMm)+" mm"}</dd></div>
    <div><dt>Kök derinliği</dt><dd>{water.depthCm==null?"—":format(water.depthCm)+" cm"}</dd></div>
    <div><dt>Bağımsız kök profili</dt><dd>{run.manifest.readings.length}</dd></div>
  </dl>;
}

export default function ZoneReasonDesk({
  open, detail, requestKey, canWrite, revision, point, pickPoint, showPoint, onSource, onMeasure, onWater, onChanged, onEconomy,
}) {
  const {boundary,season,assessment}=detail;
  const scope={boundary:boundary.id,season:season.id};
  const endpoint=requestKey+"/reasoning";
  const [state,setState]=useState(null);
  const [pending,setPending]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const [page,setPage]=useState("findings");
  const [archived,setArchived]=useState(null);
  const [selectedSource,setSelectedSource]=useState("");
  const [activeProtocol,setActiveProtocol]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState({error:"",notice:""});
  const mounted=useRef(true);
  useEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;};
  },[]);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    setPending(true);
    api(endpoint+query(scope),undefined,"GET",{signal:controller.signal}).then(value=>{
      if(!controller.signal.aborted){setState(value);setPending(false);}
    }).catch(error=>{
      if(!controller.signal.aborted){setMessage({error:error.message,notice:""});setPending(false);}
    });
    return ()=>controller.abort();
  },[endpoint,scope.boundary,scope.season,open,refresh,revision]);

  async function command(path, payload, notice) {
    setBusy(true);setMessage({error:"",notice:""});
    try {
      const value=await api(endpoint+"/"+path,{...scope,...payload});
      if(mounted.current) {
        if(value.run)setArchived(null);
        setRefresh(count=>count+1);
        setMessage({error:"",notice});
        onChanged?.();
      }
      return value;
    } catch(error) {
      if(mounted.current)setMessage({error:error.message,notice:""});
      return null;
    } finally {if(mounted.current)setBusy(false);}
  }
  function next(protocol) {setActiveProtocol(protocol);setPage("checks");}
  function source(id) {setSelectedSource(id);setPage("sources");}
  if(!open)return null;
  const run=archived??state?.run;
  const writable=detail.editable&&detail.eligible&&canWrite;
  const canRecord=writable&&!archived;
  const canAct=canRecord&&Boolean(state?.active)&&!pending;
  const reasonProps={run,endpoint,scope,revision:revision+refresh,onSource:source};
  const displayState=archived?{...state,checks:archived.manifest.checks,cutoff:archived.cutoff,
    handoffs:state.handoffs.filter(item=>item.run===archived.id)}:state;
  return <div className="reason-desk" aria-label="Bölge neden analizi">
    <div className="reason-toolbar">
      <div><span className="reason-eyebrow">Tarla zekâsı · Bölge incelemesi</span>
        <h4>Neden analizi</h4></div>
      {writable&&state?.currentAssessment&&<button type="button" className="reason-pill" disabled={busy||pending}
        onClick={()=>command("runs",{},"Neden analizi güncel kaynaklardan oluşturuldu.")}>
        <RefreshCw size={16}/> {run?"Analizi yenile":"Neden analizini oluştur"}
      </button>}
    </div>
    {message.error&&<p className="reason-error" role="alert">{message.error}
      {state===null&&<button type="button" className="reason-icon-action" onClick={()=>{setRefresh(count=>count+1);setMessage({error:"",notice:""});}}>Tekrar dene</button>}
    </p>}
    {message.notice&&<p className="reason-info" role="status">{message.notice}</p>}
    {pending&&<p className="reason-note" role="status">Bölge kanıtları alınıyor…</p>}
    {state?.enabled===false&&<p className="reason-note">Bu işletmede Tarla Zekâsı kullanıma kapalı.</p>}
    {state?.enabled&&!run&&!pending&&<Readiness {...{assessment,state,onWater}}/>}
    {run&&<>
      <div className="reason-snapshot">
        <span>{archived?"Arşiv sürümü":state.active?"Güncel inceleme":"Arşivlenen son inceleme"} · {clock(run.cutoff)}</span>
        {archived&&<button type="button" className="reason-icon-action" onClick={()=>setArchived(null)}>Son incelemeye dön</button>}
      </div>
      {!archived&&!state.active&&writable&&<p className="reason-warning">Yeni saha işlemi veya karar paketi için güncel incelemeyi oluştur.</p>}
      {!archived&&<AutoReview value={state.automatic} {...{run}}/>}
      <ReasonSummary {...{run}} protocols={state.protocols} onNext={next} onPoint={showPoint}/>
      <div className="reason-nav" role="group" aria-label="Neden analizi görünümleri">
        {pages.map(([id,title,Icon])=><button key={id} type="button" aria-pressed={page===id} onClick={()=>setPage(id)}><Icon size={16}/>{title}</button>)}
      </div>
      {page==="findings"&&<>
        <WaterStrip {...{run}}/>
        <ReasonMatrix key={run.id} {...{run}} protocols={state.protocols} onSource={source} onNext={next}/>
        <ReasonDependency {...{run}} protocols={state.protocols} onSource={source}/>
        <ReasonContext key={run.id} {...{run}} onSource={source} onPoint={showPoint}/>
        <ReasonGaps gaps={run.result.gaps} canWrite={writable&&!archived} onData={onMeasure}/>
      </>}
      {page==="checks"&&<ReasonChecks state={displayState} {...{run,activeProtocol,endpoint,scope,busy,canAct,canRecord,point}} revision={reasonProps.revision}
        onProtocol={setActiveProtocol} onCommand={command} onSource={source} onPick={pickPoint} onPoint={showPoint} onData={onMeasure}/>}
      {page==="sources"&&<ReasonSources {...{run}} selected={selectedSource} onSelect={setSelectedSource} onReceipt={onSource}/>}
      {page==="timeline"&&<>
        <ReasonTimeline key={run.id} {...reasonProps} protocols={state.protocols}
          onOpen={value=>setArchived(value.id===state.run?.id?null:value)}/>
        {writable&&<ReasonHistorySetup endpoint={requestKey} {...{scope,busy,archived}}
          onOpen={setArchived} onCommand={command}/>}
      </>}
      {page==="handoff"&&<ReasonHandoff key={run.id} state={displayState} {...{run,scope,endpoint,canAct,busy}} onCommand={command} onNext={next} onPoint={showPoint} onEconomy={onEconomy}/>}
    </>}
  </div>;
}
