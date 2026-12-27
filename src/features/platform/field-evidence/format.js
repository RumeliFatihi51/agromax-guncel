import { formatTry } from "../../../i18n/currency.js";

export const armKeys = ["reference","alternative"];
export const roundKeys = ["baseline","followup"];
export const uid = () => crypto.randomUUID().replaceAll("-","");
export const choose = locale => (tr,en) => locale==="tr"?tr:en;

export function dateAfter(day,delta) {
  const value = new Date(day+"T00:00:00Z");
  value.setUTCDate(value.getUTCDate()+delta);
  return value.toISOString().slice(0,10);
}

export function kindLabel(key,t) {
  const entries = {
    reference:t("Kontrol","Reference"),
    alternative:t("Alternatif","Alternative"),
    baseline:t("Başlangıç","Baseline"),
    followup:t("İzleme","Follow-up"),
    proposed:t("Taslak protokol","Proposed protocol"),
    active:t("Onaylı protokol","Approved protocol"),
    closed:t("Arşiv","Archived"),
    draft:t("Taslak","Draft"),
    approved:t("Takvimde","Scheduled"),
    completed:t("Tamamlandı","Completed"),
    cancelled:t("İptal edildi","Cancelled"),
    measured:t("Gerçekleşen kayıt var","Outcome recorded"),
    awaiting_outcome:t("Sonuç bekleniyor","Awaiting outcome"),
    unlinked:t("Bağlı iş yok","Unlinked work"),
    needs_measurements:t("Gözlem ve uygulama kaydı bekleniyor","Awaiting observations and delivery records"),
    needs_review:t("Karşılaştırma inceleme bekliyor","Comparison requires review"),
    threshold_met:t("Pilot eşikleri karşılandı","Pilot thresholds met"),
    threshold_missed:t("Pilot eşikleri karşılanmadı","Pilot thresholds not met"),
    forecast_not_linked:t("Kayıtlı su tahmini bağlı değil","No saved water forecast linked"),
    forecast_unverified:t("Tahmin kaynağı doğrulanamadı","Forecast source could not be verified"),
    needs_root_profile_and_irrigation_log:t("Uyumlu kök profili ve sulama günlüğü bekleniyor","Awaiting matching root profile and irrigation log"),
    matched:t("Tahmin ve saha ölçümü eşleşti","Forecast matched to a field measurement"),
    future_or_open_day:t("Tahmin günü henüz tamamlanmadı","Forecast day has not closed"),
    soil_version_missing:t("Tahminde kullanılan toprak sürümü erişilebilir değil","Original soil source version is unavailable"),
    root_depth_incomplete:t("Ölçüm kök derinliğini kesintisiz kapsamıyor","Measurement does not cover the full root depth"),
    moisture_missing:t("Tarihli kök nemi ölçümü bekleniyor","Awaiting a dated root profile"),
    irrigation_log_missing:t("Sulama günlüğünde eksik gün var","Daily irrigation log has missing dates"),
    different_irrigation:t("Sahadaki sulama, senaryonun takviminden farklı","Actual irrigation differs from the scenario"),
    needs_source_review:t("Kaynak sürümleri incelenmeli","Source versions require review"),
    needs_data:t("Yeterli bağımsız veri bekleniyor","Awaiting sufficient independent data"),
    review_ready:t("Uzman incelemesine hazır","Ready for expert review"),
    rejected:t("Aday kabul sınırını geçemedi","Candidate missed acceptance limits"),
    fixture:t("Test verisi","Test fixture"),
    succeeded:t("Tamamlandı","Complete"),
    queued:t("Kuyrukta","Queued"),
    running:t("Hesaplanıyor","Running"),
    failed:t("İş başarısız","Job failed"),
    paired_sites_without_random_assignment:t("Gözlemsel eşleştirme. Alanlar rastgele atanmadı.","Observational pairing. Sites were not randomly assigned."),
    different_instruments:t("Ölçümlerde farklı cihazlar kullanıldı.","Different devices were used."),
    high_within_site_spread:t("Aynı noktadaki ölçüm farkı 5 yüzde puanını aştı.","Readings at one site differed by more than 5 percentage points."),
    changed_conditions:t("Bir uygulamada saha koşulları değişti.","One intervention recorded changed field conditions."),
    no_discovery_reference:t("Özgün bulgunun kontrol noktası yok.","The original finding has no reference site."),
    baseline_pair_missing:t("Aynı gün alınmış iki başlangıç ölçümü gerekli.","Two same-day baseline observations are required."),
    outside_discovery_window:t("Ölçüm bulgunun takip penceresi dışında.","The observation is outside the follow-up window."),
    discovery_sites_differ:t("Ölçüm noktaları bulgunun hedef ve kontrol noktalarıyla eşleşmiyor.","Sampling sites do not match the finding locations."),
    open:t("Açık hipotez","Open hypothesis"),
    supported:t("Destekleyen kanıt var","Supporting evidence exists"),
    weakened:t("Zayıflatan kanıt var","Weakening evidence exists"),
    mixed:t("Kanıtlar farklı yönlerde","Evidence points in different directions"),
  };
  return entries[key]??key;
}

export function formatter(locale,t) {
  const number = new Intl.NumberFormat(locale,{maximumFractionDigits:3});
  return {
    num:(value,suffix="")=>value==null?t("Bekleniyor","Pending"):(suffix===" ₺"?formatTry(value):number.format(value)+suffix),
    when:value=>value ? new Intl.DateTimeFormat(locale,{
      dateStyle:"medium",
      timeStyle:"short",
      timeZone:"Europe/Istanbul",
    }).format(new Date(value)) : t("Bekleniyor","Pending"),
    signed:(value,suffix="")=>value==null?t("Bekleniyor","Pending"):(value>0?"+":"")+(suffix===" ₺"?formatTry(value):number.format(value)+suffix),
  };
}

export function downloadReport(study,report) {
  const file = new Blob([JSON.stringify({study:study.id,method:study.method,protocol:study.protocol,
    frozenSources:study.source,report},null,2)],{type:"application/json;charset=utf-8"});
  const uri = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href=uri;
  link.download="agromax-saha-deneyi-"+report.id.slice(0,12)+".json";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(uri),5000);
}
