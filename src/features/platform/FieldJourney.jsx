import { ArrowUpRight, History, ScanLine, ClipboardCheck, MapPin } from "lucide-react";
import { getLocale } from "../../i18n/locale";
import "./field-journey.css";

export default function FieldJourney({ page, field, decisionOpen, onNavigate }) {
  const tr = getLocale() === "tr";
  const home = page === "overview";
  const items = [
    { page: "temporal", label: tr ? "Arazi hafızası" : "Field memory", copy: tr ? "Uydu çekimleri, saha kayıtları ve sezon geçmişi." : "Imagery, field records and the season’s history.", Icon: History, theme: "memory" },
    { page: "intelligence", label: tr ? "Tarla Zekâsı" : "Field intelligence", copy: tr ? "Değişen bölgeleri ve ihtiyaç duyulan ölçümleri gör." : "See what changed and which observations are needed.", Icon: ScanLine, theme: "study" },
    { page: "intelligence", label: tr ? "Ortak tarla kararı" : "Shared field decision", copy: tr ? "Öneriyi, hesabı ve dayandığı kaynakları incele." : "Review the recommendation, calculation and evidence.", Icon: ClipboardCheck, theme: "decision", metric: "shared-decision" },
  ];
  return <section className={home ? "field-journey field-journey-home" : "field-journey field-journey-strip"} aria-label={tr ? "Parsel çalışma alanı" : "Field workspace"}>
    {home && <header><h2>{tr ? "Tarlanın geçmişinden bugünkü karara" : "From field history to today’s decision"}</h2>
      {field && <span><MapPin size={15} aria-hidden="true" />{field.name}</span>}</header>}
    <nav aria-label={tr ? "Parsel araçları" : "Field tools"}>
      {items.map(({ page: target, label, copy, Icon, theme, metric }) => {
        const current = !home && page === target && (target !== "intelligence" || Boolean(metric) === Boolean(decisionOpen));
        return <button type="button" key={theme} className={"fj-" + theme} aria-current={current ? "page" : undefined}
          onClick={() => onNavigate(target, field?.id || "", metric ? { metric } : {})}>
          <span className="fj-icon"><Icon size={20} aria-hidden="true" /></span>
          <span className="fj-copy"><strong>{label}</strong>{home && <small>{copy}</small>}</span>
          <ArrowUpRight className="fj-arrow" size={18} aria-hidden="true" />
        </button>;
      })}
    </nav>
  </section>;
}
