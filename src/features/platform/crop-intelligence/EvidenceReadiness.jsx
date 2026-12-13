import { useState } from "react";
import { ArrowUpRight, CalendarCheck, CloudSun, FileCheck2 } from "lucide-react";
import { useCropMutation } from "./queries";
import { describeDate, format, moveDay, reasonLabel, stageLabel, statusLabel, text } from "./presentation";

const kindName = key => ({
  soil: text("Toprak profili", "Soil profile"), weather: text("Meteoroloji", "Weather"),
  irrigation: text("Sulama kaydı", "Irrigation log"), forecast: text("Hava tahmini", "Weather forecast"),
  moisture: text("Nem ölçümü", "Moisture survey"),
})[key] ?? key;
const coverageName = key => ({
  recorded: text("Kayıtlı", "Recorded"), missing: text("Eksik", "Missing"), conflict: text("Çakışma", "Conflicting"),
  contextual: text("Bölgesel kaynak", "Regional context"),
})[key] ?? key;

function CoverageStrip({ evidence }) {
  return <div className="crop-columns">
    {evidence.categories.map(row => <article className="crop-metric" key={row.kind}>
      <h5>{kindName(row.kind)}</h5>
      <strong>{row.knownDays} / {evidence.range.days}</strong>
      <p>{text("kayıtlı gün", "recorded days")}</p>
      <div className="crop-coverage" role="img" aria-label={[
        row.knownDays + " " + coverageName("recorded"), row.missing + " " + coverageName("missing"),
        row.conflicts + " " + coverageName("conflict"),
      ].join(", ")}>
        {[
          ["recorded", row.knownDays - row.contextual], ["contextual", row.contextual],
          ["conflict", row.conflicts], ["missing", row.missing],
        ].filter(([, count]) => count > 0).map(([status, count]) =>
          <i key={status} className={"crop-coverage-" + status} style={{ flexGrow: count }}/>)}
      </div>
      {row.contextual > 0 && <small>{row.contextual} {coverageName("contextual")}</small>}
    </article>)}
  </div>;
}

function EvidenceTable({ evidence, openRecord }) {
  return <details>
    <summary>{text("Son 14 günün kaynakları", "Sources from the last 14 days")}</summary>
    <div className="crop-table-wrap" tabIndex={0} role="region" aria-label={text("Günlük kaynak tablosu", "Daily source table")}>
      <table><thead><tr>
        <th>{text("Gün", "Date")}</th>{["soil", "weather", "irrigation", "moisture"].map(key => <th key={key}>{kindName(key)}</th>)}
      </tr></thead><tbody>{[...evidence.recent].reverse().map(row => <tr key={row.day}>
        <td>{describeDate(row.day)}</td>
        {["soil", "weather", "irrigation", "moisture"].map(key => {
          const title = key === "irrigation" && row.irrigatedMm !== null ? format(row.irrigatedMm) + " mm" :
            key === "moisture" ? row.measuredMoisture ? row.measuredMoisture + " " + text("kayıt", "records") : "—" : coverageName(row[key]);
          const id = row.sources[key][0];
          return <td key={key}>{id && openRecord ? <button className="crop-text" type="button" onClick={() => openRecord(id)}>{title}</button> : title}</td>;
        })}
      </tr>)}</tbody></table>
    </div>
  </details>;
}

export function CropCheckTask({ endpoint, scope, view, onNavigate, fieldId }) {
  const [task, setTask] = useState(null);
  const { post, working, failure } = useCropMutation();
  if (view.state !== "available" || !["check_soil_moisture", "renew_root_measurement"].includes(view.action)) return null;
  return <details>
    <summary><CalendarCheck size={16}/> {text("Saha takvimine kontrol ekle", "Add a check to the field calendar")}</summary>
    <form onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      post(endpoint + "/check-task", { ...scope, assessment: view.assessment, date: form.get("day") }, value => setTask(value.task));
    }}>
      <label>{text("Kontrol günü", "Check date")}<input type="date" name="day" min={view.day}
        max={[moveDay(view.day, 7), view.profile.calendar.end].sort()[0]} defaultValue={view.day} required/></label>
      <button type="submit" className="crop-primary" disabled={working}>{text("Nem kontrolü görevini kaydet", "Save moisture check task")}</button>
    </form>
    {task && <div className="crop-info" role="status">
      {text("Saha kontrolü kaydedildi.", "Field check saved.")} {describeDate(task.date)}
      {onNavigate && <button type="button" className="crop-soft" onClick={() => onNavigate("tasks", fieldId)}>
        {text("Saha takvimini aç", "Open the field calendar")} <ArrowUpRight size={16}/>
      </button>}
    </div>}
    {failure && <p role="alert" className="crop-error">{failure}</p>}
  </details>;
}

export default function EvidenceReadiness({ evidence, editable, onMeasure, onSource }) {
  if (!evidence) return null;
  const display = evidence.range.days > 0;
  return <section className="crop-task">
    <header className="crop-heading"><FileCheck2 size={18}/><div>
      <h4>{text("Saha kayıtlarının kapsamı", "Coverage of field records")}</h4>
      <p>{describeDate(evidence.range.from)} – {describeDate(evidence.range.through)}{" · "}
        {evidence.exactZeroDays} {text("gün sulama yapılmadığı kayıtlı", "days explicitly recorded with zero irrigation")}</p>
    </div></header>
    {!!evidence.withheld?.length && <p className="crop-info">
      {evidence.withheld.length} {text("eski meteoroloji kaydı hesap dışında. Güncel kaynak sürümünü bölgeye bağla.",
        "older weather records are withheld. Link the current source revision to the zone.")}
    </p>}
    {display && <CoverageStrip {...{evidence}}/>}
    <div className="crop-actions">
      {evidence.forecasts.map(row => <span className="crop-forecast-tag" key={row.horizon} data-ready={row.ready}>
        <CloudSun size={15}/>{row.horizon} {text("gün", "day")} · {row.ready ? text("Hava serisi var", "Weather series available") : reasonLabel(row.status)}
      </span>)}
    </div>
    {editable && !!evidence.check.length && <details>
      <summary>{text("Sıradaki kayıtlar", "Records to add next")}</summary>
      <ul className="crop-list">{evidence.check.map(item => <li key={item.kind}>
        <span><strong>{kindName(item.kind)}</strong> · {describeDate(item.day)} · {reasonLabel(item.reason)}</span>
        <button type="button" className="crop-soft" onClick={() => onMeasure({ code: item.reason, from: item.day })}>
          {text("Kaydı aç", "Open record")} <ArrowUpRight size={15}/>
        </button>
      </li>)}</ul>
    </details>}
    {evidence.matchingSurvey && <p>{evidence.matchingSurvey.protocol} ·{" "}
      {evidence.matchingSurvey.reading ? evidence.matchingSurvey.reading.siteCount + " " + text("sabit nokta", "fixed sites") :
        statusLabel(evidence.matchingSurvey.status)}</p>}
    {!!evidence.stageCoverage.length && <details>
      <summary>{text("Büyüme evresine göre kayıtlar", "Records by growth stage")}</summary>
      <ul className="crop-list">{evidence.stageCoverage.map(row => <li key={row.stage}>
        <strong>{stageLabel(row.stage)}</strong>
        <span>{row.days} {text("gün", "days")} · {row.daysWithSurvey} {text("çok noktalı ölçüm günü", "multisite survey days")}</span>
      </li>)}</ul>
    </details>}
    {display && <EvidenceTable {...{evidence}} openRecord={onSource}/>}
  </section>;
}
