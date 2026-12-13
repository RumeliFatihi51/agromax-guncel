import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, CheckCircle2, ClipboardCheck, Crosshair, MapPin, RefreshCw } from "lucide-react";
import { api } from "../../../api";
import { dayRange, format, localDate, numberField, query } from "../zone-twin/presentation";
import { calendarStates, checkStates, cropStages, formatPoint, waterOutcomes } from "./presentation";
import { ProposalPicker } from "./ReasonEvidence";

const proofProtocols=new Set(["root_profile","application_log","clear_image"]);

function Options({ choices }) {
  return Object.entries(choices).map(([value,label])=><option key={value} value={value}>{label}</option>);
}

function Coordinates({ label, name, point, pointed, onPick, onShow }) {
  const [values,setValues]=useState(point??["",""]);
  useEffect(()=>{
    if(pointed?.name===name)setValues(pointed.point);
  },[pointed,name]);
  const parsed=values.every(value=>value!=="")?values.map(Number):null;
  const valid=parsed&&parsed.every(Number.isFinite)&&Math.abs(parsed[0])<=180&&Math.abs(parsed[1])<=90;
  return <fieldset className="reason-coordinate">
    <legend>{label}</legend>
    <div className="reason-coordinate-values">
      <label>Enlem<input required type="number" step="any" min="-90" max="90" inputMode="decimal"
        name={name+"Lat"} value={values[1]} onChange={event=>setValues([values[0],event.target.value])}/></label>
      <label>Boylam<input required type="number" step="any" min="-180" max="180" inputMode="decimal"
        name={name+"Lon"} value={values[0]} onChange={event=>setValues([event.target.value,values[1]])}/></label>
    </div>
    <div className="reason-actions">
      <button className="reason-icon-action" type="button" onClick={()=>onPick(name)}><Crosshair size={16}/> {label} haritadan seç</button>
      {valid&&<button className="reason-icon-action" type="button" onClick={()=>onShow(parsed)}><MapPin size={16}/> Göster</button>}
    </div>
  </fieldset>;
}

function ProofRecord({ protocol, value }) {
  if(!value)return null;
  return <aside className="reason-proof">
    <strong>{value.label}</strong>
    <span>{dayRange(value.day,value.through)}</span>
    {value.evidence?.depthCm!=null&&<span>{value.evidence.depthCm} cm profil · {value.evidence.sampleCount} nokta · {format(value.evidence.depletionMm)} mm açık</span>}
    {value.evidence?.coverage!=null&&<span>%{format(100*value.evidence.coverage)} ortak kapsam · {value.evidence.pixels} hücre</span>}
    <small>{protocol==="application_log"?"Bu çizelge içindeki gerçek uygulama gününü seç.":protocol==="root_profile"?
      "Gözlem günü kök profili kayıt tarihinden alınır.":"Gözlem günü uydu çekim tarihinden alınır."}</small>
  </aside>;
}

function ProofPicker({ entries, pending, error, selected, setSelected, protocol, onRefresh, onData }) {
  const value=entries.find(row=>row.id===selected);
  return <div className="reason-proof-picker">
    <div className="reason-actions">
      <button className="reason-icon-action" type="button" onClick={onRefresh} disabled={pending}><RefreshCw size={15}/> Kaynakları yenile</button>
      {protocol!=="clear_image"&&<button className="reason-icon-action" type="button" onClick={onData}>
        {protocol==="root_profile"?"Kök ölçümü ekle":"Sulama kaydı ekle"} <ArrowUpRight size={15}/>
      </button>}
    </div>
    {pending&&<p role="status" className="reason-note">Uygun kaynaklar alınıyor…</p>}
    {error&&<p className="reason-error" role="alert">{error}</p>}
    {!pending&&!error&&!entries.length&&<p className="reason-note">
      {protocol==="clear_image"?"Bu kontrol için yeterli kapsama sahip yeni görüntü henüz bulunamadı.":
        protocol==="root_profile"?"Kontrol açıldıktan sonra tamamlanan günün kök profili, doğrulandığında burada görünecek.":
          "Kontrol açıldıktan sonra uygun bölge kaydı eklenince burada görünecek."}
    </p>}
    <label>Kayıtlı kanıt
      <select required value={selected} onChange={event=>setSelected(event.target.value)}>
        <option value="">Kaynağı seç</option>
        {entries.map(row=><option key={row.id} value={row.id}>{row.label} · {dayRange(row.day,row.through)}</option>)}
      </select>
    </label>
    <ProofRecord {...{protocol,value}}/>
  </div>;
}

function ObservationFields({ protocol, target, control, pointed, onPick, onShow }) {
  const pointProps={point:target,pointed,onPick,onShow};
  if(protocol==="standing_water")return <>
    <Coordinates label="Gözlem noktası" name="point" {...pointProps}/>
    <label>Sahada ne gördün?<select name="result" required defaultValue=""><option value="">Sonucu seç</option>
      <Options choices={waterOutcomes}/></select></label>
  </>;
  if(protocol==="growth_stage")return <>
    <Coordinates label="Gözlem noktası" name="point" {...pointProps}/>
    <div className="reason-form-row">
      <label>Gözlenen evre<select name="stage" required defaultValue=""><option value="">Evreyi seç</option>
        <Options choices={cropStages}/></select></label>
      <label>Beklenen evreyle uyum<select name="documentedExpected" required defaultValue="no_reference">
        <Options choices={calendarStates}/></select></label>
    </div>
    <label>Referans veya yöntem<input name="source" required minLength={3} maxLength={140}
      placeholder="Sezon defteri, tarla yürüyüşü veya evre kaydının adı"/></label>
  </>;
  return <>
    <div className="reason-form-row">
      <Coordinates label="Hedef noktası" name="target" {...pointProps}/>
      <Coordinates label="Karşılaştırma noktası" name="control" {...pointProps} point={control}/>
    </div>
    <div className="reason-form-row">
      <label>Hedefte örtü (%)<input required type="number" name="targetCover" min="0" max="100" step="any"/></label>
      <label>Karşılaştırma noktasında örtü (%)<input required type="number" name="controlCover" min="0" max="100" step="any"/></label>
    </div>
    <label>İki noktadaki ortak yöntem<input required name="method" minLength={3} maxLength={100} placeholder="Aynı büyüklükte iki örnek alanda örtü sayımı"/></label>
  </>;
}

function buildObservation(form, protocol, proof) {
  const observation={type:protocol,date:form.get("date"),note:form.get("note"),permission:form.get("permission")==="on"};
  if(protocol==="root_profile")return {...observation,date:proof?.day,receipt:proof?.id};
  if(protocol==="application_log")return {...observation,appliedOn:form.get("appliedOn"),receipt:proof?.id};
  if(protocol==="clear_image")return {...observation,date:proof?.day,scene:proof?.id};
  const point=id=>[numberField(form,id+"Lon"),numberField(form,id+"Lat")];
  if(protocol==="standing_water")return {...observation,point:point("point"),result:form.get("result")};
  if(protocol==="growth_stage")return {...observation,point:point("point"),stage:form.get("stage"),
    documentedExpected:form.get("documentedExpected"),source:form.get("source")};
  return {...observation,target:point("target"),control:point("control"),
    targetCover:numberField(form,"targetCover"),controlCover:numberField(form,"controlCover"),method:form.get("method")};
}

function CheckForm({ check, protocol, cutoff, scope, endpoint, busy, onCommand, onData, point, onPick, onShow, revision }) {
  const [proof,setProof]=useState({entries:[],error:"",pending:false});
  const [selected,setSelected]=useState("");
  const [refresh,setRefresh]=useState(0);
  const [waiting,setWaiting]=useState(null);
  const [pointed,setPointed]=useState(null);
  const [cancel,setCancel]=useState(false);
  const formRef=useRef(null);
  const needsProof=proofProtocols.has(protocol);
  const path=endpoint+"/checks/"+check.id;
  const pinned=proof.entries.find(entry=>entry.id===selected);

  useEffect(()=>{
    if(!needsProof)return;
    const controller=new AbortController();
    setProof(prev=>({...prev,pending:true,error:""}));
    api(path+query(scope),undefined,"GET",{signal:controller.signal}).then(value=>{
      if(controller.signal.aborted)return;
      setProof({entries:value.proof??[],error:"",pending:false});
      setSelected(prev=>value.proof?.some(row=>row.id===prev)?prev:"");
    }).catch(error=>{
      if(!controller.signal.aborted)setProof({entries:[],error:error.message,pending:false});
    });
    return ()=>controller.abort();
  },[needsProof,path,scope.boundary,scope.season,refresh,revision]);

  useEffect(()=>{
    if(waiting&&point&&point!==waiting.previous){
      setPointed({name:waiting.name,point});
      setWaiting(null);
      requestAnimationFrame(()=>{
        formRef.current?.scrollIntoView({block:"nearest"});
        formRef.current?.elements.namedItem(waiting.name+"Lat")?.focus({preventScroll:true});
      });
    }
  },[point,waiting]);
  const today=cutoff.slice(0,10);

  return <section className="reason-control-form" aria-label="Saha sonucunu kaydet">
    <div className="reason-section-heading">
      <div><span className="reason-eyebrow"><ClipboardCheck size={16}/> Açık kontrol</span><h5>Saha sonucunu kaydet</h5>
        <p>{localDate(check.createdAt)} tarihinde açıldı. Sonuç kaydedilince değerlendirme yeniden oluşturulur.</p></div>
      {check.proposed&&<button type="button" className="reason-icon-action" onClick={()=>onShow(check.proposed)}><MapPin size={16}/> Önerilen nokta</button>}
    </div>
    {waiting&&<div className="reason-info"><span>Parsel haritasında nokta seç.</span>
      <button type="button" className="reason-icon-action" onClick={()=>{setWaiting(null);onShow(point);}}>Nokta seçimini iptal et</button></div>}
    <form ref={formRef} onSubmit={event=>{
      event.preventDefault();
      return onCommand("checks/"+check.id+"/record",buildObservation(new FormData(event.currentTarget),protocol,pinned),
        "Saha sonucu kaydedildi. Neden analizi yeni kanıtla güncellendi.");
    }}>
      {needsProof?<ProofPicker entries={proof.entries} pending={proof.pending} error={proof.error} {...{selected,setSelected,protocol}}
        onRefresh={()=>setRefresh(value=>value+1)} onData={()=>onData({code:protocol==="root_profile"?"moisture_missing":"irrigation_missing"})}/>
        :<ObservationFields {...{protocol,pointed,onShow}} target={check.proposed} control={check.referencePoint}
          onPick={name=>{setWaiting({name,previous:point});onPick();}}/>}
      {(!needsProof||protocol==="application_log")&&<label>Gözlem günü
        <input name="date" type="date" required min={check.createdAt.slice(0,10)} max={today} defaultValue={today}/>
      </label>}
      {protocol==="application_log"&&<label>Kaynak çizelgedeki sulama günü
        <select key={selected} name="appliedOn" required disabled={!pinned} defaultValue="">
          <option value="">Kayıtlı günü seç</option>
          {(pinned?.evidence?.days??[]).map(row=><option key={row.date} value={row.date}>
            {localDate(row.date)} · {format(row.grossMm)} mm
          </option>)}
        </select>
      </label>}
      <label>Saha notu<textarea required name="note" rows={3} minLength={6} maxLength={500}
        placeholder="Gözlem anındaki koşulları ve nerede ölçtüğünü yaz."/></label>
      <label className="reason-consent"><input required name="permission" type="checkbox"/>
        Bu gözlemi parsel araştırmasında kullanma iznim var.</label>
      <div className="reason-actions">
        <button type="submit" className="reason-pill" disabled={busy||Boolean(waiting)||needsProof&&(!pinned||proof.pending)}>Gözlemi kaydet</button>
        <button type="button" className="reason-icon-action" aria-expanded={cancel} onClick={()=>setCancel(value=>!value)}>Kontrolü kapat</button>
      </div>
    </form>
    {cancel&&<form className="reason-cancel" onSubmit={event=>{
      event.preventDefault();
      return onCommand("checks/"+check.id+"/cancel",{reason:new FormData(event.currentTarget).get("reason")},"Saha kontrolü kapatıldı.");
    }}>
      <label>Kapatma nedeni<input name="reason" required minLength={6} maxLength={500}/></label>
      <button className="reason-icon-action" type="submit" disabled={busy}>Kapatmayı onayla</button>
    </form>}
  </section>;
}

function CheckDetails({ check, definition, onPoint }) {
  const observed=check.payload?.observation;
  return <details className="reason-check-record">
    <summary><span><strong>{definition.title}</strong><small>{localDate(check.day??check.createdAt)}</small></span>
      <span className="reason-tag">{checkStates[check.state]}</span></summary>
    {check.payload?.note&&<p>{check.payload.note}</p>}
    {observed?.type==="standing_water"&&<p>{waterOutcomes[observed.result]}</p>}
    {observed?.type==="growth_stage"&&<p>{cropStages[observed.stage]} · {calendarStates[observed.documentedExpected]} · {observed.source}</p>}
    {observed?.type==="paired_cover"&&<p>Hedef %{observed.targetCover} · Karşılaştırma %{observed.controlCover} · {observed.method}</p>}
    {observed?.receipt&&<p>{observed.receipt.name} · {localDate(observed.receipt.day)}
      {observed.receipt.depletionMm!=null&&" · "+format(observed.receipt.depletionMm)+" mm su açığı"}
      {observed.receipt.grossMm!=null&&" · "+format(observed.receipt.grossMm)+" mm uygulama"}</p>}
    {observed?.type==="clear_image"&&<p>{localDate(observed.day)} tarihli uydu görüntüsü</p>}
    {[observed?.point??observed?.target??check.proposed,observed?.control].filter(Boolean).map((pin,index)=>
      <button type="button" className="reason-icon-action" key={index} onClick={()=>onPoint(pin)}>
        <MapPin size={15}/>{index>0?"Karşılaştırma · ":""}{formatPoint(pin)}
      </button>)}
  </details>;
}

export default function ReasonChecks({ run, state, activeProtocol, onProtocol, onCommand, onSource, endpoint, scope,
  busy, canAct, canRecord, point, onPick, onPoint, onData, revision }) {
  const {protocols,checks}=state;
  const active=run.result.recommendations.find(row=>row.protocol===activeProtocol)??run.result.recommendations[0];
  const [selectedCheck,setSelectedCheck]=useState("");
  const open=checks.filter(row=>row.state==="open");
  const past=checks.filter(row=>row.state!=="open");
  const recent=open.find(row=>row.protocol===active?.protocol&&Date.parse(state.cutoff)-Date.parse(row.createdAt)<=14*86400000);
  const shown=open.find(row=>row.id===selectedCheck)??recent;
  return <>
    <section className="reason-panel" aria-label="Ölçüm önceliği">
      <div className="reason-section-heading"><div><h4>Önce neyi ölçmeli?</h4>
        <p>Kontroller, açık kalan soruları ayırma gücü ve uygulama kolaylığına göre sıralandı.</p></div>
        <span className="reason-tag">{open.length} açık kontrol</span></div>
      <ProposalPicker proposals={run.result.recommendations} value={activeProtocol} onChange={key=>{
        setSelectedCheck("");onProtocol(key);
      }} {...{protocols,onPoint,onSource}} sources={run.result.sources}/>
      {canAct&&active&&!recent&&<div className="reason-actions">
        <button className="reason-pill" type="button" disabled={busy} onClick={async()=>{
          const value=await onCommand("checks",{run:run.id,protocol:active.protocol},"Saha kontrolü açıldı.");
          if(value?.check)setSelectedCheck(value.check.id);
        }}><ClipboardCheck size={17}/> Saha kontrolünü aç</button>
      </div>}
      {open.length>0&&<label className="reason-open-select">Açık saha kontrolleri
        <select value={shown?.id??""} onChange={event=>setSelectedCheck(event.target.value)}>
          <option value="">Kontrol seç</option>
          {open.map(row=><option key={row.id} value={row.id}>{protocols[row.protocol].title} · {localDate(row.createdAt)}</option>)}
        </select>
      </label>}
      {shown&&(canRecord?<CheckForm key={shown.id} check={shown} protocol={shown.protocol} cutoff={state.cutoff}
        onShow={onPoint} {...{scope,endpoint,busy,onCommand,onData,point,onPick,revision}}/>
        :<CheckDetails check={shown} definition={protocols[shown.protocol]} {...{onPoint}}/>)}
    </section>
    <section className="reason-panel" aria-label="Tamamlanmış saha kontrolleri">
      <div className="reason-section-heading"><div><h4>Saha kontrol defteri</h4><p>Sonuçları açıp gözlem noktasını ve saha notunu incele.</p></div>
        <CheckCircle2 size={23}/></div>
      {past.length?past.map(row=><CheckDetails key={row.id} check={row} definition={protocols[row.protocol]} {...{onPoint}}/>):
        <p className="reason-note">Tamamlanan kontrol burada yer alacak.</p>}
    </section>
  </>;
}
