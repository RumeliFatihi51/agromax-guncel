import { BatteryMedium, Check, CircleAlert, LocateFixed, Radio, ShieldCheck } from "lucide-react";
import PhotorealTerrainStage from "../spatial/PhotorealTerrainStage";
import {canShowDesktopDemoArchive} from "./desktopDemoArchive.js";
import { useCallback,useEffect,useRef,useState } from "react";
import { api } from "../../api";
import { getLocale } from "../../i18n/locale";
import { visionTasks } from "../../../shared/vision-tasks";
import LiveTelemetry from "../missions/LiveTelemetry";
import "./live-scout.css";

const t=(tr,en)=>getLocale()==="tr"?tr:en;
const id=()=>globalThis.crypto.randomUUID().replaceAll("-","");
async function writeScout(path,payload){
  try{return await api(path,payload,"POST");}
  catch(error){
    if(!(error instanceof TypeError))throw error;
    await new Promise(resolve=>setTimeout(resolve,400));
    return api(path,payload,"POST");
  }
}
const scoutingLabels=()=>({
  close:t("Oturum kapatıldı","Session closed"), rehearsed:t("Prova onayı kaydedildi","Rehearsal approval saved"),
  finding:t("Bulgular alındı","Findings received"), "rehearsal-step":t("Prova durumu değişti","Rehearsal state changed"),
  drafted:t("2A saha kontrolü taslağı oluşturuldu","2A field inspection draft created"),
});
const formatTime=at=>new Date(at).toLocaleTimeString(getLocale(),{hour:"2-digit",minute:"2-digit",second:"2-digit"});

function useLive(path,revision,interval=0){
  const [result,setResult]=useState(null);
  useEffect(()=>{
    if(!path)return;
    const controller=new AbortController();
    let timer;
    async function refresh(){
      try{
        const value=await api(path,undefined,"GET",{signal:controller.signal});
        if(!controller.signal.aborted)setResult({path,value});
      }catch(error){if(!controller.signal.aborted)setResult({path,error:error.message});}
      if(interval&&!controller.signal.aborted)timer=setTimeout(refresh,interval);
    }
    void refresh();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[path,revision,interval]);
  return result?.path===path?result:null;
}

function ParcelMap({geometry,findings,selected,onSelect,rehearsal}){
  const markers=findings.map((row,index)=>({point:row.point,key:row.key,label:t("Bulgu","Finding")+" "+(index+1),
    color:row.priority==="priority"?"#f29061":"#f4d682",active:selected===row.key,pulse:true}));
  const points=markers.map(row=>row.point);
  return <figure className="scout-map">
    <PhotorealTerrainStage {...{geometry,markers,selected,onSelect}}
      label={t("Parsel sınırı ve bulgular","Parcel boundary and findings")}
      connections={rehearsal&&points.length>1?[{points,color:"#e6f6bc"}]:[]}
      drone={rehearsal&&points.length?{points}:undefined}/>
    <figcaption>{rehearsal?t("Prova · Görüntü bulguları ve temsili keşif geçişi","Rehearsal · Imagery findings and illustrative scout pass"):
      t("Kayıtlı parsel sınırı ve görüntü bulguları","Registered parcel boundary and imagery findings")}</figcaption>
  </figure>;
}

function ScoutField({field,onNavigate,initialSession}){
  const root="v1/fields/"+field.id+"/live-scout";
  const [revision,setRevision]=useState(0),[sessionId,setSession]=useState(initialSession??""),[selection,select]=useState("");
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [follow,setFollow]=useState(false),automatic=useRef(new Set());
  const available=useLive(root,revision);
  const active=sessionId||available?.value?.items[0]?.id;
  const detail=useLive(active?root+"/"+active:null,revision,2500);
  const vision=useLive(detail?.value?.session.mode==="observation"&&detail.value.session.state==="open"?
    "v1/fields/"+field.id+"/vision":null,revision,4000);
  const overview=available?.value, data=detail?.value, session=data?.session;
  const findings=(data?.events??[]).slice().reverse().flatMap(event=>(event.payload.batch?.findings??[]).map((finding,index)=>
    ({...finding,key:event.id+"/"+index,batch:event.id,index,source:event.payload.batch.source,model:event.payload.batch.model}))).slice(-100);
  const selected=findings.find(row=>row.key===selection);
  const current=session?.state==="open"&&session.current;
  const pulse=session?.pulse;
  const canApprove=current&&overview?.canReview&&session.connected&&pulse?.inside&&pulse.battery!=null&&pulse.battery>=25;
  const controlsDisabled=busy||!overview?.canWrite;
  const reviewed=data?.events.some(event=>event.payload.kind==="rehearsed"&&
    event.payload.batchId===selected?.batch&&event.payload.feature===selected?.index);
  const used=new Set((data?.events??[]).flatMap(row=>row.payload.batch?[row.payload.batch.source]:[]));
  const jobs=(vision?.value?.jobs??[]).filter(job=>job.state==="succeeded"&&job.origin==="field"&&job.kind==="infer"&&job.createdAt>=session?.started_at&&!used.has(job.id));
  async function send(path,payload){
    setBusy(true);setError("");setNotice("");
    try{
      const response=await writeScout(path,payload);
      if(response.id){setSession(response.id);setFollow(false);select("");}
      if(response.event)setNotice(scoutingLabels()[response.event.kind]??"");
    }catch(issue){setError(issue.message);}
    finally{setRevision(value=>value+1);setBusy(false);}
  }
  const mutate=(action,args={})=>send(root+"/"+session.id,{action,...args,mutation:id(),version:session.version});
  const nextJob=current&&follow&&overview.canWrite?jobs.find(job=>!automatic.current.has(session.id+"/"+job.id)):null;
  useEffect(()=>{
    if(!nextJob||busy)return;
    automatic.current.add(session.id+"/"+nextJob.id);
    void mutate("evidence",{job:nextJob.id});
  },[nextJob?.id,session?.id,busy]);
  const telemetry=useRef(null),stream=useRef({id:null,at:0,online:null,sending:false});
  const telemetryId=session?.id;
  telemetry.current={session,root,canWrite:overview?.canWrite,busy};
  const onSample=useCallback(async sample=>{
    const source=telemetry.current;
    if(!source?.session||source.session.id!==telemetryId||source.session.state!=="open"||
       source.session.mode!=="observation"||!source.canWrite||source.busy)return;
    if(stream.current.id!==telemetryId)stream.current={id:telemetryId,at:0,online:null,sending:false};
    const gate=stream.current;
    if(gate.sending)return;
    const online=sample?.state==="ready", now=Date.now();
    if(gate.online===null&&!online||gate.online===online&&now-gate.at<8000)return;
    gate.sending=true;
    try{
      await api(source.root+"/"+source.session.id,{action:"pulse",mutation:id(),version:source.session.version,
        at:new Date(now).toISOString(),online,battery:sample?.batteryPercent??null,
        point:sample?.position?[sample.position.longitude,sample.position.latitude]:null},"POST");
      gate.at=now;gate.online=online;
    }catch(cause){if(cause.status!==409)setError(cause.message);}
    finally{gate.sending=false;}
  },[telemetryId]);
  const decide=(action,args)=>mutate(action,{...args,batch:selected.batch,feature:selected.index,confirmation:true});
  const rehearsal=session?.mode==="rehearsal";
  const closed=session?.state==="closed";
  return <>
    <section className="live-scout-panel">
      <h2>{t("Keşif oturumları","Scout sessions")}</h2>
      {!!overview?.items.length&&<label>{t("Kayıtlı oturum","Saved session")}<select value={active??""} onChange={event=>{setSession(event.target.value);setFollow(false);select("");}}>
        {overview.items.map(row=><option key={row.id} value={row.id}>{row.label} · {row.mode==="rehearsal"?t("Prova","Rehearsal"):t("Gözlem","Observation")}</option>)}
      </select></label>}
      {overview?.canWrite&&<form className="live-scout-controls" onSubmit={event=>{
        event.preventDefault();const form=new FormData(event.currentTarget);
        void send(root,{mutation:id(),geometry:overview.geometry,label:form.get("label"),mode:form.get("mode")});
      }}>
        <label>{t("Oturum adı","Session name")}<input name="label" required minLength={3} maxLength={80}/></label>
        <label>{t("Çalışma modu","Mode")}<select name="mode"><option value="rehearsal">{t("Simülasyon","Simulation")}</option>
          <option value="observation">{t("Saha gözlemi","Field observation")}</option></select></label>
        <button className="primary" disabled={controlsDisabled}>{t("Oturum aç","Start session")}</button>
      </form>}
      {!overview&&!available?.error&&<p role="status">{t("Oturumlar yükleniyor…","Loading sessions…")}</p>}
      {(error||available?.error||detail?.error)&&<p role="alert">{error||available?.error||detail?.error}</p>}
      {notice&&<p role="status">{notice}</p>}
    </section>
    {session&&<>
      <section className="live-scout-panel live-scout-status">
        <div><h2>{session.label}</h2><p>{rehearsal?t("Simülasyon oturumu","Simulation session"):t("Gözlem oturumu","Observation session")}</p></div>
        <dl><div><dt>{t("Bağlantı","Connection")}</dt><dd>{closed?t("Kapalı","Closed"):session.connected?t("Bağlı","Connected"):t("Akış bekleniyor veya kesildi","No signal or disconnected")}</dd></div>
          <div><dt>{t("Batarya","Battery")}</dt><dd>{pulse?.battery!=null?pulse.battery+"%":"—"}</dd></div>
          <div><dt>{t("Parsel sınırı","Parcel boundary")}</dt><dd>{!session.current?t("Sürüm değişti","Revision changed"):!pulse?"—":pulse.inside?t("Kontrol geçti","Check passed"):t("Kontrol reddedildi","Check rejected")}</dd></div>
          {rehearsal&&<div><dt>{t("Prova adımı","Rehearsal step")}</dt><dd>{session.stage}/6</dd></div>}</dl>
        {session.state==="open"&&<div className="live-scout-controls">
          {rehearsal&&session.stage<6&&<button className="primary" disabled={controlsDisabled||!current} onClick={()=>mutate("advance")}>{t("Bir sonraki prova verisini al","Receive next rehearsal event")}</button>}
          <button className="secondary" disabled={controlsDisabled} onClick={()=>mutate("close")}>{t("Oturumu kapat","Close session")}</button></div>}
        {!rehearsal&&current&&overview?.canWrite&&<details className="live-scout-telemetry">
          <summary>{t("Yerel telemetri ve kamera","Local telemetry and camera")}</summary>
          <LiveTelemetry key={session.id} onSample={onSample}/>
        </details>}
        {!rehearsal&&current&&<div className="live-scout-controls">
          {vision?.value?.enabled&&overview.canWrite&&<label className="scout-check"><input type="checkbox" checked={follow}
            onChange={event=>setFollow(event.target.checked)}/> {t("Yeni ML bulgularını bu oturumda izle","Follow new ML findings in this session")}</label>}
          <button className="secondary" onClick={()=>onNavigate("vision",field.id)}>{t("Görüntü ML merkezini aç","Open Imagery ML Center")}</button>
          {!!jobs.length&&<form className="live-scout-controls" onSubmit={event=>{event.preventDefault();
            void mutate("evidence",{job:new FormData(event.currentTarget).get("job")});}}>
            <label>{t("Tamamlanan görüntü analizi","Completed image analysis")}<select name="job">{jobs.map(job=>
              <option key={job.id} value={job.id}>{t(...visionTasks[job.task].names)} · {formatTime(job.createdAt)}</option>)}</select></label>
            <button className="secondary" disabled={controlsDisabled}>{t("Bulguları içe al","Import findings")}</button></form>}
        </div>}
      </section>
      <div className="live-scout-columns">
        <section className="live-scout-panel">
          <h2>{t("Parsel ve sıcak noktalar","Parcel and hotspots")}</h2>
          {session.current&&<ParcelMap geometry={field.geometry} findings={findings} selected={selection} onSelect={select} rehearsal={rehearsal}/>}
          {session.current&&findings.length===0&&<p>{t("Bu oturumda parsel içi bulgu yok.","No in-parcel findings in this session.")}</p>}
          {!!findings.length&&<ol className="scout-findings">{findings.map((row,index)=><li key={row.key}>
            <button className="text-button" aria-label={t("Bulgu","Finding")+" "+(index+1)} aria-pressed={selection===row.key} type="button" onClick={()=>select(row.key)}>{t(...visionTasks[row.task].names)}</button>
            {" · "}{row.priority==="priority"?t("Öncelikli inceleme","Priority review"):t("Operatör incelemesi","Operator review")}
            {" · "}{row.score==null?t("Bölge güven puanı yok","No region confidence score"):Math.round(row.score*100)+"%"}
          </li>)}</ol>}
        </section>
        <section className="live-scout-panel">
          <header className="scout-safety-heading"><ShieldCheck size={23}/><div>
            <h2>{t("Güvenlik ve operatör onayı","Safety and operator approval")}</h2>
            <p>{closed?t("Oturum kapatıldı","Session closed"):canApprove?t("Kontroller geçti","Checks passed"):t("Kontrol gerekli","Checks required")}</p>
          </div></header>
          <ol className="scout-safety-checks">
            {[
              [Radio,t("Bağlantı","Connection"),session.connected,t("Telemetri bağlı","Telemetry connected"),t("Canlı sinyal bekleniyor","Waiting for signal")],
              [LocateFixed,t("Parsel sınırı","Parcel boundary"),session.current&&pulse?.inside,t("Konum kayıtlı sınır içinde","Position inside current boundary"),!session.current?t("Sınır sürümü değişti","Boundary revision changed"):pulse?t("Konum sınır dışında","Position is outside"):t("Konum bekleniyor","Waiting for location")],
              [BatteryMedium,t("Batarya","Battery"),pulse?.battery!=null&&pulse.battery>=25,pulse?.battery+"% · "+t("Alt sınır %25","25% minimum"),pulse?.battery==null?t("Batarya bilgisi bekleniyor","Waiting for battery reading"):pulse.battery+"% · "+t("Alt sınır %25","25% minimum")],
              [ShieldCheck,t("Operatör incelemesi","Operator review"),reviewed,t("Prova kaydedildi","Rehearsal recorded"),!overview?.canReview?t("Onay yetkisi gerekiyor","Approval access required"):!selected?t("Haritadan bir bulgu seç","Select a finding on the map"):t("Operatör işlemi bekleniyor","Waiting for operator action")],
            ].map(([Icon,label,passed,ok,wait])=><li key={label} data-passed={!!passed}>
              <Icon size={18} aria-hidden="true"/><div><strong>{label}</strong><span>{passed?ok:wait}</span></div>
              {passed?<Check size={15} aria-hidden="true"/>:<CircleAlert size={15} aria-hidden="true"/>}
            </li>)}
          </ol>
          {selected&&<p>{t("Seçili bulgu","Selected finding")} · <strong>{t(...visionTasks[selected.task].names)}</strong>
            {selected.model&&<span> · {t("Model bulgusu","Model finding")}</span>}</p>}
          {overview?.canReview&&selected&&current&&<form key={selected.key} className="live-scout-controls" onSubmit={event=>{
            event.preventDefault();const form=new FormData(event.currentTarget);
            if(rehearsal)void decide("rehearse",{kind:form.get("kind")});
            else void decide("draft",{note:form.get("note")});
          }}>
            {rehearsal?<label>{t("Prova türü","Rehearsal type")}<select name="kind">
              <option value="spot_review">{t("Nokta incelemesi","Spot review")}</option>
              <option value="water_review">{t("Sulama bölgesi incelemesi","Irrigation zone review")}</option>
            </select></label>:<label>{t("Saha kontrolü notu","Field inspection note")}<input name="note" required minLength={5} maxLength={240}/></label>}
            <label className="scout-check"><input type="checkbox" required/> {t("Bulguyu ve koşulları inceledim.","I reviewed the finding and the conditions.")}</label>
            <button className="primary" disabled={busy||!canApprove||reviewed||rehearsal&&!pulse?.slots||!!data.links?.application}>
              {reviewed?t("Prova kaydedildi","Rehearsal saved"):rehearsal?t("Provayı onayla","Approve rehearsal"):t("2A saha kontrolü taslağı oluştur","Create 2A field inspection draft")}</button>
          </form>}
          <h3>{t("Reçete ve MRV bağlantıları","Prescription and MRV links")}</h3>
          {data.links?.application?<><button className="secondary" onClick={()=>onNavigate("application-center",field.id,{plan:data.links.application.id})}>
            {t("2A saha kontrolünü aç","Open 2A field inspection")}</button>
            {data.links.reports.length>0&&<button className="secondary" onClick={()=>onNavigate("impact",field.id,{view:"mrv",analysis:data.links.reports[0].id})}>
              {t("Bağlı MRV raporunu aç","Open linked MRV report")}</button>}</>:
            <p>{rehearsal?t("Prova kayıtları gerçek uygulama ve MRV hesaplarına girmez.","Rehearsal records stay outside actual application and MRV totals."):
              t("Operatörün onayladığı saha kontrolü taslağı burada görünür.","The operator-approved field inspection draft appears here.")}</p>}
        </section>
      </div>
      <section className="live-scout-panel"><h2>{t("Oturum ve müdahale geçmişi","Session and response history")}</h2>
        {data.events.length?<ol className="scout-history">{data.events.map(event=><li key={event.id}>
          <time dateTime={event.at}>{formatTime(event.at)}</time> <span>{scoutingLabels()[event.payload.kind]}</span>
          {event.payload.batch?.excluded>0&&<span>{event.payload.batch.excluded} {t("bulgu dışlandı","findings excluded")}</span>}
          {event.payload.kind==="rehearsed"&&<span>{t("Gözlem → Operatör incelemesi → Prova tamamlandı","Observation → Operator review → Rehearsal complete")}</span>}
        </li>)}</ol>:<p>{t("Kaydedilmiş olay yok.","No events recorded yet.")}</p>}
      </section>
    </>}
  </>;
}

export default function LiveScout({fields,location,onNavigate}){
  const options=fields.filter(field=>field.geometry&&(!field.demo || canShowDesktopDemoArchive()));
  const field=options.find(item=>item.id===location.field)??(!location.field?options[0]:null);
  return <div className="live-scout">
    <header className="live-scout-hero"><div><h1>{t("Canlı Keşif ve Müdahale Provası","Live Scout and Response Rehearsal")}</h1>
      <p>{t("Akıştaki bulguları aynı oturumda incele ve saha kontrolüne hazırla.","Review incoming findings and prepare a field inspection in the same session.")}</p></div>
    </header>
    {field?<ScoutField key={field.id+":"+(location.view??"")} initialSession={/^[a-f0-9]{32}$/.test(location.view??"")?location.view:undefined} {...{field,onNavigate}}/>:<p>{t("Sınırı kayıtlı bir parsel seç.","Select a parcel with a saved boundary.")}</p>}
  </div>;
}
