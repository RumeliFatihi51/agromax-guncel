import {canShowDesktopDemoArchive} from "./desktopDemoArchive.js";
import { useEffect, useState } from "react";
import { MapPin, Download, ArrowUpRight } from "lucide-react";
import { workspaceSync } from "../../sync/sync-hub";

const modulePath="/agromax-scout-store.js";
export const loadScout=()=>import(/* @vite-ignore */ modulePath);
export default function ScoutSetup({userId,organizationId,fields,initialField}) {
  const [kits,setKits]=useState([]),[notice,setNotice]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const available=fields.filter(field=>field.geometry&&(!field.demo || canShowDesktopDemoArchive()));
  useEffect(()=>{
    let alive=true,unsubscribe;
    loadScout().then(store=>{
      if(!alive)return;
      const refresh=()=>store.listKits(userId,organizationId).then(next=>{if(alive)setKits(next);})
        .catch(error=>{if(alive)setError(error.message);});
      unsubscribe=store.watchKits(refresh);return refresh();
    }).catch(error=>{if(alive)setError(error.message);});
    return()=>{alive=false;unsubscribe?.();};
  },[userId,organizationId]);
  async function perform(fn){
    setBusy(true);setNotice("");setError("");
    try {await fn(await loadScout());} catch(cause){setError(cause.message);}
    finally {setBusy(false);}
  }
  return <section className="px-surface px-section scout-setup" aria-label="İnternetsiz Saha paketi">
    <div className="px-actions"><MapPin size={24}/><h2>İnternetsiz Saha</h2></div>
    <p>Parsel sınırını, saha notlarını, görevleri ve son fotoğrafları bu cihaza indir.</p>
    {available.length?<form onSubmit={event=>{
      event.preventDefault();
      const field=new FormData(event.currentTarget).get("scout");
      return perform(async store=>{
        await store.downloadKit({actor:userId,org:organizationId,field},()=>workspaceSync.scope===organizationId);
        setNotice("Saha paketi çevrimdışı kullanıma hazır.");
      });
    }}>
      <label>Saha paketi parseli<select name="scout" required key={initialField} defaultValue={available.some(item=>item.id===initialField)?initialField:undefined}>{available.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <button type="submit" className="primary" disabled={busy}><Download size={17}/> Saha paketini indir</button>
    </form>:<p>İndirmek için sınırı kaydedilmiş bir parsel seç.</p>}
    {kits.length>0&&<ul>{kits.map(kit=><li key={kit.scope.field}>
      <strong>{kit.pack.field.name}</strong> · {kit.drafts.length} bekleyen kayıt
      {!!kit.drafts.filter(item=>item.problem?.code==="SCOUT_CONFLICT").length&&<p role="status">Sınır çakışması var. Paketi açıp güncel sınırı incele.</p>}
      <div className="px-actions">
        <button type="button" className="secondary" disabled={busy} onClick={()=>perform(async store=>{
          if(workspaceSync.scope!==organizationId)return;
          store.setActive(kit.scope);location.assign(store.shellUrl);
        })}>Saha paketini aç <ArrowUpRight size={15}/></button>
        {!kit.drafts.length&&<button type="button" className="text-button" disabled={busy} onClick={()=>perform(store=>store.removeKit(kit.scope))}>Bu kopyayı kaldır</button>}
      </div>
    </li>)}</ul>}
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
  </section>;
}
