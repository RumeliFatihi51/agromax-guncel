import { currencyFormatter } from "../../i18n/currency.js";
import { useEffect, useState } from "react";
import { ArrowUpRight, GitBranch, ChevronDown } from "lucide-react";
import { api } from "../../api";
import { impactActionLabel, impactReasonLabel } from "../../../shared/decision-impact-labels";

const options = ["recalculate", "request_review", "verify_outcome", "record_context", "archive", "skip"];
const dates = (value, tr) => new Intl.DateTimeFormat(tr ? "tr-TR" : "en-GB", {
  dateStyle: "short", timeStyle: "short", timeZone: "Europe/Istanbul",
}).format(new Date(value));
const windows = {
  inside: ["Hesap dönemi içinde", "Within the calculation window"],
  mixed: ["Dönemle kısmen örtüşüyor", "Partially overlaps the window"],
  outside: ["Hesap dönemi dışında", "Outside the calculation window"],
  unknown: ["Tarih ilişkisi belirlenemedi", "Date relationship unknown"],
};
const measureLabels = {
  work_time: ["İş süresi", "Work duration"], work_cost: ["İş gideri", "Work cost"],
  water_applied: ["Kullanılan su", "Water applied"], root_depletion: ["Modelde kök su açığı", "Modelled root depletion"],
  root_persistence: ["Sabit referansta kök su açığı", "Persistence baseline root depletion"],
  harvest_cumulative: ["Biriken hasat", "Cumulative harvest"], revenue_cumulative: ["Biriken tahsilat", "Cumulative revenue"],
};
const outcomeReasons = {
  source_not_found: ["Bağlı sonuç kaydı bulunamadı.", "The linked outcome was not found."],
  scope_mismatch: ["Sonuç, koşumun parsel kapsamıyla uyuşmuyor.", "The outcome is outside this run’s field scope."],
  source_invalid: ["Sonucun kaynağı ve değerleri doğrulanamadı.", "The outcome source and values could not be verified."],
  missing_measurement: ["Karşılaştırma için yeterli ölçüm kaydı yok.", "There are not enough valid measurements to compare."],
};
function formattedValue(value, unit, tr, signed = false) {
  if (value == null) return "—";
  const locale = tr ? "tr-TR" : "en-GB";
  if (unit === "try_minor") return currencyFormatter(locale,{currency:"TRY",...(signed&&{signDisplay:"exceptZero"})}).format(value/100);
  const format = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 2,
    ...(signed && { signDisplay: "exceptZero" }),
  });
  return format.format(value) + " " + ({ minutes: tr ? "dk" : "min", m3: "m³", mm: "mm", kg: "kg" })[unit];
}

function OutcomeComparison({ outcome, tr }) {
  if (outcome.state === "unavailable") return <p>{outcomeReasons[outcome.detail]?.[tr ? 0 : 1]}</p>;
  return <section className="memory-outcome" aria-label={tr ? "Plan ve saha sonucu" : "Plan and recorded outcome"}>
    {outcome.state === "partial" && <p>{tr ? "Bazı kalemlerin saha değeri veya plan değeri eksik." : "Some planned or observed values are missing."}</p>}
    {outcome.rows.map((row, index) => <div key={row.date + ":" + index}>
      <p><strong>{row.date}</strong>{row.label ? " · " + row.label : ""}</p>
      {outcome.kind === "harvest" && <p className="memory-muted">{tr ? "Bu güne kadar kaydedilen toplam ile sezon varsayımı karşılaştırılıyor." :
        "Compares the total recorded so far with the season assumption."}</p>}
      <ul className="memory-outcome-grid">{row.measures.map(measure => <li key={measure.key}>
        <strong>{measureLabels[measure.key]?.[tr ? 0 : 1]}</strong>
        <dl>
          <div><dt>{tr ? "Plan" : "Planned"}</dt><dd>{formattedValue(measure.expected, measure.unit, tr)}</dd></div>
          <div><dt>{tr ? "Saha" : "Observed"}</dt><dd>{formattedValue(measure.observed, measure.unit, tr)}</dd></div>
          <div><dt>{tr ? "Fark" : "Difference"}</dt><dd>{formattedValue(measure.delta, measure.unit, tr, true)}</dd></div>
        </dl>
      </li>)}</ul>
      <details className="memory-check-history">
        <summary>{tr ? "Karşılaştırma kaynakları" : "Comparison sources"}</summary>
        <ul>{row.sources.map(source => <li key={source.id}><code title={source.id}>{source.id.slice(0, 12)}</code></li>)}</ul>
      </details>
    </div>)}
  </section>;
}

export function ImpactSummary({ receipt, tr, onRun }) {
  return <article className="memory-impact-summary">
    <div>
      <strong>{impactActionLabel(receipt.action, tr)}</strong>
      {receipt.priority === "attention" && <span className="memory-tag" data-tone="warn">{tr ? "İnceleme" : "Review"}</span>}
    </div>
    <p>{impactReasonLabel(receipt.reason, tr)}</p>
    <div className="memory-impact-meta">
      <small>{receipt.title}</small>
      <small>{tr ? "Karar kuralı" : "Decision policy"} · {receipt.policy}</small>
      {receipt.replayState === "verified" && <small>{tr ? "Gerekçe aynı girdilerle doğrulandı" : "Reason verified with the same inputs"}</small>}
      {receipt.replayState === "different" && <small>{tr ? "Saklanan gerekçe inceleme gerektiriyor" : "The stored reason needs review"}</small>}
      <small>{tr ? "Değerlendirme zamanı" : "Evaluated at"} · {dates(receipt.evaluatedAt, tr)}</small>
      <small>{windows[receipt.window]?.[tr ? 0 : 1]}{receipt.dates.length ? " · " + receipt.dates.slice(0, 6).join(", ") : ""}</small>
    </div>
    {receipt.links.length > 0 && <ul className="memory-resource-list" aria-label={tr ? "Eşleşen kaynaklar" : "Matching sources"}>
      {receipt.links.map(link => <li key={link.type + link.id}>
        <span className="memory-tag">{link.role === "input" ? tr ? "Hesap girdisi" : "Calculation input" : tr ? "Bağlam" : "Context"}</span>
        <code title={link.id}>{link.id.slice(0, 12)}</code>
        {link.revision && <small title={link.revision}>{tr ? "Sürüm" : "Version"} · {link.revision.slice(0, 10)}</small>}
        {link.viaWater && <small>{tr ? "Bağlı su koşumu üzerinden" : "Through the linked irrigation run"}</small>}
      </li>)}
    </ul>}
    {receipt.outcome && <OutcomeComparison outcome={receipt.outcome} tr={tr}/>}
    {receipt.sourceQuality?.version && <div className="memory-impact-meta">
      {receipt.sourceQuality.provider && <small>{receipt.sourceQuality.provider}</small>}
      {receipt.sourceQuality.method && <small>{receipt.sourceQuality.method}</small>}
      <small>{tr ? "Kaynak sürümü" : "Source version"} · <code title={receipt.sourceQuality.version}>{receipt.sourceQuality.version.slice(0,12)}</code></small>
      <small>{tr ? "Kaynağın yayımı" : "Source publication"} · {dates(receipt.sourceQuality.availableAt, tr)}</small>
    </div>}
    {receipt.sourceQuality && (receipt.sourceQuality.observed || receipt.sourceQuality.coverage !== null || receipt.sourceQuality.partialCoverage) && <p className="memory-muted">
      {receipt.sourceQuality.observed && <span>{tr ? "Gözlem" : "Observation"} · {receipt.sourceQuality.observed} </span>}
      {receipt.sourceQuality.coverage !== null && <strong>{tr ? "Geçerli NDVI alanı" : "Valid NDVI coverage"} · {
        new Intl.NumberFormat(tr ? "tr-TR" : "en-GB",{ style: "percent", maximumFractionDigits: 1 }).format(receipt.sourceQuality.coverage)
      } </strong>}
      {receipt.sourceQuality.partialCoverage && <span>{tr ? "Son 60 gözlem incelendi." : "The latest 60 observations were inspected."}</span>}
    </p>}
    {!receipt.basisComplete && <small>{tr ? "Bu olay işlendiğinde eski koşumun kaynak dökümü hazır değildi." :
      "The legacy run source receipt was unavailable when this event was processed."}</small>}
    {onRun && <button type="button" className="text-button" onClick={() => onRun(receipt.inputRun)}>
      {tr ? "Değerlendirilen koşumu aç" : "Open the assessed run"} <ArrowUpRight size={13} aria-hidden="true"/>
    </button>}
  </article>;
}

export default function DecisionImpact({ url, track, revision, tr, onEvent }) {
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(null);
  const query = url + "/impacts?" + new URLSearchParams({ track: track.id, ...(action && { action }) });

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    api(query, undefined, "GET", { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) {
        setResult({ query, data });
        setError("");
      }
    }).catch(problem => {
      if (!controller.signal.aborted) setError(problem.message);
    });
    return () => controller.abort();
  }, [open, query, revision]);
  const current = result?.query === query ? result.data : null;
  const older = page?.query === query && page.anchor === current ? page : null;
  const receipts = [...(current?.receipts ?? []), ...(older?.receipts ?? [])];
  const next = older ? older.next : current?.next;

  async function loadOlder() {
    if (!next || busy) return;
    setBusy(true);
    setError("");
    try {
      const data = await api(query + "&before=" + encodeURIComponent(next));
      setPage({ query, anchor: current, receipts: [...(older?.receipts ?? []), ...data.receipts], next: data.next });
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  return <details className="memory-detail-panel" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><GitBranch size={16} aria-hidden="true"/><strong>{tr ? "Karar gerekçeleri" : "Decision reasoning"}</strong><ChevronDown size={15} aria-hidden="true"/></summary>
    <div className="memory-version-controls">
      <label>{tr ? "Karar adımı" : "Decision step"}<select value={action} onChange={event => { setError(""); setAction(event.target.value); }}>
        <option value="">{tr ? "Tüm adımlar" : "All steps"}</option>
        {options.map(value => <option key={value} value={value}>{impactActionLabel(value, tr)}</option>)}
      </select></label>
    </div>
    {error && <p role="alert">{error}</p>}
    {open && !current && !error && <p role="status">{tr ? "Karar adımları okunuyor…" : "Loading decision steps…"}</p>}
    {current && receipts.length === 0 && <p>{tr ? "Bu seçimde kayıtlı karar adımı yok." : "No recorded decision steps match this selection."}</p>}
    {receipts.length > 0 && <ul className="memory-impact-list">{receipts.map(receipt => <li key={receipt.eventId}>
      <ImpactSummary receipt={receipt} tr={tr}/>
      <button className="text-button" type="button" onClick={() => onEvent(receipt.eventId)}>
        {tr ? "Kaynak olayı aç" : "Open the source event"} <ArrowUpRight size={13} aria-hidden="true"/>
      </button>
    </li>)}</ul>}
    {next && <button className="secondary" type="button" disabled={busy} onClick={loadOlder}>{tr ? "Daha eski kararlar" : "Older decisions"}</button>}
  </details>;
}
