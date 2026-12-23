import { Activity, ArrowUpRight, Download, Droplets, Layers3, Sprout } from "lucide-react";
import { cropChartPoints } from "../../../../shared/crop-curve";
import { downloadFile } from "../zone-twin/presentation";
import { describeDate, format, text } from "./presentation";

const wording = {
  needs_data: ["Ölçüm bekliyor", "More measurements needed"],
  shadow_ready: ["Araştırma adayı hazır", "Research candidate ready"],
  partial: ["Kısmi kanıt", "Partial evidence"],
  no_gain: ["İyileşme doğrulanmadı", "Improvement unconfirmed"],
};
const components = [
  ["initial", "Başlangıç", "Initial"],
  ["mid", "Orta evre", "Mid-season"],
  ["final", "Sezon sonu", "End of season"],
];
const percent = value => format(value * 100, 0) + "%";

function Curve({ profile, fit }) {
  if (!fit.kc.curve) return null;
  const project = factors => cropChartPoints(profile.calendar, factors);
  const reference = project(fit.reference);
  const trained = project(fit.kc.curve);
  const span = Math.max(reference.at(-1).offset, 1);
  const max = Math.max(...[...reference, ...trained].map(point => point.coefficient), 1);
  const draw = points => points.map(point =>
    [12 + point.offset / span * 456, 86 - point.coefficient / max * 69].join(",")).join(" ");
  return <div className="hybrid-plot">
    <svg viewBox="0 0 480 96" role="img" aria-label={text("Referans ve öğrenilen Kc eğrileri", "Reference and calibrated Kc curves")}>
      {[20, 42, 64, 86].map(y => <path key={y} d={"M12 " + y + "H468"} className="hybrid-grid"/>)}
      <polyline points={draw(reference)} className="hybrid-baseline"/>
      <polyline points={draw(trained)} className="hybrid-candidate"/>
    </svg>
    <small>{text("Kesikli çizgi FAO‑56 referansı. Düz çizgi yerel aday.", "Dashed line is the FAO‑56 reference. Solid line is the local candidate.")}</small>
  </div>;
}

export default function HybridCalibration({ assessment, profile, onSource, onMeasure, onCalculate, stale,expanded=false }) {
  const fit = assessment?.result?.hybrid;
  const label = status => text(...wording[status]);
  if (!profile) return null;
  return <section className="hybrid-calibration" aria-label={text("Hibrit kalibrasyon", "Hybrid calibration")}>
    <header className="crop-section-line"><div><p className="hybrid-kicker"><Activity size={16}/> {text("Yerel model", "Local model")}</p>
      <h4>{text("Hibrit kalibrasyon", "Hybrid calibration")}</h4>
      <p>{text("Bu bölgenin ölçümleriyle su modeli nasıl değişiyor?", "How do measurements change the water model for this zone?")}</p></div>
      <span className="hybrid-badge">{text("Araştırma", "Research")} {fit && "· " + describeDate(fit.day)}</span>
    </header>
    {!fit && <p>{text("Bu kayıt için güncel bir bölge hesabı oluştur.", "Make a new zone assessment for this record.")}</p>}
    {stale && <p role="status">{text("Arşiv sonucu gösteriliyor. Son kaynaklar için hesabı yenile.", "Archived result shown. Refresh to include the latest sources.")}</p>}
    {fit && <>
      <div className="hybrid-metrics">
        <article><Sprout size={18}/><h5>{text("Bitki tüketim eğrisi", "Crop water-use curve")}</h5>
          <strong>{label(fit.kc.state)}</strong>
          <small>{fit.kc.train} {text("öğrenme", "training")} · {fit.kc.validation} {text("sınama penceresi", "validation windows")}</small></article>
        <article><Droplets size={18}/><h5>{text("Toprağın su tutma kapasitesi", "Available water capacity")}</h5>
          <strong>{fit.soil.capacity ? format(fit.soil.capacity.mmPerM) + " mm/m" : label(fit.soil.state)}</strong>
          <small>{fit.soil.samples} {text("eş yöntemli ölçüm", "measurements using one method")}</small></article>
        <article><Layers3 size={18}/><h5>{text("Kök gelişimi", "Root growth")}</h5>
          <strong>{fit.soil.root ? format(fit.soil.root.growthCmPerDay, 2) + " cm/" + text("gün", "day") : label(fit.soil.state === "partial" ? "needs_data" : fit.soil.state)}</strong>
          <small>{fit.soil.root?.depthCm == null ? text("Güncel derinlik ölçümü gerekli", "Current depth measurement required") :
            format(fit.soil.root.depthCm) + " cm · " + text("araştırma tahmini", "research estimate")}</small></article>
      </div>
      <Curve {...{profile,fit}}/>
      <div className="hybrid-actions">
        {onMeasure && <button type="button" className="crop-primary" onClick={onMeasure}>{text("Ölçümleri aç", "Open measurements")} <ArrowUpRight size={15}/></button>}
        {onCalculate && <button type="button" className="crop-soft" onClick={onCalculate}>{text("Kalibrasyonu güncelle", "Refresh calibration")}</button>}
        <button type="button" className="crop-soft" onClick={() => downloadFile("agromax-hibrit-kalibrasyon.json", {
          assessment: assessment.id, cutoff: assessment.cutoff, ...fit,
        })}><Download size={16}/> {text("Sürümü indir", "Download version")}</button>
      </div>
      <details open={expanded || undefined}>
        <summary>{text("Hata karşılaştırması ve kullanılan kanıtlar", "Error comparison and evidence")}</summary>
        <p>{text("Sınama, aynı bölgenin daha geç ve çakışmayan ölçüm pencerelerini kullanır. Ayrı parsellerde saha kabulü gerekir.",
          "Validation uses later, non-overlapping windows in the same zone. Separate fields are required for field acceptance.")}</p>
        <div className="hybrid-scroll"><table>
          <caption>{text("Kc desteği ve katsayıları", "Kc support and coefficients")}</caption>
          <thead><tr>{[text("Evre", "Stage"), "FAO‑56", text("Aday", "Candidate"), text("Öğrenme", "Training"), text("Sınama", "Validation")].map(word => <th scope="col" key={word}>{word}</th>)}</tr></thead>
          <tbody>{components.map(([key, tr, en]) => {
            const samples = fit.kc.support.find(row => row.anchor === key);
            return <tr key={key}><th scope="row">{text(tr, en)}</th><td>{format(fit.reference[key], 3)}</td>
              <td>{fit.kc.curve ? format(fit.kc.curve[key], 3) : "—"}</td><td>{samples.train}</td><td>{samples.validation}</td></tr>;
          })}</tbody>
        </table></div>
        <p>{text("Ortalama mutlak hata", "Mean absolute error")} · FAO‑56 {format(fit.kc.baseline?.maeMm)} mm ·
          {" "}{text("Sabit durum", "Persistence")} {format(fit.kc.persistence?.maeMm)} mm ·
          {" "}{text("Yerel aday", "Local candidate")} {format(fit.kc.candidate?.maeMm)} mm</p>
        <p>{text("Toplam kullanılabilir su tahmini", "Estimated available root-zone water")} · {format(fit.soil.estimatedAvailableMm)} mm</p>
        <div className="hybrid-scroll"><table>
          <caption>{text("Günlere göre su açığı (mm)", "Water deficit by horizon (mm)")}</caption>
          <thead><tr>{[text("Ufuk","Horizon"),"FAO‑56",text("Yerel aday","Local candidate"),text("Kanıt durumu","Evidence status")].map(value=><th key={value} scope="col">{value}</th>)}</tr></thead>
          <tbody>{fit.outlook.map(row=><tr key={row.days}>
            <th scope="row">{row.days} {text("gün","days")} · {describeDate(row.through)}</th>
            <td>{format(row.physicalMm)}</td><td>{format(row.candidateMm)}</td>
            <td>{row.state==="research_only"?text("Araştırma","Research"):
              row.state==="calibration_required"?text("Kalibrasyon kanıtı gerekli","Calibration evidence required"):
              row.state==="fresh_profile_required"?text("Güncel tam nem profili gerekli","Current complete moisture profile needed"):
              text("Hava veya sezon kapsamı yetersiz","Weather or season coverage is insufficient")}</td>
          </tr>)}</tbody>
        </table></div>
        <p>{text("Gelecek günlerin hesabı mevcut ölçülmüş kök derinliğini ve sıfır ek sulamayı varsayar.",
          "Projections assume the current measured root depth and zero additional irrigation.")}</p>
        <div className="hybrid-evidence">
          <div><h5>{text("Ölçüm sürümleri", "Measurement versions")}</h5>
            {fit.surveys.ambiguous > 0 && <p>{fit.surveys.ambiguous} {text("çakışan ölçüm günü çıkarıldı", "ambiguous survey days excluded")}</p>}
            <ul>{[...new Map([...fit.kc.sources, ...fit.soil.sources].map(item => [item.id, item])).values()].slice(0, 8).map(item =>
              <li key={item.id}>{onSource ? <button type="button" className="text-button" onClick={() => onSource(item.id)}>{item.id.slice(0, 10)}</button> :
                <code>{item.id.slice(0, 10)}</code>}</li>)}</ul></div>
          <div><h5>{text("Uydu ve hasat bağlamı", "Satellite and harvest context")}</h5>
            <p>{text("Bu kayıtlar sonucu yorumlamak için saklanır.", "These records are retained for interpretation.")}</p>
            {!fit.context.satellite.length && !fit.context.harvest.length && <p>{text("Bu sınır ve sezonda eşleşen kayıt yok.", "No records match this zone and season.")}</p>}
            <ul>{fit.context.satellite.map(row => <li key={row.id}>{describeDate(row.day)} · {text("Uydu kapsamı", "Satellite coverage")} {percent(row.coverage)}</li>)}
              {fit.context.harvest.map(row => <li key={row.run + row.id}>{describeDate(row.date)} · {format(row.saleableKg)} kg · {text("Parsel hasat kaydı", "Field harvest record")}</li>)}</ul></div>
        </div>
      </details>
    </>}
    {!fit && onCalculate && <button type="button" className="crop-soft" onClick={onCalculate}>{text("İlk bölge hesabını oluştur", "Create first zone assessment")}</button>}
  </section>;
}
