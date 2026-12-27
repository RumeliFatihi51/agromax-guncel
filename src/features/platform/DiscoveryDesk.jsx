import SpatialEntry from "../spatial/SpatialEntry";
import { useEffect, useRef, useState } from "react";
import { LocateFixed, Satellite, ListChecks, Activity, ArrowUpRight, ChevronDown, ClipboardCheck, Download, FlaskConical, MapPin, Radio, ScanSearch } from "lucide-react";
import { api } from "../../api";
import { getLocale } from "../../i18n/locale";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import "./discovery-desk.css";

const relationNames = {
  supports: ["Destekliyor", "Supports"], weakens: ["Zayıflatıyor", "Weakens"],
  context: ["Bağlam", "Context"], missing: ["Eksik", "Missing"],
};
const hypothesisNames = {
  supported: ["Destek var", "Some support"], weakened: ["Zayıfladı", "Weakened"],
  mixed: ["Kanıtlar çelişiyor", "Mixed evidence"], open: ["Açık soru", "Open question"],
};
const reviewNames = {
  needs_field_check: ["Saha kontrolü gerekli", "Field check needed"],
  difference_observed: ["Fark sahada gözlendi", "Difference observed in the field"],
  cause_unresolved: ["Neden henüz açık", "Cause still unresolved"],
  conflicting: ["Saha ölçümleri farklı sonuç verdi", "Field measurements disagree"],
};
const findings = {
  visible_difference: ["Örtü farkı gördüm", "I saw a difference in cover"],
  no_visible_difference: ["Gözle görülür örtü farkı yoktu", "I saw no visible difference in cover"],
  water_delivery_issue: ["Su dağıtımında sorun gördüm", "I saw a water delivery issue"],
  no_delivery_issue: ["Su dağıtımında görünür sorun yoktu", "I saw no visible water delivery issue"],
  inconclusive: ["Sahada ayırt edemedim", "I could not tell in the field"],
};

export default function DiscoveryDesk({ fieldId, revision, canWrite, onNavigate, selection }) {
  const locale = getLocale();
  const index = locale === "tr" ? 0 : 1;
  const say = (tr, en) => index ? en : tr;
  const word = value => value?.[index] ?? "";
  const [cases, setCases] = useState(null);
  const selectedFromLink = selection?.metric === "discovery" ? selection.analysis : null;
  const linkedVersion = selectedFromLink && /^[a-f0-9]{32}$/.test(selection.priorAnalysis || "") ? selection.priorAnalysis : "";
  const [selected, setSelected] = useState(selectedFromLink || "");
  const [version, setVersion] = useState(linkedVersion);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [loadingReview, setLoadingReview] = useState(false);
  const [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [updated, setUpdated] = useState(false);
  const heading = useRef(null);
  const workspaceRevision = useWorkspaceSync();
  const endpoint = "v1/fields/" + encodeURIComponent(fieldId) + "/learning/discovery";
  const formatDate = (date, withTime = false) => new Intl.DateTimeFormat(locale === "tr" ? "tr-TR" : "en-GB", {
    dateStyle: "medium", ...(withTime ? { timeStyle: "short" } : {}), timeZone: "Europe/Istanbul",
  }).format(new Date(date));

  useEffect(() => {
    if (selectedFromLink) {
      if (selectedFromLink !== selected || linkedVersion !== version) setDetail(null);
      setSelected(selectedFromLink);
      setVersion(linkedVersion);
      heading.current?.scrollIntoView({ block: "start" });
    }
  }, [selectedFromLink, linkedVersion]);

  useEffect(() => {
    const controller = new AbortController();
    api(endpoint, undefined, "GET", { signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return;
      setEnabled(data.enabled);
      setCases(data.cases || []);
      setSelected(value => value || data.cases?.find(one => one.current)?.id || data.cases?.[0]?.id || "");
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason.message);
    });
    return () => controller.abort();
  }, [endpoint, revision, refresh, workspaceRevision]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    setLoadingReview(true);
    api(endpoint + "/" + selected + (version ? "?version=" + version : ""), undefined, "GET", { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setDetail(data); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message); })
      .finally(() => { if (!controller.signal.aborted) setLoadingReview(false); });
    return () => controller.abort();
  }, [endpoint, selected, version, refresh, workspaceRevision]);

  async function writeCheck(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    setMessage("");
    setError("");
    setBusy(true);
    try {
      const data = await api(endpoint + "/" + selected + "/check", body, "POST");
      setDetail(data);
      setUpdated(true);
      setMessage(say("Saha kaydı işlendi. Aşağıda güncel değerlendirmeyi görebilirsin.", "Field observation saved. The updated review is below."));
      form.reset();
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }

  async function download() {
    if (!detail || loadingReview) return;
    setError("");
    try {
      const data = await api(endpoint + "/" + selected + "/export?version=" + detail.review.id);
      const href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = href;
      a.download = "agromax-discovery-" + selected + ".json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 15_000);
    } catch (reason) { setError(reason.message); }
  }

  if (!enabled) return null;
  const study = detail?.study;
  const review = detail?.review;
  const data = review?.result;
  const signal = review?.manifest.signal;
  const region = signal?.region;
  const control = data?.controls[0];

  return <section className="discovery-desk" aria-labelledby="discovery-heading">
    <header className="discovery-hero">
      <div><span className="discovery-kicker"><ScanSearch size={18} />{say("Discovery Engine", "Discovery Engine")}</span>
        <h3 id="discovery-heading" ref={heading}>{say("Tarlada ne değişti?", "What changed in the field?")}</h3>
        <p>{study ? (study.synthetic ? say("Örnek araştırma · Sentetik uydu verisi", "Sample investigation · Synthetic satellite data") :
          say("Uydu bulgusundan saha kontrolüne", "From satellite finding to field check")) :
          say("Güvenilir bir değişim görüldüğünde araştırma otomatik açılır.", "An investigation opens automatically when a reliable change is detected.")}</p>
      </div>
      {data && <div className="discovery-signal"><Radio size={19}/><span>{word(reviewNames[data.status])}</span></div>}
      {!data && <button type="button" className="discovery-ghost" onClick={() => { setError(""); setRefresh(value => value + 1); }}>{say("Yenile", "Refresh")}</button>}
    </header>
    {error && <p className="discovery-message" role="alert">{error}</p>}
    {message && <p className="discovery-message" role="status">{message}</p>}
    {!error && (cases === null || (selected && !detail)) && <p className="discovery-message" role="status">{say("Araştırmalar yükleniyor…", "Loading investigations…")}</p>}
    {cases?.length === 0 && !selected && <div className="discovery-empty">
       <div className="discovery-empty-icon"><LocateFixed size={38} strokeWidth={1.5}/></div><div><h4>{say("Araştırma bekleniyor","Awaiting an investigation")}</h4>
        <p>{say("Bu parselde kayıtlı bir araştırma yok. Güvenilir değişimler ve kaynak kapsaması kontrol edildiğinde bulgular burada görünür.","There are no saved investigations. Findings appear here when reliable change and source coverage are checked.")}</p></div>
       <ol><li><Satellite size={20}/>{say("Uydu gözlemi","Satellite observation")}</li><li><Activity size={20}/>{say("Değişim incelemesi","Change review")}</li><li><ListChecks size={20}/>{say("Saha kontrolü","Field check")}</li></ol>
     </div>}
    {cases?.length > 0 && <div className="discovery-toolbar">
      <label>{say("Araştırma", "Investigation")}<select value={selected} disabled={busy} onChange={event => {
        setDetail(null); setSelected(event.target.value); setVersion(""); setMessage(""); setError(""); setUpdated(false);
      }}>
        {!cases.some(one => one.id === selected) && selected && <option value={selected}>{say("Bağlantıdaki araştırma", "Linked investigation")}</option>}
        {cases.map(one => <option key={one.id} value={one.id}>{formatDate(one.signal.day)} · {one.synthetic
          ? say("Örnek", "Sample") : one.current ? say("Güncel", "Current") : say("Arşiv", "Archive")}</option>)}
      </select></label>
      {data && <div className="discovery-tools"><button type="button" className="discovery-ghost" onClick={() => { setError(""); setRefresh(value => value + 1); }}>{say("Yenile", "Refresh")}</button>
        <button className="discovery-ghost" type="button" disabled={loadingReview} onClick={download}><Download size={16} />{say("Kanıtları indir", "Download evidence")}</button></div>}
    </div>}
    {data && <>
      <div className="discovery-review-grid">
        <div><span>{say("Araştırma olasılıkları","Hypotheses")}</span><strong>{data.hypotheses.length}</strong><div className="discovery-evidence-band">{Object.keys(hypothesisNames).map(key=>{
          const count=data.hypotheses.filter(item=>item.status===key).length;
          return count>0?<i key={key} data-status={key} style={{flexGrow:count}} title={word(hypothesisNames[key])+" · "+count}/>:null;
        })}</div></div>
        <div className="discovery-review-status"><span>{say("Değerlendirme durumu","Review status")}</span><strong>{word(reviewNames[data.status])}</strong><small>{detail.reproducible?say("Hesap özeti doğrulandı","Calculation digest verified"):say("Hesap özeti doğrulanamadı","Calculation digest not verified")}</small></div>
        <div><span>{say("Kanıt sayısı","Evidence entries")}</span><strong>{data.hypotheses.reduce((sum,item)=>sum+item.evidence.length,0)}</strong><small>{study.synthetic?say("Örnek araştırma","Sample investigation"):say("Kaynaklı araştırma","Source-backed investigation")}</small></div>
      </div>
      {(!detail.current || version) && <p className="discovery-message">{say("Bu değerlendirme arşivden gösteriliyor.", "You are viewing an archived review.")}</p>}
      {!detail.reproducible && <p className="discovery-message" role="alert">{say("Kaydın hesap özeti doğrulanamadı.", "The calculation record could not be verified.")}</p>}
      <div className="discovery-context">
        <span>{say("Uydu gözlemi", "Satellite observation")} <b>{formatDate(signal.day)}</b></span>
        <span>{say("Geçerli alan", "Valid coverage")} <b>{Math.round(signal.coverage * 100)}%</b></span>
        {signal.change !== null && <span>{say("NDVI değişimi", "NDVI change")} <b>{Number(signal.change.toFixed(3))}</b></span>}
        <button className="discovery-text" type="button" disabled={study.geometry !== revision}
          onClick={() => region ? onNavigate("intelligence", fieldId, { metric: "decision-area", analysis: region.job, region: region.id }) :
            onNavigate("field-insights", fieldId, { analysis: signal.analysis })}><MapPin size={15} />{region ? say("Bölgeyi aç", "Open area") : say("Uydu analizini aç", "Open satellite analysis")}</button>
        {detail.current && !study.synthetic && !version && <button className="discovery-text" type="button" onClick={() =>
          onNavigate("scenarios", fieldId)}>{say("Sulama senaryolarını aç", "Open irrigation scenarios")}<ArrowUpRight size={15}/></button>}
        {canWrite&&detail.current&&detail.reproducible&&!study.synthetic&&!version&&
          <button className="discovery-text" type="button" onClick={()=>onNavigate("intelligence",fieldId,{metric:"field-evidence",decision:study.id})}>
            {say("Bu bulguyu sahada sına","Test this finding in the field")}<ArrowUpRight size={15}/></button>}
      </div>
      {detail.current && detail.reproducible && !version && study.geometry===revision && <SpatialEntry fieldId={fieldId}
        view="findings" onNavigate={onNavigate} selection={{analysis:study.id}}/>}
      {control && <div className="discovery-next">
        <ClipboardCheck size={23} aria-hidden="true" /><div><span>{say("Önerilen sonraki kontrol", "Suggested next check")}</span>
          <h4>{word(control.title)}</h4><p>{word(control.instruction)}</p></div>
        {region?.reference && detail.current && !version &&
          <button className="discovery-ghost" type="button" onClick={() => onNavigate("intelligence", fieldId,
            { metric: "decision-area", analysis: region.job, region: region.id })}>{say("Ölçüm noktaları", "Measurement points")}<ArrowUpRight size={15}/></button>}
      </div>}
      {detail.changes.length > 0 && <div className="discovery-changes"><b>{say("Önceki değerlendirmeden bu yana", "Since the previous review")}</b>
        <ul>{detail.changes.map(change => <li key={change.key}>{word(change.title)} · {word(hypothesisNames[change.before])} → {word(hypothesisNames[change.after])}</li>)}</ul></div>}
      <div className="discovery-hypotheses" aria-label={say("Araştırılan olasılıklar", "Hypotheses under review")}>
        {data.hypotheses.map(item => <details key={item.key} className="discovery-hypothesis" open={updated && item.key === "water" ? true : undefined}>
          <summary><FlaskConical size={17}/><strong>{word(item.title)}</strong><span data-status={item.status}>{word(hypothesisNames[item.status])}</span><ChevronDown size={16}/></summary>
          <p>{word(item.test)}</p>
          <ul>{item.evidence.map((entry, i) => <li key={entry.source + i}><span data-relation={entry.relation}>{word(relationNames[entry.relation])}</span>
            <div>{word(entry.text)}{entry.source && <small>{formatDate(entry.day)} · <code title={entry.source}>{entry.source}</code></small>}</div></li>)}</ul>
        </details>)}
      </div>
      {canWrite && detail.reproducible && detail.current && !study.synthetic && !version && <details className="discovery-foot">
        <summary>{say("Saha sonucunu kaydet", "Record a field observation")}</summary>
        <form key={selected} onSubmit={writeCheck} className="discovery-form">
          <label>{say("Gözlem tarihi", "Observation date")}<input name="day" type="date" required min={signal.day} max={new Date().toISOString().slice(0, 10)} defaultValue={new Date().toISOString().slice(0, 10)} /></label>
          <label>{say("Ne gördün?", "What did you see?")}<select name="finding" required defaultValue="inconclusive">
            {Object.entries(findings).map(([key, label]) => <option key={key} value={key}>{word(label)}</option>)}</select></label>
          <label className="discovery-note">{say("Ölçüm veya kontrol koşullarını yaz", "Describe the conditions of the check")}
            <textarea name="note" minLength={8} maxLength={750} required rows={3} /></label>
          <button className="discovery-ghost" disabled={busy || loadingReview}>{busy ? say("İşleniyor…", "Saving…") : say("Kaydet ve yeniden değerlendir", "Save and update review")}</button>
        </form>
      </details>}
      <details className="discovery-foot">
        <summary>{say("Sürümler, yöntem ve kaynaklar", "Versions, method and sources")}</summary>
        <div className="discovery-sources">
          <label>{say("Değerlendirme sürümü", "Review version")}<select value={version} disabled={busy} onChange={event => {
            setVersion(event.target.value); setError(""); setUpdated(false);
          }}><option value="">{say("Son değerlendirme", "Latest review")}</option>
            {detail.history.map(item => <option key={item.id} value={item.id}>{formatDate(item.cutoff, true)} · {word(reviewNames[item.status])}</option>)}</select></label>
          <p>{review.method} · {formatDate(review.cutoff, true)}</p>
          <ul>{Object.values(data.literature).map(item => <li key={item.id}><a href={item.url} target="_blank" rel="noreferrer">{item.name}<ArrowUpRight size={14}/></a></li>)}</ul>
        </div>
      </details>
    </>}
  </section>;
}
