import { useState } from "react";
import { FolderSearch, Link2 } from "lucide-react";
import { Notice, SectionDisclosure, Status } from "./forms";
import { dateStamp, localDate, query, quantity } from "./presentation";
import { useEconomyQuery } from "./useEconomyQuery";

export default function ActualSourcePicker({ endpoint,scope,date,selected,onSelect,onClear }) {
  const [open,setOpen]=useState(false);
  const request=useEconomyQuery(open&&date?endpoint+query({...scope,date}):null);
  const payload=request.value?.records;
  return <SectionDisclosure label="Kayıtlı sulamayı bağla" caption={selected?"Bölge kaydı seçildi":"Aynı günün bölge ölçümleri"}>
    {selected&&<div className="econ-row">
      <Status tone="green">Bağlanacak ölçüm seçildi</Status>
      <button type="button" className="econ-button secondary" onClick={onClear}>Seçimi kaldır</button>
    </div>}
    {!date&&<Notice>Önce gerçekleşme gününü seç.</Notice>}
    {date&&<button type="button" className="econ-button" onClick={()=>{setOpen(true);request.refresh();}}>
      <FolderSearch size={16}/> Kayıtlı sulamaları ara</button>}
    {request.loading&&<p role="status">Ölçüm kaynakları sorgulanıyor…</p>}
    {request.error&&<Notice variant="error">{request.error.message}</Notice>}
    {payload?.state==="conflict"&&<Notice variant="warning">O gün için sulama kayıtları farklı. Bölge veri geçmişinde tutarsızlığı çöz.</Notice>}
    {payload?.state==="outside_range"&&<Notice>Seçilen gün kayıt aralığının dışında.</Notice>}
    {payload?.state==="missing"&&<Notice>{localDate(date)} için kayıtlı sulama bulunamadı.</Notice>}
    {payload?.options.length>0&&<ul className="econ-records">
      {payload.options.map(row=><li key={row.id}>
        <div><strong>{row.source}</strong><small>{row.method} · {dateStamp(row.recordedAt)}</small></div>
        <span>{quantity(row.grossMm,"mm")}</span>
        {row.grossMm>0&&<button type="button" className="econ-button" aria-pressed={selected===row.id} onClick={()=>onSelect(row)}>
          <Link2 size={16}/> Bu ölçümü kullan</button>}
      </li>)}
    </ul>}
  </SectionDisclosure>;
}
