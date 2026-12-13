export const format = (value, digits = 1) => typeof value === "number" && Number.isFinite(value)
  ? new Intl.NumberFormat("tr-TR", { maximumFractionDigits: digits }).format(value)
  : "—";

export const localDate = value => value
  ? new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value.slice(0,10) + "T12:00:00Z"))
  : "—";

export const clock = value => value
  ? new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))
  : "—";

export const addDays = (day, offset) => new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0,10);

export const kindLabels = {
  soil: "Toprak profili",
  moisture: "Kök bölgesi nem ölçümü",
  irrigation: "Gerçekleşen sulama",
  weather: "Bölge istasyonu",
  forecast: "Arşivlenmiş hava tahmini",
  parcel_weather: "Bağlı gerçekleşen hava",
  parcel_forecast: "Bağlı hava tahmini",
  withdrawal: "Geri çekme",
  settings: "Hesap ayarları",
};
export const scopeLabels = {
  point: "Bölge içindeki nokta",
  zone: "Bölge",
  parcel: "Parsel kapsamı",
  regional: "Bölgesel bağlam",
  model: "Model",
};
export const dataKindLabels = {
  measured: "Ölçüm",
  provider: "Sağlayıcı",
  declared: "Beyan",
  calculated: "Hesap",
};
export const gapLabels = {
  crop_freeze_risk:"Donmuş toprak koşulları bu araştırma profilinin dışında",
  season_expired: "Sezonun hesap penceresi tamamlandı",
  season_not_started: "Tamamlanmış bir sezon günü gerekli",
  settings_missing: "Sulama verimi ve stres eşiği eksik",
  soil_missing: "Geçerli toprak profili gerekli",
  soil_conflict: "Toprak profilleri uyuşmuyor",
  initial_profile_missing: "Gün sonunda kök derinliğinin tamamını kapsayan nem ölçümü gerekli",
  chosen_anchor_unusable: "Seçilen başlangıç profili geri çekildi veya geçerliliğini kaybetti",
  soil_changed: "Toprak kapasitesi veya kök derinliği değişti. Eski seri burada durdu",
  weather_missing: "Gerçekleşen hava kaydı eksik",
  weather_conflict: "Günlük hava kayıtları uyuşmuyor",
  irrigation_missing: "Uygulanan sulama kaydı eksik",
  irrigation_conflict: "Aynı gün için sulama miktarları farklı",
  forecast_not_ready: "Son tamamlanan gün için bir su durumu gerekli",
  forecast_weather_missing: "Yayımlandığı günle eşleşen hava tahmini eksik",
  forecast_weather_conflict: "Tahmin için bağlantılı hava dosyaları uyuşmuyor",
};
export const moistureLabels = {
  other_time: "Gün sonu dışında ölçüldü",
  profile_gap: "Katmanlar kök bölgesini kesintisiz kapsamıyor",
  incompatible_water_content: "Ölçüm, kayıtlı tarla kapasitesi ve solma noktası aralığının dışında",
  missing_soil: "Ölçüm gününde toprak profili doğrulanamadı",
  outside_calendar: "Ölçüm tamamlanmış sezon günlerinde yer almıyor",
  survey_soil_changed: "Çok noktalı ölçümün dayandığı toprak profili değişti",
};
export const titles = {
  calculated: "Günlük su dengesi hazır",
  partial: "Su dengesi son geçerli güne kadar hesaplandı",
  needs_data: "Bir sonraki ölçümle su dengesi açılır",
};
export function dayRange(from, through) {
  if (!from) return "—";
  return from === through || !through ? localDate(from) : localDate(from) + " – " + localDate(through);
}
export function downloadFile(filename, content, type = "application/json") {
  const href = URL.createObjectURL(new Blob([typeof content === "string" ? content : JSON.stringify(content, null, 2)], { type }));
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1500);
}
export function query(parameters) {
  return "?" + new URLSearchParams(Object.entries(parameters).filter(([,value]) => value !== undefined && value !== null && value !== ""));
}
export function numberField(form, key) {
  const value = form.get(key);
  return value === null || value === "" ? NaN : Number(value);
}
