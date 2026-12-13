import { useEffect, useState } from "react";
import { Activity, ArrowUpRight, BrainCircuit, ClipboardList, FileText, Satellite } from "lucide-react";
import { api } from "../../api";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import type { AssistantAction, readWorkDesk } from "../../../commercial/assistant/work-desk";
import type { Locale } from "../commercial/i18n";
import "./filiz-work-desk.css";

type Desk = Awaited<ReturnType<typeof readWorkDesk>>;
export type FilizDraft = Pick<Desk["proposals"][number], "id" | "kind" | "payload" | "state">;
type Open = (page: string, fieldId: string, selection?: Record<string, string>) => void;

export default function FilizWorkDesk({ fieldId, locale, refresh, busy, onAssess, onDraft, onNavigate }: {
  fieldId: string;
  locale: Locale;
  refresh: number;
  busy: boolean;
  onAssess: () => void;
  onDraft: (draft: FilizDraft) => void;
  onNavigate?: Open;
}) {
  const t = (tr: string, en: string) => locale === "tr" ? tr : en;
  const revision = useWorkspaceSync();
  const [desk, setDesk] = useState<Desk | null>(null);
  const [error, setError] = useState("");
  const [poll, setPoll] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) setPoll(value => value + 1);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const control = new AbortController();
    api("v1/assistant/work-desk?fieldId=" + encodeURIComponent(fieldId), undefined, "GET", { signal: control.signal })
      .then(result => { if (!control.signal.aborted) { setDesk(result); setError(""); } })
      .catch(problem => { if (!control.signal.aborted) setError(problem.message); });
    return () => control.abort();
  }, [fieldId, revision, poll, refresh]);
  const status: Record<string, string> = {
    queued: t("Sırada", "Queued"), running: t("İşleniyor", "Running"), processing: t("İşleniyor", "Processing"),
    completed: t("Tamamlandı", "Completed"), ready: t("Hazır", "Ready"), confirmed: t("Onaylandı", "Approved"),
    failed: t("Başarısız", "Failed"), cancelled: t("İptal edildi", "Cancelled"), rejected: t("Vazgeçildi", "Rejected"),
    pending: t("Taslak", "Draft"), applied: t("Değerlendirme hazır", "Assessment ready"),
    superseded: t("Parsel sürümü değişti", "Field boundary changed"), pending_task: t("Saha sonucu bekleniyor", "Waiting for field result"),
  };
  const labels: Record<AssistantAction, [string, typeof Activity]> = {
    task: [t("Saha görevi", "Field task"), ClipboardList],
    report: [t("Analiz raporu", "Analysis report"), FileText],
    assess: [t("Tarla Zekâsı değerlendirmesi", "Field intelligence assessment"), BrainCircuit],
  };
  const fmt = (value: string) => new Date(value).toLocaleString(locale);
  const snapshot = desk?.field.id === fieldId ? desk : null;
  const link = (page: string, text: string, selection?: Record<string, string>) =>
    onNavigate && <button type="button" className="text-button" onClick={() => onNavigate(page, fieldId, selection)}>
      {text}<ArrowUpRight size={14} aria-hidden="true" />
    </button>;
  return <section className="business-settings-section filiz-work-desk" aria-labelledby="filiz-work-desk-title">
    <header className="filiz-work-heading">
      <div><small>{snapshot?.field.name}</small><h2 id="filiz-work-desk-title">{t("Filiz iş masası", "Filiz work desk")}</h2></div>
      {snapshot?.available.includes("assess") && <button type="button" className="secondary" disabled={busy}
        onClick={onAssess}><BrainCircuit size={16} />{t("Değerlendirme hazırla", "Prepare assessment")}</button>}
    </header>
    {error && <p role="alert">{error}</p>}
    {!snapshot && !error && <p role="status">{t("Çalışmalar okunuyor…", "Loading work…")}</p>}
    {snapshot && <>
      <div className="filiz-work-grid">
        <article>
          <h3><BrainCircuit size={18} />{t("Tarla Zekâsı", "Field intelligence")}</h3>
          {snapshot.learning ? <>
            {snapshot.learning.checkedAt && <p>{t("Son değerlendirme", "Last assessment")} · {fmt(String(snapshot.learning.checkedAt))}</p>}
            <p>{snapshot.learning.queued} {t("bekleyen kaynak", "pending sources")} · {snapshot.learning.failed} {t("son 30 günde başarısız", "failed in the last 30 days")}</p>
            {snapshot.learning.interrupted && <p>{t("Son değerlendirme denemesi kesintiye uğradı.", "The last assessment attempt was interrupted.")}</p>}
            {snapshot.decision && <div className="filiz-work-decision">
              <small>{snapshot.decision.synthetic ? t("Örnek karar", "Sample decision") : snapshot.decision.current
                ? t("Kayıtlı değerlendirme", "Saved assessment") : t("Süresi dolan karar", "Expired decision")}</small>
              <strong>{snapshot.decision.title}</strong><p>{snapshot.decision.reason}</p>
              {link("intelligence", t("Kararı ve kanıtları aç", "Open decision and evidence"), { decision: snapshot.decision.id })}
            </div>}
            {!snapshot.decision && link("intelligence", t("Tarla Zekâsı’nı aç", "Open field intelligence"))}
          </> : <p>{t("Bu parsel için değerlendirme etkin değil.", "Assessment is unavailable for this field.")}</p>}
        </article>
        <article>
          <h3><Satellite size={18} />{t("Parsel analizleri", "Parcel analyses")}</h3>
          {!snapshot.jobs.length && <p>{t("Güncel sınırda kayıtlı analiz yok.", "No saved analysis for the current boundary.")}</p>}
          <ul>{snapshot.jobs.slice(0, 4).map(job => <li key={job.id}>
            <span>{fmt(job.createdAt)}<small>{status[job.state] ?? job.state}</small></span>
            {link(job.state === "completed" ? "field-insights" : "history", t("Aç", "Open"), { analysis: job.id })}
          </li>)}</ul>
        </article>
      </div>
      <h3 className="filiz-work-queue-title">{t("Taslaklar ve takip edilen işler", "Drafts and tracked work")}</h3>
      {!snapshot.proposals.length && <p>{t("Bu parsel için Filiz’de kayıtlı iş bulunmuyor.", "No Filiz work is saved for this field.")}</p>}
      <ul className="filiz-work-list">{snapshot.proposals.map(item => {
        const [label, Icon] = labels[item.kind as AssistantAction] ?? [item.kind, Activity];
        const stale = item.staleBoundary || item.staleDecision;
        const state = item.expired ? t("Taslak süresi doldu", "Draft expired") : stale ? t("Dayanak değişti", "Basis changed")
          : status[item.progress || item.state] || item.progress || item.state;
        return <li key={item.id}>
          <Icon size={18} aria-hidden="true" />
          <span><strong>{label}</strong>{typeof item.payload.name === "string" && <small>{item.payload.name}</small>}
            {typeof item.payload.date === "string" && <small>{item.payload.date}</small>}</span>
          <span className="filiz-work-state">{state}</span>
          {item.state === "pending" && !item.expired && <button type="button" className="text-button" disabled={busy}
            onClick={() => onDraft(item)}>{t("Taslağı aç", "Open draft")}</button>}
          {item.state === "confirmed" && item.kind === "task" && link("tasks", t("Saha’ya git", "Go to Fieldwork"))}
          {item.state === "confirmed" && item.kind === "report" && item.resultId &&
            link("reports", t("Raporu aç", "Open report"), { metric: "report", analysis: item.resultId })}
          {item.state === "confirmed" && item.learningRun &&
            link("intelligence", t("Sonucu aç", "Open result"), { metric: "learning-run", analysis: item.learningRun })}
        </li>;
      })}</ul>
    </>}
  </section>;
}
