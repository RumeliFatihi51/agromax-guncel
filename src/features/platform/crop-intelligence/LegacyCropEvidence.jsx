import { useState } from "react";
import { Archive, Download, FileCheck2 } from "lucide-react";
import { useCropQuery } from "./queries";
import { describeDate, fieldRoot, format, moveDay, saveDownload, text, withScope } from "./presentation";

export default function LegacyCropEvidence({ fieldId, detail }) {
  const { season, boundary, today } = detail;
  const [range, setRange] = useState(null);
  const fromDefault = [season.sowing, moveDay(today, -30)].sort().at(-1);
  const qs = range ? "?" + withScope({ boundary: boundary.id, season: season.id }) +
    "&" + new URLSearchParams(range).toString() : "";
  const query = useCropQuery(range ? fieldRoot(fieldId) + "/" + boundary.zone + "/wheat-evidence" + qs : null);
  const proof = query.data?.wheat;
  return <section className="crop-research-shell">
    <header className="crop-heading"><Archive size={20}/><div>
      <h3>{text("Kışlık buğday pilotunun saha kanıtı", "Field evidence from the winter wheat pilot")}</h3>
      <p>{text("Ekonomi kayıtlarındaki sulama, gün sonu kök ölçümü ve maliyet bağlantılarını aynı dönemde incele.",
        "Review irrigation, day-end root readings and expense records from the same period.")}</p>
    </div></header>
    <form className="crop-form" onSubmit={event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      setRange({ from: values.get("from"), through: values.get("through") });
    }}>
      <div className="crop-split">
        <label>{text("İlk gün", "First day")}<input type="date" name="from" min={season.sowing} max={today} defaultValue={fromDefault} required/></label>
        <label>{text("Son gün", "Last day")}<input type="date" name="through" min={season.sowing} max={today} defaultValue={today} required/></label>
      </div>
      <button type="submit" className="crop-primary" disabled={query.pending}>{text("Pilot kayıtlarını incele", "Review pilot records")}</button>
    </form>
    {query.error && <p role="alert" className="crop-error">{query.error.message}</p>}
    {proof && <>
      <div className="crop-columns">
        {[
          [text("Kayıtlı uygulama", "Recorded applications"), proof.summary.applications],
          [text("Eşleşmiş su hesabı", "Matched water balances"), proof.summary.alignedApplications],
          [text("Gider kıyası", "Expense comparisons"), proof.summary.monetaryComparisons],
        ].map(([label, count]) => <article className="crop-metric" key={label}><h4>{label}</h4><strong>{count}</strong></article>)}
      </div>
      <section className="crop-task">
        <header className="crop-heading"><FileCheck2 size={17}/><div>
          <h4>{text("Aynı gün ve kök derinliğinde olan örnekler", "Matches on date and root depth")}</h4>
          <p>{text("Kayıtlar aynı bölge ve sezondan geliyor. Bağımsız saha sınaması ayrı bir protokolle yürütülür.",
            "These records come from one zone and season. Independent validation runs under a separate protocol.")}</p>
        </div></header>
        {!proof.evidence.samples.length && <p>{text("Seçilen dönemde hesapla eşleşen kök ölçümü yok.", "No root measurements match the selected period.")}</p>}
        {!!proof.evidence.samples.length && <div className="crop-table-wrap"><table><thead><tr>
          <th>{text("Tarih", "Date")}</th><th>{text("Kök derinliği", "Root depth")}</th>
          <th>{text("Uygulanan su", "Applied water")}</th><th>{text("Ölçüm / model", "Observed / modeled")}</th></tr>
        </thead><tbody>{proof.evidence.samples.map(row => <tr key={row.sample}><td>{describeDate(row.date)}</td>
          <td>{format(row.rootDepthCm)} cm</td><td>{format(row.appliedMm)} mm</td>
          <td>{format(row.observed.meanMm)} / {format(row.predictedMm)} mm</td></tr>)}</tbody></table></div>}
        <button type="button" className="crop-soft" onClick={() => saveDownload("agromax-bugday-pilot-kaniti.json", JSON.stringify(proof, null, 2))}>
          <Download size={16}/> {text("Pilot kanıtını indir", "Download pilot evidence")}
        </button>
      </section>
    </>}
  </section>;
}
