import React,{useState,useEffect} from "react";
import {api,apiBinary} from "../../api";
import "./farmer-guide.css";

export default function FarmerGuide({id}){
 const path="v1/fields/"+id+"/guide";
 const [report,set]=useState(),[retry,reload]=useState(0),[error,fail]=useState(""),[busy,wait]=useState(false);
 useEffect(()=>{
  const c=new AbortController();
  set(null);fail("");
  api(path,undefined,"GET",{signal:c.signal}).then(set).catch(()=>{if(!c.signal.aborted)fail("Bu parselin raporu okunamadı. İşletme erişimini kontrol et.")});
  return ()=>c.abort();
 },[path,retry]);
 async function save(pdf){
  wait(true);fail("");
  try{
   const blob=pdf?await apiBinary(path+"/pdf?digest="+report.digest):new Blob([JSON.stringify(report,null,2)],{type:"application/json"});
   const a=document.createElement("a");
   a.href=URL.createObjectURL(blob);a.download="AgroMax-"+report.guide.day+"-"+report.digest.slice(0,10)+(pdf?".pdf":".json");
   a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  }catch{fail("Rapor değişmiş veya dosya oluşturulamamış olabilir. Yenile ve tekrar dene.")}
  finally{wait(false)}
 }
 const g=report?.guide;
 return <section className="farmer-guide" data-digest={report?.digest}>
 <header><div><small>HAFTALIK SAHA REHBERİ {g&&" · "+g.day} {g?.demo&&" · ÖRNEK VERİ"}</small>
 <h2>{g?.name??"Anlaşılır Analiz"}</h2></div>
 <button type="button" onClick={()=>reload(x=>x+1)}>Yenile</button>
 <button type="button" disabled={!g||busy} onClick={()=>save(true)}>{busy?"Hazırlanıyor…":"Çiftçi raporu indir · PDF"}</button></header>
 {error&&<p role="alert">{error}</p>}
 {!g&&!error&&<p role="status">Parsel kayıtları karşılaştırılıyor…</p>}
 {g&&<><div className="fg-strip" aria-label="Bölümlere göre durum">{g.sections.map((s,i)=><span key={i} title={s.title+" · "+s.status} data-level={s.status}/>)}</div>
 <div className="fg-grid">{g.sections.map((s,i)=><article key={i}>
 <div><b>0{i+1}</b><strong data-level={s.status}>{s.status}</strong></div>
 <h3>{s.title}</h3>{s.lines.map((v,j)=><p key={j}>{v}</p>)}</article>)}</div>
 <details><summary>Teknik Dayanak &amp; Kaynaklar</summary>
 <p>SHA-256 · Rapor içeriği (PDF dosyasından bağımsız)</p><code>{report.digest}</code>
 {g.sources.map((x,i)=><p key={i}>{x}</p>)}<button type="button" onClick={()=>save(false)}>Rapor verisini arşivle · JSON</button></details></>}
 </section>
}
