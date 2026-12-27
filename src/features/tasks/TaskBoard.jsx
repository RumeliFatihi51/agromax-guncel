import { getLocale, translate } from "../../i18n/locale.js";
import SceneHeaderMedia from "../cinema/SceneHeaderMedia";
import { DecisionRing } from "../platform/DecisionCharts";
import { useState } from "react";
import { Plus, CalendarDays, ChevronLeft, ChevronRight, ArrowRight, ListFilter } from "lucide-react";

const localToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const dateLabel = date => date ? new Date(`${date}T12:00:00`).toLocaleDateString(getLocale(), { day: "numeric", month: "long", year: "numeric" }) : translate("Tarih belirtilmedi");

export default function TaskBoard({ tasks, fields, onField, onToggle, onCreate, onCropEvidence }) {
  const today = localToday();
  const [filter, setFilter] = useState("pending");
  const [selectedDate, setSelectedDate] = useState("");
  const [month, setMonth] = useState(() => new Date(`${today.slice(0, 7)}-01T12:00:00`));
  const pending = tasks.filter(t => !t.done);
  const completed = tasks.length - pending.length;
  const filtered = tasks.filter(t => (filter === "all" || (filter === "completed" ? t.done : !t.done)) && (!selectedDate || t.date === selectedDate)).sort((a, b) => a.date.localeCompare(b.date));
  const groups = [...new Set(filtered.map(t => t.date))];
  const firstDay = (month.getDay() + 6) % 7;
  const dayCount = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`;
  function shiftMonth(offset) {
    setMonth(previous => new Date(previous.getFullYear(), previous.getMonth() + offset, 1, 12));
    setSelectedDate("");
  }
  const weekStart=new Date(today+"T12:00:00");weekStart.setDate(weekStart.getDate()-((weekStart.getDay()+6)%7));
  const week=Array.from({length:7},(_,i)=>{const date=new Date(weekStart);date.setDate(date.getDate()+i);const key=date.toLocaleDateString("en-CA");return {key,date,items:tasks.filter(task=>task.date===key)};});
  const createTask = () => onCreate(selectedDate || today);
  return <div className="fw-planner">
    <header className="fw-page-heading"><div><span className="fw-overline">{translate("HER ADIM BİR SONRAKİNE HAZIRLAR")}</span><h1>{translate("Görevlerim")}</h1><p>{translate("Sezonunu planla, işlerini takip et ve güne hazır başla.")}</p></div><button className="primary" onClick={createTask}><Plus size={17} />{translate("Yeni görev")}</button><SceneHeaderMedia /></header>
    <div className="field-agenda-summary">
      <DecisionRing title={getLocale() === "tr" ? "Görev dağılımı" : "Task breakdown"}
        total={tasks.length ? new Intl.NumberFormat(getLocale(), { style: "percent" }).format(completed / tasks.length) : "—"}
        rows={[
          {label: translate("Tamamlananlar"), value: completed, display: completed, color: "#467d61"},
          {label: translate("Bekleyen işler"), value: pending.length, display: pending.length, color: "#bf915a"},
        ]}/>
      <div className="field-agenda-today"><CalendarDays size={20} aria-hidden="true"/>
        <strong>{dateLabel(today)}</strong>
        <p>{new Intl.NumberFormat(getLocale()).format(pending.filter(task => task.date === today).length)} {getLocale() === "tr" ? "bugün bekleyen görev" : "tasks pending today"}</p>
      </div>
    </div>
    <section className="la-week"><h2>Bu haftanın görev planı</h2><div>{week.map(row=><button key={row.key} aria-pressed={selectedDate===row.key} onClick={()=>setSelectedDate(row.key)}><small>{row.date.toLocaleDateString("tr-TR",{weekday:"short",day:"numeric"})}</small><strong>{row.items.length}</strong>{row.items.length>0&&<meter min="0" max={row.items.length} value={row.items.filter(task=>task.done).length}/>}<span>{row.items.filter(task=>!task.done).length} bekliyor</span></button>)}</div></section>
    <div className="fw-planner-layout">
      <aside className="fw-calendar fw-surface"><header><h2>{month.toLocaleDateString("tr-TR", { month: "long", year: "numeric" })}</h2><div><button aria-label={translate("Önceki ay")} onClick={() => shiftMonth(-1)}><ChevronLeft size={17} /></button><button aria-label="Sonraki ay" onClick={() => shiftMonth(1)}><ChevronRight size={17} /></button></div></header><div className="fw-calendar-grid">{["Pt", "Sa", translate("Ça"), "Pe", "Cu", "Ct", "Pz"].map(day => <span key={day} className="fw-weekday">{day}</span>)}{Array.from({ length: firstDay }, (_, index) => <span key={`blank-${index}`} />)}{Array.from({ length: dayCount }, (_, index) => {
        const day = index + 1, date = `${monthKey}-${String(day).padStart(2, "0")}`;
        const hasTasks = tasks.some(task => task.date === date);
        return <button key={date} className={`${date === today ? "is-today" : ""} ${hasTasks ? "has-tasks" : ""}`} aria-label={dateLabel(date)} aria-pressed={selectedDate === date} onClick={() => setSelectedDate(previous => previous === date ? "" : date)}>{day}{hasTasks && <i />}</button>;
      })}</div><footer><span><i />{translate("Görev olan gün")}</span><button onClick={() => { setMonth(new Date(`${today.slice(0, 7)}-01T12:00:00`)); setSelectedDate(today); }}>{translate("Bugüne git")}</button></footer><div className="fw-calendar-note"><CalendarDays size={20} /><p>{translate("Takvimden bir gün seç.")}<br />{translate("O günün işlerine odaklan.")}</p></div></aside>
      <section className="fw-surface fw-planner-agenda"><header className="fw-planner-toolbar"><div className="fw-view-tabs" aria-label={translate("Görev filtresi")}>{[["pending", "Bekleyen", pending.length], ["completed", "Tamamlanan", completed], ["all", "Tümü", tasks.length]].map(([id, label, count]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}<span>{count}</span></button>)}</div><span><ListFilter size={15} />{translate("Tarihe göre")}</span></header>
        {selectedDate && <div className="fw-selected-date"><span>{dateLabel(selectedDate)}</span><button onClick={() => setSelectedDate("")}>{translate("Tüm tarihleri göster")}</button></div>}
        {groups.length ? <div className="fw-planner-groups">{groups.map(date => <section key={date}><header><h2>{dateLabel(date)}</h2><span>{date === today ? translate("Bugün") : date < today ? translate("Geçmiş tarih") : translate("Planlandı")}</span></header>{filtered.filter(task => task.date === date).map(task => { const field = fields.find((item) => item.id === task.fieldId); return <div className="fw-task-entry" key={task.id}><label key={task.id} className={`fw-planner-task ${task.done ? "is-done" : ""}`}><input type="checkbox" checked={!!task.done} onChange={() => onToggle(task)} /><span><strong>{task.name}</strong><small>{task.done ? translate("Tamamlandı · Geri alabilirsin") : translate("Tamamladığında işaretle")}</small></span><span className="fw-task-badge">{task.done ? translate("Tamamlandı") : "Bekliyor"}</span></label>{field && <button className="text-button fw-task-field" onClick={() => onField(field)}>{field.name}</button>}{field&&["crop_field_check_v1","shared_field_decision_v1"].includes(task.source?.kind)&&
          <button className="text-button fw-task-field" onClick={()=>onCropEvidence?.(task)}>{translate("Nem kontrolünün saha kanıtı")}</button>}</div>; })}</section>)}</div> : <div className="fw-empty"><CalendarDays size={33} strokeWidth={1.5} /><h3>{filter === "completed" ? translate("Güzel işler burada birikir.") : selectedDate ? translate("Bu gün için planın yok.") : translate("Yeni bir plana yer aç.")}</h3><p>{filter === "completed" ? translate("Tamamladığın görevleri buradan tekrar inceleyebilirsin.") : translate("Saha kontrolü, ekim veya sulama. Bir sonraki adımını kaydederek başla.")}</p>{filter !== "completed" && <button className="primary" onClick={createTask}>{translate("Görev oluştur")}<ArrowRight size={17} /></button>}</div>}
      </section>
    </div>
  </div>;
}
