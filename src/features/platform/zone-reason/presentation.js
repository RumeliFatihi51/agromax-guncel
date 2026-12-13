import { format } from "../zone-twin/presentation";

export const causes = {
  root_deficit: "Kök bölgesinde su açığı",
  excess_water: "Yüzeyde birikme veya ıslak profil",
  seasonal_transition: "Olağan büyüme evresi değişimi",
  observation_quality: "Uydu görüntüsünün kalitesi",
  canopy_disparity: "Bölge içinde farklı örtü gelişimi",
};
export const verdicts = {
  supported: "Gözlem destekliyor",
  weakened: "Karşı kanıt var",
  conflicting: "Bulgular çelişiyor",
  context_only: "Araştırma işareti",
  needs_data: "Ölçüm gerekli",
};
export const summaryCopy = {
  resolve_conflict: ["Önce çelişkiyi yerinde kontrol et", "Aynı dönemden gelen bulgular farklı yönlerde. İşaretli kontrolü tamamladığında öneriyi yeniden değerlendireceğiz."],
  supported_observation: ["Saha gözlemi bir açıklamayı güçlendiriyor", "Bulguların hangi tarih ve noktalara dayandığını kontrol et. Bir sonraki adım, hâlâ açık kalan soruya odaklanıyor."],
  provisional: ["Araştırmaya değer bir işaret var", "Görüntü ve model ipuçlarını sahadaki gözlemlerle karşılaştır. Aşağıda en çok bilgi kazandıracak kontrolü bulabilirsin."],
  evidence_needed: ["Bölgeyi değerlendirmek için veri gerekli", "Önce önerilen ölçümü tamamla. Bu adım, birbirine benzeyen olasılıkları ayırmaya yardımcı olur."],
};
export const planningBlocks = {
  root_not_supported: "Yakın tarihli tam kök ölçümü su açığını desteklemiyor.",
  balance_incomplete: "Günlük su bütçesi eksik veya iç tutarlılık denetiminden geçmedi.",
  older_balance: "Son hesap karşılaştırma için eski kaldı.",
  model_below_threshold: "Model sonucu, kayıtlı su açığı eşiğini karşılamıyor.",
  contradictory_inputs: "Yağış, hava ya da sulama kayıtlarında çözümlenmemiş ayrışma var.",
  surface_water_unresolved: "Islak profil veya yüzey suyu bulgusu için saha kontrolü gerekiyor.",
  inspection_inventory_limited: "Saha kontrol arşivi bu incelemenin sorgu sınırına ulaştı.",
};
export const sourceTypes = {
  field_check: "Saha kontrolü", root_reference: "Kök ölçümü", satellite: "Uydu arşivi",
  receipt: "Kayıtlı bölge verisi", assessment: "Su dengesi hesabı", model:"Su dengesi hesabı",
  dataset:"Sürümlü veri dosyası", measurement:"Saha ölçümü",
};
export const tiers = {field:"Saha gözlemi",model:"Su modeli",remote:"Uydu",context:"Bağlam"};
export const sides = {
  supports:"Destekleyen kanıt",weakens:"Karşı kanıt",
  context:"Kararı etkileyen bağlam",missing:"Tamamlanacak veri",
};
export const imageQuality = {
  change: "Yerel değişim işaretlendi", no_flag:"Geçerli, işaret görülmedi", limited:"Sınırlı",
  insufficient:"Piksel kapsamı yetersiz", incomplete:"Bölge envanteri kısmi",
};
export const checkStates = {open:"Açık",observed:"Tamamlandı",canceled:"Kapatıldı"};
export const effort = {low:"Kısa kontrol",medium:"Saha gözlemi",high:"Cihazla ölçüm"};
export const waterOutcomes = {
  standing:"Yüzeyde su birikmiş",wet_surface:"Yüzey ıslak",not_seen:"Birikme görülmedi",unobservable:"Gözlem yapılamadı",
};
export const cropStages = {
  establishment:"Çıkış ve yerleşme",active_growth:"Aktif gelişim",
  senescence:"Olgunlaşma / sararma",harvested:"Hasat edilmiş",uncertain:"Evre belirsiz",
};
export const calendarStates = {
  matches:"Takvime uyuyor",different:"Takvimden farklı",no_reference:"Takvim kaydı yok",
};
export const valueLabels = {
  coverage:["Ortak geçerli alan","%"], coveragePercent:["Ortak geçerli alan","%"], count:["Gözlem",""],
  cells:["Geçerli hücre",""], days:["Gün",""], sampleCount:["Ölçüm noktası",""], depthCm:["Kök derinliği","cm"],
  depletionMm:["Su açığı","mm"], thresholdMm:["İnceleme eşiği","mm"], capacityMm:["Su kapasitesi","mm"],
  drainageMm:["Model drenajı","mm"], targetCover:["Hedef örtüsü","%"], controlCover:["Karşılaştırma örtüsü","%"],
  measuredMm:["Ölçülen su açığı","mm"], targetPct:["Hedef örtüsü","%"], controlPct:["Karşılaştırma örtüsü","%"],
  targetDistanceM:["İşaretli noktaya uzaklık","m"], grossMm:["Brüt sulama","mm"],
  differencePp:["Örtü farkı","puan"], stressDays:["Model stres günü","gün"], pixels:["Geçerli hücre",""], scenes:["Çekim",""],
  delta:["Fark",""], differencePercent:["Örtü farkı"," puan"], ndviChange:["NDVI farkı",""],
};
export const rankingLabels = {
  question_coverage: "Bu ölçümle ayırt edilebilecek açıklamalar",
  pending_questions: "Açık kalan veri soruları",
  field_effort: "Hazırlık ve ekipman gereksinimi",
  application_conflict: "Birbiriyle uyuşmayan uygulama kayıtları",
  application_missing: "Su hesabını durduran eksik sulama günü",
  application_not_blocking: "İncelemeyi durduran sulama kaydı yok",
  stress_signals: "Su açığı veya spektral değişim işaretleri",
  root_conflict: "Birbiriyle uyuşmayan tam kök ölçümleri",
  root_missing: "Bağımsız tam kök ölçümü eksik",
  limited_image: "Kapsama eksikliği veya eski görüntü",
  repeated_images: "Benzer ayrı görüntülerde tekrarlayan işaret",
  wet_indicators: "Islak profil, birikme veya model drenajı",
  visible_change: "Birden fazla geçerli hücrede yerel örtü değişimi",
  calendar_comparison: "Tarihli sezon kaydıyla eşleme gerekiyor",
  recent_visit: "Aynı kontrol yakın zamanda tamamlandı",
  no_point: "Sınır içinde örnek noktası doğrulanamadı",
};
export function formatPoint(value) {
  return value ? format(value[1],5)+"° K, "+format(value[0],5)+"° D" : "—";
}
export function formatValue(key,value) {
  const [label,unit]=valueLabels[key]??[key,""];
  const amount=key==="coverage"?value*100:value;
  return {label,value:format(amount,3)+(unit?" "+unit:"")};
}
