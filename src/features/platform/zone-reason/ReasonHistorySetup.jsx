import { useEffect, useState } from "react";
import { CalendarRange, FileSearch } from "lucide-react";
import { api } from "../../../api";
import { clock, localDate, query } from "../zone-twin/presentation";

export default function ReasonHistorySetup({ endpoint, scope, onOpen, onCommand, busy, archived }) {
  const [open,setOpen]=useState(false);
  const [page,setPage]=useState(0);
  const [state,setState]=useState({items:[],next:null,error:"",loading:false});
  const [selected,setSelected]=useState("");
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    setState({items:[],next:null,error:"",loading:true});
    api(endpoint+"/assessments"+query({...scope,offset:page}),undefined,"GET",{signal:controller.signal}).then(reply=>{
      if(!controller.signal.aborted)setState({items:reply.items??[],next:reply.next,error:"",loading:false});
    }).catch(error=>{
      if(!controller.signal.aborted)setState({items:[],next:null,error:error.message,loading:false});
    });
    return ()=>controller.abort();
  },[endpoint,scope.boundary,scope.season,open,page]);
  const historic=state.items.filter(row=>row.kind==="historical");
  const current=historic.find(row=>row.id===selected);
  return <details className="reason-panel reason-disclosure" onToggle={event=>{
    if(event.target===event.currentTarget)setOpen(event.currentTarget.open);
  }}>
    <summary>Geçmiş bir su hesabını incele <CalendarRange size={17}/></summary>
    {open&&<>
      <p>Geçmiş bir su hesabını seç. İnceleme, o tarihte kayıtlı uydu görüntüleri ve saha kanıtlarıyla oluşturulur.</p>
      {state.error&&<p className="reason-error" role="alert">{state.error}</p>}
      {state.loading&&<p className="reason-note" role="status">Su hesabı arşivi alınıyor…</p>}
      {!state.loading&&!state.error&&!historic.length&&<p className="reason-note">
        Bu sayfada tarihli su hesabı yok. Bölge Geçmişi altında geçmiş gün için su hesabı oluşturabilirsin.
      </p>}
      {historic.length>0&&<form onSubmit={async event=>{
        event.preventDefault();
        if(!current)return;
        const value=await onCommand("runs",{assessment:current.id},"Geçmiş inceleme, seçilen bilgi kesimiyle oluşturuldu.");
        if(value?.run)onOpen(value.run);
      }}>
        <label>Tarihli su hesabı<select value={selected} onChange={event=>setSelected(event.target.value)} required>
          <option value="">Hesap seç</option>
          {historic.map(row=><option key={row.id} value={row.id}>{localDate(row.asOf)} · {row.id.slice(0,7)}</option>)}
        </select></label>
        {current&&<small>Bilgi kesimi · {clock(current.cutoff)}</small>}
        <div className="reason-actions"><button className="reason-pill" type="submit" disabled={busy||!current}>
          <FileSearch size={16}/> O günün kanıtıyla incele
        </button></div>
      </form>}
      {(page>0||state.next!=null)&&<div className="reason-actions">
        <button type="button" className="reason-icon-action" disabled={!page||state.loading} onClick={()=>{setPage(value=>Math.max(0,value-20));setSelected("");}}>Önceki sayfa</button>
        <button type="button" className="reason-icon-action" disabled={state.next==null||state.loading} onClick={()=>{setPage(state.next);setSelected("");}}>Daha eski su hesapları</button>
      </div>}
      {archived&&<p className="reason-note">Şu an arşivdeki {localDate(archived.day)} incelemesi açık.</p>}
    </>}
  </details>;
}
