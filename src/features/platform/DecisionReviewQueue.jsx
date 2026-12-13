import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, ClipboardList, FileCheck, Link2 } from "lucide-react";
import { api } from "../../api";
import { impactReasonLabel } from "../../../shared/decision-impact-labels";

const copy = {
  active: ["Açık incelemeler", "Active reviews"],
  open: ["Atama bekliyor", "Unassigned"], in_review: ["İnceleniyor", "In review"],
  needs_data: ["Veri bekleniyor", "Waiting for data"], closed: ["Sonuçlandırıldı", "Closed"],
  superseded: ["Yeni koşumla kapandı", "Superseded by a new run"], archived: ["Önceki sınıra ait", "Previous boundary"],
  soil_profile: ["Toprak profili", "Soil profile"], field_measurement: ["Saha ölçümü", "Field measurement"],
  irrigation_log: ["Sulama kaydı", "Irrigation log"], weather_source: ["Meteoroloji kaynağı", "Weather source"],
  cost_record: ["Gider kaydı", "Cost record"], field_check: ["Saha kontrolü", "Field check"], other: ["Diğer", "Other"],
  claim: ["İncelemeyi üstlen", "Claim review"], request_data: ["Veri iste", "Request data"],
  attachment: ["Olayı kanıt olarak bağla", "Attach event as evidence"], resolve: ["Sonucu kaydet", "Record outcome"],
  reopen: ["İncelemeyi yeniden aç", "Reopen review"], note: ["Not ekle", "Add note"],
  reviewed: ["İncelendi", "Reviewed"], needs_new_plan: ["Yeni plan gerekiyor", "A new plan is needed"],
  duplicate: ["Aynı konu daha önce incelendi", "This issue was reviewed before"],
  refresh: ["Yeni olay nedeniyle güncellendi", "Refreshed after a new event"],
  supersede: ["Yeni koşumla kapatıldı", "Closed after a new run"], archive: ["Önceki sınırla arşivlendi", "Archived with the previous boundary"],
  source_review_required: ["Bağlı kaynak doğrulaması gerekiyor.", "The linked source needs verification."],
  forecast_stale: ["Güncel bir hava tahmini gerekiyor.", "A current forecast is required."],
  forecast_required: ["Tahmin için hava ve kök bölgesi verisi gerekiyor.", "The forecast requires weather and root-zone data."],
  season_water_stale: ["Sezon planındaki bağlı su koşumu güncel değil.", "The linked water run is stale."],
  season_water_schedule_changed: ["Bağlı su koşumunda uygulama takvimi değişti.", "The linked irrigation schedule changed."],
  source_conflict: ["Kaynaklar arasında tutarsızlık var.", "The sources disagree."],
  calendar_outside_window: ["Uygulama tarihleri yeni tahmin aralığının dışında.", "Application dates fall outside the updated forecast window."],
  finding_not_current: ["Bağlı saha bulgusu güncel değil.", "The linked finding is no longer current."],
  origin_changed: ["Örnek ve gerçek kaynak kapsamları ayrıştı.", "Sample and real evidence scopes changed."],
};
const states = ["active", "open", "in_review", "needs_data", "closed", "superseded", "archived"];
const activeStates = new Set(["open", "in_review", "needs_data"]);
const requestKinds = ["soil_profile", "field_measurement", "irrigation_log", "weather_source", "cost_record", "field_check", "other"];
const resolutions = ["reviewed", "needs_new_plan", "duplicate"];
const timestamp = (value, tr) => new Intl.DateTimeFormat(tr ? "tr-TR" : "en-GB", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul",
}).format(new Date(value));
const label = (key, tr) => copy[key]?.[tr ? 0 : 1] ?? impactReasonLabel(key, tr);

function ActionEditor({ action, tr, onCancel, onSubmit, busy }) {
  return <form className="memory-review-form" onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const note = String(data.get("note") ?? "").trim();
    const payload = {
      action,
      ...(note && { note }),
      ...(action === "request_data" && { required: data.get("required"), due: data.get("due") || null }),
      ...(action === "resolve" && { resolution: data.get("resolution") }),
      ...(action === "attachment" && { event: String(data.get("event")).trim() }),
    };
    void onSubmit(payload);
  }}>
    {action === "request_data" && <div className="memory-version-controls">
      <label>{tr ? "İstenen veri" : "Required evidence"}<select name="required">
        {requestKinds.map(kind => <option key={kind} value={kind}>{label(kind, tr)}</option>)}
      </select></label>
      <label>{tr ? "Son tarih" : "Due date"}<input type="date" name="due"/></label>
    </div>}
    {action === "resolve" && <label>{tr ? "İnceleme sonucu" : "Review outcome"}<select name="resolution">
      {resolutions.map(kind => <option key={kind} value={kind}>{label(kind, tr)}</option>)}
    </select></label>}
    {action === "attachment" && <label>{tr ? "Kaynak olay kimliği" : "Source event ID"}
      <input name="event" required pattern="[a-f0-9]{32}" maxLength={32} autoComplete="off"/>
    </label>}
    {action !== "claim" && <label>{tr ? "Ekip içi açıklama" : "Internal review note"}
      <textarea name="note" minLength={8} maxLength={600} rows={3} required={action !== "attachment"}/>
    </label>}
    {action === "resolve" && <p>{tr ? "İnceleme sonucu iş takibine yazılır. Hesap değişikliği için yeniden değerlendirme gerekir." :
      "The outcome is saved to the review. Calculation changes require a reassessment."}</p>}
    <div className="decision-memory-actions">
      <button className="primary" type="submit" disabled={busy}>{label(action, tr)}</button>
      <button className="text-button" type="button" onClick={onCancel} disabled={busy}>{tr ? "Vazgeç" : "Cancel"}</button>
    </div>
  </form>;
}

function CaseDetail({ data, tr, canWrite, busy, onSubmit, onClose, onEvent }) {
  const row = data.case;
  const [action, setAction] = useState("");
  const editable = canWrite && activeStates.has(row.state);
  const mine = row.assignee === data.actor;
  const options = [
    ...(editable && (row.state !== "in_review" || !mine) && (!row.assignee || mine || data.canManage) ? ["claim"] : []),
    ...(editable && mine && row.state === "in_review" ? ["request_data", "resolve"] : []),
    ...(editable ? ["attachment", "note"] : []),
    ...(canWrite && row.state === "closed" && (mine || data.canManage) ? ["reopen"] : []),
  ];
  return <section className="memory-case-detail">
    <div className="decision-memory-actions">
      <button className="text-button" type="button" onClick={onClose}><ArrowLeft size={14}/>{tr ? "İnceleme listesi" : "Review list"}</button>
      {row.event && <button className="text-button" type="button" onClick={() => onEvent(row.event)}><Link2 size={14}/>{tr ? "Son kaynak olay" : "Latest source event"}</button>}
    </div>
    <h4>{label(row.blocker, tr)}</h4>
    <dl className="memory-detail-facts">
      <div><dt>{tr ? "Durum" : "Status"}</dt><dd>{label(row.state, tr)}</dd></div>
      <div><dt>{tr ? "Sorumlu" : "Owner"}</dt><dd>{row.assignee ? mine ? tr ? "Sen" : "You" : tr ? "Ekip üyesi" : "Team member" : "—"}</dd></div>
      <div><dt>{tr ? "Son güncelleme" : "Last updated"}</dt><dd>{timestamp(row.updatedAt, tr)}</dd></div>
      {row.required && <div><dt>{tr ? "Beklenen veri" : "Expected evidence"}</dt><dd>{label(row.required, tr)}{row.due ? " · " + row.due : ""}</dd></div>}
    </dl>
    {options.length > 0 && <div className="decision-memory-actions">
      {options.map(value => <button className="secondary" type="button" key={value} disabled={busy} onClick={() => setAction(value)}>
        {label(value, tr)}
      </button>)}
    </div>}
    {options.includes(action) && <ActionEditor key={action} action={action} tr={tr} busy={busy}
      onCancel={() => setAction("")} onSubmit={async command => {
        if (await onSubmit(row, command)) setAction("");
      }}/>}
    <ol className="memory-case-entries" aria-label={tr ? "İnceleme geçmişi" : "Review history"}>
      {data.entries.map(entry => <li key={entry.id}>
        <div><strong>{label(entry.action, tr)}</strong><small>{timestamp(entry.createdAt, tr)} · {entry.actor ?
          entry.actor === data.actor ? tr ? "Sen" : "You" : tr ? "Ekip üyesi" : "Team member" : tr ? "Karar mekanizması" : "Decision engine"}</small></div>
        {entry.detail.note && <p>{entry.detail.note}</p>}
        {entry.detail.resolution && <span className="memory-tag">{label(entry.detail.resolution, tr)}</span>}
        {entry.detail.required && <span className="memory-tag">{label(entry.detail.required, tr)}{entry.detail.due && " · " + entry.detail.due}</span>}
        {entry.event && <button className="text-button" type="button" onClick={() => onEvent(entry.event)}>
          <ArrowRight size={14}/>{tr ? "Olayı aç" : "Open event"}
        </button>}
      </li>)}
    </ol>
    {data.moreEntries && <small>{tr ? "Son 64 işlem gösteriliyor." : "Showing the latest 64 actions."}</small>}
  </section>;
}

export default function DecisionReviewQueue({ url, track, tr, canWrite, revision, onEvent }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState("active");
  const [id, setId] = useState("");
  const [reload, setReload] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [older, setOlder] = useState(null);
  const [busy, setBusy] = useState(false);
  const query = url + "/reviews?" + new URLSearchParams(id ? { case: id } : { state, ...(track && { track }) });
  const active = data?.query === query ? data.result : null;
  const page = older?.anchor === active ? older : null;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    api(query, undefined, "GET", { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) {
        setData({ query, result });
        setError("");
      }
    }).catch(problem => {
      if (!controller.signal.aborted) setError(problem.message);
    });
    return () => controller.abort();
  }, [open, query, reload, revision]);

  async function submit(row, command) {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      await api(url + "/reviews", {
        id: row.id, revision: row.revision, mutation: crypto.randomUUID().replaceAll("-", ""), ...command,
      });
      setReload(value => value + 1);
      return true;
    } catch (problem) {
      setError(problem.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function more() {
    const before = page ? page.next : active?.next;
    if (!before || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api(query + "&before=" + encodeURIComponent(before));
      setOlder({ anchor: active, cases: [...page?.cases ?? [], ...result.cases], next: result.next });
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  const cases = [...active?.cases ?? [], ...page?.cases ?? []];
  return <details className="memory-detail-panel" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><ClipboardList size={17} aria-hidden="true"/><strong>{tr ? "Karar inceleme kuyruğu" : "Decision review queue"}</strong><ChevronDown size={15} aria-hidden="true"/></summary>
    {error && <p role="alert">{error}</p>}
    {open && !active && !error && <p role="status">{tr ? "İncelemeler okunuyor…" : "Loading reviews…"}</p>}
    {id ? active?.case && <CaseDetail key={id} data={active} tr={tr} canWrite={canWrite} busy={busy} onEvent={onEvent}
      onClose={() => { setError(""); setId(""); }} onSubmit={submit}/> : <>
      <div className="memory-version-controls">
        <label>{tr ? "İnceleme durumu" : "Review status"}<select value={state} onChange={event => {
          setError(""); setState(event.target.value);
        }}>{states.map(value => <option key={value} value={value}>{label(value, tr)}</option>)}</select></label>
      </div>
      {active && cases.length === 0 && <p>{tr ? "Bu görünümde inceleme yok." : "No reviews match this selection."}</p>}
      {cases.length > 0 && <ul className="memory-case-list">{cases.map(row => <li key={row.id}>
        <div><strong>{label(row.blocker, tr)}</strong><small>{timestamp(row.updatedAt, tr)}</small></div>
        <span className="memory-tag" data-tone={activeStates.has(row.state) ? "warn" : undefined}>{label(row.state, tr)}</span>
        <button className="text-button" type="button" onClick={() => { setError(""); setId(row.id); }}>
          <FileCheck size={14} aria-hidden="true"/>{tr ? "İncelemeyi aç" : "Open review"}
        </button>
      </li>)}</ul>}
      {(page ? page.next : active?.next) && <button className="secondary" type="button" disabled={busy} onClick={more}>
        {tr ? "Daha eski incelemeler" : "Older reviews"}
      </button>}
    </>}
  </details>;
}
