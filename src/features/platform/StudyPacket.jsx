import { useEffect,useState } from "react";
import { Download,FolderArchive } from "lucide-react";
import { api } from "../../api";

const states={verified:"Kayıt doğrulandı",recorded:"Sürümlü kayıt",outside_cutoff:"Karar zamanından sonra",
  missing:"Kaynak bulunamadı",mismatch:"Kaynak özeti farklı"};
const labels={fixture:"Eğitim verisi içeriyor",needs_review:"Kaynak denetimi gerekiyor",
  reproducible:"Karar saklanan girdilerle yeniden üretildi",recorded:"Kararın kayıtlı girdileri bulundu"};
const types={decision:"Tarla kararı",dataset:"Veri seti",water_balance:"Su dengesi",vegetation:"Örtü incelemesi",
  region:"Parsel bölgesi",irrigation_search:"Sulama planı",investigation:"Varsayım deneyi",ledger:"Sezon defteri",followup:"Saha karşılaştırması"};
const stamp=()=>new Date().toISOString().slice(0,10);
function FileTable({packet}) {
  return <div className="study-packet-results">
    <p><strong>{labels[packet.lineage]}</strong> · {packet.totals.sources} kaynak · {packet.totals.issues} inceleme noktası</p>
    <p>Karar zamanı {new Date(packet.decisionCutoff).toLocaleString("tr-TR")}{!packet.currentGeometry?" · Önceki parsel sınırı":""}.</p>
    <div className="intel-table-scroll"><table aria-label="Paketin kaynakları">
      <thead><tr><th scope="col">Kayıt</th><th scope="col">Tür</th><th scope="col">Denetim</th></tr></thead>
      <tbody>{packet.nodes.map(node=><tr key={node.key}><th scope="row">{node.title}{node.synthetic&&" · Eğitim örneği"}</th>
        <td>{types[node.kind]}</td><td>{states[node.state]}</td></tr>)}</tbody>
    </table></div>
    {!!packet.issues.length&&<ul>{packet.issues.map(row=><li key={row.kind+"/"+row.id}>{row.title} · {states[row.state]}</li>)}</ul>}
    <details><summary>Kaynak özetleri ve ilişkiler</summary>
      <p className="regional-model-digest">SHA‑256 {packet.digest}</p>
      <ul>{packet.links.map(edge=>{
        const from=packet.nodes.find(row=>row.key===edge.from),to=packet.nodes.find(row=>row.key===edge.to);
        return <li key={[edge.from,edge.relation,edge.to].join("/")}>{types[from.kind]} · {from.title} → {to.title}{to.method&&" · "+to.method}</li>;
      })}</ul>
    </details>
  </div>;
}
export default function StudyPacket({endpoint,report,canWrite}) {
  const url=endpoint+"/study-packets";
  const [open,setOpen]=useState(false);
  const [options,setOptions]=useState(null);
  const [preview,setPreview]=useState(null);
  const [stored,setStored]=useState(null);
  const [ledger,setLedger]=useState(false);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    if(!open)return;
    const ctl=new AbortController();
    api(url+"?report="+report.id,undefined,"GET",{signal:ctl.signal}).then(value=>{
      if(!ctl.signal.aborted)setOptions(value);
    }).catch(error=>{if(!ctl.signal.aborted)setError(error.message);});
    return ()=>ctl.abort();
  },[open,url,report.id,revision]);
  async function draft(event) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    const selection={reportId:report.id,searches:data.getAll("search"),investigations:data.getAll("investigation"),
      ...(ledger&&{ledger:{from:data.get("from"),through:data.get("through"),asOf:data.get("asOf")}})};
    setError("");setPending(true);setStored(null);setPreview(null);
    try{setPreview((await api(url,{action:"preview",selection})).preview);}
    catch(error){setError(error.message);}
    finally{setPending(false);}
  }
  async function read(id) {
    setError("");setPending(true);setPreview(null);
    try{setStored((await api(url+"/"+id)).record);}
    catch(error){setError(error.message);}
    finally{setPending(false);}
  }
  async function save(event) {
    event.preventDefault();
    const title=new FormData(event.currentTarget).get("title");
    setError("");setPending(true);
    try{
      const {record}=await api(url,{action:"save",selection:preview.selection,digest:preview.digest,title});
      setPreview(null);setRevision(n=>n+1);
      setStored((await api(url+"/"+record.id)).record);
    }catch(error){setError(error.message);}
    finally{setPending(false);}
  }
  function download() {
    const blob=new Blob([JSON.stringify(stored,null,2)],{type:"application/json"});
    const url=URL.createObjectURL(blob);
    const link=document.createElement("a");link.href=url;link.download="agromax-arastirma-"+stored.id.slice(0,8)+".json";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const anchor=report.issuedAt.slice(0,10);
  return <details className="study-packet" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><FolderArchive size={17}/> Kararı ve kaynaklarını paketle</summary>
    <p>Tarla kararına bağlı kaynakları, seçtiğin takvimleri ve varsayım deneylerini aynı kayıt altında sakla.</p>
    {open&&!options&&!error&&<p role="status">Bağlı çalışmalar alınıyor…</p>}
    {error&&<p role="alert">{error}</p>}
    {canWrite&&options&&<form onSubmit={draft} onChange={()=>setPreview(null)}>
      {(options.searches.length>0||options.investigations.length>0)&&<fieldset disabled={pending}>
        <legend>Pakete eklenecek çalışmalar</legend>
        {options.searches.slice(0,6).map(item=><label key={item.id} className="water-pilot-consent">
          <input type="checkbox" name="search" value={item.id}/> Sulama · {item.name}
        </label>)}
        {options.investigations.slice(0,6).map(item=><label key={item.id} className="water-pilot-consent">
          <input type="checkbox" name="investigation" value={item.id}/> Varsayım · {item.title}
        </label>)}
      </fieldset>}
      {!report.result.synthetic&&<label className="water-pilot-consent"><input type="checkbox" checked={ledger}
        onChange={event=>setLedger(event.target.checked)} disabled={pending}/> Sezon defterinin bir bölümünü ekle</label>}
      {ledger&&<div className="irrigation-settings">
        <label>Sezon bölümünün ilk günü<input type="date" name="from" defaultValue={anchor} max={stamp()} required disabled={pending}/></label>
        <label>Sezon bölümünün son günü<input type="date" name="through" defaultValue={anchor} max={stamp()} required disabled={pending}/></label>
        <label>Kaynak kesim günü<input type="date" name="asOf" defaultValue={stamp()} max={stamp()} required disabled={pending}/></label>
      </div>}
      <button type="submit" disabled={pending}>Kaynak paketini önizle</button>
    </form>}
    {preview&&<>
      <FileTable packet={preview}/>
      <form onSubmit={save}>
        <label>Paket adı<input name="title" minLength={3} maxLength={160} required disabled={pending}/></label>
        <button type="submit" disabled={pending}>Paketi kaydet</button>
      </form>
    </>}
    {stored&&<section aria-label="Kayıtlı araştırma paketi">
      <h4>{stored.title}</h4>
      <FileTable packet={stored.payload}/>
      <button type="button" onClick={download}><Download size={16}/> Kaynak paketini indir</button>
    </section>}
    {options?.records.length>0&&<details><summary>Kaydedilmiş paketler</summary>
      <ul>{options.records.map(item=><li key={item.id}><button type="button" className="text-button" disabled={pending} onClick={()=>read(item.id)}>
        {item.title} · {new Date(item.createdAt).toLocaleDateString("tr-TR")}
      </button></li>)}</ul>
    </details>}
  </details>;
}
