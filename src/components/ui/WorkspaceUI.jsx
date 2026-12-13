import { translate } from "../../i18n/locale.js";
import SceneHeaderMedia from "../../features/cinema/SceneHeaderMedia";
import { ArrowUpRight } from "lucide-react";

export function PageHeading({ eyebrow, title, description, children }) {
  return (
    <header className="workspace-heading">
      <div>
        {eyebrow && <span className="workspace-eyebrow">{eyebrow}</span>}
        <h1>{translate(title)}</h1>
        {description && <p>{description}</p>}
      </div>
      {children && <div className="workspace-heading-actions">{children}</div>}
      <SceneHeaderMedia />
    </header>
  );
}

export function MetricCard({
  icon: Icon,
  label,
  value,
  unit,
  detail,
  tone = "green",
  onClick,
}) {
  const Surface = onClick ? "button" : "div";
  return (
    <Surface className={`workspace-metric tone-${tone}`} onClick={onClick} {...(onClick ? { type: "button" } : {})}>
      <span className="workspace-metric-top">
        <span>{translate(label)}</span>
        <Icon size={20} aria-hidden="true" />
      </span>
      <span className="workspace-metric-value">
        {value}
        <small>{unit}</small>
      </span>
      <span className="workspace-metric-bottom">
        <span>{detail}</span>
        {onClick && <ArrowUpRight size={16} />}
      </span>
    </Surface>
  );
}

export function SectionHeading({ eyebrow, title, children }) {
  return (
    <header className="workspace-section-heading">
      <div>
        {eyebrow && <span className="workspace-eyebrow">{eyebrow}</span>}
        <h2>{translate(title)}</h2>
      </div>
      {children}
    </header>
  );
}

export function EmptyState({ icon: Icon, title, description, children }) {
  return (
    <div className="workspace-empty">
      <span className="workspace-empty-icon">
        <Icon size={26} strokeWidth={1.5} />
      </span>
      <h3>{translate(title)}</h3>
      <p>{description}</p>
      {children}
    </div>
  );
}
