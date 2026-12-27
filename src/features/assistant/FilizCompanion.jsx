import { formatTry } from "../../i18n/currency.js";
import { useEffect, useId, useRef, useState } from "react";
import { ArrowRight, BookOpen, ClipboardList, FileText, RefreshCw, Satellite, Sprout, X } from "lucide-react";
import { api } from "../../api";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import { modules } from "../modules";
import { summarizeFieldAnalysis } from "../fields/field-insights";
import "./filiz-companion.css";

const shortcuts = {
  overview: [["field-insights", "Tarla durumunu incele", "Review field status"], ["weather", "Hava durumuna bak", "Check the weather"]],
  fields: [["field-insights", "Anlaşılır analizi aç", "Open plain-language analysis"], ["satellite", "Uydu katmanlarını aç", "Open satellite layers"]],
  "field-insights": [["field-studio", "Haritada aç", "Open on map"], ["history", "Analiz geçmişini aç", "Open analysis history"]],
  satellite: [["field-insights", "Sonuçları yorumla", "Interpret the results"], ["history", "Geçmiş görüntülere bak", "See past imagery"]],
  temporal: [["history", "Arşivdeki analizleri karşılaştır", "Compare archived analyses"], ["field-studio", "Haritada karşılaştır", "Compare on the map"]],
  history: [["field-insights", "Anlaşılır analizi aç", "Open plain-language analysis"], ["temporal", "Arazi hafızasına git", "Open field memory"]],
  weather: [["scenarios", "Sulama planlarını karşılaştır", "Compare irrigation plans"]],
  architect: [["field-studio", "Haritada incele", "Explore on the map"], ["intelligence", "Tarla Zekâsı", "Field intelligence"]],
  "field-studio": [["intelligence", "Tarla Zekâsı", "Field intelligence"], ["evidence", "Kanıtları incele", "Review evidence"]],
  intelligence: [["evidence", "Kaynakları incele", "Review evidence"], ["terra-brain", "Araştırmayı aç", "Open research"]],
  evidence: [["field-insights", "Ölçümlerin özetini aç", "Summarize the measurements"]],
  twin: [["scenarios", "İki sulama planını dene", "Compare two irrigation plans"], ["intelligence", "Saha ölçümlerine bak", "Check field observations"]],
  scenarios: [["twin", "Dijital ikize dön", "Return to digital twin"], ["economics", "Maliyeti incele", "Review cost"]],
  economics: [["finance", "Kayıtlı giderleri incele", "Review logged expenses"]],
  finance: [["economics", "Senaryo maliyetini aç", "Open scenario cost"]],
  tasks: [["operations", "Saha kayıtlarına bak", "View field records"]],
  operations: [["tasks", "Takvimi aç", "Open calendar"]],
  prescriptions: [["field-insights", "Uydu bulgularına bak", "Review satellite findings"]],
  flight: [["field-studio", "Parseli haritada aç", "Open field on the map"]],
  "drone-control": [["flight", "Uçuş planlarını aç", "Open flight plans"]],
  drones: [["flight", "Uçuş planlarını aç", "Open flight plans"]],
  reports: [["history", "Raporun analiz kaynağını bul", "Find the report's source analysis"]],
  mrv: [["reports", "Rapor arşivine bak", "Review report archive"]],
  "terra-brain": [["twin", "Dijital ikizi aç", "Open digital twin"], ["intelligence", "Tarla Zekâsı", "Field intelligence"]],
  "plant-studio": [],
  contradictions: [["evidence", "Birlikte kullanılan kaynakları aç", "Review the sources used together"]],
  investigation: [["intelligence", "İnceleme nedenine bak", "Review the reason for this inspection"]],
  settings: [["integrations", "Veri bağlantılarını aç", "Open data connections"]],
  integrations: [["satellite", "Uydu kaynaklarını gör", "View satellite sources"]],
  access: [["settings", "İşletme ayarlarına git", "Open workspace settings"]],
  platform: [["fields", "Parselleri aç", "Open parcels"]],
  notifications: [["intelligence", "Tarla sinyallerini incele", "Explore field signals"]],
};
const analyticalScreens = new Set(["overview", "fields", "field-insights", "satellite", "temporal", "history", "field-studio", "evidence"]);
const taskLabels = {
  "check_soil_moisture": ["Kök bölgesi nemini kontrol et", "Check root-zone moisture"],
  "renew_root_measurement": ["Kök nemi ölçümünü yenile", "Repeat the root moisture measurement"],
  "inspect-vegetation": ["Bitki örtüsündeki değişimi sahada incele", "Inspect the crop cover change in the field"],
};

async function localFindings(field, selection, signal) {
  const exact = [...new Set([selection.analysis, selection.previousAnalysis].filter(Boolean))];
  const ids = exact.length ? exact : [null];
  const findings = await Promise.all(ids.map(async id => {
    const path = id ? "analyses/" + encodeURIComponent(id) : "records/" + encodeURIComponent(field.id) + "/analysis";
    const response = await api(path, undefined, "GET", { signal });
    const job = response.job;
    if (id && (job?.fieldId !== field.id || job?.state !== "completed" ||
        JSON.stringify(job.field?.geometry) !== JSON.stringify(field.geometry)))
      throw new Error("Seçilen analiz güncel parsel sınırıyla eşleşmiyor.");
    const analysis = id ? job.analysis : response.analysis;
    const summary = summarizeFieldAnalysis(analysis);
    const source = id || analysis?.historyId;
    return { code: source || "local-summary", title: summary.title, detail: summary.detail + " " + summary.action,
      ...(source && { link: { page: "field-insights", query: { analysis: source } }, fact: { source: "analysis:" + source } }) };
  }));
  return { findings };
}

export default function FilizCompanion({ page, selection, visual, fieldId, fields, locale, workspace, canAnalyze, satelliteConfigured, canWrite, onNavigate, onLocalTask }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(null);
  const [brief, setBrief] = useState(null);
  const [error, setError] = useState("");
  const [launchField, setLaunchField] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [jobEntry, setJobEntry] = useState(null);
  const button = useRef(null);
  const [refresh, setRefresh] = useState(0);
  const panelId = useId();
  const revision = useWorkspaceSync();
  const field = fields.find(item => item.id === (picked && picked.anchor === fieldId ? picked.id : fieldId));
  const launch = !!field?.id && launchField === field.id;
  const job = jobEntry?.fieldId === field?.id ? jobEntry?.job : null;
  const validSelection = field?.id && field.id === fieldId ? selection : page === "operations" ? { operation: selection.operation } : {};
  const context = { screen: page, ...validSelection };
  const query = field && new URLSearchParams({ fieldId: field.id, locale, ...context }).toString();
  const t = (tr, en) => locale === "tr" ? tr : en;
  const title = modules.find(item => item[0] === page)?.[1] || page;
  const loaded = !!brief && brief.query === query;
  const findings = loaded ? brief.findings : [];
  const suggestedTask = findings.find(item => taskLabels[item.code]);
  const reviewedTask = !validSelection.previousAnalysis && !validSelection.analysis
    ? findings.find(item => item.task)?.task : null;
  const plant = page === "plant-studio" && visual?.type === "plant" ? visual : null;
  const scenario = page === "scenarios" && visual?.type === "scenario" &&
    (visual.sample || visual.fieldId === field?.id) ? visual : null;
  const formatDelta = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, signDisplay: "exceptZero" });
  const shownFindings = scenario ? findings.filter(item => !["saved-scenario", "scenario-input"].includes(item.code)) : findings;

  useEffect(() => {
    if (!open || !query) return;
    const controller = new AbortController();
    setError("");
    const request = workspace ? api("v1/assistant/brief?" + query, undefined, "GET", { signal: controller.signal })
      : localFindings(field, validSelection, controller.signal);
    request.then(result => { if (!controller.signal.aborted) setBrief({ query, findings: result.findings }); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [open, query, revision, refresh, workspace]);

  function close() {
    setOpen(false);
    setLaunchField("");
    button.current?.focus();
  }
  function go(destination, options) {
    setOpen(false);
    onNavigate(destination, field?.id || "", options);
  }
  async function startAnalysis() {
    if (!field?.geometry || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const response = await api("records/" + encodeURIComponent(field.id) + "/analysis", {});
      const job = response.job ?? (response.analysis ? { id: response.analysis.historyId, state: "completed" } : null);
      setJobEntry({ fieldId: field.id, job });
      setLaunchField("");
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return <div className="filiz-companion">
    {open && <section id={panelId} className="filiz-companion-panel" aria-label={t("Filiz ekran asistanı", "Filiz screen companion")}
      onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
      <header>
        <span className="filiz-companion-emblem"><Sprout size={21} aria-hidden="true" /></span>
        <div><small>{title}</small><h2>{t("Filiz yanında", "Filiz is here")}</h2></div>
        <button className="filiz-companion-close" type="button" onClick={close} aria-label={t("Filiz panelini kapat", "Close Filiz panel")}><X size={19} /></button>
      </header>
      <div className="filiz-companion-body">
        {plant && <article className="filiz-companion-finding">
          <strong>{plant.scanSummary ? t("Bu ekrandaki fotoğraf incelemesi", "Photo review on this screen") : t("Açık bitki kataloğu", "Open plant catalogue")}</strong>
          <p>{plant.scanSummary || plant.catalogName || t("Katalogda bir tür seç veya fotoğraf yükle.", "Select a species or upload a photo.")}</p>
          <small>{plant.scanSummary ? t("Görsel ön değerlendirme", "Initial visual review") : t("Genel tür bilgisi", "General species information")}</small>
          <button type="button" onClick={() => {
            close();
            const heading = document.getElementById(plant.scanSummary ? "plant-scan-title" : "bitki-katalogu");
            heading?.scrollIntoView({ block: "start" });
            heading?.focus({ preventScroll: true });
          }}>{t("Bitki ekranına dön", "Return to the plant screen")}<ArrowRight size={14} /></button>
        </article>}
        {scenario && <article className="filiz-companion-finding">
          <strong>{t("Ekrandaki sulama karşılaştırması", "Irrigation comparison on screen")}</strong>
          <p>{t("B − A", "B − A")} · {formatDelta.format(scenario.volume)} m³ · {formatDelta.format(scenario.stress)} {t("stres günü", "stress days")} · {formatTry(scenario.cost,true)}</p>
          <small>{scenario.sample ? t("Temsili model sonucu", "Illustrative model result") : t("Kaydedilmemiş model sonucu", "Unsaved model result")}</small>
        </article>}
        <label className="filiz-companion-picker">
          {t("İncelenen parsel", "Parcel in view")}
          <select value={field?.id ?? ""} disabled={submitting} onChange={event => {
            setPicked({ anchor: fieldId, id: event.target.value });
            setLaunchField("");
            setJobEntry(null);
            setError("");
          }}>
            <option value="">{t("Parsel seç", "Select parcel")}</option>
            {fields.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        {field?.demo && <span className="filiz-companion-tag">{t("Örnek parsel", "Sample parcel")}</span>}
        {field&&workspace&&<button type="button" className="secondary" onClick={()=>onNavigate("assistant",field.id,{view:"assessment",assistantContext:context})}>
          {t("Ölçüm ihtiyacı ve öneri geçmişi","Measurements needed and recommendation history")}
        </button>}
        {field && !loaded && !error && <p role="status">{t("Bu ekrandaki kayıtlar okunuyor…", "Loading records for this screen…")}</p>}
        {field && loaded && !shownFindings.length && !scenario && !plant && <p>{t("Bu ekranda parsel için öne çıkan kayıtlı bir bulgu yok.", "There is no notable saved finding for this parcel on this screen.")}</p>}
        {error && <p className="filiz-companion-error" role="alert">{error}</p>}
        {shownFindings.map(item => <article key={item.code} className="filiz-companion-finding">
          <strong>{item.title}</strong>
          <p>{item.detail}</p>
          {item.link && <button type="button" onClick={() => go(item.link.page, item.link.query)}>{t("Kaynağı aç", "Open source")}<ArrowRight size={14} /></button>}
          {item.fact?.source && <small>{item.fact.source}</small>}
        </article>)}
        {job && <div className="filiz-companion-finding" role="status">
          <strong>{job.state === "completed" ? t("Uydu analizi hazır", "Satellite analysis is ready") : t("Analiz isteği gönderildi", "Analysis request submitted")}</strong>
          <button type="button" onClick={() => go(job.state === "completed" && job.id ? "field-insights" : "history",
            job.state === "completed" && job.id ? { analysis: job.id } : undefined)}>
            {t("İşlem durumunu aç", "Open analysis status")}<ArrowRight size={14} />
          </button>
        </div>}
        {launch && <div className="filiz-companion-finding">
          <strong>{t("Uydu analizini başlat", "Start satellite analysis")}</strong>
          <p>{field.name}</p>
          <button className="filiz-companion-confirm" type="button" disabled={submitting} onClick={() => void startAnalysis()}>
            {submitting ? t("Gönderiliyor…", "Submitting…") : t("Onayla ve başlat", "Confirm and start")}
          </button>
          <button type="button" disabled={submitting} onClick={() => setLaunchField("")}>{t("Vazgeç", "Cancel")}</button>
        </div>}
        <nav aria-label={t("Filiz kısayolları", "Filiz shortcuts")}>
          {shortcuts[page]?.filter(([dest]) => dest !== page).slice(0, 2).map(([dest, tr, en]) =>
            <button key={dest} type="button" onClick={() => go(dest)}><BookOpen size={15} />{t(tr, en)}<ArrowRight size={14} /></button>)}
          {field?.geometry && canAnalyze && (satelliteConfigured || field.demo) && analyticalScreens.has(page) && !launch && !job &&
            <button type="button" onClick={() => setLaunchField(field.id)}><Satellite size={16} />{t("Uydu analizi başlat", "Start satellite analysis")}<ArrowRight size={14} /></button>}
          {field && canWrite && <button type="button" onClick={() => {
            if (workspace) go("assistant", { assistantContext: context, assistantAction: "task",
              assistantDecision: reviewedTask?.decisionId,
              taskName: reviewedTask?.name ?? (suggestedTask ? t(...taskLabels[suggestedTask.code]) : "") });
            else { close(); onLocalTask(field.id); }
          }}><ClipboardList size={16} />{t("Saha görevi hazırla", "Prepare field task")}<ArrowRight size={14} /></button>}
          {field && canWrite && workspace && <button type="button" onClick={() => go("assistant", { assistantContext: context, assistantAction: "report" })}>
            <FileText size={16} />{t("Rapor hazırla", "Prepare report")}<ArrowRight size={14} /></button>}
        </nav>
      </div>
      <footer>
        <button type="button" className="filiz-companion-confirm" onClick={() => go("assistant", {
          assistantContext: context, question: field ? t("Bu ekrandaki kayıtlar tarlam hakkında ne söylüyor?", "What do the records on this screen tell me about my field?") : "",
        })}><Sprout size={17} />{t("Filiz’e sor", "Ask Filiz")}</button>
        {query && <button type="button" className="filiz-companion-close" aria-label={t("Ekran bilgisini yenile", "Refresh screen information")} onClick={() => {
          setBrief(null);
          setRefresh(previous => previous + 1);
        }}><RefreshCw size={17} /></button>}
      </footer>
    </section>}
    <button type="button" ref={button} className="filiz-companion-trigger" aria-label="Filiz" aria-expanded={open} aria-controls={open ? panelId : undefined}
      onClick={() => { if (open) close(); else setOpen(true); }}><Sprout size={20} aria-hidden="true" /><span>Filiz</span></button>
  </div>;
}
