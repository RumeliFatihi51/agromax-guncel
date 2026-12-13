import { useState } from "react";
import { Archive, ArrowRight, CalendarDays, ChevronLeft, ChevronRight, Search } from "lucide-react";
import StudyDiff from "./StudyDiff";
import { Field, Notice, Panel, Status } from "./forms";
import { cubic,dateStamp,dayRange,money,query,statuses } from "./presentation";
import { useEconomyQuery } from "./useEconomyQuery";

function ArchiveRows({ kind, rows, onOpen, disabled }) {
  return <ol className="econ-records">
    {rows.map(item=>{
      const calendar=kind==="plans";
      return <li key={item.id}>
        <span className="econ-round-icon">{calendar?<CalendarDays size={17}/>:<Archive size={17}/>}</span>
        <div><strong>{calendar?item.label:item.baselineName}</strong>
          <small>{dayRange(item.dates?.[0],item.dates?.at(-1))} · {dateStamp(item.createdAt)}</small></div>
        {calendar?
          <div className="econ-record-summary"><strong>{money(item.plannedMinor)}</strong><small>{cubic(item.plannedLiters)}</small></div>:
          <div className="econ-record-summary"><strong>{item.attempts??0} seçenek</strong><small>{item.verdict?.readyForCalendar?.length??0} uygunu var</small></div>}
        {calendar&&<Status tone={item.state==="confirmed"?"green":"quiet"}>{statuses[item.state]}</Status>}
        <button type="button" className="econ-button" disabled={disabled} onClick={()=>onOpen(item.id)}>
          {calendar?"Takvimi aç":"Hesabı aç"}<ArrowRight size={15}/></button>
      </li>;
    })}
  </ol>;
}

export default function ArchiveDesk({ endpoint, scope, revision, onOpen, onPlan, busy }) {
  const [kind,setKind]=useState("runs");
  const [stack,setStack]=useState([]);
  const [filter,setFilter]=useState("");
  const last=stack.at(-1);
  const archive=useEconomyQuery(endpoint+"/"+kind+query({...scope,beforeAt:last?.at,beforeId:last?.id}),revision);
  const items=archive.value?.items??[];
  const text=filter.trim().toLocaleLowerCase("tr-TR");
  const visible=items.filter(row=>[row.label,row.baselineName,row.id,statuses[row.state]].some(value=>value?.toLocaleLowerCase("tr-TR").includes(text)));
  function change(value) {setKind(value);setStack([]);setFilter("");}
  return <Panel title="Ekonomi arşivi" subtitle="Planlar ve hesaplar seçili sınır ve sezonun kayıtlarını gösterir." icon={Archive}>
    <div className="econ-actions" role="group" aria-label="Arşiv türü">
      <button className="econ-button" type="button" aria-pressed={kind==="runs"} onClick={()=>change("runs")}>Karşılaştırmalar</button>
      <button className="econ-button" type="button" aria-pressed={kind==="plans"} onClick={()=>change("plans")}>Onaylı takvimler</button>
    </div>
    <Field label="Bu sayfadaki kayıtları ara">
      <div className="econ-search"><Search size={15}/><input type="search" value={filter} onChange={event=>setFilter(event.target.value)}/></div>
    </Field>
    {archive.error&&<Notice variant="error">{archive.error.message}</Notice>}
    {archive.loading&&<p className="econ-form-hint" role="status">Geçmiş kayıtlar alınıyor…</p>}
    {visible.length>0?<ArchiveRows {...{kind}} rows={visible} disabled={busy} onOpen={kind==="runs"?onOpen:onPlan}/>:
      !archive.loading&&!archive.error&&<Notice>{items.length?"Bu aramaya uyan kayıt yok.":"Bu sezonda arşivlenecek kayıt henüz oluşmadı."}</Notice>}
    {kind==="runs"&&<StudyDiff key={stack.length} rows={items} {...{endpoint,scope}}/>}
    {(stack.length>0||archive.value?.next)&&<div className="econ-actions">
      <button type="button" className="econ-button" disabled={!stack.length||archive.loading}
        onClick={()=>setStack(value=>value.slice(0,-1))}><ChevronLeft size={15}/> Önceki sayfa</button>
      <button type="button" className="econ-button" disabled={!archive.value?.next||archive.loading}
        onClick={()=>setStack(value=>[...value,archive.value.next])}>Daha eski <ChevronRight size={15}/></button>
    </div>}
  </Panel>;
}
