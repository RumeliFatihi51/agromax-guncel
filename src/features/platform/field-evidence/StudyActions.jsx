
import { ArrowUpRight, ClipboardCheck, MapPin } from "lucide-react";
import { kindLabel } from "./format";

const labels=(key,t)=>({
  inspect_archived_evidence:t("Saklanan rapor sürümünü incele","Review the archived report version"),
  replace_expired_protocol:t("Yeni bir başlangıç tarihiyle protokol hazırla","Prepare a protocol with a new baseline date"),
  review_protocol:t("Ölçüm günlerini ve ekip sorumluluğunu onayla","Approve the measurement dates and responsible crew"),
  recover_original_baseline:t("Başlangıç gününde alınan kaydı bul","Locate the reading taken on the baseline day"),
  verify_scheduled_measurement:t("Takvimdeki ölçüm işini ve cihazı kontrol et","Check the scheduled sampling job and instrument"),
  record_study_measurement:t("Onaylı noktadaki ölçümü kaydet","Record the observation at the approved site"),
  prepare_delivery_log:t("Uygulama gününe su sayacı kaydını hazırla","Prepare the meter log for the intervention day"),
  record_intervention:t("Gerçekleşen suyu ve varsa gideri gir","Enter delivered water and any recorded cost"),
  review_observation_quality:t("Cihazı, ölçüm farkını ve saha koşullarını gözden geçir","Review the instrument, reading spread and field conditions"),
  review_scenario_difference:t("Gerçekleşen sulamayı kayıtlı senaryoyla karşılaştır","Compare actual irrigation with the saved scenario"),
  complete_forecast_inputs:t("Tahmin için gereken saha girdilerini tamamla","Complete required field inputs for the forecast"),
  reconcile_work_result:t("Planlı saha işinin sonucunu doğrula","Verify the outcome of the planned fieldwork"),
  inspect_discovery_control:t("Discovery’nin bir sonraki saha kontrolünü incele","Review Discovery's next field check"),
  replicate_on_another_field:t("Sonucu benzer koşullarda ikinci bir parselde sına","Repeat the comparison on another field under similar conditions"),
  review_alternative_conditions:t("Alternatifin hangi koşullarda eşiğin altında kaldığını incele","Review why the alternative missed the threshold"),
})[key]??key;

const reasons=(key,t)=>({
  boundary_changed:t("Parsel sınırı değişti.","The parcel boundary changed."),
  study_closed:t("Deney kapatıldı.","This study is archived."),
  baseline_passed:t("Kayıtlı başlangıç günü geçti.","The saved baseline date has passed."),
  awaiting_approval:t("Ölçüm işlerinin açılması için yönetici onayı gerekiyor.","Manager approval is needed before creating measurement jobs."),
  missing_sample:t("Bu aşamanın ölçümü henüz dosyada yok.","No observation has been recorded for this stage."),
  missing_intervention:t("Gerçekleşen uygulama henüz kaydedilmedi.","Actual delivery has not yet been recorded."),
  water:t("Su koşulları hakkında çelişen kanıtlar var.","Evidence on water conditions conflicts."),
  image:t("Görüntü kalitesi hakkında çelişen kanıtlar var.","Evidence on image conditions conflicts."),
  weather:t("Hava koşulları hakkında çelişen kanıtlar var.","Evidence on weather conditions conflicts."),
  season:t("Sezon ve tarla geçmişi hakkında çelişen kanıtlar var.","Evidence on season and field history conflicts."),
})[key]??kindLabel(key,t);

export default function StudyActions({detail,t,field,onNavigate}) {
  const rows=detail.nextAction?.next??[];
  if(!rows.length)return null;
  return <section className="field-study-card" aria-labelledby="field-study-next">
    <div className="field-study-section-head">
      <div>
        <h2 id="field-study-next">{t("Şimdi neyi kontrol etmeli?","What should be checked next?")}</h2>
        <p>{t("İlk sırada tarihi gelen saha işleri ve eksik ölçümler var.","Due fieldwork and missing observations appear first.")}</p>
      </div>
      <ClipboardCheck size={26}/>
    </div>
    <ol className="field-study-next-list">
      {rows.map((row,index)=><li key={[row.code,row.target,row.day,row.arm,row.round,index].join(":")}>
        <div className="field-study-next-icon" aria-hidden="true">{row.arm?<MapPin size={16}/>:<ClipboardCheck size={16}/>}</div>
        <div>
          <strong>{labels(row.code,t)}</strong>
          {(row.day||row.arm)&&<small>{[row.day,row.arm&&kindLabel(row.arm,t),row.round&&kindLabel(row.round,t)].filter(Boolean).join(" · ")}</small>}
          {row.reasons.length>0&&<p>{row.reasons.map(key=>reasons(key,t)).join(" ")}</p>}
        </div>
        {row.target==="portfolio"&&row.source&&<button type="button" className="text-button"
          onClick={()=>onNavigate("tasks",field,{metric:"memory-operation",analysis:row.source})}>{t("İşi aç","Open job")}<ArrowUpRight size={14}/></button>}
        {row.target==="research"&&row.source&&<button type="button" className="text-button"
          onClick={()=>onNavigate("intelligence",field,{metric:"discovery",analysis:row.source})}>{t("Bulguyu aç","Open finding")}<ArrowUpRight size={14}/></button>}
        {row.code==="replicate_on_another_field"&&<button type="button" className="text-button"
          onClick={()=>onNavigate("intelligence",null,{metric:"field-evidence"})}>{t("Başka parsel seç","Choose another field")}<ArrowUpRight size={14}/></button>}
      </li>)}
    </ol>
  </section>;
}
