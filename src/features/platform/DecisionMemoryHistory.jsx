import { useEffect, useState } from "react";
import { ArrowUpRight, ChevronDown, Clock3, Download } from "lucide-react";
import { api } from "../../api";
import { impactReasonLabel } from "../../../shared/decision-impact-labels";

const triggers = {
  started: ["İzleme başladı", "Tracking started"], advanced: ["Yeni koşum", "New run"],
  archived: ["Arşive alındı", "Archived"], paused: ["Duraklatıldı", "Paused"], resumed: ["Sürdürüldü", "Resumed"],
  review: ["İncelemeye alındı", "Review required"], updated: ["Durum güncellendi", "Status updated"],
  adopted: ["Eski kayıt güncel durumuyla alındı", "Legacy record adopted"],
  watching: ["İzleniyor", "Watching"], queued: ["Sırada", "Queued"], completed: ["İşlendi", "Processed"],
  failed: ["İşlenemedi", "Processing failed"],
  open: ["Atama bekliyordu", "Unassigned"], in_review: ["İncelemedeydi", "In review"],
  needs_data: ["Veri bekleniyordu", "Waiting for data"], closed: ["Sonuçlanmıştı", "Closed"],
  superseded: ["Yerine yeni koşum gelmişti", "Superseded"],
};
function localDateTime(date = new Date()) {
  const zone = new Intl.DateTimeFormat("sv-SE", {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23", timeZone: "Europe/Istanbul",
  });
  const parts = Object.fromEntries(zone.formatToParts(date).map(row => [row.type, row.value]));
  return parts.year + "-" + parts.month + "-" + parts.day + "T" + parts.hour + ":" + parts.minute + ":" + parts.second;
}

function exportSnapshot(snapshot) {
  const blob = new Blob([JSON.stringify(snapshot, null, 2) + "\n"], { type: "application/json;charset=utf-8" });
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = "agromax-karar-gecmisi-" + snapshot.cutoff.slice(0, 10) + "-" + snapshot.digest.slice(0, 8) + ".json";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export default function DecisionMemoryHistory({ url, field, track, tr, eventLabel, onNavigate, onSelectEvent }) {
  const [cutoff, setCutoff] = useState(null);
  const [error, setError] = useState("");
  const [snapshot, setSnapshot] = useState(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!cutoff) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ asOf: cutoff, ...(track && { track }) });
    api(url + "?" + params, undefined, "GET", { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setSnapshot(data.snapshot);
    }).catch(problem => {
      if (!controller.signal.aborted) setError(problem.message);
    }).finally(() => {
      if (!controller.signal.aborted) setPending(false);
    });
    return () => controller.abort();
  }, [url, cutoff, track]);

  const timestamp = new Intl.DateTimeFormat(tr ? "tr-TR" : "en-GB", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul",
  });
  const label = name => triggers[name]?.[tr ? 0 : 1] ?? eventLabel(name);
  const openRun = row => onNavigate(row.kind === "water" ? "scenarios" : "twin", field, {
    metric: row.kind === "water" ? "dynamic-twin" : "season-twin", analysis: row.runId,
  });

  return <details className="memory-detail-panel">
    <summary><Clock3 size={17} aria-hidden="true"/><strong>{tr ? "Geçmiş bir ana dön" : "Review a recorded point in time"}</strong><ChevronDown size={15} aria-hidden="true"/></summary>
    <form className="memory-calendar-controls" onSubmit={event => {
      event.preventDefault();
      const date = String(new FormData(event.currentTarget).get("asOf"));
      const next = new Date(date + "+03:00");
      if (!Number.isFinite(next.getTime())) {
        setError(tr ? "Geçerli bir tarih ve saat seç." : "Choose a valid date and time.");
        return;
      }
      const instant = next.toISOString();
      if (instant === cutoff) return;
      setError("");
      setPending(true);
      setSnapshot(null);
      setCutoff(instant);
    }}>
      <label>{tr ? "Tarih ve saat · İstanbul" : "Date and time · Istanbul"}<input name="asOf" type="datetime-local" step="1"
        defaultValue={localDateTime()} required/></label>
      <button className="secondary" type="submit" disabled={pending}>{tr ? "Geçmişi getir" : "Show history"}</button>
      {snapshot && <button className="text-button" type="button" onClick={() => exportSnapshot(snapshot)}><Download size={15} aria-hidden="true"/>
        {tr ? "Dökümü indir" : "Download snapshot"}</button>}
    </form>
    {error && <p role="alert">{error}</p>}
    {pending && <p role="status">{tr ? "Kayıt geçmişi okunuyor…" : "Loading recorded history…"}</p>}
    {snapshot && <>
      <p><strong>{timestamp.format(new Date(snapshot.cutoff))}</strong> · {snapshot.states.length} {tr ? "kayıtlı karar" : "recorded decisions"}</p>
      {snapshot.coverage.unknownTracks > 0 && <p className="memory-muted">{snapshot.coverage.unknownTracks} {tr ?
        "kararın bu tarihteki durumu arşivde yok." : "decisions have no archived state at this time."}</p>}
      {Object.values(snapshot.coverage.truncated).some(Boolean) && <p className="memory-muted">{tr ?
        "Bu görünüm en yakın kayıtlarla sınırlı. Belirli bir karar seçerek kapsamı daraltabilirsin." :
        "This view contains the most recent records. Select a decision to narrow the scope."}</p>}
      {snapshot.states.length > 0 ? <ul className="memory-source-list">
        {snapshot.states.map(row => <li key={row.id}>
          <div><strong>{row.title}</strong><small>{timestamp.format(new Date(row.recordedAt))}</small></div>
          <span><span className="memory-tag">{label(row.state)}</span></span>
          <button className="text-button" type="button" onClick={() => openRun(row)}>
            {tr ? "O tarihteki koşumu aç" : "Open this run"} <ArrowUpRight size={13} aria-hidden="true"/>
          </button>
        </li>)}
      </ul> : <p>{tr ? "Seçilen ana kadar kayıtlı karar durumu bulunamadı." : "No recorded decision state was found by this time."}</p>}
      {snapshot.transitions.length > 0 && <details className="memory-check-history">
        <summary>{tr ? "O ana kadarki karar değişiklikleri" : "Decision changes up to this time"}</summary>
        <ul>{snapshot.transitions.map(row => <li key={row.id}>
          <strong>{label(row.transition)}</strong> <span>{row.title} · {timestamp.format(new Date(row.recordedAt))}</span>
          {row.causeEvent && <button className="text-button" type="button" onClick={() => onSelectEvent(row.causeEvent)}>
            {tr ? "Kaynak olay" : "Source event"}
          </button>}
        </li>)}</ul>
      </details>}
      {snapshot.events.length > 0 && <details className="memory-check-history">
        <summary>{tr ? "O anda işçinin gördüğü olaylar" : "Events recorded by this time"}</summary>
        <ul>{snapshot.events.map(row => <li key={row.id}>
          <strong>{eventLabel(row.kind)}</strong> <span>{label(row.state)} · {timestamp.format(new Date(row.createdAt))}</span>
          <button className="text-button" type="button" onClick={() => onSelectEvent(row.id)}>{tr ? "Bugünkü kaydı aç" : "Open current record"}</button>
        </li>)}</ul>
      </details>}
      {snapshot.reviews?.length > 0 && <details className="memory-check-history">
        <summary>{tr ? "O andaki incelemeler" : "Review status at this time"}</summary>
        <ul>{snapshot.reviews.map(row => <li key={row.id}>
          <strong>{label(row.state)}</strong><span>{impactReasonLabel(row.blocker,tr)} · {timestamp.format(new Date(row.recordedAt))}</span>
          {row.sourceEvent && <button className="text-button" type="button" onClick={() => onSelectEvent(row.sourceEvent)}>
            {tr ? "Kaynak olayı aç" : "Open the source event"}
          </button>}
        </li>)}</ul>
      </details>}
    </>}
  </details>;
}
