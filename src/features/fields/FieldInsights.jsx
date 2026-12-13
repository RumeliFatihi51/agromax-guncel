import { translate } from "../../i18n/locale.js";
import { ArrowRight, BookOpen, Leaf, TriangleAlert } from "lucide-react";
import { summarizeFieldAnalysis } from "./field-insights.js";
import "./field-insights.css";

const date = value => new Date(value).toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul" });

export function FieldStatus({ field, analysis, loading, error, onOpen, children }) {
  const summary = summarizeFieldAnalysis(analysis);
  const tone = loading || error ? "neutral" : summary.tone;
  const Icon = ["attention", "urgent"].includes(tone) ? TriangleAlert : tone === "steady" ? Leaf : BookOpen;
  const title = error ? translate("Tarla özeti alınamadı") : loading ? translate("Tarla özeti yükleniyor…") :
    !field ? translate("İlk parselinin analizini burada gör") : summary.title;
  const detail = error ? translate("Kayıtları yeniden sorgulamak için analiz ekranını aç.") :
    loading ? null : !field ? translate("Uydu gözlemleri geldikçe tarlan için kısa bir durum mesajı burada görünür.") : summary.detail;
  return <section className="field-status" data-tone={tone} aria-label="Tarla durumu">
    <span className="field-status-icon"><Icon size={22} aria-hidden="true" /></span>
    <div className="field-status-copy" aria-live="polite">
      <p className="field-status-kicker">{field?.name || "Tarla durumu"}{translate("· Tarla asistanı")}</p>
      <strong>{title}</strong>
      {detail && <p>{detail}</p>}
      {!loading && !error && field && summary.action && <p className="field-status-next"><b>{translate("Sonraki adım")}</b> {summary.action}</p>}
      {!loading && !error && (analysis?.demo || summary.latestDate) && <small>
        {analysis?.demo ? translate("Sentetik gözlem") : translate("Son uydu gözlemi")}{summary.latestDate && " · " + date(summary.latestDate)}
      </small>}
    </div>
    {children}
    {onOpen && <button type="button" className="primary field-status-action" onClick={onOpen}>{translate("Anlaşılır analizi aç")}<ArrowRight size={17} aria-hidden="true" />
    </button>}
  </section>;
}

export { default } from "./AnalysisStory";
