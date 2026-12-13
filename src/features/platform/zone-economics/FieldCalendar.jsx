import { useState } from "react";
import { ArrowUpRight, CalendarClock, Check, ChevronLeft, ChevronRight } from "lucide-react";
import { Metric, Notice, Selector, Status } from "./forms";
import { cubic,dayOffset,dayRange,localDate,query,statuses,time } from "./presentation";
import { useEconomyQuery } from "./useEconomyQuery";

export default function FieldCalendar({ endpoint, revision, today, onOpen }) {
  const [open,setOpen]=useState(false);
  const [week,setWeek]=useState(0);
  const [resource,setResource]=useState("");
  const [filter,setFilter]=useState("all");
  const from=today?dayOffset(today,week*7):"";
  const through=today?dayOffset(from,6):"";
  const result=useEconomyQuery(open&&today?endpoint+"/economics-board"+query({from,through}):null,revision);
  const board=result.value?.board;
  const days=board?.days.map(group=>({...group,rows:group.rows.filter(row=>
    (!resource||row.resource===resource)&&(filter==="all"||filter==="overdue"&&row.overdue||row.state===filter))
  })).filter(group=>group.rows.length)??[];
  function step(value) {setWeek(point=>point+value);setResource("");}
  return <details className="econ-field-calendar" onToggle={event=>{if(event.currentTarget===event.target)setOpen(event.currentTarget.open);}}>
    <summary><CalendarClock size={20}/><span><strong>Parselin sulama takvimi</strong>
      <small>Bölgelerin pompa saatlerini aynı günlerde gör.</small></span></summary>
    {open&&<div className="econ-field-board">
      <div className="econ-row">
        <strong>{dayRange(from,through)}</strong>
        <div className="econ-actions">
          <button className="econ-icon-button" type="button" aria-label="Önceki hafta" onClick={()=>step(-1)}><ChevronLeft size={18}/></button>
          <button className="econ-button" type="button" onClick={()=>{setWeek(0);setResource("");}}>Bu hafta</button>
          <button className="econ-icon-button" type="button" aria-label="Sonraki hafta" onClick={()=>step(1)}><ChevronRight size={18}/></button>
        </div>
      </div>
      {result.loading&&<p className="econ-form-hint" role="status">Takvim alınıyor…</p>}
      {result.error&&<Notice variant="error">{result.error.message} <button className="econ-button" type="button" onClick={result.refresh}>Tekrar dene</button></Notice>}
      {board&&<>
        <dl className="econ-metrics econ-metrics-3">
          <Metric label="Açık uygulama" value={board.counts.planned}/>
          <Metric label="Gerçekleşen" value={board.counts.performed}/>
          <Metric label="Saati geçen açık kayıt" value={board.counts.overdue}/>
        </dl>
        <div className="econ-form-grid">
          <Selector label="Pompayı süz" value={resource} onChange={setResource} empty="Bütün pompalar"
            options={board.resources.map(value=>({value,label:value}))}/>
          <Selector label="Uygulama durumu" value={filter} onChange={setFilter} options={[
            {value:"all",label:"Bütün kayıtlar"},{value:"pending",label:"Açık"},{value:"overdue",label:"Saati geçen"},{value:"performed",label:"Gerçekleşen"},
          ]}/>
        </div>
        {board.truncated&&<Notice variant="warning">Bazı satırlar gösterim sınırına ulaştı.</Notice>}
        {days.length===0?<Notice>Bu hafta seçili filtreye uyan saha kaydı yok.</Notice>:<div className="econ-board-days">
          {days.map(group=><section key={group.date}>
            <h6>{localDate(group.date)}</h6>
            <ul>{group.rows.map(row=><li key={row.id}>
              <span className="econ-board-time">{time(row.startMinute)}–{time(row.endMinute)}</span>
              <div><strong>{row.name}</strong><small>{row.resource} · {row.planName} · {cubic(row.liters)}</small></div>
              <Status tone={row.state==="performed"?"green":row.overdue?"amber":"quiet"}>
                {row.state==="performed"&&<Check size={13}/>}
                {row.activeBoundary?(row.overdue?"Saati geçti":statuses[row.state]):"Geçmiş sınır"}
              </Status>
              <button className="econ-button" type="button" onClick={()=>onOpen(row)}>Saha kaydını aç <ArrowUpRight size={15}/></button>
            </li>)}</ul>
          </section>)}
        </div>}
      </>}
    </div>}
  </details>;
}
