import { formatTry } from "../../i18n/currency.js";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ClipboardCheck, Droplets, FlaskConical, History, Layers3, ShieldCheck, Sparkles, Sprout } from "lucide-react";
import { api } from "../../api";
import { translate as t } from "../../i18n/locale";
import { EvidenceAudit, ModelAuditPanel, ProtocolDesk } from "./EarthAuditPanels";
import "./earth-network.css";

const fmt = (number, digits=2) => Number.isFinite(number)
  ? new Intl.NumberFormat(undefined,{maximumFractionDigits:digits}).format(number) : "—";
const pct = n => Number.isFinite(n)?fmt(n*100,0)+"%":"—";
const stateLabel = {needs_data:"Daha fazla kanıt gerekli",research:"Araştırma kanıtı",hold:"Beklemede",review_ready:"Uzman incelemesine uygun"};

function EvidenceProfile({study}) {
  const profile=study.target?.profile;
  const comparisons=study.analogues;
  return <div className="earth-columns">
    <section className="earth-card">
      <h2>{t("Bu tarlanın koşulları")}</h2>
      {!profile?<p>{t("Karşılaştırma profili henüz tamamlanmadı.")}</p>:<>
        <p>{study.target.name} · {study.target.day} · {t("Sürümü kaydedilmiş pilot raporu")}</p>
        <div className="earth-water-meter"><strong>{pct(profile.fillGap)}</strong><small>{t("Başlangıç su açığı oranı")}</small>
          <progress max={1} value={profile.fillGap} aria-label={t("Başlangıç su açığı oranı")}/></div>
        <dl className="earth-profile">{[
          ["Ekimden bu yana",profile.age,"gün"],["Kök derinliği",profile.rootCm,"cm"],
          ["Su kapasitesi",profile.capacity,"mm"],["7 günlük etkin yağış",profile.rain,"mm"],["7 günlük sulama",profile.irrigation,"mm"],
          ["7 günlük büyüme derece-günü",profile.gdd,"°C·gün"],
        ].map(([label,value,unit])=><div key={label}><dt>{t(label)}</dt><dd>{fmt(value)} {t(unit)}</dd></div>)}</dl>
        {profile.index&&<p>{t("Aynı ürünle 14 günlük NDVI eğilimi")} <strong>{fmt(profile.index.change,3)}</strong></p>}
      </>}
      {!!study.missing?.length&&<div className="earth-gap"><strong>{t("Karar için gereken kayıtlar")}</strong><ul>{study.missing.map(item=><li key={item}>{t(item)}</li>)}</ul></div>}
    </section>
    <section className="earth-card">
      <header><h2>{t("Benzer tarla koşulları")}</h2><p>{t("İşletme içindeki geçmiş kayıtlar, coğrafi bağımsızlık ve sonuç tarihi kontrol edilerek eşleştirilir.")}</p></header>
      {comparisons&&<div className="earth-stats">
        <div><b>{comparisons.parcelSeasons}</b><small>{t("Bağımsız parsel-sezon")}</small></div>
        <div><b>{comparisons.seasonCount}</b><small>{t("Ayrı sezon")}</small></div>
        <div><b>{comparisons.association ? study.question==="water" ? pct(comparisons.association.midpoint) : fmt(comparisons.association.midpoint,3) : "—"}</b>
          <small>{t(study.question==="water"?"Medyan gözlenen su açığı oranı":"Medyan NDVI değişimi")}</small></div>
      </div>}
      {comparisons?.association&&<p className="earth-caption">{t("Gözlenen aralık")} {study.question==="water"
        ? pct(comparisons.association.min)+" – "+pct(comparisons.association.max)
        : fmt(comparisons.association.min,3)+" – "+fmt(comparisons.association.max,3)}. {t("Bu dağılım kendi tarlan için tahmin aralığı vermez.")}</p>}
      {!!comparisons?.matches?.length?<ul className="earth-peers">{comparisons.matches.map(peer=><li key={peer.report}>
        <details><summary><span><b>{peer.name}</b><small>{peer.season} · {peer.day}</small></span><span>{peer.score}/100</span></summary>
          <progress max={100} value={peer.score} aria-label={t("Koşul benzerliği")}/>
          <dl className="earth-profile">{peer.differences.map(row=><div key={row.label}><dt>{t(row.label)}</dt>
            <dd>{row.delta>0?"+":""}{fmt(row.delta)} {t(row.unit)}</dd></div>)}</dl>
          <p>{t("Doğrulanmış saha sonucu")} · {peer.outcomeDay} · {fmt(peer.outcomeMm)} mm</p>
          <small>{t("Ölçüm ve sulama kaydı")} · {peer.measurement} · {peer.irrigation}</small>
        </details></li>)}</ul>:<p className="earth-caption">{t("Bu koşullarla doğrulanmış eşleşme bulunamadı.")}</p>}
    </section>
  </div>;
}

function SciencePanel({study,archive}) {
  const transfer=study.transfer;
  const report=study.archived;
  const max=transfer?Math.max(1,...Object.values(transfer.metrics).map(row=>row.mae??0)):1;
  return <div className="earth-columns">
    <section className="earth-card">
      <header><h2>{t("Geçmiş müdahale ve ölçüm")}</h2><p>{t("Sulama kaydı ve saha ölçümü eşleşen koşumlar kullanılır. Su açığındaki değişim gözlemseldir.")}</p></header>
      <div className="earth-stats">{report?.groups?.map(item=><div key={String(item.watered)}>
        <small>{t(item.watered?"Sulama kaydı var":"Sıfır sulama kaydı")}</small><b>{item.sites} {t("parsel")}</b>
        <small>{item.medianChangeMm==null?t("Medyan için en az üç parsel gerekli"):fmt(item.medianChangeMm)+" mm · "+t("Medyan su açığı farkı")}</small>
      </div>)}</div>
      {report?.records?.length?<details><summary>{t("Ölçüm zincirlerini aç")}</summary><ul className="earth-proofs">{report.records.map(row=>
        <li key={row.run+"/"+row.day}><p>{row.day} · {fmt(row.grossMm)} mm {t("kayıtlı sulama")} · {fmt(row.observedMm)} mm {t("ölçülen su açığı")}</p>
          <p>{t("Model maliyeti")} {row.estimatedCostMinor!=null?formatTry(row.estimatedCostMinor/100):"—"} · {t("Model su hacmi")} {row.estimatedVolumeM3!=null?fmt(row.estimatedVolumeM3)+" m³":"—"}</p><small>{t("Koşum")} {row.run} · {t("Ölçüm")} {row.measurement} · {t("Sulama")} {row.irrigation}</small></li>)}</ul></details>
        :<p className="earth-caption">{t("Bu eşleşme grubunda doğrulanmış müdahale zinciri bulunamadı.")}</p>}
      <p className="earth-caption">{t("Senaryonun stres günü, su ve maliyet farklarını Dijital İkiz’de aynı başlangıçtan karşılaştır.")}</p>
    </section>
    <section className="earth-card">
      <header><h2>{t("Bağımsız model sınaması")}</h2><p>{t("Önceki sezonlar eğitimde, ayrı coğrafi gruplar ve sonraki sezonlar sınamada kullanılır.")}</p></header>
      {transfer?<><div className="earth-stats"><div><b>{transfer.scores}</b><small>{t("Eşleşmiş ölçüm")}</small></div>
        <div><b>{transfer.sites}</b><small>{t("Bağımsız grup")}</small></div><div><b>{transfer.seasons}</b><small>{t("Sınama sezonu")}</small></div></div>
        <p className="earth-caption"><b>{t(stateLabel[transfer.state])}</b> · {transfer.horizon} {t("günlük ufuk")}</p>
        <div className="earth-bars" aria-label={t("Ortalama mutlak hata (mm)")}>{Object.entries(transfer.metrics).map(([key,value])=>
          <div key={key}><span>{t(({prediction:"Ağ adayı",physical:"Fiziksel model",persistence:"Sabit referans"})[key])}</span>
            <progress value={value.mae??0} max={max} aria-label={t(({prediction:"Ağ adayı",physical:"Fiziksel model",persistence:"Sabit referans"})[key])}/>
            <b>{fmt(value.mae)} mm</b></div>)}</div>
        <details><summary>{t("Alt grup hata ve yanlılık")}</summary>{transfer.subgroups.map(group=><p key={group.label}>
          {t(group.label)} · {group.count} {t("eşleşme")} · {t("Aday hata / yanlılık")} {fmt(group.metrics.prediction.mae)} / {fmt(group.metrics.prediction.bias)} mm
        </p>)}</details>
      </>:<p className="earth-caption">{t("Bu soru için su açığı sınaması gösterilmez.")}</p>}
      {study.analogues?.shadowMm!=null&&<p>{t("Gölge araştırma çıktısı")} · {fmt(study.analogues.shadowMm)} mm</p>}
      {archive?.observed&&<p className="earth-confirm">{t("Sonradan eşleşen kök profili")} · {archive.observed.day} · {fmt(archive.observed.observed)} mm · {t("Fiziksel model hatası")} {fmt(archive.observed.baselineErrorMm)} mm</p>}
    </section>
  </div>;
}

export default function EarthNetwork({fields,fieldId,initialRun,initialQuestion,workspace,onNavigate}) {
  const field=fields.find(item=>item.id===fieldId&&item.geometry)??fields.find(item=>item.geometry);
  const [section,setSection]=useState("evidence"),[data,setData]=useState(null),[archive,setArchive]=useState(null);
  const [history,setHistory]=useState(null),[error,setError]=useState(""),[status,setStatus]=useState("");
  const [confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[generation,refresh]=useState(0);
  const requestId=useRef(0);
  const question=initialQuestion==="cover"?"cover":"water";
  const endpoint=field?"v1/fields/"+field.id+"/earth-network":null;
  const changeTab=value=>{setError("");setStatus("");setSection(value);};
  useEffect(()=>{
    if(!endpoint||!workspace)return;
    const ctl=new AbortController();
    const read=path=>api(path,undefined,"GET",{signal:ctl.signal});
    setError("");
    Promise.all([read(endpoint+"?question="+question),read(endpoint+"/runs"),initialRun?read(endpoint+"/runs/"+initialRun):null])
      .then(([current,saved,frozen])=>{if(!ctl.signal.aborted){setData(current);setHistory(saved.history);setArchive(frozen);}})
      .catch(failure=>{if(!ctl.signal.aborted)setError(failure.message);});
    return ()=>ctl.abort();
  },[endpoint,question,initialRun,generation,workspace]);
  useEffect(()=>()=>{requestId.current++;},[]);
  const study=archive?.receipt??data?.study;
  const editable=workspace&&workspace.role!=="viewer";
  async function mutate(path,body,apply) {
    const id=++requestId.current;
    setBusy(true);setStatus("");setError("");
    try {
      const response=await api(endpoint+path,body);
      if(id===requestId.current)apply(response);
    } catch(failure){if(id===requestId.current)setError(failure.message);}
    finally {if(id===requestId.current)setBusy(false);}
  }
  function save(){
    mutate("/runs",{question},result=>{
      onNavigate("earth-network",field.id,{metric:question,analysis:result.id});
    });
  }
  function changeConsent(allowed){
    mutate("/consent",{allowed,version:data.consent.version},()=>{
      setConfirmed(false);refresh(value=>value+1);
      setStatus(t(allowed?"Paylaşım izni kaydedildi.":"Paylaşım izni geri çekildi."));
    });
  }
  function download() {
    const payload={id:archive.id,digest:archive.digest,receipt:archive.receipt,observed:archive.observed};
    const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:"application/json"}));
    const link=document.createElement("a");link.href=url;link.download="agromax-tarla-agi-"+archive.id+".json";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function handoff(reference=false) {
    onNavigate("tasks",field.id,{metric:reference?"earth-reference":"earth-task",analysis:archive.id,
      priorAnalysis:study.discovery?.id});
  }
  const tabs=[["evidence","Karşılaştırma",Layers3],["audit","Kanıt denetimi",ClipboardCheck],["science","Bağımsız sınama",FlaskConical],["acceptance","Saha kabulü",ShieldCheck],["privacy","İzin ve bölgesel ağ",ShieldCheck],["history","Kayıtlı incelemeler",History]];
  return <main className="earth-network" aria-label={t("Tarla Ağı")}>
    <header className="earth-cover"><div><span><Sprout size={17}/> {t("AgroMax / Araştırma")}</span><h1>{t("Tarla Ağı")}</h1>
      <p>{t("Benzer tarlalardaki gözlemleri incele. Kendi tarlanda hangi ölçümün kararı değiştireceğini gör.")}</p></div>
      <aside><small>{t("Araştırma pilotu")}</small><strong>Trakya · {t("Kışlık buğday")}</strong><p>{study?t(stateLabel[study.state]):t("Kök bölgesi su dengesi ve bitki örtüsü")}</p></aside>
    </header>
    {workspace&&field&&<div className="earth-controls">
      <label>{t("Parsel")}<select value={field.id} onChange={event=>onNavigate("earth-network",event.target.value,{metric:question})}>
        {fields.filter(item=>item.geometry).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <div className="earth-choice" aria-label={t("Araştırma sorusu")}>{[["water","Su stresi",Droplets],["cover","Örtü değişimi",Sprout]].map(([key,label,Icon])=>
        <button key={key} type="button" aria-pressed={(study?.question??question)===key} onClick={()=>onNavigate("earth-network",field.id,{metric:key})}><Icon size={17}/>{t(label)}</button>)}</div>
      {editable&&study?.target&&!archive&&<button className="primary" disabled={busy} onClick={save}>{t("İncelemeyi kaydet")}</button>}
      {archive&&<button className="secondary" onClick={download}>{t("Kaynaklı raporu indir")}</button>}
    </div>}
    {error&&<p role="alert" className="earth-gap">{error}</p>}{status&&<p role="status" className="earth-confirm">{status}</p>}
    {!workspace||!field?<p className="earth-gap">{t("Bu ekran için işletme çalışma alanı ve sınırı kayıtlı bir parsel gerekiyor.")}</p>:
      !study&&!error?<p role="status" className="earth-caption">{t("Kanıt kayıtları okunuyor…")}</p>:
      study&&<>
        <div role="navigation" className="earth-tabs" aria-label={t("Tarla Ağı görünümleri")}>{tabs.map(([key,label,Icon])=>
          <button key={key} aria-pressed={section===key} onClick={()=>changeTab(key)}><Icon size={16}/>{t(label)}</button>)}</div>
        {archive&&<div className="earth-caption">{t("Kayıtlı inceleme")} · {archive.createdAt?.slice(0,10)} · {archive.id} {archive.current?"":" · "+t("Önceki parsel sınırı")}</div>}
        {section==="evidence"&&<EvidenceProfile study={study}/>}
                {section==="audit"&&<EvidenceAudit {...{study,archive,onNavigate}} fieldId={field.id}/>}
        {section==="science"&&<><SciencePanel {...{study,archive}}/><ModelAuditPanel audit={study.transfer?.audit}/></>}
        {section==="acceptance"&&(study.question==="water"?
          <ProtocolDesk {...{study,busy}} protocol={data.protocol} canManage={data.canShare}
            onSave={(input,done)=>mutate("/protocol",input,()=>{done();refresh(value=>value+1);setStatus(t("Protokol kaydedildi."));})}/>:
          <p className="earth-gap">{t("İleriye dönük kabul protokolü su stresi pilotu için tanımlıdır.")}</p>)}
        {section==="privacy"&&<div className="earth-columns">
          <section className="earth-card"><h2>{t("Parsel paylaşım izni")}</h2><p>{t("İzin, parselin güncel sınır sürümü için geçerlidir. Bölgesel yayında özet kullanılır. Parsel sınırı, fotoğraf, isim ve fatura paylaşılmaz.")}</p>
            <p className="earth-confirm">{t(data.consent.allowed?"İzin açık":"İzin kapalı")} · {t("Sürüm")} {data.consent.version}</p>
            {data.canShare?(data.consent.allowed?<button disabled={busy} className="secondary" onClick={()=>changeConsent(false)}>{t("İzni geri çek")}</button>:
              <div className="earth-consent"><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {t("Bu parselin doğrulanmış su açığı özetinin bölgesel araştırmada toplulaştırılmasına izin veriyorum.")}</label>
                <button className="primary" disabled={busy||!confirmed} onClick={()=>changeConsent(true)}>{t("İzin ver")}</button></div>):
              <p className="earth-caption">{t("İzin yönetimi işletme sahibi veya yöneticisine açıktır.")}</p>}
          </section>
          <section className="earth-card"><h2>{t("Bölgesel ağ özeti")}</h2>
            {data.aggregate?<><p>{data.aggregate.region} · {data.aggregate.period} · {data.aggregate.horizon} {t("günlük ufuk")}</p>
              <div className="earth-stats"><div><b>{data.aggregate.organizationBand}</b><small>{t("İşletme aralığı")}</small></div>
                <div><b>{data.aggregate.siteBand}</b><small>{t("Bağımsız saha aralığı")}</small></div>
                <div><b>{data.aggregate.medianBand.join("–")}%</b><small>{t("Medyan su açığı bandı")}</small></div></div></>:
              <p className="earth-gap">{t("Bu dönem için görüntülenebilir bölgesel yayın yok.")}</p>}
            <p>{t("Yayın, en az beş bağımsız işletme ve on iki coğrafi grup gerektirir. İzin geri alındığında mevcut özet yayından kalkar.")}</p>
          </section>
        </div>}
        {section==="history"&&<section className="earth-card"><h2>{t("Kayıtlı incelemeler")}</h2>
          {!!history?.length?<ul className="earth-peers">{history.map(row=><li key={row.id}><button className="text-button" onClick={()=>onNavigate("earth-network",field.id,{metric:row.question,analysis:row.id})}>
            {row.createdAt.slice(0,10)} · {t(row.question==="water"?"Su stresi":"Örtü değişimi")} · {t(stateLabel[row.state])}<ArrowUpRight size={15}/></button></li>)}</ul>:
            <p>{t("Bu parselde kayıtlı inceleme yok.")}</p>}
          {archive?.operations?.length>0&&<><h3>{t("Bağlanan saha görevleri")}</h3><ul className="earth-proofs">{archive.operations.map(row=>
            <li key={row.id}><b>{row.title}</b><p>{t(({draft:"Taslak",approved:"Onaylı",completed:"Tamamlandı",cancelled:"İptal"})[row.state])} {row.outcome?.observation&&" · "+row.outcome.observation}</p></li>)}</ul></>}
        </section>}
        <section className="earth-action"><div><h2>{t("Sıradaki saha kontrolü")}</h2>
          <p>{study.target? t(study.nextStep):t("Önce güncel su dengesi ve parsel kayıtlarını tamamla.")}</p>
          {study.target&&!study.discovery&&<small>{t("Doğrulanmış alt bölge yok. Kontrol parsel düzeyinde hazırlanır.")}</small>}</div>
          <div>
            {study.discovery&&<button className="secondary" onClick={()=>onNavigate("field-studio",field.id,{view:"findings",analysis:study.discovery.id})}>{t("Bulguyu haritada aç")}</button>}
            <button className="secondary" onClick={()=>onNavigate("twin",field.id,study.twin?{metric:"dynamic-twin",analysis:study.twin}:{})}>{t("Dijital İkiz’de karşılaştır")}</button>
            {archive?.actionable&&editable&&<button className="primary" onClick={()=>handoff()}><ClipboardCheck size={16}/>{t("Saha görevi hazırla")}</button>}
            {archive?.actionable&&editable&&study.discovery?.reference&&<button className="secondary" onClick={()=>handoff(true)}>{t("Kontrol noktası için görev")}</button>}
            {archive&&<button className="secondary" onClick={()=>onNavigate("assistant",field.id,{assistantContext:{screen:"earth-network",earthRun:archive.id},
              question:"Tarla Ağı incelemesindeki benzer parselleri, belirsizliği ve ölçüm adımını açıkla."})}><Sparkles size={16}/>Filiz</button>}
          </div>
        </section>
      </>}
  </main>;
}
