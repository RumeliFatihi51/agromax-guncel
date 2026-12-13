import { translate } from "../../i18n/locale.js";
export const states = {
  queued: "Kuyrukta",
  running: translate("İşleniyor"),
  completed: translate("Tamamlandı"),
  failed: translate("Başarısız"),
  canceled: translate("İptal edildi"),
};
export const timestamp = (value) =>
  value
    ? new Date(value).toLocaleString("tr-TR", {
        timeZone: "Europe/Istanbul",
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";
