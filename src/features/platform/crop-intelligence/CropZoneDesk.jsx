import HybridCalibration from "./HybridCalibration";
import { useState } from "react";
import { ArrowUpRight, ClipboardList, Download, Leaf, Microscope, RefreshCw } from "lucide-react";
import EvidenceReadiness,{CropCheckTask} from "./EvidenceReadiness";
import ForecastQualityPlot from "./ForecastQualityPlot";
import CropSeasonCurve from "./CropSeasonCurve";
import CropScenario from "./CropScenario";
import { useCropMutation, useCropQuery } from "./queries";
import { actionTitle, cropLabel, describeDate, fieldRoot, format, reasonLabel, root, saveDownload, stageLabel, statusLabel, text, withScope } from "./presentation";
import "./crop-intelligence.css";

function EnrollmentDesk({ endpoint, scope, view, canManage, canWrite, onChanged }) {
  const { enrollment } = view;
  const studies = useCropQuery(canManage && view.editable && !enrollment?.active ? root : null);
  const eligible = studies.data?.studies.filter(item => item.profile === view.profile?.id) ?? [];
  const [refresh, setRefresh] = useState(null);
  const { post, working, failure } = useCropMutation();
  const locator = enrollment && { ...scope, enrollment: enrollment.id, expected: enrollment.digest };
  return <section className="crop-task">
    <header className="crop-heading"><Microscope size={20}/><div>
      <h4>{text("Bağımsız saha çalışması", "Independent field study")}</h4>
      <p>{text("Parseli kalibrasyon veya ileri sınama grubuna kaydet. İleri sınama için aynı noktalardan gün sonu kök nemi ölç.",
        "Register the parcel for calibration or forward validation. Use end-of-day root-zone readings at the same sites.")}</p>
    </div></header>
    {!enrollment?.active && !eligible.length && <p>{text("Bu ürün için kaydedilmiş bir araştırma protokolü seçilebilir olduğunda burada görünür.",
      "A compatible research protocol appears here once it is registered.")}</p>}
    {!enrollment?.active && !!eligible.length && <form className="crop-form" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const picked = eligible.find(item => item.id === data.get("study"));
      if (picked) post(endpoint + "/enroll", { ...scope, protocol: picked.id, expected: picked.digest, arm: data.get("arm") }, onChanged);
    }}>
      <div className="crop-split"><label>{text("Araştırma", "Study")}<select name="study" required>
        {eligible.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label>
        <label>{text("Saha grubu", "Field group")}<select name="arm">
          <option value="calibration">{text("Geçmiş kalibrasyon", "Historical calibration")}</option>
          <option value="validation">{text("İleri bağımsız sınama", "Independent forward validation")}</option>
        </select></label></div>
      <button type="submit" className="crop-primary" disabled={working}>{text("Sezonu araştırmaya ekle", "Enroll season")}</button>
    </form>}
    {enrollment && <div className="crop-enrollment">
      <p><strong>{enrollment.arm === "validation" ? text("İleri sınama", "Forward validation") : text("Geçmiş kalibrasyon", "Historical calibration")}</strong>
        {" · "}{statusLabel(enrollment.active ? enrollment.lastCode ?? "pending" : "archived")}</p>
      {enrollment.lastReview && <small>{text("Son kontrol", "Latest review")} · {describeDate(enrollment.lastReview, "time")}</small>}
      {canWrite && view.editable && enrollment.active && enrollment.arm === "validation" &&
        <button type="button" className="crop-soft" disabled={working}
          onClick={() => post(endpoint + "/refresh", locator, value => { setRefresh(value); onChanged(); })}>
          <RefreshCw size={15}/> {text("Tahmini ve ölçüm eşleşmesini kontrol et", "Check forecasts and observation matches")}
        </button>}
      {canManage && enrollment.active && <details><summary>{text("Sezonu araştırmadan çıkar", "Withdraw the season")}</summary>
        <form className="crop-form" onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          post(endpoint + "/withdraw", { ...locator, reason: data.get("reason") }, onChanged);
        }}>
          <label>{text("Çıkarma gerekçesi", "Withdrawal reason")}<input name="reason" minLength={12} maxLength={600} required/></label>
          <button type="submit" className="crop-soft" disabled={working}>{text("Çıkarmayı kaydet", "Record withdrawal")}</button>
        </form>
      </details>}
    </div>}
    {refresh && <div role="status" className="crop-info">
      <strong>{statusLabel(refresh.daily.status)}</strong>
      {refresh.score.reviewed > 0 && <p>{text("İncelenen tahmin", "Reviewed forecasts")} {refresh.score.reviewed} · {text("Yeni eşleşme sürümü", "New match versions")} {refresh.score.changed}</p>}
      {!!refresh.daily.gaps.length && <ul>{refresh.daily.gaps.map(item =>
        <li key={item.horizon}>{item.horizon} {text("gün", "day")} · {reasonLabel(item.code)} · {describeDate(item.date)}</li>)}</ul>}
    </div>}
    {(failure || studies.error) && <p role="alert" className="crop-error">{failure || studies.error?.message}</p>}
  </section>;
}

function ForecastArchive({ endpoint, view, scope }) {
  const [selected, setSelected] = useState("");
  const enrollment = view.enrollment;
  const record = useCropQuery(selected && enrollment ? endpoint + "/forecasts/" + selected + "?" +
    withScope(scope) + "&enrollment=" + enrollment.id : null);
  if (!enrollment || enrollment.arm !== "validation") return null;
  const full = record.data?.forecast;
  return <section className="crop-task">
    <header className="crop-heading"><ClipboardList size={19}/><div>
      <h4>{text("Tahmin ve saha ölçümü geçmişi", "Forecast and field observation history")}</h4>
      <p>{text("Gölge araştırma tahminleri, saha ölçümü geldiğinde ilk kayıtla karşılaştırılır.",
        "Incoming field observations are matched with frozen shadow forecasts.")}</p>
    </div></header>
    {!view.forecasts.length && <p>{text("Bu sezonda ileriye dönük araştırma tahmini kaydedilmedi.", "No forward research forecast has been recorded in this season.")}</p>}
    {view.pendingRescore && <p role="status" className="crop-info">{text("Yeni kaynak var. Aşağıdaki ölçüm eşleşmeleri yeniden kontrol edilecek.",
      "New source data arrived. The observation matches below are pending review.")}</p>}
    <ForecastQualityPlot forecasts={view.forecasts} pending={view.pendingRescore}/>
    {!!view.forecasts.length && <div className="crop-table-wrap" tabIndex={0} role="region" aria-label={text("Kaydedilen tahminler", "Recorded forecasts")}>
      <table><thead><tr><th>{text("Hedef gün", "Target date")}</th><th>{text("Aday", "Candidate")}</th>
        <th>{text("Ölçüm", "Observation")}</th><th>{text("Durum", "Status")}</th></tr></thead>
      <tbody>{view.forecasts.map(row => <tr key={row.id}>
        <td><button type="button" className="crop-text" aria-pressed={selected === row.id} onClick={() => setSelected(selected === row.id ? "" : row.id)}>
          {describeDate(row.targetDay)} · {row.horizon} {text("gün", "day")}
        </button></td>
        <td>{format(row.candidateMm)} mm</td><td>{view.pendingRescore||row.observedMm == null ? "—" : format(row.observedMm) + " mm"}</td>
        <td>{statusLabel(view.pendingRescore?"pending":row.status ?? "pending")}</td>
      </tr>)}</tbody></table></div>}
    {record.error && <p role="alert" className="crop-error">{record.error.message}</p>}
    {full && <details open>
      <summary>{text("Tahmini aynı girdilerle incele", "Inspect the frozen forecast")}</summary>
      <dl className="crop-definition">
        <div><dt>{text("Kayıt zamanı", "Issued")}</dt><dd>{describeDate(full.cutoff, "time")}</dd></div>
        <div><dt>{text("Fiziksel referans", "Physical baseline")}</dt><dd>{format(full.result.physicalMm)} mm</dd></div>
        <div><dt>{text("Son ölçüm referansı", "Persistence baseline")}</dt><dd>{format(full.result.persistenceMm)} mm</dd></div>
        <div><dt>{text("ET₀ duyarlılığı", "ET₀ sensitivity")}</dt><dd>{full.result.sensitivity.boundsMm.map(value => format(value)).join(" – ")} mm</dd></div>
      </dl>
      <ul>{record.data.scores.map(score => <li key={score.id}>
        v{score.version} · {describeDate(score.evaluatedAt, "time")} · {reasonLabel(score.evidence.code)}
        {score.evidence.errors && <> · {text("Aday hatası", "Candidate error")} {format(score.evidence.errors.candidate)} mm</>}
      </li>)}</ul>
      <button type="button" className="crop-soft" onClick={() =>
        saveDownload("agromax-tahmin-ve-saha-olcumu.json", JSON.stringify(record.data, null, 2))}>
        <Download size={16}/> {text("Tahmini ve kanıtı indir", "Download forecast and evidence")}
      </button>
    </details>}
  </section>;
}

export default function CropZoneDesk({ fieldId, detail, canManage, canWrite, onMeasure, onCalculate, onWater, onSource,onNavigate,revision,standalone }) {
  const { boundary, season } = detail;
  const scope = { boundary: boundary.id, season: season.id };
  const endpoint = fieldRoot(fieldId) + "/" + boundary.zone;
  const remote = useCropQuery(endpoint + "?" + withScope(scope), revision);
  const view = remote.data?.view;
  if (remote.error) return <p className="crop-error" role="alert">{remote.error.message}
    <button type="button" className="crop-soft" onClick={remote.retry}>{text("Yeniden dene", "Try again")}</button></p>;
  if (!view) return <p role="status">{text("Ürün araştırması açılıyor…", "Loading crop research…")}</p>;
  const { profile } = view;
  if (!profile) return null;
  return <div className="crop-research-shell">
    <header className="crop-summary-head">
      <div><small>{text("Bölge ve sezon", "Zone and season")} · {boundary.name}</small><h3>{cropLabel(profile.id)}</h3>
        <p>{profile.calendar.cultivar} · {describeDate(profile.calendar.sowing, "long")} – {describeDate(profile.calendar.end, "long")}</p></div>
      <span>{text("Araştırma profili", "Research profile")}</span>
    </header>
    <div className="crop-steps">
      {[
        ["establishment", profile.calendar.sowing], ["development", profile.calendar.development],
        ["midseason", profile.calendar.mid], ["late", profile.calendar.late],
      ].map(([key, date]) => <div className={view.stage?.key === key ? "active" : undefined} key={key}>
        <Leaf size={16}/><strong>{stageLabel(key)}</strong><small>{describeDate(date)}</small>
      </div>)}
    </div>
    <section className="crop-task">
      <header className="crop-section-line"><div><h4>{actionTitle(view.action)}</h4>
        {view.nextCheck && <p>{reasonLabel(view.nextCheck)}</p>}
        {view.state === "historical" && <p>{text("Bu sezon arşivde. Önceki sonuçları inceleyebilirsin.", "This season is archived. Previous results remain available.")}</p>}</div>
        {view.root && <strong className="crop-large">{format(view.root.mm)} <small>mm</small></strong>}
      </header>
      {view.root && <p>{text("Hesaplanan kök su açığı", "Modeled root water depletion")} ·
        {" "}{text("Kök derinliği", "Root depth")} {view.root.depthCm} cm · {text("Başlangıç ölçümü", "Initial reading")} {describeDate(view.root.measuredOn)}</p>}
      {view.stage && <small>{stageLabel(view.stage.key)} · {text("Bitki su tüketimi katsayısı", "Crop water-use coefficient")} Kc {format(view.stage.coefficient, 2)}</small>}
      <div className="crop-actions">
        {view.editable && canWrite && view.action === "refresh_assessment" &&
          <button className="crop-primary" type="button" onClick={async () => { await onCalculate(); remote.retry(); }}>
            {text("Su hesabını güncelle", "Refresh water balance")}</button>}
        {view.editable && canWrite && ["complete_evidence", "check_soil_moisture", "renew_root_measurement"].includes(view.action) &&
          <button className="crop-primary" type="button" onClick={() => onMeasure({ code: view.nextCheck ?? "initial_profile_missing" })}>
            {text("Ölçüm ekranını aç", "Open field measurement")} <ArrowUpRight size={16}/>
          </button>}
        <button className="crop-soft" type="button" onClick={onWater}>{text("Su bütçesini ve kaynakları gör", "Open the water budget and sources")}</button>
      </div>
      {view.editable&&canWrite&&<CropCheckTask {...{endpoint,scope,view,onNavigate,fieldId}}/>}
    </section>
    <HybridCalibration profile={profile} assessment={detail.assessment} stale={detail.stale} expanded={standalone} onSource={onSource}
      onCalculate={view.editable && canWrite ? onCalculate : undefined}
      onMeasure={view.editable && canWrite ? () => onMeasure({ code: "initial_profile_missing" }) : undefined}/>
    <CropSeasonCurve {...{view}}/>
    <EvidenceReadiness evidence={view.evidence} editable={view.editable&&canWrite} {...{onMeasure,onSource}}/>
    <CropScenario key={view.assessment ?? view.day} {...{ endpoint, scope, view, canWrite }}/> 
    <EnrollmentDesk {...{ endpoint, scope, view, canManage, canWrite }} onChanged={remote.retry}/>
    <ForecastArchive {...{ endpoint, scope, view }}/>
    <details><summary>{text("Profilin yöntem ve kapsamı", "Profile method and scope")}</summary>
      <p>{text("Evre takvimi", "Stage calendar")} · {profile.calendar.source}</p>
      <p>{text("Sabit, ölçülen kök profili ve etkin yağış kullanılır. Saha onayı ve kapsamı ayrı izlenir.",
        "The model uses a fixed measured root profile and effective rainfall. Field review and scope are tracked separately.")}</p>
      <a href={profile.references.crop} target="_blank" rel="noreferrer">FAO‑56 · Kc <ArrowUpRight size={14}/></a>
    </details>
  </div>;
}
