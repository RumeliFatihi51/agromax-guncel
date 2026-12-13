import { useEffect,useRef,useState } from "react";
import { Archive, CalendarDays, ClipboardList, Coins, CreditCard, FlaskConical, RefreshCw } from "lucide-react";
import { api } from "../../../api";
import ArchiveDesk from "./ArchiveDesk";
import CashflowDesk from "./CashflowDesk";
import EvidenceReview from "./EvidenceReview";
import LedgerDesk from "./LedgerDesk";
import ScenarioInput from "./ScenarioInput";
import ScenarioResult from "./ScenarioResult";
import TariffDesk from "./TariffDesk";
import { Metric, Notice, Panel, Selector, Status } from "./forms";
import { dateStamp,downloadFile,downloadFromApi,format,packScope,query } from "./presentation";
import { useEconomyQuery } from "./useEconomyQuery";
import "./zone-economics.css";

const pages=[["compare","Planları karşılaştır",FlaskConical],["tariffs","Tarifeler",CreditCard],
  ["calendar","Takvim ve gerçekleşen",CalendarDays],["cash","Gider geçmişi",Coins],["archive","Arşiv",Archive]];

function EconomyHero({ detail, state }) {
  const {boundary,season}=detail;
  return <header className="econ-hero">
    <div className="econ-hero-text">
      <span className="econ-kicker"><Coins size={16}/> Bölge ekonomisi</span>
      <h4>Sulamanın su ve bütçe kararını birlikte ver.</h4>
      <p>Aynı başlangıç koşullarında seçenekleri karşılaştır, uygun saatleri ayır ve sahada gerçekleşen maliyeti kaydet.</p>
    </div>
    <dl className="econ-hero-meta">
      <Metric label="Çalışma bölgesi" value={boundary.name} caption={format(boundary.areaM2/1000,2)+" da · sınır v"+boundary.version}/>
      <Metric label="Kayıtlı sezon" value={season.sowing} caption={state?.writable?"Trakya kışlık buğdayı":"Kayıt görünümü"}/>
    </dl>
  </header>;
}

function HandoffPicker({ state, value, onChange, onReason, context }) {
  const options=state.handoffs.map(item=>({value:item.id,label:"Su kararı · "+dateStamp(item.createdAt)}));
  return <Panel title="Başlangıç için karar paketi" icon={ClipboardList}
    subtitle="Güncel bölge incelemesinin kanıtı, su hesabı ve sınır sürümü birlikte açılır.">
    <Selector label="Doğrulanacak karar paketi" value={value} options={options} onChange={onChange} empty="Karar paketini seç"/>
    {context.loading&&<p className="econ-form-hint" role="status">Karar ve meteoroloji kaynakları doğrulanıyor…</p>}
    {context.error&&<Notice variant="warning">{context.error.message}</Notice>}
    {!options.length&&<Notice>Neden analizinde sulama seçeneklerini karşılaştırmaya uygun bir karar paketi oluştur.</Notice>}
    {(!options.length||context.error)&&<button className="econ-button secondary" type="button" onClick={onReason}>Neden analizine dön</button>}
    {context.value?.context&&<Status tone="green">Kanıt ve sınır doğrulandı</Status>}
  </Panel>;
}

export default function ZoneEconomyDesk({ open, detail, endpoint:zoneEndpoint, canWrite, revision, focus, onChanged, onReason, onForecast, onShow3d }) {
  const endpoint=zoneEndpoint+"/economics";
  const scope=packScope(detail);
  const [tab,setTab]=useState("compare");
  const [handoff,setHandoff]=useState("");
  const [tariff,setTariff]=useState("");
  const [run,setRun]=useState(null);
  const [showInput,setShowInput]=useState(true);
  const [plan,setPlan]=useState("");
  const [busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState("");
  const [failure,setFailure]=useState(null);
  const [serial,setSerial]=useState(0);
  const active=useRef(true);
  useEffect(()=>{
    active.current=true;
    return ()=>{active.current=false;};
  },[]);
  useEffect(()=>{
    if(focus?.handoff){setHandoff(focus.handoff);setTab("compare");setShowInput(true);}
    if(focus?.plan){setPlan(focus.plan);setTab("calendar");}
  },[focus]);
  const status=useEconomyQuery(open?endpoint+query(scope):null,revision+serial);
  const state=status.value;
  const selectedHandoff=handoff||(state?.handoffs.length===1?state.handoffs[0].id:"");
  const context=useEconomyQuery(open&&selectedHandoff?
    endpoint+"/context"+query({...scope,handoff:selectedHandoff}):null,revision);
  const ledger=useEconomyQuery(open&&plan&&tab==="calendar"?endpoint+"/plans/"+plan+query(scope):null,revision+serial);
  const canAct=Boolean(state?.writable)&&detail.editable&&canWrite;
  const payload=context.value?.context;
  const today=state?.clock?.date??detail.today;

  async function action(work, success, mutation=false) {
    setBusy(true);setFailure(null);setFeedback("");
    try {
      const value=await work();
      if(active.current) {
        if(success)setFeedback(typeof success==="function"?success(value):success);
        if(mutation){setSerial(num=>num+1);onChanged?.();}
      }
      return value;
    } catch(error) {
      if(active.current)setFailure(error);
      return null;
    } finally {
      if(active.current)setBusy(false);
    }
  }
  function submit(path,value,message) {
    return action(()=>api(endpoint+"/"+path,{...scope,...value}),message,true);
  }
  function fetchAction(path,message) {
    return action(()=>api(endpoint+"/"+path+query(scope)),message);
  }
  function exportFile(path,filename) {return action(()=>downloadFromApi(endpoint+"/"+path+query(scope),filename));}
  function switchTab(value) {setTab(value);setFailure(null);setFeedback("");}
  async function openRun(id) {
    const response=await fetchAction("runs/"+id);
    if(response?.run){setRun(response.run);setShowInput(false);setTab("compare");}
  }
  async function saveTariff(value) {
    const response=await submit("tariffs",value,"Maliyet tarifesi kaydedildi.");
    if(response?.tariff)setTariff(response.tariff.id);
    return response;
  }
  async function compare(input) {
    const response=await submit("runs",input,"Sulama seçenekleri hesaplandı.");
    if(response?.run){setRun(response.run);setShowInput(false);}
    return response;
  }
  async function onSavePlan(value) {
    const response=await submit("plans",value,"Doğrulanmış saatler saha takvimine alındı.");
    if(response?.plan){setPlan(response.plan.id);setTab("calendar");}
    return response;
  }
  async function exportLedger(kind) {
    if(kind==="profile-outcome") {
      const response=await fetchAction("plans/"+plan+"/profile-outcome");
      if(response?.outcome)downloadFile("agromax-urun-incelemesi-"+plan+".json",response.outcome);
      return;
    }
    const extension=kind==="calendar"?"ics":"csv";
    await exportFile("plans/"+plan+"/"+kind,"agromax-takvim-"+plan+"."+extension);
  }
  if(!open)return null;
  return <div className="econ-desk" aria-label="Bölge ekonomisi">
    <EconomyHero {...{detail,state}}/>
    <div className="econ-nav" role="group" aria-label="Ekonomi çalışma alanı">
      {pages.map(([key,title,Icon])=><button className="econ-button" key={key} type="button" aria-pressed={key===tab}
        onClick={()=>switchTab(key)}><Icon size={17}/>{title}</button>)}
    </div>
    {status.loading&&!state&&<p className="econ-form-hint" role="status">Bölge ekonomisi açılıyor…</p>}
    {status.error&&<Notice variant="error">{status.error.message}<button className="econ-button" type="button"
      onClick={status.refresh}><RefreshCw size={15}/> Tekrar dene</button></Notice>}
    {feedback&&<Notice variant="success">{feedback}</Notice>}
    {failure&&<Notice variant="error">{failure.message}
      {Array.isArray(failure.details?.days)&&<ul>{failure.details.days.map(item=><li key={item.date}>{item.date} · Hava kaynağını kontrol et</li>)}</ul>}
    </Notice>}
    {state?.enabled===false&&<Notice>Bu çalışma alanında Tarla Zekâsı devre dışı.</Notice>}
    {state?.enabled&&<>
      <div className="econ-stack" hidden={tab!=="compare"||!showInput}>
        <HandoffPicker {...{state,context,onReason}} value={selectedHandoff}
          onChange={value=>{setHandoff(value);setFailure(null);}}/>
        {payload&&<ScenarioInput key={payload.transfer.handoff} context={payload} tariffs={state.tariffs}
          {...{tariff,busy,endpoint,scope}} writable={canAct} onTariff={setTariff} onTariffs={()=>switchTab("tariffs")}
          openData={canAct?onForecast:null} onCompare={compare}/>}
      </div>
      {tab==="compare"&&!showInput&&run&&<ScenarioResult key={run.id} {...{run,busy}} writable={canAct}
        onShow3d={onShow3d?plan=>onShow3d(run,plan):undefined}
        onSave={onSavePlan} editor={()=>setShowInput(true)}
        onReplay={()=>fetchAction("runs/"+run.id+"/replay",value=>value.replay.valid?
          "Aynı girdi sürümleri aynı sonucu üretti.":"Yeniden hesaplanan sonuç kayıtla uyuşmadı.")}
        onCsv={()=>exportFile("runs/"+run.id+"/csv","agromax-sulama-"+run.id+".csv")}/>}
      {tab==="tariffs"&&<TariffDesk tariffs={state.tariffs} selected={tariff} {...{today,busy}}
        writable={canAct} onUse={setTariff} onSave={saveTariff} onReturn={()=>switchTab("compare")}/>}
      {tab==="calendar"&&<>
        <Panel title="Bölge takvimi" icon={CalendarDays} subtitle="Onaylanan takvimi seç. Su ve maliyet gerçekleşmelerini aynı sırada gör.">
          <Selector label="Saha takvimi seç" value={plan} onChange={setPlan} empty="Onaylı takvim seç"
            options={state.plans.items.map(item=>({value:item.id,label:item.label+" · "+dateStamp(item.createdAt)}))}/>
          {!state.plans.items.length&&<Notice>Uygun bir sulama seçeneğini karşılaştırma ekranından takvime al.</Notice>}
          {ledger.loading&&!ledger.value&&<p className="econ-form-hint" role="status">Saha defteri alınıyor…</p>}
          {ledger.error&&<Notice variant="error">{ledger.error.message}</Notice>}
        </Panel>
        {ledger.value?.ledger&&<LedgerDesk key={plan} ledger={ledger.value.ledger} {...{today,busy}} writable={canAct} canCancel={canWrite} {...{endpoint,scope}}
          onSave={(slot,input)=>submit("plans/"+plan+"/actuals/"+slot,input,"Gerçekleşme ve kaynak kaydedildi.")}
          onCancel={input=>submit("plans/"+plan+"/cancel",input,"Açık saatler iptal edildi.")}
          onExpenseImport={(input,commit)=>commit?
            submit("plans/"+plan+"/expense-import",input,"Masraf dosyası işlendi."):
            action(()=>api(endpoint+"/plans/"+plan+"/expense-import",{...scope,...input}))}
          onExport={exportLedger} onOpenRun={openRun}/>}
      </>}
      {tab==="cash"&&<CashflowDesk {...{endpoint,scope,today}} revision={revision+serial} onPlan={value=>{
        setPlan(value);switchTab("calendar");
      }}/>}
      {tab==="archive"&&<>
        <EvidenceReview {...{endpoint,scope,today}} revision={revision+serial}/>
        <ArchiveDesk {...{endpoint,scope,busy}} revision={revision+serial} onOpen={openRun}
        onPlan={value=>{setPlan(value);switchTab("calendar");}}/>
      </>}
    </>}
  </div>;
}
