import {useState,useEffect,useRef,useCallback} from "react";
import {api} from "../../api";
import {workspaceSync} from "../../sync/sync-hub";
import {lifecyclePages} from "../../../shared/lifecycle.mjs";
import "./module-lifecycle.css";

const phases={pre:"Öncesi",live:"Canlı",post:"Sonrası"};
const tiers={baseline:"Baz kural",hybrid:"Hibrit",ml_primary:"ML Öncelikli"};
const number=(value,unit)=>value==null?"Veri yok":Number(value).toLocaleString("tr-TR",{maximumFractionDigits:3})+" "+(unit??"");
const moduleTitles={"water-balance":"Su dengesi","dynamic-twin":"Dijital İkiz","season-twin":"Sezon İkizi","physics-twin":"4D Fizik İkizi","war-room":"4D Zaman Makinesi","roi-mrv":"Ekonomi ve MRV",mrv:"Su ve karbon raporu","season-finance":"Sezon Simülatörü","application-center":"Reçete ve Operasyonlar","soil-twin":"Toprak Sağlığı","growth-twin":"Bitki Büyümesi",microclimate:"Mikro-İklim","data-cube":"Veri Birleştirme Küpü",vision:"Görüntü ML",solar:"Güneş–Su–Tarife","station-mesh":"Saha İstasyonu",fleet:"Filo İşletim Sistemi",clearing:"Bölgesel Kaynak Takas","health-watch":"Salgın ve Zararlı Radarı",trade:"B2B Ticaret Merkezi",origins:"Menşe Pasaportu",macro:"Makro Gıda ve Kuraklık"};
const titleOf=key=>moduleTitles[key]??key;
const targetPage=module=>Object.entries(lifecyclePages).find(([,value])=>value===module)?.[0]??module;
const sameFamily=(a,b)=>["roi-mrv","mrv"].includes(a)&&["roi-mrv","mrv"].includes(b)||["water-balance","dynamic-twin","season-twin","war-room"].includes(a)&&["water-balance","dynamic-twin","season-twin","war-room"].includes(b);

export default function ModuleLifecycleCopilot({workspace,page,module,field,onNavigate}){
 const [currentModule,setModule]=useState(module),[phase,setPhase]=useState("pre"),[status,setStatus]=useState(null),[report,setReport]=useState(null),[stale,setStale]=useState(false);
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [edit,setEdit]=useState(""),[revised,setRevised]=useState(""),[decision,setDecision]=useState(""),[family,setFamily]=useState("calibration");
 const operation=useRef(null),serial=useRef(0),alive=useRef(true),live=useRef(false),reportRef=useRef(null),actionLock=useRef(false);
 const organization=["fleet","clearing","trade","origins","macro"].includes(module);
 const root=organization?"v1":field?.id?"v1/fields/"+field.id:null;
 const load=useCallback(async(selected=currentModule,stage=phase,op=operation.current,gemini=false)=>{
  if(!root)return;
  const version=++serial.current;
  setBusy(true);setError("");
  try{
   const meta=await api(root+"/ml-status?"+new URLSearchParams({module:selected,phase:stage,...(op?{operationId:op}:{})}),undefined,"GET");
   const result=await api(root+"/lifecycle-insight",{module:selected,phase:stage,state:op?{operationId:op}:{},sourceDigest:meta.sourceDigest,useGemini:gemini},"POST");
   if(!alive.current||serial.current!==version)return;
   setStatus(meta);setReport(result);reportRef.current=result;setStale(false);
   setPhase(stage);setDecision("");setEdit("");setRevised("");
   if(stage==="live"&&["completed","failed"].includes(result.operation?.state)){
    live.current=false;void load(selected,"post",op);
   }
  }catch(e){if(alive.current&&serial.current===version){setError(e.message);if(e.status===409)setStale(true);}}
  finally{if(alive.current&&serial.current===version)setBusy(false);}
 },[root,currentModule,phase]);
 const loadRef=useRef(load);loadRef.current=load;
 useEffect(()=>{
  alive.current=true;operation.current=null;live.current=false;reportRef.current=null;
  setModule(module);setReport(null);setStatus(null);setPhase("pre");setNotice("");setStale(false);
  void load(module,"pre",null);
  return ()=>{alive.current=false;serial.current++;};
 },[root,module,workspace.id]);
 useEffect(()=>{
  if(!root)return;
  let timer;
  function changed(event){
   const e=event.detail;
   if(e.field!==(organization?undefined:field?.id)||e.scope!==workspaceSync.scope||e.module!==module&&!sameFamily(e.module,module))return;
   clearTimeout(timer);
   setModule(e.module);setStale(true);operation.current=e.operationId;live.current=e.phase==="live";
   setPhase(e.phase);
   // The request journal is created server-side; allow it to arrive before reading.
   timer=setTimeout(()=>void loadRef.current(e.module,e.phase,e.operationId),e.phase==="live"?450:100);
  }
  window.addEventListener("agromax-lifecycle",changed);
  return ()=>{window.removeEventListener("agromax-lifecycle",changed);clearTimeout(timer);};
 },[root,module,workspace.id]);
 useEffect(()=>{
  if(!root)return;
  const timer=setInterval(async()=>{
   if(live.current&&!busy){await load(currentModule,"live",operation.current);return;}
   if(!reportRef.current)return;
   try{const meta=await api(root+"/ml-status?"+new URLSearchParams({module:currentModule,phase,...(operation.current?{operationId:operation.current}:{})}),undefined,"GET");if(alive.current&&meta.sourceDigest!==reportRef.current.sourceDigest){setStale(true);setStatus(meta);}}catch{}
  },live.current?3500:20000);
  return ()=>clearInterval(timer);
 },[root,currentModule,busy,load,phase]);
 if(!root)return null;
 const locked=stale||busy||!report||!status?.canFeedback;
 async function feedback(choice,makeDraft=false){
  if(locked||actionLock.current||organization&&makeDraft)return;
  actionLock.current=true;setBusy(true);setError("");setNotice("");
  try{
   const fresh=await api(root+"/ml-status?"+new URLSearchParams({module:currentModule,phase,...(operation.current?{operationId:operation.current}:{})}),undefined,"GET");
   if(fresh.sourceDigest!==report.sourceDigest){setStale(true);throw Error("Veri değişti. Önce yorumu güncelle.");}
   const payload={module:currentModule,suggestionDigest:report.digest,decision:choice,applyDraft:makeDraft,delta:{...(edit.trim()?{note:edit.trim()}:{}),...(choice==="edited"&&revised!==""&&Number.isFinite(Number(revised))&&report.prediction?{original:report.prediction.value,revised:Number(revised),difference:Number(revised)-report.prediction.value,unit:report.prediction.unit}:{})},...(report.outcome?{outcomeRef:report.outcome.id}:{})};
   const saved=await api(root+"/ml-feedback",payload,"POST");
   if(makeDraft){
    if(!saved.draftId)throw Error("Taslak kaydı bulunamadı.");
    setNotice("Saha kontrolü taslağı oluşturuldu. Filiz karar masasında onaylanabilir.");
   }else setNotice("Geri bildirim kaydedildi.");
   setDecision(choice);setEdit("");
  }catch(e){setError(e.message);}finally{setBusy(false);actionLock.current=false;}
 }
 async function modelAction(action,m){
  if(actionLock.current)return;
  actionLock.current=true;setBusy(true);setError("");setNotice("");
  try{
   const result=await api(root+"/ml-models/"+action,{module:currentModule,family:m?.family??family,...(m?{version:m.version}:{})},"POST");
   setNotice(result.reason??(action==="train"?"Aday model ve bağımsız sınama kaydedildi.":"Model sürümü güncellendi."));
   await load(currentModule,phase,operation.current);
  }catch(e){setError(e.message);}finally{actionLock.current=false;setBusy(false);}
 }
 const badges=<div className="lc-badges">{page==="trade"&&<span>{phases[phase]}</span>}{page!=="trade"&&<span className="lc-phase-label">{phases[phase]}</span>}<span>{report?.mode==="gemini_grounded"?"Gemini kaynak seçimi":"Yerel AI + ML"}</span><span className="lc-tier">{tiers[report?.evidenceTier??"baseline"]}</span>{(!organization&&field?.demo)||report?.sample?<span className="lc-warning">Örnek veri</span>:null}</div>;
 const action=<button type="button" className="lc-action" onClick={()=>setOpen(v=>!v)} aria-expanded={open}>{open?"Detayı kapat":"Çıkarımı incele"} {open?"↑":"↓"}</button>;
 const refresh=stale
  ?<button type="button" className="lc-refresh" disabled={busy} onClick={()=>load(currentModule,phase,operation.current)}>Veri değişti — Yorumu güncelle</button>
  :!busy&&<button type="button" className="lc-reload" onClick={()=>load(currentModule,phase,operation.current)}>Yenile</button>;
 const summary=busy?"Kaynaklar karşılaştırılıyor…":report?.reasoningChain?.[1]?.claim??"Güncel kaynak aranıyor.";
 const compact=page!=="trade"&&page!=="drone-control"&&!open;
 return <section data-compact={compact||undefined} className="lifecycle-copilot" aria-label="Modül AI ve ML çıkarımı">
  {compact?<header className="lc-compact-bar">
    <span className="lc-compact-label"><strong>Filiz</strong> · {phases[phase]} · {report?.mode==="gemini_grounded"?"Gemini":"Yerel ML"}{report?.sample||(!organization&&field?.demo)?" · Örnek":""}</span>
    <span className="lc-compact-summary" title={summary}>{summary}</span>
    <button type="button" className="lc-action" onClick={()=>setOpen(true)} aria-expanded={false} aria-label="Çıkarımı incele">İncele ↓</button>
    <button type="button" className="lc-reload" disabled={busy} onClick={()=>load(currentModule,phase,operation.current)} title={stale?"Veri değişti, yorumu güncelle":"Yenile"}>{stale?"Güncelle":"Yenile"}</button>
  </header>:<><header>
   <div className="lc-title"><span className="lc-symbol" aria-hidden="true">✳</span><div><strong>Filiz · Modül çıkarımı</strong><small>{organization?workspace.name??"İşletme":field?.name} · {titleOf(currentModule)}</small></div></div>
   {page==="trade"?<>{badges}{action}</>:<div className="lc-header-controls">
    <nav className="lc-phases" aria-label="İşlem aşaması">{Object.entries(phases).map(([k,v])=><button type="button" key={k} aria-pressed={phase===k} disabled={busy} onClick={()=>{live.current=false;load(currentModule,k,operation.current)}}>{v}</button>)}</nav>
    {badges}{action}{refresh}
   </div>}
  </header>
  <div className="lc-summary">
   <span>{busy?"Kaynaklar karşılaştırılıyor…":report?.reasoningChain?.[1]?.claim??"Güncel kaynak aranıyor."}</span>
   {page==="trade"&&refresh}
  </div></>}
  {error&&<p role="alert" className="lc-error">{error}</p>}
  {open&&<div className="lc-detail">
   {page==="trade"&&<nav className="lc-phases" aria-label="İşlem aşaması">{Object.entries(phases).map(([k,v])=><button type="button" key={k} aria-pressed={phase===k} disabled={busy} onClick={()=>{live.current=false;load(currentModule,k,operation.current)}}>{v}</button>)}</nav>}
   {report&&<>
    <p className="lc-source">Kayıt zamanı {report.observedAt?new Date(report.observedAt).toLocaleString("tr-TR")+" ("+Math.max(0,Math.floor((Date.now()-Date.parse(report.observedAt))/86400000))+" gün önce)":"—"} · Güven {report.confidence==="low"?"Düşük":report.confidence==="validated_holdout"?"Bağımsız sınamalı":"Sınırlı"}{report.operation?" · İşlem "+report.operation.state:""}</p>
    {(report.anomalyScore!==null||report.operatorPreference!==null)&&<p className="lc-source">{report.anomalyScore!==null?"Sapma puanı "+number(report.anomalyScore,"")+" · ":""}{report.operatorPreference!==null?"Operatör tercih modeli "+number(report.operatorPreference*100,"%"):""} Kaydedilmiş model çıktıları; agronomik başarı olasılığı değildir.</p>}
    <div className="lc-band">{report.scenarios.map(s=><div key={s.label}><small>{s.label}</small><strong>{number(s.value,s.unit)}</strong><small>{s.meaning}</small></div>)}</div>
    <p className="lc-source">{report.prediction?.label??"Sayısal kaynak yok"} · Kayıtlı alt–üst bant {number(report.band.low,report.band.unit)} – {number(report.band.high,report.band.unit)}. Olasılık ölçülmediğinde kesinlik verilmez.</p>
    <div className="lc-columns"><article><h3>Çıkarım zinciri</h3><ol className={page==="trade"?undefined:"la-reason-chain"}>{report.reasoningChain.map((r,index)=><li key={r.step}>{page!=="trade"&&<span className="la-chain-node">{index+1}</span>}{page==="trade"?<>{r.claim}<small>{r.basisDigest.slice(0,12)}…</small></>:<div>{r.claim}<small>{r.basisDigest.slice(0,12)}…</small></div>}</li>)}</ol></article>
      <article><h3>Sonraki etkiler</h3>{report.forwardImpacts.map((r,i)=><div className="lc-impact" key={i}><button type="button" onClick={()=>onNavigate(targetPage(r.targetModule),field?.id)}>{titleOf(r.targetModule)} ↗</button><p>{r.effect}</p><small>{r.horizon} · {r.probabilityBand.meaning}</small></div>)}</article></div>
    {report.contradictions.length>0&&<div className="lc-warning"><strong>Karşılaştırma ve çelişkiler</strong><ul>{report.contradictions.map(v=><li key={v}>{v}</li>)}</ul></div>}
    {report.missingData.length>0&&<details><summary>Eksik veri ({report.missingData.length})</summary><ul>{report.missingData.map(v=><li key={v}>{v}</li>)}</ul></details>}
    {report.gemini&&<div><h3>Gemini tarafından seçilen dayanaklar</h3>{report.gemini.clauses.map(x=><p key={x.id}>{x.text}</p>)}</div>}
    {report.activeLearning?.length>0&&<div><h3>Etiketleme önceliği</h3>{report.activeLearning.map(x=><p key={x.jobId}>{x.task} · {x.imageId.slice(0,8)} · {x.reason==="operator_correction"?"Düzeltme bekliyor":number(x.uncertainty==null?null:x.uncertainty*100,"% incelenecek piksel")} <button type="button" onClick={()=>onNavigate("vision",field?.id,{analysis:x.imageId,metric:x.task})}>Görüntüyü etiketle</button></p>)}</div>}
    <details><summary>ML eğitimi ve sürümler</summary><p>Gerçek saha sonucu veya operatör geri bildirimi ile bağımsız parsel ve ileri tarihli holdout. Sürüm yayını yönetici onaylıdır.</p>
     {status?.models?.length===0&&<p>Bu görevde henüz kayıtlı aday model yok.</p>}
     {status?.models?.map(m=><div className="lc-model" key={m.version}><strong>{m.family} · {m.status} · {m.version.slice(0,10)}</strong><span>{m.train_count} eğitim / {m.holdout_count} sınama · {m.metrics?.metric??"hata"} {number(m.error,"")} / baz {number(m.baseline_error,"")}</span>
      {status.canTrain&&m.status==="candidate"&&<button type="button" disabled={busy||!m.eligible} onClick={()=>modelAction("promote",m)}>Yayınla</button>}
      {status.canTrain&&m.status==="previous"&&<button type="button" disabled={busy||!m.eligible} onClick={()=>modelAction("rollback",m)}>Geri al</button>}</div>)}
     {status?.canTrain&&<div className="lc-actions"><select aria-label="Model türü" value={family} onChange={e=>setFamily(e.target.value)}><option value="calibration">Sapma düzeltme</option><option value="anomaly">Sapma anomali</option><option value="priority">Operatör tercihi</option></select><button type="button" disabled={busy} onClick={()=>modelAction("train")}>Adayı eğit ve sına</button></div>}
    </details>
    {report.outcome&&<p>Öneriyle eşleşen gerçekleşen sonuç {number(report.outcome.value,report.outcome.unit)}. Geri bildirimle eğitim kaydına bağlanabilir.</p>}
    <label className="lc-edit">Düzeltme veya reddetme gerekçesi<textarea rows={2} maxLength={800} value={edit} onChange={e=>setEdit(e.target.value)}/></label>
    {report.prediction&&<label className="lc-edit">Operatörün düzelttiği değer ({report.prediction.unit}) · isteğe bağlı<input type="number" step="any" value={revised} onChange={e=>setRevised(e.target.value)}/></label>}
    <div className="lc-actions">
     {!organization&&<button type="button" className="lc-action" disabled={locked||!!decision} onClick={()=>feedback("accepted",true)}>Öneriyi taslağa uygula</button>}
     <button type="button" disabled={locked||!edit.trim()||!!decision} onClick={()=>feedback("edited")}>Düzenledim</button>
     <button type="button" disabled={locked||!!decision} onClick={()=>feedback("rejected")}>Reddet</button>
     <button type="button" disabled={busy||stale||!status?.geminiAvailable} onClick={()=>load(currentModule,phase,operation.current,true)}>Gemini ile derinleştir</button>
     <button type="button" onClick={()=>onNavigate("assistant",field?.id,{assistantContext:{screen:page,lifecycleDigest:report.digest},question:"Bu modülün "+phases[phase]+" çıkarım zincirini ve sonraki etkileri açıkla."})}>Filiz’de derinleştir</button>
    </div>
    <details><summary>Teknik kaynaklar</summary><p>SHA-256 · {report.digest}</p>{report.sourceDigests.map(v=><p key={v}>{v}</p>)}</details>
   </>}
   {notice&&<p role="status">{notice}</p>}
  </div>}
 </section>;
}

