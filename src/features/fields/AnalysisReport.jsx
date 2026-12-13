import { translate } from "../../i18n/locale.js";
import { openSentinelMetrics } from "../../../shared/open-sentinel";

const format = value => Number.isFinite(value)
  ? value.toLocaleString("tr-TR", { maximumFractionDigits: 3 }) : "—";
const date = value => new Date(value).toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul" });
const priority = ["NDVI", "NDRE", "NDMI", "NDWI", "EVI", "WDRVI"];
const sourceLabels = { radar: "Sentinel‑1 radar", landsat: "Landsat 8/9", hlsL30: "NASA HLS L30", hlsS30: "NASA HLS S30" };
const measurementLabels = {
  LST: translate("Yüzey sıcaklığı"), VV: translate("Radar geri saçılımı (VV)"), VH: translate("Radar geri saçılımı (VH)"),
  "VV/VH": translate("Radar bantları oranı (VV/VH)"), red: translate("Kırmızı bant"), green: translate("Yeşil bant"),
  blue: "Mavi bant", coastal: translate("Kıyı / aerosol bandı"), nir08: translate("Yakın kızılötesi"),
  swir16: translate("Kısa dalga kızılötesi 1"), swir22: translate("Kısa dalga kızılötesi 2"),
};

export default function AnalysisReport({ analysis, onAssistant }) {
  const { interpretation, supplementary } = analysis.report ?? {};
  const findings = Array.isArray(interpretation?.findings) ? interpretation.findings : [];
  const fieldChecks = Array.isArray(interpretation?.fieldChecks) ? interpretation.fieldChecks : [];
  const optical = priority.flatMap(id => {
    const row = analysis.comparison?.[id];
    return row?.current || row?.previous ? [{ id, ...row }] : [];
  });
  return (
    <section className="panel parcel-analysis-report" aria-label={translate("Parsel sonuç raporu")}>
      <h2>{translate("Parsel sonuç raporu")}</h2>
      <p>{analysis.source} · {date(analysis.fetchedAt)}</p>
      {interpretation ? (
        <>
          <h3>{analysis.demo ? translate("Örnek analiz açıklaması") : translate("Filiz’in değerlendirmesi")}</h3>
          <p>{interpretation.overview}</p>
          {findings.length > 0 && <ul>{findings.map(({ indicators, explanation }, index) => (
            <li key={index}>{Array.isArray(indicators) && indicators.length > 0 && <><strong>{indicators.join(", ")}</strong> · </>}{explanation}</li>
          ))}</ul>}
          {fieldChecks.length > 0 && <>
            <h3>{translate("Sahada bakılacak noktalar")}</h3>
            <ul>{fieldChecks.map((check, index) => <li key={index}>{check}</li>)}</ul>
          </>}
        </>
      ) : <p>{analysis.report ? translate("Filiz bu kayıt için bir yorum üretemedi. Ölçümler aşağıda.")
        : translate("Bu kayıt ölçüm özeti içeriyor. Yeni analizle Filiz değerlendirmesi de eklenir.")}</p>}
      {optical.length > 0 ? <div className="table-wrap">
        <table>
          <caption>{translate("Bitki indeksleri dönem karşılaştırması")}</caption>
          <thead><tr><th scope="col">{translate("Gösterge")}</th><th scope="col">{translate("Bu ay")}</th><th scope="col">{translate("Önceki ay")}</th><th scope="col">{translate("Fark")}</th></tr></thead>
          <tbody>{optical.map(({ id, current, previous, delta }) => <tr key={id}>
            <th scope="row">{openSentinelMetrics.find(metric => metric.id === id)?.label} ({id})</th>
            <td>{format(current?.mean)}</td><td>{format(previous?.mean)}</td><td>{format(delta)}</td>
          </tr>)}</tbody>
        </table>
        <p>{translate("Çizgi, ilgili dönemde karşılaştırmaya uygun ölçüm olmadığını gösterir.")}</p>
      </div> : <p>{translate("Dönem ortalaması için yeterli kaliteli gözlem yok.")}</p>}
      {supplementary && Object.entries(supplementary).map(([key, source]) => (
        <details key={key} className="parcel-report-details" open>
          <summary>{sourceLabels[key] || source.source} · {source.date ? date(source.date) :
            source.state === "empty" ? translate("Uygun ölçüm yok") : source.state === "rate_limited" ? translate("Sağlayıcı istek sınırına ulaştı") : translate("Veri alınamadı")}</summary>
          {source.metrics && <div className="table-wrap">
            <p>{source.source} · {source.sceneId}{source.orbit ? " · " + source.orbit : ""}</p>
            {source.method && <p>{source.nativeResolution}{translate("m kaynak çözünürlüğü ·")}{source.method}</p>}
            <table>
              <thead><tr><th scope="col">{translate("Ölçüm")}</th><th scope="col">{translate("Ortalama")}</th><th scope="col">{translate("Geçerli kapsam")}</th></tr></thead>
              <tbody>{Object.entries(source.metrics).map(([id, stat]) => <tr key={id}>
                <th scope="row">{measurementLabels[id] || openSentinelMetrics.find(metric => metric.id === id)?.label || id}</th>
                <td>{format(stat.mean)} {stat.unit}</td><td>%{format(stat.coverage * 100)}</td>
              </tr>)}</tbody>
            </table>
          </div>}
        </details>
      ))}
      {onAssistant && <button className="secondary" onClick={onAssistant}>{translate("Bu parseli Filiz’e sor")}</button>}
    </section>
  );
}
