import { useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, LayoutList, Sprout } from "lucide-react";
import { useCropQuery } from "./queries";
import { actionTitle, cropLabel, describeDate, format, root, text } from "./presentation";

function CropGroup({ item }) {
  return <article className="crop-metric">
    <h5>{cropLabel(item.crop)}</h5>
    <p>{item.fields} {text("parsel", "parcels")} · {item.modeled} / {item.regions} {text("güncel bölge hesabı", "zones with a current balance")}</p>
    <p>{item.actions} {text("kontrol veya kayıt bekleyen bölge", "zones needing a check or record")}</p>
    {item.range && <small>{describeDate(item.range.recordedThrough)} · {item.range.measuredDepthCm} cm ·
      {" "}{format(item.range.fromMm)} – {format(item.range.throughMm)} mm</small>}
    {!!item.recordedWithoutSeason && <small>{item.recordedWithoutSeason} {text("parselde ürün sezonu bekleniyor", "parcels awaiting a crop season")}</small>}
  </article>;
}

export default function CropPortfolio({ onNavigate }) {
  const [open, setOpen] = useState(false);
  const [trail, setTrail] = useState([null]);
  const [mode, setMode] = useState("checks");
  const cursor = trail.at(-1);
  const remote = useCropQuery(open ? root + "/portfolio" + (cursor ? "?after=" + cursor : "") : null);
  const board = remote.data?.portfolio;
  const next = board?.next;
  function navigate(item, row) {
    onNavigate("intelligence",item,row?.decision?{metric:"decision-chain",analysis:row.decision}:
      {metric:"crop-profile",...(row&&{analysis:row.zone,priorAnalysis:row.season})});
  }
  if (remote.data?.enabled === false) return null;
  return <details className="crop-portfolio" onToggle={event => {
    if (event.currentTarget === event.target) setOpen(event.currentTarget.open);
  }}>
    <summary><Sprout size={17}/> {text("Tarlalarımda su ve saha kontrolü", "Water and field checks across my parcels")}</summary>
    {open && <div className="crop-research-shell">
      {remote.pending && !board && <p role="status">{text("Tarlalar okunuyor…", "Loading field balances…")}</p>}
      {remote.error && <div role="alert" className="crop-error">{remote.error.message}
        <button className="crop-soft" type="button" onClick={remote.retry}>{text("Yeniden dene", "Try again")}</button>
      </div>}
      {board && <>
        <header className="crop-section-line">
          <div className="crop-heading"><LayoutList size={18}/><div>
            <h3>{text("Bugünün saha sırası", "Today's field queue")}</h3>
            <p>{describeDate(board.day, "long")} · {board.modeled} / {board.regions} {text("güncel bölge hesabı", "current zone balances")}</p>
          </div></div>
          <div className="crop-segment" role="group" aria-label={text("Tarla çalışma görünümü", "Field work view")}>
            <button type="button" aria-pressed={mode === "checks"} onClick={() => setMode("checks")}>{text("Yapılacaklar", "To do")}</button>
            <button type="button" aria-pressed={mode === "fields"} onClick={() => setMode("fields")}>{text("Parseller", "Parcels")}</button>
          </div>
        </header>
        {!!board.groups.length && <div className="crop-columns">{board.groups.map(item => <CropGroup key={item.crop} {...{item}}/>)}</div>}
        {mode === "checks" && (board.rankedChecks.length ? <ul className="crop-list">
          {board.rankedChecks.map(row => <li key={row.zone}>
            <div><strong>{actionTitle(row.action)}</strong><p>{row.fieldName} · {row.name}</p></div>
            <button className="crop-soft" type="button" onClick={() => navigate(row.field, row)}>
              {text("Bölgeyi aç", "Open zone")} <ArrowUpRight size={15}/></button>
          </li>)}
        </ul> : <p>{text("Bu sayfadaki güncel bölge kayıtlarında açık bir kontrol yok.", "The current zone records on this page have no open checks.")}</p>)}
        {mode === "fields" && (board.fields.length ? <ul className="crop-list">
          {board.fields.map(row => <li key={row.id}>
            <div><strong>{row.name}</strong><p>{cropLabel(row.crop)} · {row.zones ? row.zones + " " + text("çalışma bölgesi", "work zones") :
              text("Kayıtlı araştırma sezonu yok", "No research season yet")}</p></div>
            <button className="crop-soft" type="button" onClick={() => navigate(row.id, row.priority)}>
              {text("Parseli incele", "Review parcel")} <ArrowUpRight size={15}/></button>
          </li>)}
        </ul> : <p>{text("Bu sayfada desteklenen ürün profiline sahip parsel yok.", "There are no supported crop profiles on this page.")}</p>)}
        <div className="crop-actions">
          {trail.length > 1 && <button className="crop-soft" type="button" disabled={remote.pending} onClick={() => setTrail(items => items.slice(0, -1))}>
            <ChevronLeft size={16}/> {text("Önceki parseller", "Previous parcels")}</button>}
          {next && <button className="crop-soft" type="button" disabled={remote.pending} onClick={() => setTrail(items => [...items, next])}>
            {text("Sonraki parseller", "Next parcels")} <ChevronRight size={16}/></button>}
        </div>
      </>}
    </div>}
  </details>;
}
