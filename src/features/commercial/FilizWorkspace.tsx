import FilizEvidenceFlow from "../assistant/FilizEvidenceFlow";
import Panorama from "../cinema/Panorama";
import SpatialEntry from "../spatial/SpatialEntry";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import PhysicsFinding from "./PhysicsFinding";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ShieldCheck,
  Check,
  X,
  ClipboardList,
  FileText,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  Send,
  MessageCircle,
  Layers3,
  ScanLine,
  Search,
} from "lucide-react";
import { FilizAvatar } from "../../components/Brand";
import FilizConversation from "../assistant/FilizConversation";
import FieldDataGuidance from "../assistant/FieldDataGuidance";
import FilizWorkDesk, { type FilizDraft } from "../assistant/FilizWorkDesk";
import DecisionDesk from "../platform/DecisionDesk";
import { api } from "../../api";
import { choose, type Locale } from "./i18n";
import type { Field, Workspace } from "./types";
import type { Fact } from "../../../commercial/assistant/model";
import type { ScreenContext } from "../../../commercial/assistant/context";
import "./commercial.css";
export default function FilizWorkspace({
  fields,
  initialFieldId,
  initialQuestion = "",
  screenEntry,
  workspace,
  locale,
  onConfirmed,
  onResearch,
  onNavigate,
  onCropField,
  priorityAction,
}: {
  fields: Field[];
  initialFieldId?: string;
  initialQuestion?: string;
  screenEntry?: { fieldId: string; context?: ScreenContext; action?: "report" | "task"; taskName?: string; decisionId?: string } | null;
  workspace: Workspace;
  locale: Locale;
  onConfirmed: () => void;
  onResearch?: (fieldId: string) => void;
  onNavigate?: (page: string, fieldId: string, selection?: Record<string, string>) => void;
  priorityAction?: import("react").ReactNode;
  onCropField?: (fieldId: string) => void;
}) {
  const [fieldId, setFieldId] = useState(fields.find((field) => field.id === initialFieldId)?.id || fields[0]?.id || ""),
    [facts, setFacts] = useState<Fact[] | null>(null),
    [status, setStatus] = useState<{
      modelAvailable: boolean;
      reason: string | null;
    } | null>(null),
    [jobs, setJobs] = useState<{ id: string; createdAt: string }[]>([]),
    [draft, setDraft] = useState<FilizDraft | null>(null),
    [workRevision, setWorkRevision] = useState(0),
    [taskSource, setTaskSource] = useState(""),
    [error, setError] = useState(""),
    [sourceError, setSourceError] = useState(""),
    [sourceQuery, setSourceQuery] = useState(""),
    [guideOpen, setGuideOpen] = useState(false),
    [modelError, setModelError] = useState(""),
    [question, setQuestion] = useState(initialQuestion),
    [farmWide, setFarmWide] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [pendingQuestion, setPendingQuestion] = useState(""),
    [answers, setAnswers] = useState<{
      introduction: string;
      facts: Fact[];
      limitations: string;
      question: string;
      action?: { kind: "task" | "report" | "assess"; analysisId?: string } | null;
    }[]>([]);
  const activeEntry = screenEntry?.fieldId === fieldId ? screenEntry : null;
  const actionsSection = useRef<HTMLElement>(null);
  const taskForm = useRef<HTMLDetailsElement>(null);
  const draftView = useRef<HTMLDialogElement>(null);
  const sources = useRef<HTMLDetailsElement>(null);
  function openSources() {
    if (!sources.current) return;
    sources.current.open = true;
    sources.current.querySelector("input")?.focus();
  }
  useEffect(() => {
    if (activeEntry?.action) actionsSection.current?.focus();
  }, [activeEntry?.action]);
  useEffect(() => {
    const dialog = draftView.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, [draft?.id]);
  const syncRevision=useWorkspaceSync();
  useEffect(()=>onCropField?.(fieldId),[fieldId,onCropField]);
  useEffect(()=>{
    if(!syncRevision||!fieldId)return;
    const controller=new AbortController();
    api(`v1/assistant/facts?fieldId=${encodeURIComponent(fieldId)}&locale=${locale}`,undefined,"GET",{signal:controller.signal}).then(result=>{if(!controller.signal.aborted)setFacts(result.facts);}).catch(e=>{if(!controller.signal.aborted)setSourceError(e.message);});
    return()=>controller.abort();
  },[syncRevision,workspace.id,fieldId,locale]);
  const questionInput = useRef<HTMLTextAreaElement>(null);
  const t = (a: string, b: string) => choose(locale, a, b),
    canWrite = workspace.role !== "viewer";
  useEffect(() => {
    const controller = new AbortController();
    api("v1/assistant/status", undefined, "GET", { signal: controller.signal })
      .then((r) => {
        if (!controller.signal.aborted) setStatus(r);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setModelError(e.message);
      });
    return () => controller.abort();
  }, [workspace.id]);
  useEffect(() => {
    const controller = new AbortController();
    setFacts(fieldId ? null : []);
    setJobs([]);
    setSourceError("");
    setSourceQuery("");
    setGuideOpen(false);
    setAnswers([]);
    setDraft(null);
    setTaskSource("");
    setError("");
    if (!fieldId) return;
    api(`v1/assistant/facts?fieldId=${encodeURIComponent(fieldId)}&locale=${locale}`,
      undefined, "GET", { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setFacts(result.facts); })
      .catch((e) => { if (!controller.signal.aborted) setSourceError(e.message); });
    api(`analyses?fieldId=${encodeURIComponent(fieldId)}`, undefined, "GET", { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted)
          setJobs(result.jobs.filter((job: { state: string }) => job.state === "completed"));
      })
      .catch((e) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [workspace.id, fieldId, locale]);
  async function proposal(
    e: FormEvent<HTMLFormElement>,
    kind: "task" | "report",
  ) {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.currentTarget));
    const analysisId = taskSource || activeEntry?.context?.analysis;
    return prepare(kind, kind === "task" ? { ...form, fieldId,
      ...(activeEntry?.decisionId && { decisionId: activeEntry.decisionId }), ...(analysisId && { analysisId }) } : { ...form, locale });
  }
  async function prepare(kind: "task" | "report" | "assess", payload: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      setDraft(
        await api("v1/assistant/proposals", {
          kind,
          payload,
        }),
      );
      setWorkRevision(value => value + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  async function decide(confirm: boolean) {
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      await api(
        `v1/assistant/proposals/${draft.id}/${confirm ? "confirm" : "reject"}`,
        {},
      );
      setDraft(null);
      setWorkRevision(value => value + 1);
      setMessage(
        confirm
          ? t(
              "Onayladığın işlem kaydedildi.",
              "Your confirmed action was saved.",
            )
          : t("Taslak iptal edildi.", "Draft rejected."),
      );
      if (confirm) onConfirmed();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  async function ask(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const submittedQuestion = question.trim();
    if (!submittedQuestion || busy) return;
    setBusy(true);
    setPendingQuestion(submittedQuestion);
    setError("");
    const form = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const result = await api(
        fieldId ? "v1/assistant/ask" : "v1/assistant/help",
        {
          question: submittedQuestion,
          ...(fieldId ? { fieldId, ...(activeEntry?.context && { screenContext: activeEntry.context }) } : farmWide ? { farmWide: true } : {}),
          locale,
          consent: form.consent === "on",
          conversation: answers.slice(-4).map(({ question, introduction }) => ({ question, answer: introduction })),
        },
        "POST",
        { headers: { "Idempotency-Key": crypto.randomUUID() } },
      );
      setAnswers((previous) => [...previous, { ...result, question: submittedQuestion }]);
      setQuestion((current) => current.trim() === submittedQuestion ? "" : current);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setPendingQuestion("");
      setBusy(false);
    }
  }
  const sourceKind = (kind: string) =>
    ({
      user_statement: t("Kullanıcı beyanı", "User statement"),
      calculated: t("Hesaplanmış veri", "Calculated data"),
      forecast: t("Model tahmini", "Model forecast"),
    })[kind] || kind;
  const query = sourceQuery.trim().toLocaleLowerCase(locale);
  const visibleFacts = facts?.filter(fact => !query || (fact.text + " " + fact.source).toLocaleLowerCase(locale).includes(query)) ?? [];
  return (
    <div className="filiz-ai-console">
      <header className="filiz-stage ag-frame">
      <Panorama scene="assistant" tone="forest" />
        <div className="filiz-stage-identity">
          <FilizAvatar size={54} />
          <div>
            <h1>Filiz <span>AI</span></h1>
            <p>{t("Tarlanın kayıtlarını oku, sorularını sor ve bir sonraki adımı hazırla.",
              "Review your field records, ask questions and prepare your next step.")}</p>
          </div>
        </div>
        <div className="filiz-stage-actions">{priorityAction}<span className="filiz-stage-status" data-ready={!!status?.modelAvailable}>
          {status?.modelAvailable ? t("Dil modeli hazır", "Language model available") :
            status || modelError ? t("Kayıt rehberi açık", "Record guide available") : t("Bağlantı kontrol ediliyor", "Checking connection")}
        </span></div>
      </header>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="business-action-status" role="status">
          {message}
        </p>
      )}
      <div className="filiz-console-layout">
        <section className="business-settings-section filiz-composer" aria-labelledby="filiz-composer-heading">
          <header className="filiz-section-heading"><MessageCircle size={21} aria-hidden="true" /><h2 id="filiz-composer-heading">{t("Sohbet", "Conversation")}</h2></header>
          <div className="filiz-session-context">
          <label>
            {t("Hangi parsele bakalım?", "Which parcel shall we review?")}
            <select value={fieldId} disabled={busy} onChange={(e) => setFieldId(e.target.value)}>
              <option value="">{t("Genel sohbet ve uygulama yardımı", "General chat and app help")}</option>
              {fields.map((field) => <option key={field.id} value={field.id}>{field.name}</option>)}
            </select>
          </label>
          {!fieldId && <label className="filiz-consent"><input type="checkbox" checked={farmWide} disabled={busy}
            onChange={event => { setFarmWide(event.target.checked); setAnswers([]); }} />
            {t("İşletmemdeki tarla kararlarını birlikte değerlendir", "Review decisions across my farm")}</label>}
          {fieldId && onResearch && <button type="button" className="secondary" onClick={() => onResearch(fieldId)}>
            {t("Parsel araştırmasını aç", "Open parcel research")} <ArrowUpRight size={15} aria-hidden="true" />
          </button>}
          <SpatialEntry inline field={fields.find(item=>item.id===fieldId)} onNavigate={onNavigate}
            selection={{analysis:activeEntry?.context?.discovery || activeEntry?.context?.twinRun || activeEntry?.context?.analysis,
              metric:activeEntry?.context?.pixelMetric,date:activeEntry?.context?.pixelDay,point:activeEntry?.context?.pixelPoint}}
            view={activeEntry?.context?.discovery ? "findings" : activeEntry?.context?.twinRun ? "scenario" : "relief"}/>
          </div>
          {activeEntry?.context?.physics && <PhysicsFinding key={activeEntry.context.physics.id+":"+activeEntry.context.physics.cell}
            point={activeEntry.context.physics} {...{fieldId,locale}} back={onNavigate
              ?()=>onNavigate("physics-twin",fieldId,{analysis:activeEntry.context?.physics?.id??""}):undefined}/>}
          {activeEntry?.context && <p className="filiz-model-note">{t("Soru, açtığın ekranın ve seçili parselin kaynaklarıyla birlikte ele alınır.", "The question includes sources for the screen you opened and the selected parcel.")}</p>}
          {status?.modelAvailable ? (
            <>
            <FilizConversation messages={answers}
              label={t("Filiz sohbeti", "Filiz conversation")} userLabel={t("Sen", "You")}
              empty={t("Filiz’e bir soru yaz veya bir öneri seç.", "Write a question or choose a suggestion.")}
              pending={pendingQuestion ? { question: pendingQuestion, text: t("Yanıt hazırlanıyor…", "Preparing a reply…") } : undefined}
              renderAnswer={(answer: typeof answers[number]) => <>
                <p>{answer.introduction}</p>
                {answer.facts.length > 0 && <ol>{answer.facts.map((fact) => <li key={fact.id}>
                  {fact.text}<small>{fact.source}{fact.methodVersion ? ` · ${fact.methodVersion}` : ""}</small>
                </li>)}</ol>}
                {answer.limitations && <p>{answer.limitations}</p>}
                {fieldId && canWrite && answer.action && <button className="secondary" type="button" disabled={busy} onClick={() => {
                  if (answer.action?.kind === "task") {
                    setTaskSource(answer.action.analysisId ?? "");
                    if (taskForm.current) {
                      taskForm.current.open = true;
                      taskForm.current.querySelector("input")?.focus();
                    }
                  } else if (answer.action?.kind === "report" && answer.action.analysisId) {
                    void prepare("report", { analysisId: answer.action.analysisId, locale });
                  } else if (answer.action?.kind === "assess") {
                    void prepare("assess", { fieldId });
                  }
                }}>{answer.action.kind === "task" ? t("Saha görevi taslağı aç", "Open field task draft")
                  : answer.action.kind === "report" ? t("Bu analiz için rapor taslağı", "Draft a report from this analysis")
                    : t("Yeni değerlendirme taslağı", "Draft a new assessment")}</button>}
              </>} />
            <form className="filiz-question-form" onSubmit={ask}>
              <label>{t("Sorun", "Your question")}
                <textarea ref={questionInput} name="question" value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  placeholder={t("Örneğin, bu parselde son gözlemler ne gösteriyor?", "For example, what do recent observations show?")}
                  required maxLength={1000} rows={3} />
              </label>
              <div className="filiz-query-starters" aria-label={t("Soru önerileri", "Suggested questions")}>
                {[t("Son gözlemleri özetle", "Summarize recent observations"), t("Analiz sonuçlarını nerede görebilirim?", "Where can I view analysis results?")].map((prompt) =>
                  <button key={prompt} type="button" onClick={() => { setQuestion(prompt); questionInput.current?.focus(); }}>
                    {prompt}<ArrowUpRight size={14} aria-hidden="true" />
                  </button>)}
              </div>
              <label className="filiz-consent">
                <input type="checkbox" name="consent" required />
                {fieldId ? t("Sorunun ve seçili parselin sınırlı kayıtlarının Filiz’e gönderilmesini onaylıyorum.",
                  "I agree to send my question and limited parcel records to Filiz.")
                  : farmWide ? t("Sorunun ve gereken tarla karar özetlerinin Filiz’e gönderilmesini onaylıyorum.",
                    "I agree to send my question and the relevant field decision summaries to Filiz.")
                    : t("Sohbet mesajlarının Filiz’e gönderilmesini onaylıyorum.", "I agree to send the conversation to Filiz.")}
              </label>
              <button className="primary" disabled={busy || !question.trim()}>
                <Send size={16} aria-hidden="true" />
                {busy ? t("İstek işleniyor…", "Processing request…") : t("Gönder", "Send")}
              </button>
            </form>
            </>
          ) : <div className="filiz-guide-view">
            <div className="filiz-guide-intro">
              <span className="filiz-guide-mark"><BookOpen size={26} aria-hidden="true" /></span>
              <h3>{t("Parsel kayıtlarını birlikte inceleyelim", "Explore your parcel records")}</h3>
              <p role="status">{status || modelError
                ? t("Dil modeli şu an kullanılamıyor. Kayıt rehberinden bu parselin bulgularına ve kaynaklarına ulaşabilirsin.",
                  "The language model is unavailable. You can still review this parcel's findings and sources.")
                : t("Filiz bağlantısı kontrol ediliyor…", "Checking Filiz availability…")}</p>
            </div>
            <div className="filiz-guide-actions">
              <button className="secondary" type="button" disabled={!fieldId || !facts?.length}
                aria-expanded={guideOpen} aria-controls={guideOpen ? "filiz-guide-summary" : undefined}
                onClick={() => setGuideOpen(value => !value)}><ScanLine size={16} aria-hidden="true" />
                {t("Kayıt özetini göster", "Show record overview")}
              </button>
              <button className="secondary" type="button" disabled={!fieldId} onClick={openSources}>
                <Layers3 size={16} aria-hidden="true" />{t("Kaynaklarda ara", "Search sources")}
              </button>
            </div>
            {guideOpen && !!facts?.length && <section className="filiz-guide-summary" id="filiz-guide-summary" data-motion-reveal>
              <h3>{t("Kayıtlardan seçilen bulgular", "Findings from saved records")}</h3>
              {facts.slice(0, 4).map(fact => <article key={fact.id}><p>{fact.text}</p><small>{fact.source}</small></article>)}
            </section>}
          </div>}
          {fieldId && <FieldDataGuidance key={workspace.id+"/"+fieldId+"/"+locale} fieldId={fieldId} locale={locale} canWrite={canWrite}
            onOpen={onNavigate ? page=>onNavigate(page,fieldId) : undefined}/>}
        </section>
        <div className="filiz-record-rail" role="complementary" aria-label={t("Kaynaklar ve işlemler", "Sources and actions")}>
          {fieldId && <FilizEvidenceFlow fieldId={fieldId} onNavigate={onNavigate}/>}
        <details className="business-settings-section filiz-source-drawer" ref={sources}>
          <summary>
            <div className="filiz-section-heading"><Layers3 size={19} aria-hidden="true" /><h2>{t("Parselin kayıt rehberi", "Parcel record guide")}</h2></div>
            <ChevronDown size={19} aria-hidden="true" />
          </summary>
          {!!facts?.length && <label className="filiz-source-search"><Search size={17} aria-hidden="true" />
            <input type="search" aria-label={t("Parsel kaynaklarında ara", "Search parcel sources")}
              placeholder={t("Parsel kaynaklarında ara", "Search parcel sources")} value={sourceQuery}
              onChange={event => setSourceQuery(event.target.value)} />
          </label>}
          <div className="filiz-source-list" tabIndex={0} role="region" aria-label={t("Parsel kaynakları", "Parcel sources")}>
          {sourceError ? <p role="alert">{sourceError}</p> : facts === null ? <p role="status">{t("Kaynaklar yükleniyor…", "Loading sources…")}</p> : facts.length ? (
            visibleFacts.length ? visibleFacts.map((fact) => <article className="business-fact" key={fact.id}>
              <p>{fact.text}</p>
              <small>{sourceKind(fact.kind)} · {fact.source}{fact.methodVersion ? ` · ${fact.methodVersion}` : ""}</small>
            </article>) : <p>{t("Aramana uyan kaynak yok.", "No sources match your search.")}</p>
          ) : <p>{fieldId ? t("Bu parsel için kayıtlı kaynak bulunamadı.", "No saved sources for this parcel.")
            : t("Bir parsel seç veya haritadan oluştur.", "Select a parcel or create one on the map.")}</p>}
          </div>
        </details>
        {fieldId && <FilizWorkDesk key={fieldId} fieldId={fieldId} locale={locale} refresh={workRevision} busy={busy}
          onAssess={() => void prepare("assess", { fieldId })}
          onDraft={setDraft} onNavigate={onNavigate} />}
        {onNavigate && fields.some(field => field.geometry) && <details className="business-settings-section filiz-work-desk">
          <summary>{t("Tüm tarlaların öncelikleri ve ortak su bütçesi", "Farm-wide priorities and shared water budget")}</summary>
          <DecisionDesk page="overview" fields={fields} fieldId={fieldId} onNavigate={onNavigate}
            canWrite={canWrite} decisionId={undefined} reveal={false} />
        </details>}
        {canWrite && fieldId && (
          <section className="business-settings-section filiz-actions" ref={actionsSection} tabIndex={-1}>
            <h2>
              {t("Onaylı işlem taslakları", "Action drafts for your approval")}
            </h2>
            <details ref={taskForm} open={activeEntry?.action === "task" ? true : undefined}>
              <summary>
                <ClipboardList size={17} /> {t("Görev taslağı", "Task draft")}
              </summary>
              <form onSubmit={(e) => proposal(e, "task")}>
                <label>
                  {t("Görev adı", "Task name")}
                  <input key={fieldId} name="name" maxLength={150} required defaultValue={activeEntry?.taskName || ""} />
                </label>
                <label>
                  {t("Planlanan tarih", "Planned date")}
                  <input name="date" type="date" required />
                </label>
                <button className="secondary" disabled={busy}>
                  {t("Taslağı önizle", "Preview draft")}
                </button>
              </form>
            </details>
            <details open={activeEntry?.action === "report" ? true : undefined}>
              <summary>
                <FileText size={17} /> {t("Rapor taslağı", "Report draft")}
              </summary>
              <form onSubmit={(e) => proposal(e, "report")}>
                <label>
                  {t("Tamamlanan analiz", "Completed analysis")}
                  <select key={jobs.map(job => job.id).join("-")} name="analysisId" required disabled={!jobs.length}
                    defaultValue={jobs.some(job => job.id === activeEntry?.context?.analysis) ? activeEntry?.context?.analysis : undefined}>
                    {!jobs.length && (
                      <option value="">
                        {t("Tamamlanan analiz yok", "No completed analysis")}
                      </option>
                    )}
                    {jobs.map((j) => (
                      <option key={j.id} value={j.id}>
                        {new Date(j.createdAt).toLocaleString(locale)} ·{" "}
                        {j.id.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="secondary" disabled={busy || !jobs.length}>
                  {t("Taslağı önizle", "Preview draft")}
                </button>
              </form>
            </details>
            {draft && (
              <dialog className="business-proposal filiz-review-dialog" ref={draftView} aria-labelledby="filiz-review-heading"
                onCancel={event => { event.preventDefault(); if (!busy) setDraft(null); }}>
                <div className="filiz-review-body">
                <h3 id="filiz-review-heading">{t("Kaydetmeden önce incele", "Review before saving")}</h3>
                <p>
                  {draft.kind === "task"
                    ? t(
                        "Yeni görev oluşturulacak.",
                        "A new task will be created.",
                      )
                    : draft.kind === "assess" ? t("Tarla Zekâsı güncel parsel ve kayıtlarla değerlendirme kuyruğuna alınacak.",
                      "Field intelligence will queue a review of the current field and records.") : t(
                        "Seçilen analizden PDF raporu hazırlanacak; paket kullanımından düşebilir.",
                        "A PDF report will be generated from the selected analysis and may use your plan allowance.",
                      )}
                </p>
                {Object.entries(draft.payload).filter(([key]) => key !== "geometry").map(([key, value]) => (
                  <p key={key}>
                    <strong>
                      {{
                        name: t("Görev", "Task"),
                        date: t("Tarih", "Date"),
                        fieldId: t("Parsel", "Parcel"),
                        analysisId: t("Analiz", "Analysis"),
                        locale: t("Dil", "Language"),
                      }[key] || key}
                      :
                    </strong>{" "}
                    {key === "fieldId"
                      ? fields.find((f) => f.id === value)?.name
                      : String(value)}
                  </p>
                ))}
                {error && <p className="business-error" role="alert">{error}</p>}
                </div>
                <div className="business-row-actions filiz-review-actions">
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => decide(true)}
                  >
                    <Check size={16} />
                    {t("Onayla ve kaydet", "Confirm and save")}
                  </button>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => decide(false)}
                  >
                    <X size={16} />
                    {t("İptal et", "Reject")}
                  </button>
                </div>
              </dialog>
            )}
          </section>
        )}
        </div>
      </div>
      <aside className="business-data-note">
        <ShieldCheck size={18} />
        <p>
          {t(
            "Filiz kullanıcı onayı olmadan kayıt değiştirmez. Spektral indekslerden doğrudan sulama veya gübre dozu üretilmez.",
            "Filiz never changes records without your approval. Spectral indices do not directly produce irrigation or fertilizer dosage.",
          )}
        </p>
      </aside>
    </div>
  );
}
