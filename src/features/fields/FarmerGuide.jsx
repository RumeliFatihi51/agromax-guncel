import { currencyFormatter } from "../../i18n/currency.js";
import React,{useState,useEffect} from "react";
import {api,apiBinary} from "../../api";
import "./farmer-guide.css";

export default function FarmerGuide({id,revision}){
 const path="v1/fields/"+id+"/guide";
 const [report,set]=useState(),[retry,reload]=useState(0),[error,fail]=useState(""),[busy,wait]=useState(false),[preview,setPreview]=useState(null);
 useEffect(()=>{
  const c=new AbortController();
  fail("");
  api(path,undefined,"GET",{signal:c.signal}).then(value=>{if(!c.signal.aborted)set(value)}).catch(()=>{if(!c.signal.aborted)fail("Bu parselin raporu okunamadı. İşletme erişimini kontrol et.")});
  return ()=>c.abort();
 },[path,retry,revision]);
 useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview.url);},[preview]);
 async function openPreview(){
  if(!report)return;
  wait(true);fail("");
  try{const pdf=await apiBinary(path+"/pdf?digest="+report.digest);setPreview({url:URL.createObjectURL(pdf),digest:report.digest,day:report.guide.day});}
  catch{fail("PDF önizlemesi açılamadı. Raporu yenile ve yeniden dene.");}
  finally{wait(false);}
 }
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
 <button type="button" onClick={()=>{setPreview(null);reload(x=>x+1)}}>Yenile</button>
 <button type="button" disabled={!g||busy} onClick={()=>preview?setPreview(null):openPreview()}>{preview?"Önizlemeyi kapat":"PDF önizleme"}</button>
 <button type="button" disabled={!g||busy} onClick={()=>save(true)}>{busy?"Hazırlanıyor…":"Çiftçi raporu indir · PDF"}</button></header>
 {error&&<p role="alert">{error}</p>}
 {!g&&!error&&<p role="status">Parsel kayıtları karşılaştırılıyor…</p>}
 {g&&<><div className="os27-guide-status" aria-label="Rapor bölüm durumları">{["İyi","Dikkat","Acil","Veri Eksik"].map(status=><span key={status} data-level={status}>{status} · {g.sections.filter(section=>section.status===status).length}</span>)}</div>
 {g.visual&&<GuideVisuals visual={g.visual}/>}
 <div className="fg-strip" aria-label="Bölümlere göre durum">{g.sections.map((s,i)=><span key={i} title={s.title+" · "+s.status} data-level={s.status}/>)}</div>
 <div className={preview?"os27-guide-panes os27-guide-preview-open":"os27-guide-panes"}>
 <div className="fg-grid">{g.sections.map((s,i)=><article key={i}>
 <div><b>0{i+1}</b><strong data-level={s.status}>{s.status}</strong></div>
 <h3>{s.title}</h3>{s.lines.map((v,j)=><p key={j}>{v}</p>)}</article>)}</div>
 {preview&&<aside className="os27-pdf-preview"><header><h3>Çiftçi raporu · PDF</h3><a className="secondary" href={preview.url} download={"AgroMax-"+preview.day+"-"+preview.digest.slice(0,10)+".pdf"}>İndir</a></header><small>Rapor sürümü · {preview.digest.slice(0,12)}{preview.digest!==report.digest?" · Önceki kayıt":""}</small><iframe src={preview.url} title="Çiftçi PDF raporu"/><p>Önizleme desteklenmiyorsa PDF dosyasını indirip açabilirsin.</p></aside>}
 </div>
 {!!g.ai?.length&&<details className="os27-guide-ai"><summary>Filiz · Modül çıkarımları ({g.ai.length})</summary>
 <p>Kayıtlı modül çıkarımları ve yöntemleri. Yukarıdaki saha rehberi kaynak kayıtlarını özetler.</p>
 <div className="os27-guide-ai-grid">{g.ai.map((item,index)=><article key={item.digest??index}><strong>{item.module}</strong><small>{item.mode==="gemini_grounded"?"Gemini kaynak seçimi":"Yerel AI + ML"} · {item.sample?"Örnek veri":"Kayıtlı kaynak"}</small><ol>{item.reasoningChain?.map((r,i)=><li key={i}>{r.claim}</li>)}</ol>{item.sourceDigest&&<code>SHA-256 · {item.sourceDigest}</code>}</article>)}</div>
 </details>}
 <details><summary>Teknik Dayanak &amp; Kaynaklar</summary>
 <p>SHA-256 · Rapor içeriği (PDF dosyasından bağımsız)</p><code>{report.digest}</code>
 {g.sources.map((x,i)=><p key={i}>{x}</p>)}<button type="button" onClick={()=>save(false)}>Rapor verisini arşivle · JSON</button></details></>}
 </section>
}

function GuideVisuals({visual}){
 const fmt=v=>Number(v).toLocaleString("tr-TR",{maximumFractionDigits:2});
 const amount=(value,unit)=>unit==="TRY"?currencyFormatter("tr-TR",{currency:unit}).format(value):fmt(value)+" "+unit;
 const charts=(visual.charts??[]).filter(chart=>chart.rows.length);
 return <div className="os27-guide-visuals">
 <p className="os27-guide-source">{visual.dataConfidence}</p>
 {!!visual.kpis?.length&&<div className="os27-kpis" data-count={visual.kpis.length}>{visual.kpis.map(k=><article key={k.name}><small>{k.name}</small><strong>{amount(k.value,k.unit)}</strong></article>)}</div>}
 {charts.length>0&&<div className="os27-guide-charts">{charts.map(chart=>{
  const max=Math.max(1,...chart.rows.map(row=>Math.abs(row.value)));
  return <section key={chart.name}><h3>{chart.name}</h3>{chart.rows.map(row=><div className="os27-guide-bar" key={row.label}><span>{row.label}</span><b>{amount(row.value,chart.unit)}</b><div><i data-negative={row.value<0} style={{width:Math.abs(row.value)/max*100+"%"}}/></div></div>)}</section>
 })}</div>}
 </div>;
}
