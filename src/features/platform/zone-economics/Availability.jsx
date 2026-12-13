import { useState } from "react";
import { CalendarClock, Clock3 } from "lucide-react";
import { Field, Notice, SectionDisclosure, Status } from "./forms";
import { dayRange, localDate, query, time, toMinutes } from "./presentation";
import { useEconomyQuery } from "./useEconomyQuery";

export default function Availability({ endpoint, scope, dates, resource, onApply }) {
  const [start,setStart]=useState("08:00");
  const [end,setEnd]=useState("18:00");
  const [requested,setRequested]=useState(null);
  const first=dates[0],last=dates.at(-1);
  const valid=Boolean(first&&last&&/^[a-z0-9][a-z0-9_-]{1,39}$/i.test(resource)&&
    toMinutes(start)!==null&&toMinutes(end)!==null&&toMinutes(end)>toMinutes(start));
  const active=requested&&requested.resource===resource&&requested.from===first&&requested.through===last&&
    requested.start===toMinutes(start)&&requested.end===toMinutes(end);
  const request=useEconomyQuery(active?endpoint+"/availability"+query({...scope,...requested}):null);
  const result=request.value?.availability;
  const openings=result?.days.flatMap(day=>day.openings.map(window=>({...window,date:day.date})))??[];
  return <SectionDisclosure label="Ortak pompanın boş saatlerini bul" caption={resource||"Ortak pompa takvimi"}>
    <div className="econ-form-grid">
      <Field label="Aranacak başlangıç"><input type="time" value={start} onChange={event=>setStart(event.target.value)}/></Field>
      <Field label="Aranacak bitiş"><input type="time" value={end} onChange={event=>setEnd(event.target.value)}/></Field>
    </div>
    <button className="econ-button" type="button" disabled={!valid||request.loading} onClick={()=>{
      setRequested({resource,from:first,through:last,start:toMinutes(start),end:toMinutes(end)});
      request.refresh();
    }}><CalendarClock size={17}/> Boş saatleri kontrol et</button>
    {!valid&&<small>Önce pompa kodunu ve geçerli saat aralığını gir.</small>}
    {request.loading&&<p className="econ-form-hint" role="status">Aynı işletmedeki rezervasyonlar alınıyor…</p>}
    {request.error&&<Notice variant="error">{request.error.message}</Notice>}
    {result&&<>
      <div className="econ-row"><strong>{dayRange(result.from,result.through)}</strong><small>Türkiye yerel saati</small></div>
      <ul className="econ-capacity-list">{result.days.map(day=><li key={day.date}>
        <div><strong>{localDate(day.date)}</strong>
          <small>{day.duplicateZone?"Bu bölgeye aynı gün bir uygulama ayrıldı.":day.elapsed?"Geçmiş gün":day.openings.length?
            day.openings.map(row=>time(row.startMinute)+"–"+time(row.endMinute)).join(" · "):"Seçilen aralıkta boş saat yok"}</small></div>
        <Status tone={day.openings.length?"green":"quiet"}><Clock3 size={14}/>{day.retainedMinutes} dk</Status>
      </li>)}</ul>
      {openings.length>14&&<Notice variant="warning">14’ten fazla ayrı boş aralık oluştu. Gerekli günleri çalışma saatleri bölümünde seç.</Notice>}
      {openings.length>0&&openings.length<=14&&<button className="econ-button secondary" type="button" onClick={()=>onApply(openings)}>
        Boş saatleri çalışma listesine al</button>}
    </>}
  </SectionDisclosure>;
}
