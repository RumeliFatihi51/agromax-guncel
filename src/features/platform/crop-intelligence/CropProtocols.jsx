import { useState } from "react";
import { ArrowUpRight, ClipboardCheck, Download, FlaskConical } from "lucide-react";
import ResearchEvidence from "./ResearchEvidence";
import { apiBinary } from "../../../api";
import { cropLabel, describeDate, format, moveDay, reasonLabel, root, saveDownload, statusLabel, text } from "./presentation";
import { useCropMutation, useCropQuery } from "./queries";

function DesignForm({ catalog, day, onCreated }) {
  const { post, working, failure } = useCropMutation();
  return <form className="crop-form" onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    post(root, {
      profile: data.get("profile"), title: data.get("title"), calibrationThrough: data.get("calibration"),
      validationFrom: data.get("from"), validationThrough: data.get("through"),
      surveyProtocol: data.get("survey"), assessor: data.get("assessor"), scope: data.get("scope"),
      acceptance: {
        maximumMaeMm: Number(data.get("mae")), maximumAbsoluteBiasMm: Number(data.get("bias")),
        minimumImprovementFraction: Number(data.get("improve")) / 100, maxGroupRegressionMm: Number(data.get("regress")),
      },
      evidenceUsePermission: data.get("permission") === "on",
    }, value => onCreated(value.protocol.id));
  }}>
    <div className="crop-columns">
      <label>{text("Araştırma adı", "Study name")}<input name="title" minLength={5} maxLength={100} required/></label>
      <label>{text("Ürün profili", "Crop profile")}<select name="profile" required>
        {catalog.map(entry => <option key={entry.id} value={entry.id}>{cropLabel(entry.id)}</option>)}
      </select></label>
      <label>{text("Uzman / inceleme sorumlusu", "Expert / review owner")}<input name="assessor" minLength={3} maxLength={120} required/></label>
    </div>
    <div className="crop-columns">
      <label>{text("Son kalibrasyon günü", "Last calibration date")}<input name="calibration" type="date" required max={moveDay(day, -1)}/></label>
      <label>{text("İleri sınama başlangıcı", "Forward validation begins")}<input name="from" type="date" required min={moveDay(day, 1)}/></label>
      <label>{text("İleri sınama bitişi", "Forward validation ends")}<input name="through" type="date" required min={moveDay(day, 1)}/></label>
    </div>
    <div className="crop-split">
      <label>{text("Örnekleme protokolünün adı", "Sampling protocol name")}<input name="survey" minLength={8} maxLength={160} required/>
        <small>{text("Aynı adı en az üç noktadan alınan kök ölçümüne yaz.", "Use the same name on the survey of at least three root-zone sites.")}</small></label>
      <label>{text("Bölge, toprak ve yetiştirme kapsamı", "Region, soil and crop management scope")}<textarea name="scope" minLength={8} maxLength={400} required/></label>
    </div>
    <fieldset className="crop-plan">
      <legend>{text("Uzmanın sonuçlar görülmeden belirlediği sınırlar", "Limits the expert sets before seeing results")}</legend>
      <div className="crop-columns crop-four">
        <label>{text("En çok ortalama hata (mm)", "Max mean error (mm)")}<input name="mae" type="number" min=".1" max="60" step=".1" required/></label>
        <label>{text("En çok sistematik hata (mm)", "Max absolute bias (mm)")}<input name="bias" type="number" min=".1" max="30" step=".1" required/></label>
        <label>{text("Referansa göre en az iyileşme (%)", "Min improvement over baseline (%)")}<input name="improve" type="number" min="5" max="50" required/></label>
        <label>{text("Alt grup hata artışı (mm)", "Max subgroup regression (mm)")}<input name="regress" type="number" min="0" max="8" step=".1" required/></label>
      </div>
    </fieldset>
    <label className="crop-checkbox"><input name="permission" type="checkbox" required/>
      {text("Saha verilerini kullanma iznim var. Ölçütleri sonuçlar görülmeden kaydediyorum.",
        "I have permission to use field data. I am registering the limits before seeing results.")}</label>
    <button className="crop-primary" type="submit" disabled={working}>{text("Araştırma protokolünü kilitle", "Lock research protocol")}</button>
    {failure && <p role="alert" className="crop-error">{failure}</p>}
  </form>;
}

const metricLabels = {
  candidate: ["Öğrenen aday", "Learned candidate"],
  physical: ["Fiziksel yöntem", "Physical baseline"],
  persistence: ["Son ölçüm sabit", "Persistence baseline"],
};
function ErrorBars({ horizon }) {
  const entries = Object.entries(horizon.models);
  const ceiling = Math.max(1, ...entries.map(([, row]) => row?.maeMm ?? 0));
  return <div className="crop-bar-chart">{entries.map(([model, row]) => <div key={model}>
    <span>{text(...metricLabels[model])}</span>
    <div className="crop-bar-track" aria-hidden="true"><i className={"crop-bar-" + model} style={{ width: (row ? row.maeMm / ceiling * 100 : 0) + "%" }}/></div>
    <b>{format(row?.maeMm)}{row && " mm"}</b>
  </div>)}</div>;
}

function ValidationMetrics({ review }) {
  const { summary, drift, total } = review;
  const [selected, setSelected] = useState(1);
  const horizon = summary.reports.find(item => item.horizon === selected) ?? summary.reports[0];
  const subgroups = horizon.subgroups.filter(item => item.samples > 0);
  return <div className="crop-review-results">
    <div className="crop-section-line">
      <div><h5>{text("Bağımsız saha karşılaştırması", "Independent field comparison")}</h5>
        <p>{describeDate(summary.through, "long")} · {total} {text("kayıtlı tahmin", "recorded forecasts")} · {statusLabel(summary.status)}</p></div>
      <div className="crop-segment" role="group" aria-label={text("Sınama ufku", "Validation horizon")}>
        {summary.reports.map(item => <button type="button" aria-pressed={selected === item.horizon} key={item.horizon} onClick={() => setSelected(item.horizon)}>
          {item.horizon} {text("gün", "day")}
        </button>)}
      </div>
    </div>
    <div className="crop-columns">
      {[[text("Saha eşleşmesi", "Field matches"), horizon.samples], [text("Parsel-sezon", "Field-seasons"), horizon.fieldSeasons],
        [text("Bağımsız blok", "Independent blocks"), horizon.independentBlocks]].map(([label, value]) =>
        <article className="crop-metric" key={label}><h5>{label}</h5><strong>{format(value, 0)}</strong></article>)}
    </div>
    <figure className="crop-chart">
      <figcaption>{text("Ortalama mutlak hata", "Mean absolute error")}</figcaption>
      <ErrorBars horizon={horizon}/>
      <p>{text("Sistematik hata", "Bias")} {format(horizon.models.candidate?.biasMm)} mm</p>
    </figure>
    {!!horizon.reasons.length && <ul className="crop-reasons">{horizon.reasons.map(code => <li key={code}>{reasonLabel(code)}</li>)}</ul>}
    <details><summary>{text("Alt gruplar, kapsam ve dışarıda kalan kayıtlar", "Subgroups, coverage and exclusions")}</summary>
      <p>{text("Ölçümlerin ET₀ duyarlılık aralığında kalan payı", "Share of outcomes inside the ET₀ sensitivity range")}{" "}
        {horizon.etSensitivityCoverage === null ? "—" : "%" + format(horizon.etSensitivityCoverage * 100)}.</p>
      <p>{text("Yeniden eşleştirilecek veya eksik", "Pending refresh or missing")} · {summary.missing}</p>
      {horizon.intervalAudit && <p>
        {text("%80 aralığın bağımsız kapsam denetimi", "Independent check of the 80% range")}:{" "}
        {horizon.intervalAudit.coverage === null ?
          text("Ayrı bloklarda ileri sezon ölçümleri bekleniyor.", "Waiting for later-season observations in separate blocks.") :
          `${format(horizon.intervalAudit.coverage * 100)}% · ${format(horizon.intervalAudit.averageWidthMm)} mm`}
      </p>}
      {!!Object.keys(summary.excluded).length && <ul>{Object.entries(summary.excluded).map(([code, count]) =>
        <li key={code}>{reasonLabel(code)} · {count}</li>)}</ul>}
      {subgroups.length > 0 && <div className="crop-table-wrap"><table><thead><tr>
        <th>{text("Koşul", "Condition")}</th><th>{text("Ölçüm", "Matches")}</th><th>{text("Aday hatası", "Candidate error")}</th>
        <th>{text("Durum", "Status")}</th></tr></thead><tbody>{subgroups.map(item =>
        <tr key={item.key}><td>{reasonLabel(item.key)}</td><td>{item.samples}</td><td>{format(item.models.candidate?.maeMm)} mm</td>
          <td>{statusLabel(item.status)}</td></tr>)}</tbody></table></div>}
      <p>{text("Yakın dönem hata takibi", "Recent error monitoring")} · {statusLabel(drift.status)}
        {drift.deltaMaeMm !== null && <> · {format(drift.deltaMaeMm)} mm</>}</p>
    </details>
  </div>;
}

function SavedDecisions({ endpoint, reports, decisions, onChanged }) {
  const [report, setReport] = useState("");
  const [error, setError] = useState("");
  const { post, working, failure } = useCropMutation();
  const loaded = useCropQuery(report ? endpoint + "/reports/" + report : null);
  const current = loaded.data?.saved;
  async function download() {
    try {
      const data = await apiBinary(endpoint + "/reports/" + report + "/csv");
      saveDownload("agromax-urun-sinamasi.csv", data, "text/csv");
    } catch (e) { setError(e.message); }
  }
  if (!reports.length) return null;
  return <details className="crop-review-archive"><summary>{text("Arşiv ve uzman kararları", "Report archive and expert decisions")}</summary>
    <label>{text("Saklanan rapor", "Saved report")}<select value={report} onChange={event => { setReport(event.target.value); setError(""); }}>
      <option value="">{text("Rapor seç", "Select report")}</option>
      {reports.map(item => <option key={item.id} value={item.id}>v{item.revision} · {describeDate(item.through)} · {statusLabel(item.status)}</option>)}
    </select></label>
    {(loaded.error || error) && <p role="alert" className="crop-error">{loaded.error?.message || error}</p>}
    {current && <>
      <div className="crop-actions">
        <button type="button" className="crop-soft" onClick={download}><Download size={16}/> CSV</button>
        <button type="button" className="crop-soft" onClick={() => saveDownload("agromax-arastirma-raporu.json", JSON.stringify(current, null, 2))}>
          <Download size={16}/> JSON
        </button>
      </div>
      <ValidationMetrics review={current.report}/>
      <ResearchEvidence key={current.id} path={endpoint+"/reports/"+current.id+"/evidence"} mode="validation"/>
      <form className="crop-form" onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        post(endpoint + "/decisions", { report: current.id, expected: current.digest, previous: decisions[0]?.id ?? null,
          action: form.get("action"), reason: form.get("reason") }, onChanged);
      }}>
        <label>{text("Uzman kararı", "Expert decision")}<select name="action">
          <option value="pause">{text("Araştırmayı duraklat", "Pause study")}</option>
          <option value="reject">{text("Gerekçeyle reddet", "Reject with a reason")}</option>
          <option value="endorse_research" disabled={current.report.summary.status !== "qualified_for_review"}>
            {text("Araştırma sonucu olarak onayla", "Endorse as research")}
          </option>
        </select></label>
        <label>{text("Karar gerekçesi", "Decision rationale")}<textarea name="reason" minLength={12} maxLength={600} required/></label>
        <button type="submit" className="crop-primary" disabled={working}>{text("Kararı kaydet", "Record decision")}</button>
      </form>
    </>}
    {failure && <p role="alert" className="crop-error">{failure}</p>}
    {!!decisions.length && <ul>{decisions.map(item =>
      <li key={item.id}><strong>{statusLabel(item.action)}</strong> · {describeDate(item.createdAt, "time")} · {item.reason}</li>)}</ul>}
  </details>;
}

function StudyDesk({ studyId, onNavigate }) {
  const endpoint = root + "/" + studyId;
  const detail = useCropQuery(endpoint);
  const live = useCropQuery(endpoint + "/reports");
  const [fitOutput, setFitOutput] = useState(null);
  const [saved, setSaved] = useState(null);
  const { post, working, failure } = useCropMutation();
  const study = detail.data?.study;
  const review = live.data?.review;
  const fit = study?.fit ?? fitOutput;
  const refresh = () => { detail.retry(); live.retry(); };
  return <section className="crop-task">
    {(detail.error || live.error || failure) && <p role="alert" className="crop-error">{detail.error?.message || live.error?.message || failure}</p>}
    {!study && !detail.error && <p role="status">{text("Protokol okunuyor…", "Loading protocol…")}</p>}
    {study && <>
      <header className="crop-heading"><ClipboardCheck size={20}/><div><h4>{study.design.title}</h4>
        <p>{cropLabel(study.design.profile)} · {describeDate(study.design.validationFrom, "long")} – {describeDate(study.design.validationThrough, "long")}</p></div></header>
      <details><summary>{text("Kilitli araştırma koşulları", "Locked research conditions")}</summary><dl className="crop-definition">
        <div><dt>{text("Kapsam", "Scope")}</dt><dd>{study.design.scope}</dd></div>
        <div><dt>{text("Sorumlu", "Reviewer")}</dt><dd>{study.design.assessor}</dd></div>
        <div><dt>{text("Saha örneklemesi", "Field sampling")}</dt><dd>{study.design.surveyProtocol}</dd></div>
        <div><dt>{text("Kaydedildi", "Locked")}</dt><dd>{describeDate(study.design.lockedAt, "time")}</dd></div>
      </dl></details>
      <details><summary>{text("Katılan parseller ve çalışma durumu", "Participating parcels and status")} · {detail.data.sites.length}</summary>
        <p>{text("Parseli eklemek için Bölge dijital ikizi içindeki Ürün araştırması sekmesini kullan.",
          "Join the study from the Crop research tab inside the zone twin.")}</p>
        {!!detail.data.sites.length && <ul className="crop-list">{detail.data.sites.map(item => <li key={item.id}>
          <span>{describeDate(item.manifest.sowing, "long")} · {item.arm === "calibration" ? text("Kalibrasyon", "Calibration") : text("İleri sınama", "Forward validation")}
            {" · "}{statusLabel(item.active ? item.lastCode ?? "pending" : "archived")}</span>
          <button className="crop-soft" type="button" onClick={() => onNavigate("intelligence", item.field,
            { metric: "crop-profile", analysis: item.manifest.zone, priorAnalysis: item.manifest.season })}>
            {text("Parseli aç", "Open parcel")} <ArrowUpRight size={15}/>
          </button>
        </li>)}</ul>}
      </details>
      <div className="crop-actions">
        {!study.fit && <button type="button" className="crop-primary" disabled={working} onClick={() => post(endpoint + "/fit",
          { expected: study.digest }, value => { setFitOutput(value.fit); refresh(); })}>{text("Kalibrasyonu dene ve dondur", "Fit and freeze calibration")}</button>}
        <button type="button" className="crop-soft" disabled={working} onClick={() => post(endpoint + "/reports",
          { expected: study.digest }, value => { setSaved(value.saved); refresh(); })}>{text("Tarihli raporu sakla", "Save dated report")}</button>
      </div>
      {fit && <p role="status">{statusLabel(fit.status)}{" · "}
        {text("Kalibrasyon", "Fitting")} {fit.counts.optimizer} · {text("Ayrılmış kontrol", "Held-out check")} {fit.counts.check}
        {fit.candidate != null ? " · ET ×" + format(fit.candidate, 3) : ""}</p>}
      {saved && <p role="status">{text("Rapor arşive alındı", "Report saved to archive")} · v{saved.revision}</p>}
      {!!detail.data.attempts?.length&&<details><summary>{text("Kalibrasyon denemelerinin arşivi","Calibration attempt archive")}</summary>
        <ul className="crop-list">{detail.data.attempts.map(row=><li key={row.id}>
          <span>{describeDate(row.createdAt,"time")} · {statusLabel(row.payload.status)}</span>
          <small>{text("Katsayı seçimi / kontrol","Fit / check")}{" "}
            {row.payload.counts.optimizer} / {row.payload.counts.check}</small>
        </li>)}</ul>
      </details>}
      {study.fit&&<ResearchEvidence path={endpoint+"/fit-evidence"} mode="fit"/>}
      {review && <ValidationMetrics review={review}/>}
      <SavedDecisions {...{ endpoint }} reports={detail.data.reports} decisions={detail.data.decisions} onChanged={refresh}/>
    </>}
  </section>;
}

export default function CropProtocols({ open, canManage, onNavigate }) {
  const catalog = useCropQuery(open ? root : null);
  const [selected, setSelected] = useState("");
  if (!open) return null;
  if (catalog.error) return <p role="alert" className="crop-error">{catalog.error.message}</p>;
  if (!catalog.data) return <p role="status">{text("Ürün profilleri okunuyor…", "Loading crop profiles…")}</p>;
  if (!catalog.data.enabled) return null;
  const { profiles, studies, today } = catalog.data;
  return <div className="crop-research-shell">
    <header className="crop-heading"><FlaskConical size={21}/><div><h3>{text("Ürün profilleri ve bağımsız sınama", "Crop profiles and independent validation")}</h3>
      <p>{text("Ürünün büyüme evreleri su hesabına girer. Adayı farklı parsellerde ve ileri sezonlarda sınayabilirsin.",
        "Crop stages feed the water balance. Test the candidate on separate parcels and forward seasons.")}</p></div></header>
    <div className="crop-columns">{profiles.map(profile => <article className="crop-metric" key={profile.id}>
      <h4>{cropLabel(profile.id)}</h4>
      <p>Kc {format(profile.initial, 2)} → {format(profile.mid, 2)} → {format(profile.final, 2)}</p>
      <small>{text("Araştırma profili", "Research profile")} · <a href={profile.sources[0]} target="_blank" rel="noreferrer">FAO‑56</a></small>
    </article>)}</div>
    {canManage ? <>
      <details className="crop-task">
        <summary>{text("Yeni bağımsız sınama protokolü", "New independent validation protocol")}</summary>
        <DesignForm catalog={profiles} day={today} onCreated={id => { setSelected(id); catalog.retry(); }}/>
      </details>
      {studies.length > 0 && <label>{text("İncelenecek araştırma", "Study to review")}<select value={selected || studies[0].id}
        onChange={event => setSelected(event.target.value)}>
        {studies.map(item => <option key={item.id} value={item.id}>{item.title} · {cropLabel(item.profile)}</option>)}
      </select></label>}
      {(selected || studies.length > 0) && <StudyDesk key={selected || studies[0].id} studyId={selected || studies[0].id} onNavigate={onNavigate}/>}
    </> : <p>{text("Araştırma tasarımı ve model kararları işletme yöneticisi tarafından kaydedilir.",
      "A workspace manager records study designs and model decisions.")}</p>}
  </div>;
}
