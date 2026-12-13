import { useState } from "react";
import { ChevronLeft, ChevronRight, Download, Fingerprint } from "lucide-react";
import { describeDate, format, saveDownload, statusLabel, text } from "./presentation";
import { useCropQuery } from "./queries";

export default function ResearchEvidence({ path, mode }) {
  const [open, setOpen] = useState(false);
  const [offset, setOffset] = useState(0);
  const remote = useCropQuery(open ? path + "?offset=" + offset : null);
  const page = remote.data?.evidence;
  const fit = mode === "fit";
  const records = fit ? page?.rows : page?.samples;
  return <details onToggle={event => { if (event.currentTarget === event.target) setOpen(event.currentTarget.open); }}>
    <summary><Fingerprint size={16}/> {fit ? text("Kalibrasyonun dondurulmuş örnekleri", "Frozen calibration evidence") :
      text("Raporun tahmin ve gözlem kanıtı", "Forecast and observation evidence")}</summary>
    {open && !page && !remote.error && <p role="status">{text("Kanıt okunuyor…", "Loading evidence…")}</p>}
    {remote.error && <p role="alert" className="crop-error">{remote.error.message}</p>}
    {page && <>
      {!records?.length && <p>{text("Bu sürüme bağlı saha örneği yok.", "No field samples linked to this version.")}</p>}
      {!!records?.length && <div className="crop-table-wrap" tabIndex={0} role="region" aria-label={text("Kanıt örnekleri", "Evidence samples")}>
        <table><thead><tr><th>{text("Hedef gün", "Target date")}</th><th>{text("Ufuk", "Horizon")}</th><th>{text("Ölçülen açık", "Observed depletion")}</th>
          <th>{text("Kullanım", "Usage")}</th></tr></thead><tbody>
          {records.map(row => <tr key={row.id ?? row.forecast.id}>
            <td>{describeDate(fit ? row.target : row.forecast.targetDay)}</td>
            <td>{fit ? row.horizon : row.forecast.horizon}</td>
            <td>{format(fit ? row.observedMm : row.measured.evidence.observedMm)} mm</td>
            <td>{fit ? row.phase === "optimizer" ? text("Katsayı seçimi", "Coefficient selection") : text("Ayrılmış kontrol", "Held-out check") :
              statusLabel(row.measured.evidence.status)}</td>
          </tr>)}
        </tbody></table>
      </div>}
      <div className="crop-actions">
        {offset > 0 && <button type="button" className="crop-soft" onClick={() => setOffset(value => Math.max(0, value - 15))}>
          <ChevronLeft size={16}/> {text("Önceki örnekler", "Previous samples")}</button>}
        {page.next !== null && <button type="button" className="crop-soft" onClick={() => setOffset(page.next)}>
          {text("Sonraki örnekler", "Next samples")} <ChevronRight size={16}/></button>}
        {!!records?.length && <button type="button" className="crop-soft" onClick={() =>
          saveDownload("agromax-urun-kaniti-" + offset + ".json", JSON.stringify(page, null, 2))}>
          <Download size={16}/> {text("Bu sayfanın kanıtını indir", "Download evidence on this page")}</button>}
      </div>
    </>}
  </details>;
}
