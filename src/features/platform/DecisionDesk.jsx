import { currencyFormatter } from "../../i18n/currency.js";
import { useEffect, useState } from "react";
import { ArrowUpRight, ClipboardCheck, Download, GitCompare, Layers3, Waves } from "lucide-react";
import { api } from "../../api";
import { getLocale } from "../../i18n/locale";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import "./decision-desk.css";

const root = "v1/collaboration";
const t = (tr, en) => getLocale() === "tr" ? tr : en;
const num = (value, digits = 2) => typeof value === "number" && Number.isFinite(value)
  ? new Intl.NumberFormat(getLocale(), { maximumFractionDigits: digits }).format(value) : "—";
const money = value => value == null ? "—" : currencyFormatter(getLocale(), { currency: "TRY" }).format(value / 100);
const textDate = value => value ? new Date(value).toLocaleDateString(getLocale(), { timeZone: "Europe/Istanbul" }) : "—";
const labels = () => ({ reviewed: t("Doğrulama tamamlandı", "Checks completed"),
  needs_data: t("Girdi bekleniyor", "Evidence needed"), needs_review: t("Saha incelemesi gerekli", "Field review needed"),
  needs_refresh: t("Arşiv kaydı", "Archived record"), verified: t("Kontrol geçti", "Verified"),
  recomputed: t("Hesap düzeltildi", "Recomputed"), withheld: t("Sonuç bekletildi", "Withheld") });

function useDecision(path, revision) {
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api(path, undefined, "GET", { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setState({ path, data }); })
      .catch(error => { if (!controller.signal.aborted) setState({ path, error: error.message }); });
    return () => controller.abort();
  }, [path, revision]);
  if (state?.path === path) return state;
  if (path && state?.data && state.path.split("?")[0] === path.split("?")[0])
    return { data: { ...state.data, options: null }, pending: true };
  return null;
}

function downloadDecision(record) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(record, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "agromax-karar-" + record.id + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Delta({ comparison, previous }) {
  if (!comparison) return null;
  const rows = [
    [t("Sulama suyu", "Irrigation water"), "volumeM3", value => num(value) + " m³"],
    [t("Model stres günleri", "Modeled stress days"), "stressDays", value => num(value)],
    [t("Tahmini su maliyeti", "Estimated water cost"), "costMinor", money],
  ];
  return <div className="dc-table"><table><caption>{t("Aynı dönem ve başlangıç koşulları", "Same period and starting conditions")} · {textDate(comparison.from)} – {textDate(comparison.to)}</caption>
    <thead><tr><th scope="col">{t("Göstergeler", "Metrics")}</th><th scope="col">{comparison.baseline.name}</th>
      <th scope="col">{comparison.alternative.name}</th><th scope="col">{t("Alternatif − kayıtlı", "Alternative − recorded")}</th>
      {previous && <th scope="col">{t("Önceki hesap farkı", "Previous recorded difference")}</th>}</tr></thead>
    <tbody>{rows.map(([label, key, format]) => <tr key={key}><th scope="row">{label}</th><td>{format(comparison.baseline[key])}</td>
      <td>{format(comparison.alternative[key])}</td><td>{format(comparison.difference[key])}</td>
      {previous && <td>{format(previous.difference[key])}</td>}</tr>)}</tbody></table></div>;
}

function PlanTable({ options }) {
  return <div className="dc-table"><table><thead><tr><th scope="col">{t("Ek sulama günü", "Additional irrigation date")}</th>
    <th scope="col">{t("Su", "Water")}</th><th scope="col">{t("Maliyet", "Cost")}</th>
    <th scope="col">{t("Stresli gün", "Stress days")}</th><th scope="col">{t("Son açık", "Final deficit")}</th></tr></thead>
    <tbody>{options.map(plan => <tr key={plan.id}><th scope="row">{plan.date ? textDate(plan.date) : t("Ek sulama yok", "No additional irrigation")}
      {plan.date && " · " + num(plan.depthMm) + " mm"}</th><td>{num(plan.volumeM3)} m³</td><td>{money(plan.costMinor)}</td>
      <td>{num(plan.stressDays)}</td><td>{num(plan.finalDepletionMm)} mm{!plan.feasible && " · " + t("Parsel sınırını aşıyor", "Exceeds field limits")}</td></tr>)}</tbody></table></div>;
}

function Budget({ fields }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(""); setResult(null);
    try {
      setResult(await api(root + "/budget", { fields: form.getAll("fields"), waterM3: Number(form.get("water")),
        budgetMinor: Math.round(100 * Number(form.get("cost"))), depthMm: Number(form.get("depth")) }));
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <details className="dc-detail"><summary>{t("Parseller arasında su ve bütçe dağıtımı", "Allocate water and budget across fields")}</summary>
    <form onSubmit={submit} className="dc-form">
      <fieldset><legend>{t("En az 2, en fazla 20 parsel", "Choose 2 to 20 fields")}</legend>
        {fields.filter(field => field.geometry).map(field => <label key={field.id} className="dc-check">
          <input type="checkbox" name="fields" value={field.id} />{field.name}</label>)}
      </fieldset>
      <div className="dc-inputs">
        <label>{t("Su sınırı (m³)", "Water limit (m³)")}<input name="water" type="number" step="0.01" min="0" required /></label>
        <label>{t("Bütçe sınırı (₺)", "Budget limit (TRY)")}<input name="cost" type="number" step="0.01" min="0" required /></label>
        <label>{t("Denenecek ek su (mm)", "Trial irrigation (mm)")}<input name="depth" type="number" step="0.1" min="0" max="60" required /></label>
        <button className="primary" disabled={busy}>{busy ? t("Hesaplanıyor…", "Calculating…") : t("Dağıtımı karşılaştır", "Compare allocation")}</button>
      </div>
    </form>
    {error && <p role="alert">{error}</p>}
    {result && <div aria-live="polite">
      {result.complete ? <p>{textDate(result.fields[0].from)} – {textDate(result.fields[0].through)} · {t("Araştırma senaryosu", "Research scenario")}</p> :
        <p>{t("Ortak tarih aralığı ve veri türü bütün seçili parsellerde doğrulanmalı.", "Every selected field needs a compatible time window and data origin.")}</p>}
      {result.excluded.map(item => <p key={item.field}>{item.name} · {item.reason === "SOURCE_CONFLICT" ? t("Kaynak çelişkisi", "Conflicting sources")
        : t("Güncel karar kaydı ve yedi günlük hava girdisi gerekli", "Current decision and a seven-day weather window required")}</p>)}
      {result.result?.truncated && <p>{t("Kısmi tarama · Hesap sınırına kadar bulunan seçenekler", "Partial search · options found within the search limit")}</p>}
      {result.result && !result.result.best && <p>{t("Girilen sınırları karşılayan dağıtım bulunamadı.", "No allocation meets the entered limits.")}</p>}
      {result.result?.best && <section className="dc-callout">
        <strong>{num(result.result.best.volumeM3)} m³ · {money(result.result.best.costMinor)} · {num(result.result.best.stressDays)} {t("parsel-gün stres", "field-days of stress")}</strong>
        <ul>{result.result.best.plans.map(({ field, option }) => <li key={field}>{result.fields.find(item => item.field === field)?.name} ·
          {option.date ? " " + textDate(option.date) + " · " + num(option.depthMm) + " mm" : " " + t("Ek sulama yok", "No additional irrigation")}</li>)}</ul>
      </section>}
    </div>}
  </details>;
}

function Daily({ fields, revision, onNavigate }) {
  const state = useDecision(root + "/daily", revision);
  return <section className="dc-desk" aria-label={t("Günün saha öncelikleri", "Today’s field priorities")}>
    <header className="dc-heading"><Waves size={22} aria-hidden="true" /><div><h2>{t("Bugün tarlalarda", "Today in your fields")}</h2>
      <p>{state?.data && textDate(state.data.day) + " · " + state.data.current + "/" + state.data.total + " " + t("güncel değerlendirme", "current decisions")}</p></div></header>
    {state?.error && <p role="alert">{state.error}</p>}
    {!state && <p role="status">{t("Öncelikler yükleniyor…", "Loading priorities…")}</p>}
    {state?.data?.truncated && <p>{t("İlk 250 parsel kapsama alındı.", "The first 250 fields are included.")}</p>}
    {state?.data && !state.data.priorities.length && <p>{t("Günün listesi için güncel saha değerlendirmesi bekleniyor.", "Current field decisions are needed for today’s list.")}</p>}
    <div className="dc-priorities">{state?.data?.priorities.map(item => <article key={item.id}>
      <small>{item.name}</small><strong>{item.review.recommendation.title}</strong><p>{item.review.recommendation.reason}</p>
      <button className="text-button" onClick={() => onNavigate("intelligence", item.field, { decision: item.id })}>{t("Kararı aç", "Open decision")} <ArrowUpRight size={15} /></button>
    </article>)}</div>
    {fields.filter(field => field.geometry).length > 1 && <Budget fields={fields} />}
  </section>;
}

export default function DecisionDesk({ page, fields, fieldId, decisionId, reveal, connected = true, canWrite, onNavigate }) {
  const revision = useWorkspaceSync();
  const [opened, setOpened] = useState(!!decisionId || reveal === true);
  const [experiment, setExperiment] = useState(null);
  useEffect(() => { if (decisionId || reveal) setOpened(true); }, [decisionId, reveal]);
  const field = fields.find(item => item.id === fieldId);
  const path = connected && opened && field && page !== "overview" ? root + "/fields/" + field.id + (decisionId ? "/" + decisionId : "") +
    (experiment ? "?depth=" + experiment.depth + "&rain=" + experiment.rain : "") : null;
  const state = useDecision(path, revision);
  const record = state?.data?.decision;
  if (page === "overview") return <Daily fields={fields} revision={revision} onNavigate={onNavigate} />;
  if (!field) return null;
  const recommendation = record?.recommendation;
  const measurement = record?.review?.measurement;
  const current = record?.current && record?.replayVerified && !record?.synthetic;
  const reviewLabels = labels();
  return <details className="dc-desk dc-panel" open={opened} onToggle={event => setOpened(event.currentTarget.open)} id="shared-field-decision">
    <summary className="dc-heading"><span className="dc-emblem"><Layers3 size={21} aria-hidden="true" /></span><span className="dc-summary-copy">
      <strong>{t("Ortak tarla kararı", "Shared field decision")}</strong><small>{field.name}</small></span>
      <span className="dc-summary-label">{opened ? t("Kapat", "Close") : t("Kararı incele", "Review decision")}</span></summary>
    {!connected && <p className="dc-callout">{t("Ortak karar kayıtları, araştırma pilotunun etkin olduğu işletme çalışma alanında görünür.", "Shared decisions appear in workspaces with the research pilot enabled.")}</p>}
    {connected && !state && opened && <p role="status">{t("Karar kaydı yükleniyor…", "Loading the decision…")}</p>}
    {state?.error && <p role="alert">{state.error}</p>}
    {state?.data && !record && <div className="dc-callout"><p>{t("Bu sınır için henüz ortak pilot kararı bulunmuyor.", "There is no shared pilot decision for this boundary yet.")}</p>
      {page !== "terra-brain" && <button className="text-button" onClick={() => onNavigate("terra-brain", field.id)}>{t("Araştırma ve girdileri aç", "Open research and inputs")}</button>}</div>}
    {record && <>
      <div className="dc-callout dc-verdict" data-state={record.state}>
        <small>{record.synthetic ? t("Örnek veri", "Sample data") : record.current ? reviewLabels[record.state] : t("Arşiv kaydı", "Archived record")} · {textDate(record.issuedAt)} · {record.season}</small>
        <h3>{recommendation.title}</h3><p>{recommendation.reason}</p>
        {record.review && !record.replayVerified && <p>{t("Bu kaydın hesap özeti doğrulanamadı.", "This calculation could not be reproduced.")}</p>}
        {record.replayVerified && <span className="dc-status"><ClipboardCheck size={15}/>{t("Sürüm ve hesap yeniden doğrulandı", "Version and calculation reproduced")}</span>}
        {record.state === "needs_review" && <p>{t("Kaynak çelişkisi çözülene kadar model sonucunu saha kararı olarak kullanma.", "Resolve the source conflict before using this model result in a field decision.")}</p>}
      </div>
      {record.review?.crossSignal && <p>
        {t("Uydu gerilemesi ve kök profili birlikte okundu.", "Canopy decline was reviewed alongside root-zone measurements.")}
        {" "}{record.review.crossSignal.code === "cover_decline_root_below_threshold"
          ? t("Ölçülen kök su açığı inceleme eşiğinin altında. Örtüdeki düşüşün nedeni saha kontrolüyle araştırılmalı.",
              "Measured root depletion is below the review threshold. Investigate the canopy decline in the field.")
          : t("Ölçülen kök su açığı inceleme eşiğine ulaşmış.", "Measured root depletion has reached the review threshold.")}
      </p>}
      {!!record.missing.length && <ul className="dc-missing">{record.missing.map(item => <li key={item}>{item}</li>)}</ul>}
      <Delta comparison={record.comparison} previous={record.previous?.comparison?.from === record.comparison?.from &&
        record.previous?.comparison?.to === record.comparison?.to ? record.previous?.comparison : null} />
      {record.previous && <p>{t("Önceki değerlendirme", "Previous evaluation")} · {textDate(record.previous.issuedAt)} ·
        {" "}{record.previous.recommendation?.title ?? t("Önceki hesap", "Previous calculation")}
        {(record.review?.future?.id ?? null) !== (record.previous.future?.id ?? null) && " · " + t("Hava tahmini sürümü değişti", "Forecast version changed")}
      </p>}
      {!!record.forecastChange.length && <ul>{record.forecastChange.map(item => <li key={item.date}>
        {textDate(item.date)} · {t("Aynı hedef günün su açığı", "Same target-day water deficit")} {num(item.beforeMm)} → {num(item.afterMm)} mm
      </li>)}</ul>}
      {record.outlook.some(row => row.physicalMm !== null) && <div className="dc-outlook" aria-label={t("Modelin su açığı tahminleri", "Modeled water deficit forecasts")}>
        {record.outlook.map(row => <article key={row.horizon}><small>{row.horizon} {t("gün sonra", "days ahead")}</small>
          <strong>{row.physicalMm === null ? "—" : num(row.physicalMm) + " mm"}</strong>
          {row.sensitivity && <small>{t("ET₀ duyarlılığı", "ET₀ sensitivity")} {num(row.sensitivity.minMm)}–{num(row.sensitivity.maxMm)} mm</small>}</article>)}</div>}
      <div className="dc-actions">
        {canWrite && current && measurement && <button className="secondary" onClick={() =>
          onNavigate("assistant", field.id, { assistantAction: "task", assistantDecision: record.id, taskName: recommendation.title + (measurement.depthCm ? " · " + num(measurement.depthCm) + " cm" : "") })}>
          <ClipboardCheck size={16} />{t("Saha görevi hazırla", "Prepare a field task")}</button>}
        {measurement?.region && <button className="secondary" onClick={() => onNavigate("intelligence", field.id,
          { decision: record.id, metric: "decision-area", analysis: measurement.region.job, region: String(measurement.region.id) })}>{t("İşaretli alanı aç", "Open marked area")}</button>}
        <button className="secondary" onClick={() => downloadDecision(record)}><Download size={16}/>{t("Karar kaydını indir", "Download decision record")}</button>
      </div>
      {record.review?.future && record.state !== "needs_review" && <details className="dc-detail"><summary><GitCompare size={16}/>{t("Gelecek yedi günde iki sulama zamanı dene", "Compare irrigation dates in the next seven days")}</summary>
        <form className="dc-inputs" onSubmit={event => { event.preventDefault(); const form = new FormData(event.currentTarget);
          setExperiment({ depth: Number(form.get("depth")), rain: Number(form.get("rain")) }); }}>
          <label>{t("Denenecek ek su (mm)", "Trial irrigation (mm)")}<input name="depth" type="number" min="0" max="60" step="0.1" required /></label>
          <label>{t("Tahmindeki etkin yağış (%)", "Effective forecast rain (%)")}<input name="rain" type="number" min="0" max="150" defaultValue="100" required /></label>
          <button className="secondary" disabled={state.pending}>{t("Zamanları karşılaştır", "Compare dates")}</button></form>
        {state.data.options ? <><p>{t("Arşivlenen etkin yağışın", "Share of archived effective rain")} {num(state.data.options.rainPercent)}%</p>
          <PlanTable options={state.data.options.options}/></> : state.pending ? <p role="status">{t("Senaryolar hesaplanıyor…", "Calculating scenarios…")}</p>
          : experiment && <p>{t("Bu çalışmanın yedi günlük hava girdisi veya yeniden oynatma denetimi eksik.", "The seven-day forecast or replay verification is unavailable.")}</p>}
      </details>}
      <details className="dc-detail"><summary>{t("Denetim, kaynaklar ve önceki kararlar", "Checks, evidence and previous decisions")}</summary>
        {record.review?.trace.map(row => <p key={row.run}>{reviewLabels[row.state]} · <code>{row.run}</code>{row.reason && " · " + row.reason}</p>)}
        <ul className="dc-source-list">{record.sources.map(item => <li key={item.id}>{item.source ?? item.kind} · {textDate(item.availableAt)}
          <code>{item.id} / {item.digest}</code></li>)}</ul>
        {record.history.map(item => <button key={item.id} className="text-button" onClick={() => onNavigate(page, field.id, { decision: item.id })}>
          {textDate(item.issuedAt)} · {item.season} · {item.geometry === record.geometry ? t("Aynı sınır", "Same boundary") : t("Önceki sınır", "Previous boundary")} <ArrowUpRight size={14}/></button>)}
        {decisionId && <button className="text-button" onClick={() => onNavigate(page, field.id)}>{t("En yeni kaydı aç", "Open latest record")}</button>}
      </details>
      <details className="dc-detail"><summary>{t("Saha sonucu ve model değerlendirmesi", "Field outcome and model evaluation")}</summary>
        {record.outcomes.length ? <ul>{record.outcomes.map(item => <li key={item.id}>{item.horizon} {t("gün", "days")} ·
          {" "}{t("ölçülen", "observed")} {num(item.result.observedMm)} mm · {t("hesaplanan", "modeled")} {num(item.result.physicalMm)} mm ·
          {" "}{t("mutlak hata", "absolute error")} {num(Math.abs(item.result.observedMm - item.result.physicalMm))} mm</li>)}</ul>
          : <p>{t("Bu tahminle eşleşen saha ölçümü henüz yok.", "No field measurement has matched this forecast yet.")}</p>}
        {record.benchmark ? <div className="dc-table"><table><caption>{t("Karar tarihindeki bağımsız model sınaması (MAE, mm)", "Held-out comparison as of the decision (MAE, mm)")}</caption>
          <thead><tr><th>{t("Ufuk", "Horizon")}</th><th>{t("Fiziksel", "Physical")}</th><th>{t("Sabit referans", "Persistence")}</th><th>{t("Aday", "Candidate")}</th><th>{t("Örnek", "Observations")}</th><th>{t("Kapsama", "Coverage")}</th></tr></thead>
          <tbody>{record.benchmark.results.map(item => <tr key={item.horizon}><th scope="row">{item.horizon} {t("gün", "days")}</th>
            <td>{num(item.physical?.maeMm)}</td><td>{num(item.persistence?.maeMm)}</td><td>{num(item.candidate?.maeMm)}</td>
            <td>{item.physical?.samples ?? item.physical?.count ?? "—"}</td><td>{item.interval?.independentCoverage != null ? num(item.interval.independentCoverage * 100) + "%" : "—"}</td></tr>)}</tbody></table></div>
          : <p>{t("Bu karar tarihinde tamamlanmış bağımsız sınama kaydı yok.", "No completed held-out evaluation existed at the decision date.")}</p>}
      </details>
    </>}
  </details>;
}
