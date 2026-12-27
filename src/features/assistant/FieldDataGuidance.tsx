import { ChevronDown, RefreshCw, Sprout } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { api } from "../../api";
import type { readFieldEvidence } from "../../../commercial/field-data/evidence";
import type { GuidanceFollowUp } from "../../../commercial/field-data/follow-ups";
import "./field-data-guidance.css";

type Guidance = Awaited<ReturnType<typeof readFieldEvidence>>;
type Assessment = {current:Guidance;canFollowUp:boolean;followUps:GuidanceFollowUp[]};
const states = {
  ready:["Hazır","Available"], partial:["Kısmi","Partial"], stale:["Eski","Stale"],
  missing:["Eksik","Missing"], conflict:["Çelişkili","Conflicting"],
};
const kinds = {
  measurement:["Ölçüm","Measurement"], forecast:["Tahmin","Forecast"],
  calculated:["Hesap / model","Calculation / model"], user_statement:["Saha kaydı","Field record"],
};

export default function FieldDataGuidance({fieldId,locale,canWrite,onOpen,onMeasure,compact=false}:{
  fieldId:string; locale:"tr"|"en"; canWrite?:boolean; compact?:boolean; onOpen?:(page:string)=>void; onMeasure?:()=>void;
}) {
  const titleId=useId();
  const [expanded,setExpanded]=useState(false);
  const [view,setView]=useState<(Assessment & {previous:string|null})|null>(null);
  const [failed,setFailed]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const [selected,setSelected]=useState("");
  const [busy,setBusy]=useState(false);
  const [mutationError,setMutationError]=useState("");
  const path=`v1/fields/${fieldId}/data-guidance/follow-ups`;
  const language=locale==="tr"?0:1;
  const t=(tr:string,en:string)=>language===0?tr:en;

  useEffect(()=>{
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const value:Assessment=await api(`${path}?locale=${locale}`,undefined,"GET",{signal:controller.signal});
        if(controller.signal.aborted)return;
        setFailed(false);
        setView(last=>{
          return {...value,previous:last && last.current.next.code!==value.current.next.code ? last.current.next.text : last?.previous??null};
        });
      } catch {
        if(!controller.signal.aborted)setFailed(true);
      } finally {
        if(!controller.signal.aborted)timer=setTimeout(read,12_000);
      }
    }
    void read();
    return ()=>{controller.abort(); clearTimeout(timer);};
  },[path,locale,refresh]);

  const current=view?.current;
  const destination=current?.next.code==="boundary"?"fields":current?.next.code==="point"?"sensors":"terra-brain";
  const checks=view?.followUps??[];
  const check=checks.find(item=>item.id===selected)??checks.find(item=>item.currentBoundary&&!item.closedAt)??checks[0];
  const outcome=check?.outcome;
  async function mutate(work:()=>Promise<{followUp:{id:string}}>) {
    setBusy(true);
    setMutationError("");
    try {
      const result=await work();
      setSelected(result.followUp.id);
    } catch(error) {
      setMutationError(error instanceof Error?error.message:t("Saha kontrolü kaydedilemedi.","Could not save the field check."));
    } finally {
      setBusy(false);
      setRefresh(value=>value+1);
    }
  }
  function complete(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!check)return;
    const form=new FormData(event.currentTarget);
    const source=check.eligible.find(item=>item.id===form.get("source"));
    if(source)void mutate(()=>api(`${path}/${check.id}/complete`,{source:source.id,digest:source.digest,note:form.get("note")},"POST"));
  }
  return <section className={compact?"filiz-data-guidance filiz-data-compact":"filiz-data-guidance"} aria-labelledby={titleId}>
    {compact ? <div className="field-guidance-strip">
      <h3 id={titleId}><Sprout size={16} aria-hidden="true"/> Filiz</h3>
      <p role="status">{failed?t("Saha bilgisi alınamadı.","Field information unavailable."):current?.next.text??t("Saha kayıtları inceleniyor…","Checking field records…")}</p>
      <button type="button" className="secondary" aria-expanded={expanded} aria-controls={titleId+"-details"} onClick={()=>setExpanded(value=>!value)}>{expanded?t("Kapat","Close"):t("İncele","Inspect")} <ChevronDown size={14}/></button>
      <button type="button" className="secondary" onClick={()=>setRefresh(value=>value+1)}><RefreshCw size={14}/> {t("Yenile","Refresh")}</button>
    </div> : <header>
      <h3 id={titleId}>{t("Filiz’in saha değerlendirmesi","Filiz field assessment")}</h3>
      <button type="button" className="secondary" onClick={()=>setRefresh(value=>value+1)}>{t("Yenile","Refresh")}</button>
    </header>}
    <div id={titleId+"-details"} hidden={compact&&!expanded}>
    {failed && <p role="status">{t("Güncel kayıtlar alınamadı. Yeniden deneyebilirsin.","Current records are unavailable. You can retry.")}</p>}
    {!current && !failed && <p role="status">{t("Saha kayıtları inceleniyor…","Checking field records…")}</p>}
    {current && <>
      <div aria-live="polite" aria-atomic="true">
        <p>{current.summary}</p>
        <strong>{current.next.text}</strong>
        {view.previous && <p className="filiz-data-previous">{t("Öneri güncellendi. Önceki adım","Recommendation updated. Previous step")} · {view.previous}</p>}
      </div>
      <small>{t("Güncel saha değerlendirmesi","Current field assessment")}</small>
      {canWrite && view.canFollowUp && current.geometry &&
        !checks.some(item=>item.currentBoundary && item.before.revision===current.revision) &&
        <button type="button" className="secondary" disabled={busy||failed} onClick={()=>void mutate(()=>api(path,
          {revision:current.revision,geometry:current.geometry,locale},"POST"))}>
          {t("Saha kontrolünü başlat","Start field check")}
        </button>}
      {mutationError && <p role="alert">{mutationError}</p>}
      {onOpen && !["review","real_field"].includes(current.next.code) &&
        <button type="button" className="secondary" onClick={()=>onOpen(destination)}>
          {destination==="fields"?t("Parselleri aç","Open parcels"):destination==="sensors"?
            t("Saha sensörlerini aç","Open field sensors"):t("Araştırma kayıtlarını aç","Open research records")}
        </button>}
      {check && <section className="filiz-guidance-check" aria-label={t("Saha kontrolü","Field check")}>
        <h4>{t("Saha kontrolü","Field check")}</h4>
        {checks.length>1 && <label>{t("Kayıtlı kontroller","Saved checks")}
          <select value={check.id} onChange={event=>setSelected(event.target.value)}>
            {checks.map(item=><option key={item.id} value={item.id}>
              {new Date(item.openedAt).toLocaleString(locale)} · {item.closedAt?t("Tamamlandı","Completed"):t("Açık","Open")}
            </option>)}
          </select>
        </label>}
        <p><b>{t("Başlatılan öneri","Original recommendation")}</b> · {check.before.next.text}</p>
        {!check.currentBoundary && <p>{t("Bu kontrol, parselin önceki sınırına ait.","This check belongs to an earlier parcel boundary.")}</p>}
        {outcome ? <>
          <p role="status">{outcome.recommendationChanged?t("Ölçüm kaydedildi. Öneri değişti.","Measurement recorded. Recommendation changed."):
            t("Ölçüm kaydedildi. Öneri aynı kaldı.","Measurement recorded. The recommendation stayed the same.")}</p>
          <p><b>{t("Kaydedilen ölçüm","Recorded measurement")}</b> · {outcome.measurement.text}</p>
          <p><b>{t("Sonraki öneri","Updated recommendation")}</b> · {outcome.after.next.text}</p>
          {outcome.after.water && <p>{t("Kök bölgesi su açığı","Root-zone water deficit")} · {outcome.after.water.deficitMm.toLocaleString(locale,{maximumFractionDigits:1})} mm</p>}
          {outcome.changes.length>0 && <ul className="filiz-data-coverage">
            {outcome.changes.map(change=><li key={change.code}><span>{current.coverage.find(item=>item.code===change.code)?.label??change.code}</span>
              <strong>{states[change.from][language]} → {states[change.to][language]}</strong></li>)}
          </ul>}
          {outcome.note && <p>{outcome.note}</p>}
          <small>{t("Önceki ve güncel değerlendirme saha kontrolüne kaydedildi.","The prior and current assessments are saved with the field check.")}</small>
        </> : check.currentBoundary && <>
          {check.eligible.length===0 && <p>{t("Bu kontrol açıldıktan sonra kaydedilen uygun bir ölçüm bekleniyor.",
            "Waiting for a suitable measurement recorded after this check opened.")}</p>}
          {canWrite && check.before.next.code==="point" && (onMeasure || onOpen) &&
            <button type="button" className="secondary" onClick={onMeasure??(()=>onOpen?.("twin"))}>
              {t("Noktasal nem ölçümü gir","Enter a point moisture reading")}
            </button>}
          {canWrite && check.eligible.length>0 && <form className="filiz-guidance-form" key={check.id} onSubmit={complete}>
            <label>{t("Kontrolde kullanılan ölçüm","Measurement used for the check")}
              <select name="source" defaultValue="" required>
                <option value="">{t("Ölçüm seç","Choose a measurement")}</option>
                {check.eligible.map(item=><option key={item.id} value={item.id}>{item.text} · {item.observedAt.slice(0,10)}</option>)}
              </select>
            </label>
            <label>{t("Saha notu","Field note")}<textarea name="note" rows={2} maxLength={1000}/></label>
            <button type="submit" className="secondary" disabled={busy||failed}>{t("Sonucu kaydet","Save the result")}</button>
          </form>}
        </>}
      </section>}
      <details>
        <summary>{t("Kullanılan veriler ve eksikler","Sources and missing data")}</summary>
        <ul className="filiz-data-coverage">
          {current.coverage.map(item=><li key={item.code}><span>{item.label}</span><strong>{states[item.state][language]}</strong></li>)}
        </ul>
        {current.facts.length>0 && <ul className="filiz-data-sources">
          {current.facts.map(item=><li key={item.code}><span>{item.text}</span>
            <small>{kinds[item.kind][language]} · <time dateTime={item.day}>{item.day.slice(0,10)}</time> · {item.source}</small></li>)}
        </ul>}
      </details>
    </>}
    </div>
  </section>;
}
