import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, ArrowUpRight, ChevronDown, GitCompareArrows, MapPin, ScanLine, ShieldCheck } from "lucide-react";
import { api } from "../../api";
import "./decision-region-memory.css";

const labels = {
  discovery: ["Discovery", "Discovery"],
  zone: ["Bölge İkizi", "Zone Twin"],
  context: ["Bağlam eklendi", "Context added"],
  review: ["Yeniden incele", "Review"],
  published: ["Yeni değerlendirme", "New assessment"],
  archived: ["Arşiv kaydı", "Archived"],
  unverified: ["Kaynak doğrulanamadı", "Source verification failed"],
  field_boundary_changed: ["Parsel sınırı değişti. Önceki bölge değerlendirmesi arşivde.", "The field boundary changed. The previous assessment is archived."],
  zone_boundary_retired: ["Bölge sınırı arşive alındı.", "The zone boundary was archived."],
  zone_boundary_replaced: ["Bölge sınırının yeni sürümü var. Önceki hesap arşive alındı.", "A new zone boundary replaced the one used by the archived assessment."],
  publication_integrity: ["Kayıt ve tekrarlanan hesap eşleşmedi. Kaynak incelemesi gerekiyor.", "The saved and replayed assessments disagree. Review the source record."],
  new_region_version: ["Değerlendirme, kendi dondurulmuş girdileriyle yeniden üretildi.", "The assessment was reproduced from its frozen inputs."],
  imagery_unverified: ["Görüntünün kapsam ve yöntem bilgisi eksik.", "Image coverage or method metadata is missing."],
  imagery_limited: ["Görüntü kalitesi karşılaştırma için yetersiz.", "Image quality is too limited for comparison."],
  parcel_image_needs_region_match: ["Parsel ölçeğindeki görüntü bağlam sağlar. Bölgede doğrulama gerekiyor.", "The field-scale image provides context. Verify it at zone scale."],
  imagery_method_changed: ["Yeni görüntünün sağlayıcısı, yöntemi veya çözünürlüğü farklı.", "The new image uses a different provider, method or resolution."],
  comparable_follow_up: ["Aynı yöntemle elde edilmiş, kapsaması yeterli yeni görüntü var.", "A new image with comparable processing and sufficient coverage is available."],
  matched_region_measurement: ["Hedef ve referans ölçümü bu bölgenin kayıtlı eşleşmesine ait.", "The paired target and reference measurement matches this region."],
  already_in_version: ["Olayın kaynağı değerlendirmede kullanılmış.", "The assessment already uses this source."],
  matched_zone_check: ["Bu bölge ve sezona ait saha kontrolü tamamlandı.", "A check was completed in this zone and season."],
  zone_input_added: ["Bu bölge ve sezona yeni bir saha girdisi eklendi.", "A field input was added to this zone and season."],
  zone_input_revised: ["Bu bölge ve sezondaki saha girdisinin yeni sürümü var.", "A field input in this zone and season has a new revision."],
  matched_discovery_check: ["Discovery bulgusuna bağlı saha kontrolü kaydedildi.", "A field check was recorded for this Discovery finding."],
  referenced_source_replaced: ["Değerlendirmede kullanılan kaynağın düzeltilmiş sürümü var.", "A corrected version of a source used in the assessment is available."],
  referenced_evidence_changed: ["Olay, değerlendirmede kayıtlı kanıtla eşleşiyor.", "The event matches saved assessment evidence."],
  field_profile_changed: ["Parsel profili güncellendi.", "The field profile was updated."],
  regional_weather_context: ["Meteoroloji kaydı bölgesel bağlam sağlıyor.", "The weather record provides regional context."],
  parcel_measurement_needs_match: ["Parselde ölçüm var. Bölgeyle eşleştirmek için konum veya yöntem bilgisi gerekiyor.", "A field measurement is available. Matching it to this region requires location or method metadata."],
  parcel_record_context: ["Parsel kaydı güncellendi. Bölge için destekleyici bağlam sağlar.", "The field record was updated and provides supporting context for this region."],
  open: ["Açık", "Open"],
  supported: ["Destekleniyor", "Supported"],
  weakened: ["Zayıfladı", "Weakened"],
  unresolved: ["Açıklama gerekli", "Unresolved"],
  context_only: ["Bağlam", "Context"],
  conflict: ["Çelişkili", "Conflicting"],
  needs_data: ["Ölçüm gerekli", "Data needed"],
  difference_observed: ["Fark gözlendi", "Difference observed"],
  root_deficit: ["Kök bölgesinde su açığı", "Root-zone water deficit"],
  excess_water: ["Fazla su", "Excess water"],
  weather: ["Meteoroloji", "Weather"],
  season: ["Sezon", "Season"],
  measurement: ["Eşli ölçüm", "Paired measurement"],
  record: ["İşletme kaydı", "Farm record"],
  check: ["Saha kontrolü", "Field check"],
  spatial: ["Bölge analizi", "Spatial analysis"],
  analysis: ["Uydu analizi", "Satellite analysis"],
  dataset: ["Araştırma verisi", "Research dataset"],
  input: ["Bölge girdisi", "Zone input"],
  case: ["Discovery bulgusu", "Discovery finding"],
};

function text(tr, key) {
  return labels[key]?.[tr ? 0 : 1] ?? key?.replaceAll("_", " ") ?? "—";
}

function date(tr, value, time = false) {
  const timestamp = new Date(value);
  if (!value || Number.isNaN(timestamp.getTime())) return "—";
  return new Intl.DateTimeFormat(tr ? "tr-TR" : "en-GB", {
    dateStyle: "medium",
    ...(time && { timeStyle: "short" }),
    timeZone: time ? "Europe/Istanbul" : "UTC",
  }).format(timestamp);
}

function coordinates(tr, pair) {
  const formatter = new Intl.NumberFormat(tr ? "tr-TR" : "en-GB", { maximumFractionDigits: 5 });
  return [pair[1], pair[0]].map(value => formatter.format(value)).join(" / ");
}

function Evidence({ links, tr }) {
  return <ul className="region-evidence">
    {links.map(link => <li key={link.type + link.id}>
      <span>{text(tr, link.type)}</span>
      <code title={link.id}>{link.id.slice(0, 12)}</code>
      {link.revision && <small title={link.revision}>{link.revision.slice(0, 16)}</small>}
    </li>)}
  </ul>;
}

function Version({ fieldId, item, label, onNavigate, tr, version }) {
  const [proof, setProof] = useState(null);
  const [busy, setBusy] = useState(false);
  const active = useRef(null);
  useEffect(() => () => active.current?.abort(), []);
  const t = (a, b) => tr ? a : b;
  async function replay() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setProof(null);
    setBusy(true);
    try {
      const zone = version.zone;
      const url = "v1/fields/" + fieldId + "/learning/zone-twins/" + zone.id + "/reasoning/runs/" + version.id +
        "/replay?" + new URLSearchParams({ boundary: zone.boundary, season: zone.season });
      const data = await api(url, undefined, "GET", { signal: controller.signal });
      if (!controller.signal.aborted) {
        setProof(data.replay?.valid
          ? { message: t("Dondurulmuş girdilerden aynı sonuç hesaplandı.", "The replay reproduced the saved result.") }
          : { error: true, message: t("Yeniden hesaplanan sonuç doğrulanamadı.", "The replay could not verify the result.") });
      }
    } catch (error) {
      if (!controller.signal.aborted) setProof({ error: true, message: error.message });
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      active.current = null;
    }
  }
  if (!version) return null;
  return <section className="region-version" aria-label={label}>
    <h5>{label}</h5>
    <dl>
      <div><dt>{t("Gözlem tarihi", "Observation date")}</dt><dd>{date(tr, version.day)}</dd></div>
      <div><dt>{t("Veri kesimi", "Data cutoff")}</dt><dd>{date(tr, version.cutoff, true)}</dd></div>
      <div><dt>{t("Kaynak özeti", "Input digest")}</dt><dd><code title={version.digest}>{version.digest.slice(0, 12)}</code></dd></div>
      <div><dt>{t("Sonuç özeti", "Result digest")}</dt><dd><code title={version.resultDigest}>{version.resultDigest.slice(0, 12)}</code></dd></div>
    </dl>
    {version.synthetic && <span className="region-sample">{t("Örnek veri", "Sample data")}</span>}
    {version.verified && <span className="region-verification"><ShieldCheck size={15}/>{t("Yeniden üretilebilir", "Reproducible")}</span>}
    {version.links.length > 0 && <details className="region-inputs">
      <summary>{t("Kullanılan kaynaklar", "Sources used")} ({version.links.length})</summary>
      <Evidence links={version.links} tr={tr}/>
    </details>}
    {item.domain === "discovery" && <button type="button" className="text-button" onClick={() => onNavigate("intelligence", fieldId,
      { metric: "discovery", analysis: item.subject, priorAnalysis: version.id })}>
      {t("Discovery sürümünü aç", "Open Discovery version")} <ArrowUpRight size={14}/>
    </button>}
    {version.zone && <button type="button" className="text-button" onClick={replay} disabled={busy}>
      {busy ? t("Hesaplanıyor…", "Replaying…") : t("Bölge hesabını yeniden doğrula", "Verify the zone calculation")}
    </button>}
    {proof && <p role={proof.error ? "alert" : "status"}>{proof.message}</p>}
  </section>;
}

function download(item) {
  const file = new Blob([JSON.stringify(item, null, 2)], { type: "application/json" });
  const href = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = href;
  link.download = "AgroMax-bolge-" + item.id.slice(0, 12) + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function ImageryEvidence({ quality, tr }) {
  if (!quality) return null;
  const percentage = quality.coverage == null ? null : new Intl.NumberFormat(tr ? "tr-TR" : "en-GB", {
    style: "percent", maximumFractionDigits: 0,
  }).format(quality.coverage);
  return <p className="region-memory-note">
    {[quality.provider, quality.method, quality.observed && date(tr, quality.observed),
      percentage && (tr ? "Geçerli görüntü alanı " : "Valid image coverage ") + percentage].filter(Boolean).join(" · ")}
  </p>;
}

function RegionCard({ item, geometry, retired, fieldId, onNavigate, onSource, tr }) {
  const t = (a, b) => tr ? a : b;
  const version = item.after ?? item.before;
  const control = item.control;
  const historical = item.state === "archived" || geometry !== item.geometry || retired.includes(version.zone?.boundary);
  return <article className="region-memory-card" data-state={item.state}>
    <div className="region-card-heading">
      <div>
        <small>{text(tr, item.domain)} · {date(tr, item.eventAt, true)}</small>
        <h4>{item.title}</h4>
      </div>
      <span>{text(tr, item.state)}</span>
    </div>
    <p>{text(tr, item.reason)}</p>
    <ImageryEvidence quality={item.sourceQuality} tr={tr}/>
    {historical && <p className="region-memory-note">{t("Önceki sınırın kaydı", "Previous boundary record")}</p>}
    {item.limitedSubjects && <p className="region-memory-note">{t("Bu olay için bölge taraması üst sınıra ulaştı.", "Region scanning reached its limit for this event.")}</p>}
    {control && !historical && <div className="region-control">
      <MapPin size={18}/>
      <div><small>{t("Bu sürümdeki saha kontrolü", "Field check in this version")}</small>
        <strong>{control.title[tr ? 0 : 1]}</strong>
        {control.instruction && <p>{control.instruction[tr ? 0 : 1]}</p>}
        {control.target && <small>{t("Hedef", "Target")} {coordinates(tr, control.target)}
          {control.reference && <> · {t("Referans", "Reference")} {coordinates(tr, control.reference)}</>}</small>}
      </div>
    </div>}
    {item.changes.length > 0 && <ul className="region-deltas">
      {item.changes.map(change => <li key={change.key}>
        <span>{change.title?.[tr ? 0 : 1] ?? text(tr, change.key)}</span>
        <small>{text(tr, change.before)} → <strong>{text(tr, change.after)}</strong></small>
      </li>)}
    </ul>}
    <details className="region-proof">
      <summary><GitCompareArrows size={16}/>{t("Hesap sürümleri ve kanıtlar", "Assessment versions and evidence")}<ChevronDown size={15}/></summary>
      {item.exact.length > 0 && <div className="region-exact">
        <small>{t("Olayla doğrudan eşleşen kaynak", "Evidence matched directly to the event")}</small>
        <Evidence links={item.exact} tr={tr}/>
      </div>}
      <div className="region-versions">
        {item.before && <Version key={item.before.id} {...{ fieldId, item, onNavigate, tr }}
          label={item.after ? t("Önceki değerlendirme", "Previous assessment") : t("Olay öncesindeki değerlendirme", "Assessment at event time")} version={item.before}/>}
        {item.after && <Version key={item.after.id} {...{ fieldId, item, onNavigate, tr }}
          label={t("Yayımlanan değerlendirme", "Published assessment")} version={item.after}/>}
      </div>
      <div className="region-proof-actions">
        {!historical && item.domain === "discovery" && version.patch && <button type="button" className="text-button"
          onClick={() => onNavigate("field-studio", fieldId, { view: "findings", analysis: item.subject })}>
          {t("Güncel Discovery haritasını aç", "Open the current Discovery map")} <ArrowUpRight size={14}/>
        </button>}
        <button type="button" className="text-button" onClick={() => onSource(item.event)}>{t("Kaynak olayı aç", "Open source event")} <ArrowUpRight size={14}/></button>
        <button type="button" className="text-button" onClick={() => download(item)}><ArrowDownToLine size={15}/>{t("Olay kaydını indir", "Download event record")}</button>
      </div>
    </details>
  </article>;
}

export default function DecisionRegionMemory({ url, tr, fieldId, revision, event, onClearEvent, onNavigate, onSource }) {
  const t = (a, b) => tr ? a : b;
  const root = useRef(null);
  const [open, setOpen] = useState(false);
  const [domain, setDomain] = useState("");
  const [state, setState] = useState("");
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const request = useRef(null);
  const query = new URLSearchParams(event ? { event } : { ...domain && { domain }, ...state && { state } }).toString();
  const endpoint = url + "/regions";
  const activeData = data?.query === query ? data : null;
  useEffect(() => {
    if (!event) return;
    root.current.open = true;
    root.current.scrollIntoView({ block: "nearest" });
  }, [event]);
  useEffect(() => {
    if (!open && !event) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    api(endpoint + "?" + query, undefined, "GET", { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setData({ query, ...value });
    }).catch(problem => {
      if (!controller.signal.aborted) setError(problem.message);
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => request.current?.abort();
  }, [endpoint, event, open, query, refresh, revision]);
  async function more() {
    if (!activeData?.next || busy) return;
    const controller = new AbortController();
    request.current = controller;
    const params = new URLSearchParams(query);
    params.set("before", activeData.next);
    setBusy(true);
    setError("");
    try {
      const next = await api(endpoint + "?" + params, undefined, "GET", { signal: controller.signal });
      if (!controller.signal.aborted) setData({ ...next, query, items: [...activeData.items, ...next.items],
        retiredBoundaries: [...new Set([...activeData.retiredBoundaries, ...next.retiredBoundaries])] });
    } catch (problem) {
      if (!controller.signal.aborted) setError(problem.message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <details ref={root} className="decision-region-memory" onToggle={action => setOpen(action.currentTarget.open)}>
    <summary><ScanLine size={21}/><span><strong>{t("Bölge kararları", "Regional decisions")}</strong>
      <small>{t("Discovery bulguları, Bölge İkizi ve eşli saha ölçümleri", "Discovery findings, Zone Twin and paired field measurements")}</small></span>
      <ChevronDown size={18}/>
    </summary>
    {open && <div className="region-memory-content">
      {event ? <button type="button" className="text-button" onClick={onClearEvent}>{t("Tüm bölge kararlarına dön", "Return to all regional decisions")}</button>
        : <div className="region-filters">
          <label>{t("Kaynak", "Source")}<select value={domain} onChange={event => setDomain(event.target.value)}>
            <option value="">{t("Tümü", "All sources")}</option>
            {["discovery", "zone"].map(key => <option key={key} value={key}>{text(tr, key)}</option>)}
          </select></label>
          <label>{t("Etki", "Impact")}<select value={state} onChange={event => setState(event.target.value)}>
            <option value="">{t("Tümü", "All impacts")}</option>
            {["review", "published", "context", "archived", "unverified"].map(key => <option key={key} value={key}>{text(tr, key)}</option>)}
          </select></label>
        </div>}
      {busy && <p role="status">{t("Bölge kayıtları okunuyor…", "Loading regional history…")}</p>}
      {error && <div className="region-retry"><p role="alert">{error}</p><button type="button" className="secondary"
        onClick={() => setRefresh(value => value + 1)}>{t("Tekrar dene", "Try again")}</button></div>}
      {!busy && !error && !activeData?.items?.length && <p>{t("Bu seçimde işlenmiş bölge olayı yok.", "No processed regional events match this selection.")}</p>}
      {activeData?.items?.map(item => <RegionCard key={item.id} geometry={activeData.geometry}
        retired={activeData.retiredBoundaries} {...{ item, fieldId, onNavigate, onSource, tr }}/>)}
      {activeData?.next && <button type="button" className="secondary" onClick={more} disabled={busy}>{t("Daha eski kayıtlar", "Older records")}</button>}
    </div>}
  </details>;
}
