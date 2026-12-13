
import { ArrowRight, GitCompareArrows } from "lucide-react";
import { kindLabel } from "./format";

const forecastNames=(code,t)=>({
  new_match:t("Yeni ölçüm eşleşti","New observation matched"),
  match_withdrawn:t("Önceki eşleşme çıkarıldı","Previous match withdrawn"),
  match_corrected:t("Eşleşen kaynak değişti","Matched source changed"),
})[code]??code;

export default function ReportChanges({comparison,t,format,onOpenReport}) {
  const {difference,previous}=comparison??{};
  if(!difference||!previous)return null;
  const metric=(value,unit)=>format.signed(value,unit);
  const count=difference.observations.length+difference.forecasts.length+difference.outcomes.length;
  return <details className="field-study-subsection">
    <summary><GitCompareArrows size={17}/> {t("Önceki rapordan bu yana ne değişti?","What changed since the previous report?")}</summary>
    <p>{format.when(previous.at)} · {previous.digest.slice(0,12)}</p>
    <p>{kindLabel(difference.stateBefore,t)} <span aria-hidden="true">→</span> {kindLabel(difference.stateAfter,t)}</p>
    <ul className="field-study-limits">
      {difference.changePp!==null&&<li>{t("Deney nem farkındaki değişim","Change in the study moisture difference")} · {metric(difference.changePp," pp")}</li>}
      {difference.waterM3!==null&&<li>{t("Su farkındaki değişim","Change in the water difference")} · {metric(difference.waterM3," m³")}</li>}
      {difference.costMinor!==null&&<li>{t("Gider farkındaki değişim","Change in the cost difference")} · {metric(difference.costMinor/100," ₺")}</li>}
    </ul>
    {count===0&&<p>{t("Bu iki sürüm arasında değişen ölçüm, tahmin eşleşmesi veya iş sonucu yok.",
      "No measurement, matched forecast or work outcome changed between these versions.")}</p>}
    {difference.observations.length>0&&<div>
      <h3>{t("Değişen ölçümler","Changed measurements")}</h3>
      <ul className="field-study-history">
        {difference.observations.map(row=><li key={row.arm+":"+row.round}>
          <strong>{kindLabel(row.arm,t)} · {kindLabel(row.round,t)}</strong>
          <p>{format.num(row.before," %")} → {format.num(row.after," %")}</p>
          <small>{row.previous?.slice(0,10)??"—"} → {row.current?.slice(0,10)??"—"}</small>
        </li>)}
      </ul>
    </div>}
    {difference.forecasts.length>0&&<div>
      <h3>{t("Kök bölgesi tahmin eşleşmesi","Root-zone forecast matching")}</h3>
      <ul className="field-study-history">{difference.forecasts.map(row=><li key={row.day}>
        <strong>{row.day} · {forecastNames(row.state,t)}</strong>
        <p>{t("İşaretli hata","Signed error")} · {metric(row.previousError," mm")} → {metric(row.currentError," mm")}</p>
        <small>{row.previousMeasurement??"—"} → {row.currentMeasurement??"—"}</small>
      </li>)}</ul>
    </div>}
    {difference.outcomes.length>0&&<div>
      <h3>{t("Değişen saha sonuçları","Changed work outcomes")}</h3>
      <ul className="field-study-history">{difference.outcomes.map(row=><li key={row.activity}>
        <strong>{row.title}</strong>
        <p>{metric(row.waterDeltaLitres==null?null:row.waterDeltaLitres/1000," m³")} · {metric(row.costDeltaMinor==null?null:row.costDeltaMinor/100," ₺")}</p>
        <small>{row.previous?.slice(0,10)??"—"} → {row.event?.slice(0,10)??"—"}</small>
      </li>)}</ul>
    </div>}
    <button className="text-button" type="button" onClick={()=>onOpenReport(previous.id)}>
      {t("Önceki raporu aç","Open previous report")}<ArrowRight size={15}/>
    </button>
  </details>;
}
