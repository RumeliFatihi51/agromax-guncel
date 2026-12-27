import { currencyFormatter } from "../../../i18n/currency.js";
import { getLocale } from "../../../i18n/locale";

export const text = (tr, en) => getLocale() === "tr" ? tr : en;
export const root = "v1/field-learning/crop-intelligence";
export const fieldRoot = field => "v1/fields/" + field + "/learning/crop-intelligence";
export const withScope = ({ boundary, season }) => new URLSearchParams({ boundary, season }).toString();
export const describeDate = (value, type = "short") => {
  if (!value) return "—";
  const date = new Date(value.length === 10 ? value + "T12:00:00Z" : value);
  if (!Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat(getLocale(), {
    timeZone: "Europe/Istanbul", day: "numeric", month: "short",
    ...(type === "long" && { year: "numeric" }),
    ...(type === "time" && { hour: "2-digit", minute: "2-digit" }),
  }).format(date);
};
export const format = (value, digits = 1) => Number.isFinite(value) ?
  value.toLocaleString(getLocale(), { maximumFractionDigits: digits }) : "—";
export const money = value => Number.isFinite(value) ?
  currencyFormatter(getLocale(), { currency: "TRY" }).format(value / 100) : "—";
export const moveDay = (day, step) => new Date(Date.parse(day) + step * 86400000).toISOString().slice(0, 10);
export const actionTitle = code => ({
  inspect_water_disagreement: text("Ölçümle su hesabı farklı. Bölgeyi kontrol et", "Measurement and model differ. Check the zone"),
  check_soil_moisture: text("Toprak nemini sahada kontrol et", "Check soil moisture in the field"),
  renew_root_measurement: text("Kök bölgesindeki nemi yeniden ölç", "Repeat the root-zone moisture reading"),
  complete_evidence: text("Su hesabı için saha kaydını tamamla", "Complete the field records for the water balance"),
  refresh_assessment: text("Bugünün su durumunu hesapla", "Refresh today's water balance"),
  continue_observation: text("Şimdilik izlemeye devam et", "Continue monitoring for now"),
  view_season: text("Ürün sezonunu incele", "Review the crop season"),
})[code] ?? text("Ürün araştırmasını aç", "Open crop research");

export function cropLabel(key) {
  return ({
    "grain-maize-fao56-v1": text("Dane mısır", "Grain maize"),
    "sunflower-fao56-v1": text("Ayçiçeği", "Sunflower"),
    "winter-wheat-fao56-v1": text("Kışlık buğday", "Winter wheat"),
  })[key] ?? key;
}

export function stageLabel(code) {
  return ({
    establishment: text("Başlangıç", "Establishment"), development: text("Gelişme", "Development"),
    midseason: text("Orta sezon", "Mid-season"), late: text("Olgunlaşma", "Late season"),
  })[code] ?? "—";
}

export function statusLabel(code) {
  return ({
    waiting_calibration: text("Kalibrasyon bekleniyor", "Waiting for calibration"),
    issued: text("Tahmin kaydedildi", "Forecast recorded"),
    needs_data: text("Ölçüm bekleniyor", "Waiting for observations"),
    outside_validation: text("Sınama takvimi dışında", "Outside the validation dates"),
    needs_calibration_data: text("Kalibrasyon ölçümü yetersiz", "Calibration observations are insufficient"),
    no_calibrated_gain: text("Aday ayrılmış veride iyileşme göstermedi", "Candidate failed to improve on separate calibration records"),
    candidate_ready: text("Gölge aday kayda alındı", "Shadow candidate recorded"),
    too_many_pairs: text("Hesap sınırını aşıyor", "Exceeds the processing limit"),
    matched: text("Ölçümle eşleşti", "Matched with observations"),
    excluded: text("Sınama dışında", "Excluded from validation"),
    pending: text("Bekleniyor", "Pending"),
    archived: text("Arşiv", "Archived"),
    research_paused: text("Araştırma duraklatıldı", "Study paused"),
    qualified_for_review: text("Uzman incelemesine uygun", "Ready for expert review"),
    needs_review_or_evidence: text("Kanıt veya inceleme gerekli", "More evidence or review required"),
    not_ready: text("İnceleme ölçütleri açık", "Review criteria pending"),
    review_recent_errors: text("Son hataları incele", "Review recent errors"),
    stable_in_available_records: text("Kayıtlı dönemde belirgin artış yok", "No material increase in the recorded period"),
    more_data_needed: text("Karşılaştırma için kayıt bekleniyor", "Waiting for comparison records"),
    endorse_research: text("Araştırma onaylandı", "Research endorsed"),
    pause: text("Duraklatıldı", "Paused"),
    reject: text("Reddedildi", "Rejected"),
  })[code] ?? reasonLabel(code);
}

export function reasonLabel(code) {
  return ({
    minimum_50_matches: text("En az 50 eşleşme gerekli", "At least 50 matches required"),
    minimum_two_forward_seasons: text("İki ileri sezon gerekli", "Two forward seasons required"),
    minimum_independent_parcel_seasons: text("Bağımsız parsel ve coğrafi blok sayısı yetersiz", "Too few independent parcels or blocks"),
    scores_pending_refresh: text("Ölçümler tekrar eşleştirilmeli", "Observation matches must be refreshed"),
    mae_limit_exceeded: text("Ortalama hata sınırın üzerinde", "Mean error exceeds the limit"),
    bias_limit_exceeded: text("Sistematik hata sınırın üzerinde", "Bias exceeds the limit"),
    references_not_improved: text("İki referansa karşı gerekli iyileşme yok", "Improvement over both baselines is insufficient"),
    improvement_not_stable_across_blocks: text("İyileşme bağımsız bloklarda tutarlı değil", "Improvement is inconsistent across independent blocks"),
    subgroup_regression: text("Bir saha grubunda hata artışı var", "Errors increased in a field subgroup"),
    calibration_missing: text("Kalibrasyon dondurulmalı", "Calibration must be frozen"),
    geometry_or_crop_changed: text("Parsel sınırı veya ürün değişti", "Parcel boundary or crop changed"),
    external_source_revised: text("Bağlı meteoroloji kaynağının yeni sürümü var", "A linked weather source has a newer revision"),
    input_revised: text("Tahminde kullanılan kaynak düzeltildi", "A forecast input was revised"),
    incompatible_root_profile: text("Kök derinliği veya örnekleme uyuşmuyor", "Root depth or sampling is incompatible"),
    actual_irrigation_differs: text("Sahada tahmin varsayımından farklı sulama yapıldı", "Actual irrigation differs from the forecast assumption"),
    measurement_window_expired: text("Ölçüm eşleştirme süresi doldu", "Observation matching window expired"),
    survey_missing: text("Protokole uygun gün sonu nem ölçümü gerekli", "An end-of-day survey matching the protocol is required"),
    ambiguous_survey: text("Aynı gün birden fazla uygun ölçüm bulunuyor", "Multiple surveys match the same day"),
    root_not_representative: text("Ölçüm noktaları arasında büyük fark var", "Survey sites differ substantially"),
    weather_or_water_log_incomplete: text("Günlük hava veya sulama kaydı eksik", "Daily weather or irrigation record is missing"),
    forecast_missing: text("Hava tahmini eksik", "Weather forecast is missing"),
    forecast_conflict: text("Hava tahminleri birbiriyle uyuşmuyor", "Weather forecasts conflict"),
    outcome_already_known: text("Günün saha sonucu zaten kaydedilmiş", "This day's field outcome is already known"),
    verification_window_open: text("Önceki sınama penceresi açık", "Previous validation window is still open"),
    study_forecast_limit: text("Araştırmanın tahmin sayısı sınırda", "Forecast limit reached"),
    crop_freeze_risk: text("Donmuş toprak koşulları bu profilin dışında", "Frozen soil conditions are outside this profile"),
    freeze_risk: text("Don riski nedeniyle bu profil kullanılamıyor", "This profile does not cover freezing conditions"),
    target_open: text("Hedef gün henüz tamamlanmadı", "The target day has not ended"),
    aligned_root_observation: text("Kök ölçümüyle karşılaştırıldı", "Compared with the root-zone measurement"),
    soil_missing: text("Toprak profili gerekli", "Soil profile required"),
    soil_changed: text("Toprak ölçüm profili değişti", "Soil profile changed"),
    initial_profile_missing: text("Başlangıç kök nemi gerekli", "Initial root-zone moisture is needed"),
    irrigation_missing: text("Sulama kayıtları tamamlanmalı", "Irrigation log is incomplete"),
    weather_missing: text("Meteoroloji kaydı tamamlanmalı", "Weather series is incomplete"),
    initial_deficit_high: text("Açığın yüksek başladığı günler", "Days starting with high depletion"),
    initial_deficit_low: text("Açığın düşük başladığı günler", "Days starting with low depletion"),
    above_15_mm_rain: text("En az 15 mm etkin yağış", "At least 15 mm effective rain"),
    below_15_mm_rain: text("15 mm altında etkin yağış", "Under 15 mm effective rain"),
    regression: text("Hata artışı", "Error increase"),
    limited: text("Kapsam sınırlı", "Limited evidence"),
    within_limit: text("Sınır içinde", "Within limit"),
    inactive_enrollment: text("Parsel araştırmadan çekildi", "Enrollment withdrawn"),
    field_unavailable: text("Parsel kaydı erişilemiyor", "Parcel is unavailable"),
  })[code] ?? code?.replaceAll("_", " ") ?? "—";
}

export function saveDownload(filename, data, mime = "application/json") {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
