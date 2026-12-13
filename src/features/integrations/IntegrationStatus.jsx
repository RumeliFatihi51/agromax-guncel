import { translate } from "../../i18n/locale.js";
import { useEffect, useState } from "react";
import {
  ShieldCheck,
  Satellite,
  Map,
  CloudSun,
  ScanLine,
  Globe,
  RefreshCw,
} from "lucide-react";
import { api } from "../../api";
import { mapboxEnabled } from "../fields/basemaps";
import StatusIndicator from "../../components/ui/StatusIndicator";
import {
  indices,
  availableMetrics,
  availableQualityBands,
} from "../../../shared/metrics";
export default function IntegrationStatus({ status }) {
  const [error, setError] = useState(""),
    [nasa, setNasa] = useState(null),
    [checking, setChecking] = useState(false);
  useEffect(() => {
    api("nasa/status")
      .then(setNasa)
      .catch((e) => setError(e.message));
  }, []);
  async function verifyNasa() {
    setChecking(true);
    setError("");
    try {
      setNasa(await api("nasa/verify", {}));
    } catch (e) {
      setError(e.message);
    } finally {
      setChecking(false);
    }
  }
  const labels = {
    verified: translate("Canlı erişim doğrulandı"),
    missing_configuration: translate("Yapılandırma eksik"),
    not_verified: translate("Yapılandırıldı · Doğrulama bekliyor"),
    unauthorized: translate("Erişim kabul edilmedi"),
    rate_limited: translate("Servis hız sınırı"),
    unavailable: translate("Erişim doğrulanamadı"),
  };
  return (
    <>
      <section className="intro-note">
        <ShieldCheck />
        <div>
          <h2>{translate("Verinizin nereden geldiği belli.")}</h2>
          <p>{translate("Kimlik bilgileri yalnızca sunucuda kullanılır. “Yapılandırıldı” ifadesi canlı erişimin doğrulandığı anlamına gelmez.")}</p>
        </div>
      </section>
      {error && <p className="error">{error}</p>}
      <div className="integration-register px-table-wrap" tabIndex={0} role="region" aria-label={translate("Veri sağlayıcıları tablosu")}>
        <table>
          <caption>{translate("Veri sağlayıcıları")}</caption>
          <thead><tr><th scope="col">{translate("Sağlayıcı")}</th><th scope="col">{translate("Kapsam")}</th><th scope="col">{"Durum"}</th></tr></thead>
          <tbody>
        {[
          [
            Satellite,
            status?.source || "Copernicus Data Space",
            status === null
              ? translate("Bağlantı durumu yükleniyor")
              : status.unavailable
                ? translate("Bağlantı durumu alınamadı")
                : status.health?.lastError
                ? translate("Son istek başarısız")
                : status.health?.lastSuccessAt
                  ? translate("Gerçek servis yanıtı alındı")
                  : status.configured
                    ? status.provider === "earth-search" ? translate("Açık arşiv · Parsel analizine hazır") : translate("Yapılandırıldı · Bu oturumda istek bekleniyor")
                    : translate("Sunucu yapılandırması eksik"),
            status?.provider === "earth-search"
              ? translate("Sentinel‑2 açık arşivinden optik indeksler ve yüzey yansıtımı. Sonuçlar parselin analiz geçmişine kaydedilir.")
              : `${indices.length} optik indeks, 12 spektral bant, AOT ve dört gözlem açısı. CDSE bu koleksiyonda WVP/CLP/CLM sağlamaz; desteklenmeyen ürünlerden sonuç üretilmez. ${status?.health?.lastSuccessAt ? "Son başarılı servis yanıtı: " + new Date(status.health.lastSuccessAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" }) : translate("Kimlik bilgilerinin varlığı tek başına canlı erişim kanıtı değildir.")}`,
          ],
          [
            Map,
            translate("Parsel haritası"),
            mapboxEnabled ? translate("Mapbox Satellite · Yapılandırıldı") : translate("Sentinel-2 Cloudless 2016 · Mapbox anahtarı eksik"),
            translate("Çizim, köşe düzenleme, kesme, taşıma, döndürme ve GeoJSON işlemleri. Ticari ölçek için harita sunucusu kapasitesi ayrıca planlanmalı."),
          ],
          [
            CloudSun,
            "Meteoroloji",
            "MET Norway · Anahtar gerektirmez",
            translate("Parsel konumuna göre model tahminleri: sıcaklık, yağış, nem, rüzgâr ve sağlayıcının diğer değişkenleri. Canlı sorgu Hava durumu ekranından yapılır; her yanıtta kaynak ve güncelleme zamanı gösterilir. İstasyon gözlemi değildir."),
          ],
          [
            ScanLine,
            translate("Radar, termal ve hava fotoğrafları"),
            translate("Ayrı entegrasyon gerekli"),
            translate("Sentinel-1 SAR, Landsat termal ve drone görüntüleri optik Sentinel-2 paketinden ayrı işlenecek."),
          ],
        ].map(([Icon, title, label, text]) => (
          <tr key={title}>
            <th scope="row"><span><Icon size={20} aria-hidden="true" />{title}</span></th>
            <td>{text}</td>
            <td><span className="tag">{label}</span></td>
          </tr>
        ))}
          </tbody>
        </table>
      </div>
      <section className="panel integration-catalog nasa-connections">
        <div className="workspace-section-heading">
          <div>
            <span className="workspace-eyebrow">{translate("AYRI KİMLİKLER, AYRI VERİ KAYNAKLARI")}</span>
            <h2>{translate("NASA & Earthdata")}</h2>
          </div>
          <button
            className="secondary"
            onClick={verifyNasa}
            disabled={
              checking ||
              !nasa ||
              !Object.values(nasa).some((s) => s.configured)
            }
          >
            <RefreshCw size={16} className={checking ? "spin" : ""} />
            {checking
              ? translate("Gerçek erişim kontrol ediliyor…")
              : translate("Bağlantıları doğrula")}
          </button>
        </div>
        <div className="nasa-connection-grid">
          {["nasa", "earthdata"].map((id) => {
            const source = nasa?.[id];
            return (
              <article key={id}>
                <Globe size={20} />
                <h3>
                  {source?.label ||
                    (id === "nasa" ? "NASA Open APIs" : "NASA Earthdata · HLS")}
                </h3>
                <StatusIndicator
                  tone={
                    source?.state === "verified"
                      ? "success"
                      : source?.state === "unauthorized"
                        ? "error"
                        : "neutral"
                  }
                >
                  {source
                    ? labels[source.state] || source.state
                    : translate("Durum yükleniyor…")}
                </StatusIndicator>
                <p>
                  {source?.detail ||
                    (source?.configured
                      ? translate("Anahtarın bulunması veri erişiminin doğrulandığı anlamına gelmez.")
                      : translate("Bu bağlantı için sunucu kimliği gerekir."))}
                </p>
                {source?.checkedAt && (
                  <small>{translate("Son kontrol:")}{" "}
                    {new Date(source.checkedAt).toLocaleString("tr-TR", {
                      timeZone: "Europe/Istanbul",
                    })}
                  </small>
                )}
                {source?.evidence?.collection && (
                  <small>{translate("Kontrol kaynağı:")}{source.evidence.collection} ·{" "}
                    {source.evidence.granuleId}
                  </small>
                )}
              </article>
            );
          })}
        </div>
        <p>{translate("Earthdata kontrolü gerçek bir korumalı HLS bant dosyasına erişimi sınar. HLS parsel analizi ve NASA meteoroloji akışı henüz bu ekrana bağlanmadı. Mevcut indeksler Copernicus Sentinel-2 sonuçlarıdır.")}</p>
      </section>
      <section className="panel integration-catalog">
        <h2>{translate("Optik analiz kapsamı")}</h2>
        <p>{indices.map((m) => m.id).join(" · ")}</p>
        <h3>{translate("Ham / yardımcı bantlar")}</h3>
        <p>
          {availableMetrics(status?.provider || "cdse")
            .filter((m) => !indices.includes(m))
            .map((m) => m.id)
            .join(" · ")}
        </p>
        <h3>{translate("Kalite verileri")}</h3>
        <p>
          {availableQualityBands(status?.provider || "cdse").join(" · ")}{translate("· Bulut/gölge/kar maskesi, geçerli piksel oranı ve çekim katalog kaydı.")}</p>
        <p>{translate("Yeterli kaliteli veri bulunmazsa sonuç boş bırakılır. “Tüm veri” sabit ve sınırsız bir liste değildir; her yeni koleksiyon lisansı, bantları ve doğrulama yöntemiyle ayrı eklenir.")}</p>
      </section>
    </>
  );
}
