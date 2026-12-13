import { translate } from "../../i18n/locale.js";
import {
  Cloud,
  CloudRain,
  CloudSun,
  CloudMoon,
  Snowflake,
  Sun,
  Moon,
} from "lucide-react";
export const labels = {
  air_temperature: translate("Hava sıcaklığı"),
  apparent_air_temperature: translate("Hissedilen sıcaklık"),
  air_temperature_min: translate("Dönemin en düşük sıcaklığı"),
  air_temperature_max: translate("Dönemin en yüksek sıcaklığı"),
  relative_humidity: translate("Bağıl nem"),
  dew_point_temperature: translate("Çiy noktası"),
  wind_speed: translate("Rüzgâr hızı"),
  wind_speed_of_gust: translate("Rüzgâr hamlesi"),
  wind_from_direction: translate("Rüzgârın geldiği yön"),
  air_pressure_at_sea_level: translate("Deniz seviyesine indirgenmiş basınç"),
  cloud_area_fraction: "Toplam bulutluluk",
  cloud_area_fraction_high: translate("Yüksek bulutluluk"),
  cloud_area_fraction_medium: "Orta bulutluluk",
  cloud_area_fraction_low: translate("Alçak bulutluluk"),
  fog_area_fraction: translate("Sis kaplama oranı"),
  precipitation_amount: translate("Yağış miktarı"),
  probability_of_precipitation: translate("Yağış olasılığı"),
  probability_of_thunder: translate("Gök gürültüsü olasılığı"),
  ultraviolet_index_clear_sky: translate("Açık gökyüzü UV indeksi"),
};
export const units = {
  celsius: "°C",
  degrees: "°",
  "m/s": "m/sn",
  "%": "%",
  mm: "mm",
  hPa: "hPa",
  1: "",
};
export const number = (n) =>
  Number.isFinite(n)
    ? n.toLocaleString("tr-TR", { maximumFractionDigits: 1 })
    : "—";
export const time = (t, options = {}) =>
  new Date(t).toLocaleString("tr-TR", {
    timeZone: "Europe/Istanbul",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    ...options,
  });
export function condition(symbol) {
  if (!symbol) return { Icon: CloudSun, label: translate("Koşul özeti bulunmuyor") };
  if (symbol.includes("thunder"))
    return { Icon: CloudRain, label: translate("Gök gürültülü yağış") };
  if (symbol.includes("sleet"))
    return { Icon: Snowflake, label: translate("Karla karışık yağmur") };
  if (symbol.includes("snow")) return { Icon: Snowflake, label: translate("Kar yağışlı") };
  if (symbol.includes("rain")) return { Icon: CloudRain, label: translate("Yağmurlu") };
  if (symbol.includes("fog")) return { Icon: Cloud, label: "Sisli" };
  if (symbol.startsWith("clearsky"))
    return { Icon: symbol.endsWith("night") ? Moon : Sun, label: translate("Açık") };
  if (symbol.startsWith("fair"))
    return {
      Icon: symbol.endsWith("night") ? CloudMoon : CloudSun,
      label: "Az bulutlu",
    };
  if (symbol.startsWith("partlycloudy"))
    return {
      Icon: symbol.endsWith("night") ? CloudMoon : CloudSun,
      label: translate("Parçalı bulutlu"),
    };
  if (symbol.startsWith("cloudy")) return { Icon: Cloud, label: "Bulutlu" };
  return { Icon: CloudSun, label: "Kaynak koşul kodu: " + symbol };
}
