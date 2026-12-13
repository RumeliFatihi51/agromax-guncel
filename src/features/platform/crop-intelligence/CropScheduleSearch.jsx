import { useState } from "react";
import { CalendarCheck, Droplet, ScanSearch } from "lucide-react";
import { describeDate, format, money, moveDay, text } from "./presentation";

const defaultDepths = "10 20 30";
export function searchRequest(data) {
  if (data.get("search-enabled") !== "on") return null;
  const raw = String(data.get("search-depths")).trim().split(/[ ,;]+/).map(Number);
  const depthsMm = [...new Set(raw)];
  const maxGrossM3 = Number(data.get("search-water"));
  const allowedDays = data.getAll("search-day");
  const rawBudget = data.get("search-cost");
  if (!depthsMm.length || depthsMm.length > 6 || depthsMm.some(value => !Number.isFinite(value) || value <= 0 || value > 150))
    return { error: text("10 20 30 gibi 1–6 sulama derinliği gir. Her değer en çok 150 mm.", "Enter 1–6 depths such as 10 20 30. Each value is at most 150 mm.") };
  if (!allowedDays.length || data.get("search-water") === "" || !Number.isFinite(maxGrossM3) || maxGrossM3 < 0)
    return { error: text("Aramaya uygun gün ve su sınırı gir.", "Select an available date and set the water limit.") };
  if (rawBudget !== "" && (data.get("water") === "" || data.get("setup") === ""))
    return { error: text("Bütçe denetimi için su ve hazırlık fiyatını gir.", "Enter water and setup rates to use the budget cap.") };
  return { search: { allowedDays, depthsMm, maxGrossM3, maxVisits: Number(data.get("search-visits")),
    maxCostMinor: rawBudget === "" ? null : Math.round(Number(rawBudget) * 100) } };
}

export function CropSearchFields({ day, horizon, enabled, setEnabled }) {
  return <details>
    <summary><ScanSearch size={16}/> {text("Su ve bütçe sınırlarıyla seçenek ara", "Search within water and cost limits")}</summary>
    <label className="crop-checkbox"><input type="checkbox" name="search-enabled" checked={enabled} onChange={event => setEnabled(event.target.checked)}/>
      {text("Uygun günlere alternatif sulama planı hesapla", "Calculate alternative irrigation plans for available dates")}</label>
    {enabled && <>
      <div className="crop-split">
        <label>{text("Kullanılabilir su (m³)", "Available water (m³)")}<input type="number" name="search-water" min="0" max="10000000" step=".1" required/></label>
        <label>{text("En çok gider (TL)", "Maximum expense (TRY)")}<input type="number" name="search-cost" min="0" max="10000000" step=".01"
          placeholder={text("İsteğe bağlı", "Optional")}/></label>
        <label>{text("Denenecek sulama derinlikleri (mm)", "Depths to test (mm)")}<input type="text" name="search-depths"
          maxLength={48} defaultValue={defaultDepths} required/></label>
        <label>{text("En çok uygulama", "Maximum applications")}<select name="search-visits"><option value="1">1</option><option value="2">2</option></select></label>
      </div>
      <fieldset className="crop-plan"><legend>{text("Uygun günleri seç", "Select available days")}</legend>
        <div className="crop-day-options">{Array.from({ length: horizon }, (_, index) => moveDay(day, index)).map(date =>
          <label className="crop-checkbox" key={date}><input type="checkbox" name="search-day" value={date} defaultChecked/>
            {describeDate(date)}</label>)}</div>
      </fieldset>
    </>}
  </details>;
}

export function CropSearchResult({ search, onUse }) {
  const [selected, setSelected] = useState("");
  if (!search) return null;
  if (search.status !== "evaluated") return <p role="status">{text("Arama sınırlarını yeniden kontrol et.", "Review the search limits.")}</p>;
  const choice = search.tradeoffs.find(candidate => candidate.id === selected) ?? search.recommended;
  return <section className="crop-task">
    <header className="crop-heading"><ScanSearch size={18}/><div>
      <h5>{text("Sınırlar içinde kalan seçenekler", "Options within your limits")}</h5>
      <p>{search.feasible} / {search.evaluated} · {text("±%10 ET₀ ile stres ve su tüketimi", "Stress and water use at ±10% ET₀")}</p>
    </div></header>
    {search.partial && <p>{text("Hesap, gösterilen seçenek sayısıyla sınırlı.", "The calculation is limited to the options shown.")}</p>}
    {(search.rejected.water > 0 || search.rejected.cost > 0) && <p>
      <Droplet size={15}/> {text("Su sınırı", "Water limit")} {search.rejected.water} · {text("Gider sınırı", "Cost limit")} {search.rejected.cost}
    </p>}
    {!!search.tradeoffs.length && <label>{text("Su, stres veya gider dengesi", "Water, stress and cost trade-offs")}<select value={choice?.id ?? ""}
      onChange={event => setSelected(event.target.value)}>
      {search.tradeoffs.map((item, i) => <option key={item.id} value={item.id}>
        {i === 0 ? text("İlk seçenek", "Top option") : text("Alternatif", "Alternative")}
        {" · "}{format(item.grossM3)} m³ · {item.stressDays} {text("stres günü", "stress days")}
        {item.amountMinor !== null ? " · " + money(item.amountMinor) : ""}
      </option>)}
    </select></label>}
    {choice && <div className="crop-section-line">
      <span>{choice.schedule.length ? choice.schedule.map(row => describeDate(row.date) + " · " + format(row.grossMm) + " mm").join(" / ") :
        text("Ek sulama içermeyen seçenek", "Option with no additional irrigation")}</span>
      {onUse && <button type="button" className="crop-soft" onClick={() => onUse(choice.schedule)}>
        <CalendarCheck size={16}/> {text("B planında dene", "Try in plan B")}
      </button>}
    </div>}
  </section>;
}
