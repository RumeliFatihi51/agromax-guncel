import SceneHeaderMedia from "../cinema/SceneHeaderMedia";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import SceneSurface from "../cinema/SceneSurface";
import { useEffect, useRef, useState } from "react";
import {
  FileText,
  Download,
  LoaderCircle,
  Eye,
  ShieldCheck,
  RefreshCw,
} from "lucide-react";
import { api } from "../../api";
import type { Field } from "./types";
import { choose, type Locale } from "./i18n";
import type { ReportSnapshot } from "../../../commercial/reports/service";
import "./commercial.css";
import { DecisionRing } from "../platform/DecisionCharts";
type Row = {
  id: string;
  state: string;
  fieldId: string;
  createdAt: string;
  error: string | null;
};
type Job = { id: string; state: string; createdAt: string };
export default function ReportsWorkspace({
  fields,
  organizationId,
  initialFieldId,
  initialReportId,
  onCropField,
  locale,
  canCreate,
  dailyLimit,
  onNavigate,
}: {
  fields: Field[];
  organizationId: string;
  initialFieldId?: string;
  initialReportId?: string;
  onCropField?: (fieldId: string) => void;
  locale: Locale;
  canCreate: boolean;
  dailyLimit?: number;
  onNavigate: (page: string, fieldId?: string, options?: Record<string, unknown>) => void;
}) {
  const t = (tr: string, en: string) => choose(locale, tr, en);
  const [fieldId, setFieldId] = useState(fields.find((field) => field.id === initialFieldId)?.id || fields[0]?.id || ""),
    [jobs, setJobs] = useState<Job[]>([]),
    [analysisId, setAnalysisId] = useState(""),
    [rows, setRows] = useState<Row[] | null>(null),
    [preview, setPreview] = useState<{
      id: string;
      snapshot: ReportSnapshot;
    } | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [downloadNotice, setDownloadNotice] = useState(""),
    [reportFilter, setReportFilter] = useState("all"),
    [reload, setReload] = useState(0);
  const syncRevision=useWorkspaceSync();
  useEffect(()=>onCropField?.(fieldId),[fieldId,onCropField]);
  const requestKey = useRef<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    if (!fieldId) {setJobs([]);setAnalysisId("");}
    else
      api(`analyses?fieldId=${encodeURIComponent(fieldId)}`, undefined, "GET", {
        signal: controller.signal,
      })
        .then((r) => {
          if (!controller.signal.aborted) {
            const completed = r.jobs.filter(
              (j: Job) => j.state === "completed",
            );
            setJobs(completed);
            setAnalysisId(previous=>completed.some((job:Job)=>job.id===previous)?previous:completed[0]?.id||"");
          }
        })
        .catch((e) => {
          if (!controller.signal.aborted) setError(e.message);
        });
    return () => controller.abort();
  }, [fieldId, organizationId, syncRevision]);
  useEffect(() => {
    const controller = new AbortController();
    const load = () =>
      api("v1/reports", undefined, "GET", { signal: controller.signal })
        .then((r) => {
          if (!controller.signal.aborted) setRows(r.reports);
        })
        .catch((e) => {
          if (!controller.signal.aborted) setError(e.message);
        });
    load();
    const timer = setInterval(load, 6000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [organizationId, reload, syncRevision]);
  useEffect(() => {
    requestKey.current = null;
  }, [analysisId, locale]);
  useEffect(() => {
    if (!initialReportId) return;
    const controller = new AbortController();
    api(`v1/reports/${encodeURIComponent(initialReportId)}`, undefined, "GET", { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setPreview(result); })
      .catch(problem => { if (!controller.signal.aborted) setError(problem.message); });
    return () => controller.abort();
  }, [initialReportId]);
  const date = (value: string) =>
    new Date(value).toLocaleString(locale === "tr" ? "tr-TR" : "en-GB");
  async function create() {
    setBusy(true);
    setError("");
    requestKey.current ||= crypto.randomUUID();
    try {
      const report = await api("v1/reports", { analysisId, locale }, "POST", {
        headers: { "Idempotency-Key": requestKey.current },
      });
      requestKey.current = null;
      await show(report.id);
      setReload((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  async function show(id: string) {
    setError("");
    try {
      const r = await api(`v1/reports/${id}`);
      setPreview(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    }
  }
  async function download(id: string, format: "pdf" | "csv" | "json" = "pdf") {
    setDownloadNotice("");
    setBusy(true);
    setError("");
    try {
      const { url } = format === "pdf" ? await api(`v1/reports/${id}/download-link`, {}) :
        { url: `/api/v1/reports/${id}/export?format=${format}` };
      const response = await fetch(url, {
        credentials: "same-origin",
        headers: { "X-Organization-ID": organizationId },
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error);
      }
      const link = URL.createObjectURL(await response.blob());
      const a = document.createElement("a");
      a.href = link;
      a.download = `agromax-parsel-raporu-${id}.${format}`;
      a.click();
      setDownloadNotice(t(`${format.toUpperCase()} raporu tarayıcıya gönderildi.`, `The ${format.toUpperCase()} report was sent to your browser.`));
      setTimeout(() => URL.revokeObjectURL(link), 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Download failed");
    } finally {
      setBusy(false);
    }
  }
  const state = (value: string) =>
    ({
      queued: t("Sırada", "Queued"),
      running: t("Hazırlanıyor", "Generating"),
      completed: t("Hazır", "Ready"),
      failed: t("Başarısız", "Failed"),
    })[value] || value;
  const number = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value)
      ? value.toLocaleString(locale, { maximumFractionDigits: 5 })
      : "—";
  const reportStates = rows ? [...new Set(rows.map(row => row.state))] : [];
  const stateCounts = reportStates.map(status => {
    const value = rows?.filter(row => row.state === status).length ?? 0;
    const color = ({ completed: "#467d61", queued: "#c19761", running: "#537f9a", failed: "#a85150" } as Record<string,string>)[status] ?? "#64766d";
    return { label: state(status), value, display: value, color };
  });
  const visibleReports = rows?.filter(row => reportFilter === "all" || row.state === reportFilter);
  return (
    <div className="business-workspace">
      <div className="studio-page-title">
        <SceneHeaderMedia />
        <div>
          <span className="studio-kicker">
            {t("KAYDI BELLİ, KAYNAĞI AÇIK", "TRACEABLE RECORDS AND SOURCES")}
          </span>
          <h1>{t("Raporların", "Your reports")}</h1>
          <p>
            {t(
              "Tamamlanmış analizi ve saha kayıtlarını tarihli bir PDF'te sakla.",
              "Preserve completed analyses and field records in dated PDF reports.",
            )}
          </p>
          {dailyLimit !== undefined && (
            <p className="business-muted">
              {t(
                `Günlük en fazla ${dailyLimit} rapor oluşturma isteği.`,
                `Up to ${dailyLimit} report requests per day.`,
              )}
            </p>
          )}
        </div>
        <FileText size={30} />
      </div>
      <nav className="report-family-tabs" aria-label={t("Raporlama araçları", "Reporting tools")}>
        <span aria-current="page"><FileText size={16} /> {t("Rapor arşivi", "Report archive")}</span>
        <button onClick={() => onNavigate("mrv", fieldId)}>{t("İzlenebilirlik ve MRV", "Traceability and MRV")}</button>
        <button onClick={() => onNavigate("evidence")}>{t("Kanıt ve doğrulama", "Evidence and verification")}</button>
      </nav>
      {downloadNotice && <p className="business-action-status" role="status">{downloadNotice}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {canCreate && (
        <section className="business-settings-section report-create">
          <h2>{t("Yeni rapor oluştur", "Create a report")}</h2>
          <div className="business-form-grid">
            <label>
              {t("Parsel", "Parcel")}
              <select
                value={fieldId}
                onChange={(e) => setFieldId(e.target.value)}
              >
                <option value="">{t("Parsel seç", "Select parcel")}</option>
                {fields.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("Tamamlanan analiz", "Completed analysis")}
              <select
                value={analysisId}
                onChange={(e) => setAnalysisId(e.target.value)}
                disabled={!jobs.length}
              >
                {!jobs.length && (
                  <option value="">
                    {t(
                      "Tamamlanmış analiz bulunmuyor",
                      "No completed analyses",
                    )}
                  </option>
                )}
                {jobs.map((j) => (
                  <option value={j.id} key={j.id}>
                    {date(j.createdAt)} · {j.id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button
            className="primary"
            disabled={busy || !analysisId}
            onClick={create}
          >
            {busy ? (
              <LoaderCircle size={16} className="spin" />
            ) : (
              <FileText size={16} />
            )}
            {t("PDF raporu hazırla", "Generate PDF report")}
          </button>
        </section>
      )}
      <div className="report-workbench">
      <section className="business-register report-archive">
        <header className="business-toolbar">
          <div>
            <h2>{t("Rapor arşivi", "Report archive")}</h2>
            <p>
              {t(
                "Raporlar oluşturuldukları veri ve parsel sürümünü korur.",
                "Reports preserve their original data and geometry versions.",
              )}
            </p>
          </div>
          <button className="secondary" onClick={() => setReload((n) => n + 1)}>
            <RefreshCw size={15} />
            {t("Yenile", "Refresh")}
          </button>
        </header>
        {rows === null ? (
          <LoaderCircle className="spin" />
        ) : rows.length ? (
          <>
          <div className="report-archive-summary">
            <DecisionRing title={t("Rapor durumu", "Report status")} total={rows.length} rows={stateCounts}/>
            <label>{t("Duruma göre göster", "Filter by status")}<select value={reportFilter} onChange={event => setReportFilter(event.target.value)}>
              <option value="all">{t("Tüm raporlar", "All reports")}</option>
              {[...new Set([...reportStates, ...(reportFilter === "all" ? [] : [reportFilter])])].map(status =>
                <option key={status} value={status}>{state(status)}</option>)}
            </select></label>
          </div>
          {visibleReports?.length === 0 && <p role="status">{t("Bu durumda rapor yok.", "No reports with this status.")}</p>}
          <ul className="report-file-list">
            {visibleReports?.map((row) => <li key={row.id} className={preview?.id === row.id ? "is-current" : undefined}>
              <button type="button" aria-label={t("Önizle", "Preview")} aria-pressed={preview?.id === row.id}
                onClick={() => show(row.id)}>
                <span className="report-file-mark"><FileText size={20} aria-hidden="true" /></span>
                <span>
                  <strong>{fields.find((field) => field.id === row.fieldId)?.name || t("Arşiv parseli", "Archived parcel")}</strong>
                  <small>{date(row.createdAt)} · {state(row.state)}</small>
                  {row.error && <small>{row.error}</small>}
                </span>
                <Eye size={16} aria-hidden="true" />
              </button>
              <button type="button" className="report-file-download" disabled={busy || row.state !== "completed"}
                onClick={() => download(row.id)} aria-label={t("PDF indir", "Download PDF")}><Download size={17} /></button>
              {preview?.id === row.id && <button type="button" className="text-button" onClick={() => onNavigate("assistant", row.fieldId, {
                assistantContext: { screen: "reports", reportId: row.id },
                question: t("Bu raporun hangi parsel sürümüne ve analize dayandığını açıkla.", "Explain the field boundary and analysis behind this report."),
              })}>Filiz</button>}
            </li>)}
          </ul>
          </>
        ) : (
          <div className="business-empty">
            <FileText size={32} />
            <h2>{t("Henüz rapor oluşturmadın.", "No reports yet.")}</h2>
            <p>
              {t(
                "Önce bir parselin uydu analizini tamamla.",
                "Complete a parcel analysis first.",
              )}
            </p>
          </div>
        )}
      </section>
      {preview ? (
        <SceneSurface id="report-preview"><section className="business-settings-section report-paper">
          <header className="report-cover">
            <SceneHeaderMedia />
            <span className="studio-kicker">{t("RAPOR ÖNİZLEMESİ", "REPORT PREVIEW")}</span>
            <h2 data-scene-heading>{preview.snapshot.field.name}</h2>
            <p>{date(preview.snapshot.createdAt)}</p>
          </header>
          <dl className="report-provenance">
            <div><dt>{t("Kaynak ve yöntem", "Source and method")}</dt><dd>{preview.snapshot.analysis.source} · {preview.snapshot.analysis.method}</dd></div>
            <div><dt>{t("Geometri sürümü", "Geometry version")}</dt><dd>{preview.snapshot.geometryVersion}</dd></div>
          </dl>
          <div className="px-actions">
            <button className="secondary" disabled={busy} onClick={() => download(preview.id, "csv")}><Download size={15} /> {t("CSV indir", "Download CSV")}</button>
            <button className="secondary" disabled={busy} onClick={() => download(preview.id, "json")}><Download size={15} /> {t("JSON indir", "Download JSON")}</button>
          </div>
          <div className="business-table-scroll">
            <table className="business-table">
              <thead>
                <tr>
                  <th>{t("Gösterge", "Metric")}</th>
                  <th>{t("Önceki", "Previous")}</th>
                  <th>{t("Güncel", "Current")}</th>
                  <th>{t("Mutlak fark", "Absolute difference")}</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(preview.snapshot.analysis.comparison).map(
                  ([key, v]) => (
                    <tr key={key}>
                      <td>{key}</td>
                      <td>{number(v.previous?.mean)}</td>
                      <td>{number(v.current?.mean)}</td>
                      <td>{number(v.delta)}</td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
          <p>
            {t("Saha kaydı sayısı", "Field records")}:{" "}
            {preview.snapshot.records.length}
          </p>
        </section></SceneSurface>
      ) : <section className="report-preview-empty business-empty">
        <FileText size={34} aria-hidden="true" />
        <h2>{t("Rapor önizlemesi", "Report preview")}</h2>
        <p>{t("Kaynağı, dönemi ve analiz sonuçlarını görmek için arşivden bir rapor aç.", "Open a report from the archive to see its source, period, and analysis results.")}</p>
      </section>}
      </div>
      <aside className="business-data-note">
        <ShieldCheck size={18} />
        <p>
          {t(
            "Rapor dosyaları oturum ve işletme yetkisi gerektirir. PDF indirme bağlantısı 5 dakika geçerlidir.",
            "Report files require a session and workspace membership. PDF download links expire in 5 minutes.",
          )}
        </p>
      </aside>
    </div>
  );
}
