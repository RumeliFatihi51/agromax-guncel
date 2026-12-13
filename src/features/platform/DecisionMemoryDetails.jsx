import { useEffect, useId, useState } from "react";
import { ArrowUpRight, CalendarClock, ChevronDown, ClipboardCheck, Database, LayoutGrid, Link2, Wrench } from "lucide-react";
import { api } from "../../api";

const copy = {
  field: ["Parsel sınırı", "Field boundary"], record: ["İşletme kaydı", "Farm record"], analysis: ["Uydu analizi", "Satellite analysis"],
  dataset: ["Araştırma veri seti", "Research dataset"], pilot: ["Tarla Zekâsı değerlendirmesi", "Field Intelligence assessment"],
  discovery: ["Discovery bulgusu", "Discovery finding"], discovery_review: ["Bulgu değerlendirmesi", "Finding assessment"],
  water_run: ["Su senaryosu", "Water scenario"], balance_run: ["Kök bölgesi su dengesi", "Root-zone water balance"],
  input: ["Hesap girdisi", "Calculation input"], context: ["Bağlam kaydı", "Context record"],
  same: ["Sürüm eşleşiyor", "Version matches"], revised: ["Sürüm değişti", "New version"],
  replaced: ["Yerine yeni kayıt geldi", "Replaced"], missing: ["Artık erişilemiyor", "No longer available"],
  other_boundary: ["Önceki parsel sınırı", "Previous field boundary"], recorded: ["Arşiv referansı", "Archive reference"],
  unverified: ["Arşivde sürüm özeti yok", "Version digest unavailable"],
  added: ["Eklendi", "Added"], removed: ["Çıktı", "Removed"], role_or_context: ["Kullanım biçimi değişti", "Role or context changed"],
  conflict: ["Saat çakışması var", "Time conflict"], clear: ["Çakışma bulunmadı", "No conflicts found"],
  history: ["Gelecek iş yok", "No upcoming work"], incomplete: ["Kapsam tamamlanamadı", "Coverage incomplete"],
  operation: ["Saha rezervasyonu", "Fieldwork booking"], window: ["Uygunluk kaydı", "Availability entry"],
  team: ["Ekip", "Team"], equipment: ["Ekipman", "Equipment"], maintenance: ["Bakımda", "Maintenance"],
  reserved: ["Ayrılmış", "Reserved"], unavailable: ["Uygun değil", "Unavailable"],
  cost: ["Gider", "Cost"], weather: ["Meteoroloji", "Weather"], forecast_weather: ["Hava tahmini", "Forecast"],
  moisture: ["Nem ölçümü", "Moisture measurement"], soil: ["Toprak", "Soil"], irrigation: ["Sulama", "Irrigation"],
  season: ["Sezon", "Season"], nutrition: ["Besleme", "Nutrition"], protection: ["Koruma", "Protection"],
  evaluation: ["Saha değerlendirmesi", "Field assessment"],
};
const label = (tr, key) => copy[key]?.[tr ? 0 : 1] ?? key;
const time = value => new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone: "UTC" }).format(new Date(value * 60000));
const when = (value, tr) => value ? new Intl.DateTimeFormat(tr ? "tr-TR" : "en-GB", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul",
}).format(new Date(value)) : "—";
const mutation = () => crypto.randomUUID().replaceAll("-", "");

function useMemoryRequest(url, active, refresh) {
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    api(url, undefined, "GET", { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) {
        setSnapshot({ url, data });
        setError(null);
      }
    }).catch(problem => {
      if (!controller.signal.aborted) setError({ url, message: problem.message });
    });
    return () => controller.abort();
  }, [url, active, refresh]);
  return { data: snapshot?.url === url ? snapshot.data : null, error: error?.url === url ? error.message : "" };
}

function SourceLink({ source, fieldId, onNavigate, tr }) {
  const target = {
    analysis: ["field-insights", { analysis: source.id }],
    discovery: ["field-studio", { view: "findings", analysis: source.id }],
    pilot: ["intelligence", { decision: source.id }],
    water_run: ["scenarios", { metric: "dynamic-twin", analysis: source.id }],
  }[source.type];
  if (!target) return null;
  return <button type="button" className="text-button" onClick={() => onNavigate(target[0], fieldId, target[1])}>
    {tr ? "Kaydı aç" : "Open record"} <ArrowUpRight size={13} aria-hidden="true"/>
  </button>;
}

export function ProvenancePanel({ url, track, refresh, tr, fieldId, onNavigate }) {
  const [active, setActive] = useState(false);
  const [chosenRun, setChosenRun] = useState("");
  const [compareRun, setCompareRun] = useState("");
  const [filter, setFilter] = useState("all");
  const run = chosenRun || track.currentRun;
  const query = new URLSearchParams({ track: track.id, run, ...(compareRun && { compare: compareRun }) });
  const { data, error } = useMemoryRequest(url + "?" + query, active, refresh);
  const details = data?.run;
  const current = data?.comparison;
  const available = new Map((data?.versions ?? []).map(item => [item.runId, item]));
  for (const id of [track.currentRun, track.anchor, chosenRun, compareRun].filter(Boolean)) {
    if (!available.has(id)) available.set(id, { runId: id });
  }
  const versionLabel = value => {
    const title = value.runId === track.currentRun ? (tr ? "Güncel" : "Current") :
      value.runId === track.anchor ? (tr ? "İlk kayıt" : "First run") : when(value.cutoff, tr);
    return title + " · " + value.runId.slice(0, 8);
  };
  const list = details?.sources?.filter(item => filter === "all" || item.role === filter) ?? [];
  return <details className="memory-detail-panel" onToggle={event => setActive(event.currentTarget.open)}>
    <summary><Database size={16} aria-hidden="true"/><strong>{tr ? "Kaynaklar ve sürümler" : "Sources and versions"}</strong><ChevronDown size={15} aria-hidden="true"/></summary>
    {error && <p role="alert">{error}</p>}
    {active && !details && !error && <p role="status">{tr ? "Kaynaklar okunuyor…" : "Loading sources…"}</p>}
    {details && <>
      <dl className="memory-detail-facts">
        <div><dt>{tr ? "Hesap penceresi" : "Calculation window"}</dt><dd>{details.start} → {details.through}</dd></div>
        <div><dt>{tr ? "Arşiv zamanı" : "Archive time"}</dt><dd>{when(details.cutoff, tr)}</dd></div>
        <div><dt>{tr ? "Yöntem" : "Method"}</dt><dd>{details.method}</dd></div>
        <div><dt>{tr ? "Kaynak özeti" : "Source digest"}</dt><dd><code title={details.projectionDigest}>{details.projectionDigest.slice(0, 12)}</code></dd></div>
      </dl>
      {details.synthetic && <span className="memory-tag">{tr ? "Örnek veri kapsamı" : "Sample data scope"}</span>}
      {!details.stored && <p className="memory-muted">{tr ? "Bu eski koşumun kaynakları saklanan hesap girdilerinden okunuyor." : "Sources are read from the archived calculation inputs."}</p>}
      <div className="memory-version-controls">
        <label>{tr ? "Görüntülenen koşum" : "Displayed run"}<select value={run} onChange={event => setChosenRun(event.target.value)}>
          {[...available.values()].map(row => <option key={row.runId} value={row.runId}>{versionLabel(row)}</option>)}
        </select></label>
        <label>{tr ? "Karşılaştır" : "Compare with"}<select value={compareRun} onChange={event => setCompareRun(event.target.value)}>
          <option value="">{tr ? "Bir koşum seç" : "Choose a run"}</option>
          {[...available.values()].filter(row => row.runId !== run).map(row => <option key={row.runId} value={row.runId}>{versionLabel(row)}</option>)}
        </select></label>
        <label>{tr ? "Kaynak türü" : "Source usage"}<select value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="all">{tr ? "Tümü" : "All"}</option><option value="input">{label(tr, "input")}</option><option value="context">{label(tr, "context")}</option>
        </select></label>
      </div>
      {data.moreVersions && <p className="memory-muted">{tr ? "Son 60 sürüm listeleniyor. Önceki koşumlara olay geçmişinden ulaşabilirsin." : "The last 60 versions are listed. Earlier runs are available from the timeline."}</p>}
      {current && <section className="memory-source-changes" aria-label={tr ? "Kaynak farkları" : "Source changes"}>
        <h4>{tr ? "İki koşum arasındaki kaynak farkı" : "Source changes between runs"}</h4>
        {current.changes.length ? <ul>{current.changes.map(item => {
          const entry = item.current ?? item.previous;
          return <li key={item.key}><span className="memory-tag">{label(tr, item.change)}</span>
            <span>{label(tr, entry.detail.category ?? entry.type)} <code title={entry.id}>{entry.id.slice(0, 8)}</code></span>
            {item.change === "revised" && <small>{item.previous.revision?.slice(0, 12)} → {item.current.revision?.slice(0, 12)}</small>}
          </li>;
        })}</ul> : <p>{tr ? "Kaynak kimlikleri ve sürümleri eşleşiyor." : "The source identities and versions match."}</p>}
      </section>}
      <ul className="memory-source-list">{list.map(item => <li key={item.type + ":" + item.id}>
        <div><strong>{label(tr, item.type)}</strong> {item.detail.category && <span>{label(tr, item.detail.category)}</span>}
          <small>{[item.detail.provider, item.detail.day, item.detail.options?.join(", ")].filter(Boolean).join(" · ")}</small></div>
        <div><span className="memory-tag">{label(tr, item.role)}</span>
          <span className="memory-tag" data-tone={["revised", "replaced", "missing", "other_boundary"].includes(item.state) ? "warn" : undefined}>{label(tr, item.state)}</span></div>
        <div><code title={item.id}>{item.id.slice(0, 10)}</code>{item.revision && <small title={item.revision}> · {item.revision.slice(0, 12)}</small>}
          {item.replacement && <small title={item.replacement}> → {item.replacement.slice(0, 10)}</small>}
          {item.detail.paths?.map(path => <small key={path.map(step=>step.id).join(":")}>
            {path.map(step=>label(tr,step.type)+" "+step.id.slice(0,8)).join(" → ")}
          </small>)}
          <SourceLink source={item} fieldId={fieldId} onNavigate={onNavigate} tr={tr}/></div>
      </li>)}</ul>
      {!list.length && <p>{tr ? "Bu kullanım türünde kaynak bulunamadı." : "No sources for this usage."}</p>}
    </>}
  </details>;
}

export function ResourcePanel({ url, track, refresh, tr, onNavigate }) {
  const [open, setOpen] = useState(false);
  const request = url + "?" + new URLSearchParams({ track: track.id, resources: "true" });
  const { data, error } = useMemoryRequest(request, open, refresh);
  const latest = data?.latest;
  const result = latest?.result;
  return <details className="memory-detail-panel" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><ClipboardCheck size={16} aria-hidden="true"/><strong>{tr ? "Planın ekip ve ekipman durumu" : "Plan team and equipment availability"}</strong><ChevronDown size={15} aria-hidden="true"/></summary>
    {error && <p role="alert">{error}</p>}
    {open && !data && !error && <p role="status">{tr ? "Takvim denetimi okunuyor…" : "Loading schedule review…"}</p>}
    {data && !latest && <p>{tr ? "Bu koşum için kaynak denetimi bekleniyor." : "The schedule review is pending for this run."}</p>}
    {result && <>
      <p><strong>{label(tr, latest.state)}</strong> · {when(latest.createdAt, tr)}</p>
      {track.state === "paused" || track.state === "archived" ? <p className="memory-muted">
        {tr ? "Bu, izlemenin saklanan son denetimi." : "This is the last stored review for this watch."}</p> :
        data.stale && <p className="memory-muted">{tr ? "Bugünkü denetim bekleniyor. Gösterilen sonuç önceki güne ait." : "Today's check is pending. This is the previous result."}</p>}
      <ul className="memory-resource-list">
        {result.options.map(item => <li key={item.option}><strong>{item.title}</strong>
          <span>{item.slots} {tr ? "iş" : "slots"} · {item.booked} {tr ? "planla eşleşen onay" : "matching bookings"} · {item.conflicts} {tr ? "çakışma" : "conflicts"}</span></li>)}
      </ul>
      {result.conflicts.length > 0 && <ul className="memory-source-list">
        {result.conflicts.map(item => <li key={item.key}>
          <div><strong>{item.slot.title}</strong><small>{item.slot.optionTitle} · {item.slot.day} · {time(item.slot.start)}–{time(item.slot.end)}</small></div>
          <div><span className="memory-tag" data-tone="warn">{label(tr, item.resource)}</span> {item.source.title}
            <small>{label(tr, item.source.reason || item.kind)} · {time(item.source.start)}–{time(item.source.end)}</small></div>
          {item.source.field && <button type="button" className="text-button" onClick={() => onNavigate("tasks", item.source.field, {
            metric: "memory-operation", analysis: item.source.id,
          })}>{tr ? "Saha rezervasyonunu aç" : "Open fieldwork booking"} <ArrowUpRight size={13} aria-hidden="true"/></button>}
        </li>)}
      </ul>}
      {result.more > 0 && <p>{result.more} {tr ? "çakışma daha var." : "more conflicts."}</p>}
      {data.history?.length > 0 && <details className="memory-check-history">
        <summary>{tr ? "Önceki takvim denetimleri" : "Previous schedule reviews"}</summary>
        <ul>{data.history.map(item => <li key={item.eventId}>
          <span>{when(item.createdAt, tr)}</span> <strong>{label(tr, item.state)}</strong>
        </li>)}</ul>
      </details>}
    </>}
  </details>;
}

const minutes = value => {
  const [hours, mins] = value.split(":").map(Number);
  return value && Number.isInteger(mins) ? hours * 60 + mins : NaN;
};

export function ResourceCalendar({ url, tr, onChange }) {
  const [active, setActive] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [showHistory, setShowHistory] = useState(false);
  const [range, setRange] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const control = useId();
  const query = new URLSearchParams({ ...range, ...(showHistory && { includeRevoked: "true" }) });
  const { data, error } = useMemoryRequest(url + "/calendar?" + query, active, refresh);

  async function change(command) {
    if (busy) return false;
    setBusy(true);
    setMessage(null);
    try {
      await api(url + "/calendar", { ...command, mutation: mutation() });
      setRefresh(value => value + 1);
      onChange();
      setMessage({ text: tr ? "Takvim kaydedildi. Etkilenen planlar sıraya alındı." : "Calendar saved. Affected plans were queued." });
      return true;
    } catch (problem) {
      setMessage({ error: true, text: problem.message });
      return false;
    } finally {
      setBusy(false);
    }
  }

  return <details className="memory-detail-panel memory-calendar" onToggle={event => setActive(event.currentTarget.open)}>
    <summary><CalendarClock size={17} aria-hidden="true"/><strong>{tr ? "İşletmenin kaynak takvimi" : "Farm resource calendar"}</strong><ChevronDown size={15} aria-hidden="true"/></summary>
    <p className="memory-muted">{tr ? "Buradaki saatler aynı işletmenin Saha onaylarında ve Sezon İkizi denetiminde kullanılır." : "These windows apply to fieldwork approvals and Season Twin reviews across the farm."}</p>
    {error && <p role="alert">{error}</p>}
    {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
    {active && !data && !error && <p role="status">{tr ? "Takvim okunuyor…" : "Loading calendar…"}</p>}
    {(data || range) && <form className="memory-calendar-controls" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      setRange({ from: String(form.get("from")), through: String(form.get("through")) });
    }}>
      <label>{tr ? "Başlangıç" : "From"}<input name="from" type="date" defaultValue={data?.from ?? range?.from} required/></label>
      <label>{tr ? "Bitiş" : "Through"}<input name="through" type="date" defaultValue={data?.through ?? range?.through} required/></label>
      <button type="submit" className="secondary">{tr ? "Tarihleri göster" : "Show dates"}</button>
      <label className="memory-checkbox" htmlFor={control}><input id={control} type="checkbox" checked={showHistory}
        onChange={event => setShowHistory(event.target.checked)}/>{tr ? "Kaldırılanlar" : "Include released"}</label>
    </form>}
    {data?.canManage && <form className="memory-calendar-form" onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const input = new FormData(form);
      const start = minutes(String(input.get("start")));
      const end = minutes(String(input.get("end")));
      if (start >= end) {
        setMessage({ error: true, text: tr ? "Bitiş saati başlangıçtan sonra olmalı." : "End time must be after the start." });
        return;
      }
      if (await change({ action: "create", window: { kind: input.get("kind"), name: input.get("name"),
        day: input.get("day"), reason: input.get("reason"), start, end } })) form.reset();
    }}>
      <label>{tr ? "Kaynak" : "Resource"}<select name="kind"><option value="equipment">{label(tr, "equipment")}</option>
        <option value="team">{label(tr, "team")}</option></select></label>
      <label>{tr ? "Saha planındaki ad" : "Name used in fieldwork"}<input name="name" maxLength={150} required placeholder={tr ? "Örn. Traktör 1" : "E.g. Tractor 1"}/></label>
      <label>{tr ? "Gün" : "Date"}<input type="date" name="day" defaultValue={data.from} required/></label>
      <label>{tr ? "Başlangıç saati" : "Start time"}<input type="time" name="start" defaultValue="08:00" required/></label>
      <label>{tr ? "Bitiş saati" : "End time"}<input type="time" name="end" defaultValue="10:00" required/></label>
      <label>{tr ? "Neden" : "Reason"}<select name="reason">
        {["maintenance", "unavailable", "reserved"].map(item => <option key={item} value={item}>{label(tr, item)}</option>)}
      </select></label>
      <button type="submit" className="secondary" disabled={busy}><Wrench size={15} aria-hidden="true"/>{tr ? "Uygunluk kaydı ekle" : "Add unavailable time"}</button>
    </form>}
    {data?.windows?.length > 0 ? <ul className="memory-source-list">
      {data.windows.map(item => <li key={item.id}>
        <div><strong>{item.name}</strong><small>{label(tr, item.kind)} · {label(tr, item.reason)}</small></div>
        <div>{item.day} · {time(item.start)}–{time(item.end)}{item.revokedAt && <small>{tr ? "Kaldırıldı" : "Released"} · {when(item.revokedAt, tr)}</small>}</div>
        {data.canManage && !item.revokedAt && (confirm === item.id ?
          <div className="decision-memory-actions"><button className="secondary" type="button" disabled={busy} onClick={async () => {
            if (await change({ action: "revoke", id: item.id })) setConfirm(null);
          }}>{tr ? "Aralığı kaldır" : "Release window"}</button>
          <button className="text-button" type="button" onClick={() => setConfirm(null)}>{tr ? "Vazgeç" : "Keep"}</button></div> :
          <button className="text-button" type="button" disabled={busy} onClick={() => setConfirm(item.id)}>
            <Link2 size={14} aria-hidden="true"/>{tr ? "Uygunluğu düzenle" : "Change availability"}
          </button>)}
      </li>)}
    </ul> : data && <p>{tr ? "Seçilen günlerde uygunluk kısıtı yok." : "There are no availability restrictions for these dates."}</p>}
    {data?.truncated && <p>{tr ? "İlk 400 kayıt gösteriliyor. Daha kısa bir aralık seç." : "Showing the first 400 entries. Select a shorter range."}</p>}
  </details>;
}

export function WorkspaceMemory({ url, refresh, tr, onNavigate }) {
  const [active, setActive] = useState(false);
  const [mode, setMode] = useState("review");
  const [search, setSearch] = useState("");
  const query = new URLSearchParams({ mode, ...(search && { search }) });
  const { data, error } = useMemoryRequest(url + "/workspace?" + query, active, refresh);
  return <details className="memory-detail-panel" onToggle={event => setActive(event.currentTarget.open)}>
    <summary><LayoutGrid size={17} aria-hidden="true"/><strong>{tr ? "İşletme genelinde kararlar" : "Decisions across the farm"}</strong><ChevronDown size={15} aria-hidden="true"/></summary>
    <form className="memory-calendar-controls" onSubmit={event => {
      event.preventDefault();
      const next = String(new FormData(event.currentTarget).get("parcel")).trim();
      setSearch(next);
    }}>
      <label>{tr ? "Parsel adı" : "Field name"}<input type="search" name="parcel" maxLength={90}/></label>
      <label>{tr ? "Görünüm" : "View"}<select value={mode} onChange={event => setMode(event.target.value)}>
        <option value="review">{tr ? "Dikkat isteyenler" : "Needs attention"}</option>
        <option value="watching">{tr ? "İzlenen planı olanlar" : "With active watches"}</option>
        <option value="queue">{tr ? "İşlem bekleyenler" : "With pending events"}</option>
        <option value="all">{tr ? "Tüm parseller" : "All fields"}</option>
      </select></label>
      <button type="submit" className="secondary">{tr ? "Ara" : "Search"}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {active && !data && !error && <p role="status">{tr ? "İşletme olayları okunuyor…" : "Loading farm events…"}</p>}
    {data?.fields?.length > 0 ? <ul className="memory-source-list">
      {data.fields.map(row => <li key={row.id}>
        <div><strong>{row.name}</strong><small>{row.tracks} {tr ? "izlenen plan" : "tracked plans"}</small></div>
        <div>
          {row.review > 0 && <span className="memory-tag" data-tone="warn">{row.review} {tr ? "inceleme" : "need review"}</span>}
          {row.conflicts > 0 && <span className="memory-tag" data-tone="warn">{row.conflicts} {tr ? "kaynak çakışması" : "resource conflicts"}</span>}
          {row.failed > 0 && <span className="memory-tag" data-tone="warn">{row.failed} {tr ? "işlenemedi" : "failed"}</span>}
          {row.queued > 0 && <span className="memory-tag">{row.queued} {tr ? "sırada" : "queued"}</span>}
          {row.latestCheck && <small>{tr ? "Son kaynak denetimi" : "Last resource check"} · {when(row.latestCheck, tr)}</small>}
          {row.oldestQueued && <small>{tr ? "İlk bekleyen olay" : "Oldest pending event"} · {when(row.oldestQueued, tr)}</small>}
        </div>
        <button type="button" className="text-button" onClick={() => onNavigate("intelligence", row.id, row.leadingTrack ?
          { metric: "decision-memory", analysis: row.leadingTrack } : {})}>
          {tr ? "Karar hafızasını aç" : "Open decision memory"} <ArrowUpRight size={13} aria-hidden="true"/>
        </button>
      </li>)}
    </ul> : data && <p>{tr ? "Bu görünümde parsel bulunamadı." : "No fields match this view."}</p>}
    {data?.truncated && <p className="memory-muted">{tr ? "İlk " : "Showing "}{data.fields.length} / {data.total} {tr ? "parsel gösteriliyor. Parsel adıyla daraltabilirsin." : "fields. Narrow the list by field name."}</p>}
  </details>;
}
