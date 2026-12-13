import { useState } from "react";
import { Archive, Download, RotateCcw } from "lucide-react";
import { useCropQuery } from "./queries";
import { describeDate, format, saveDownload, text, withScope } from "./presentation";

export default function ScenarioArchive({ endpoint, scope, renderResult, revision }) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState("");
  const query = "?" + withScope(scope);
  const saved = useCropQuery(open ? endpoint + "/scenarios" + query : null, revision);
  const item = useCropQuery(open && chosen ? endpoint + "/scenarios/" + chosen + query : null);
  const audit = item.data?.saved;
  return <details className="crop-task" onToggle={event => {
    if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
  }}>
    <summary><Archive size={17}/> {text("Kaydedilen sulama karşılaştırmaları", "Saved irrigation comparisons")}</summary>
    {open && <div className="crop-results">
      {saved.pending && !saved.data && <p role="status">{text("Arşiv okunuyor…", "Loading archive…")}</p>}
      {saved.data?.items.length === 0 && <p>{text("Bu sezon için arşivde senaryo yok.", "This season has no archived comparisons.")}</p>}
      {(saved.data?.items.length ?? 0) > 0 && <label>{text("Karşılaştırma", "Comparison")}<select value={chosen} onChange={event => setChosen(event.target.value)}>
        <option value="">{text("Bir karşılaştırma seç", "Select a comparison")}</option>
        {saved.data.items.map(record => <option key={record.id} value={record.id}>
          {describeDate(record.createdAt, "time")} · {record.horizon} {text("gün", "days")} · Δ {format(record.differenceM3)} m³
        </option>)}
      </select></label>}
      {(saved.error || item.error) && <p role="alert" className="crop-error">{(saved.error || item.error).message}</p>}
      {audit && <>
        <div className="crop-section-line">
          <p><RotateCcw size={15}/> {text("Kayıtlı saha durumu ve hava girdileriyle yeniden hesaplandı.", "Replayed with the archived field state and weather inputs.")}</p>
          <button type="button" className="crop-soft" onClick={() => saveDownload("agromax-arsiv-senaryosu.json", JSON.stringify(audit, null, 2))}>
            <Download size={16}/> {text("Girdileri ve sonucu indir", "Download inputs and result")}
          </button>
        </div>
        {renderResult(audit.result)}
      </>}
    </div>}
  </details>;
}
