import {createContext,useContext,useState,useEffect} from "react";
import {api} from "../../api";
import {prioritize} from "../../../shared/active.mjs";
const Feed=createContext(null);
export function ActiveProvider({fields,org,children}){
 const [data,set]=useState(null);
 const ids=JSON.stringify(fields.filter(f=>f.geometry&&/^[a-f0-9]{32}$/.test(f.id)).map(({id,name,demo,updatedAt})=>({id,name,demo,updatedAt})));
 useEffect(()=>{
  if(!org)return;
  const controller=new AbortController(),{signal}=controller;
  let timer;
  async function poll(){
   const events=[],scans=[],missingTopics=[],rows=[],missing=new Set(),list=JSON.parse(ids);
   async function read(path,label){
    try{return await api("v1/"+path,undefined,"GET",{signal});}
    catch{missing.add(label);}
   }
   let market,catalog;
   for(const f of list){
    if(signal.aborted)return;
    const path="fields/"+f.id+"/";
    const [s,r,h,v]=await Promise.all([read("trade/active/"+f.id,"Parsel sinyalleri"),read(path+"regional-intelligence","Bölge"),read(path+"health-watch","Saha"),read(path+"vision","Görüntü")]);
    if(!market&&s?.plans.some(x=>["nutrition","protection"].includes(x.plan.kind)))
     [market,catalog]=await Promise.all([read("market?mode=spot","Pazar"),read("market/catalog","Katalog")]);
    for(const event of s?.events??[])events.push({...event,field:f.id,name:f.name,demo:s.demo});
    if(s?.watch){scans.push(Date.parse(s.watch.checked_at));if(s.watch.missing.length)missingTopics.push(f.name);}
    rows.push(...prioritize(f,s,r,h,v,market,catalog));
   }
   if(!signal.aborted){
    set({org,ids,events,scans,missingTopics,rows:rows.sort((a,b)=>b.priority-a.priority),count:list.length,missing:[...missing],time:new Date().toLocaleTimeString("tr-TR")});
    timer=setTimeout(poll,120000);
   }
  }
  poll();return ()=>{controller.abort();clearTimeout(timer);};
 },[org,ids]);
 return <Feed.Provider value={data?.org===org&&data?.ids===ids?data:null}>{children}</Feed.Provider>;
}
export function ActiveCount(){
 const data=useContext(Feed);
 return data?.rows.length?<sup aria-hidden="true" style={{background:"#f4c15c",color:"#153e40",padding:"2px 5px",borderRadius:10}}>{data.rows.length}</sup>:null;
}
export function Active({navigate,compact=false}){
 const data=useContext(Feed);
 if(compact)return <button className="secondary" onClick={()=>navigate("active-ai")}>Bugün Öncelikli · {data?.rows.length??"…"}</button>;
 return <section className="active-ai" style={{overflowWrap:"anywhere",display:"grid",gap:16,gridTemplateColumns:"minmax(0,1fr)"}}>
 <header style={{background:"#103f42",color:"white",padding:"clamp(18px,4vw,46px)",borderRadius:24}}>
 <small>FİLİZ　 /　 AKTİF ZEKÂ MERKEZİ</small><h1 style={{color:"white",fontSize:"clamp(28px,4vw,54px)"}}>Bugün Öncelikli</h1>
 {data?<span>{data.count} parsel　·　{data.rows.length} öneri　·　{data.time}</span>:"Kaynaklar kontrol ediliyor…"}</header>
 {data&&<div role="status">{data.rows.length>0&&<strong>Öncelik sırasına göre {data.rows.length} öneri</strong>}{data.scans.length>0&&<p>Arka plan taraması · {data.scans.length}/{data.count} parsel · En eski kontrol {new Date(Math.min(...data.scans)).toLocaleString("tr-TR")}{data.missingTopics.length>0&&" · Eksik kaynak "+data.missingTopics.join(", ")}</p>}{data.missing.length>0&&<p>Okunamayan kaynaklar · {data.missing.join(", ")}</p>}
 {!data.rows.length&&(data.count?"Okunan kaynaklarda öncelikli sinyal yok.":"Sınırı kayıtlı bir işletme parseli gerekli.")}</div>}
 {data?.rows.map(r=><article key={r.key} style={{background:"white",borderRadius:18,padding:22,borderLeft:"6px solid "+(r.priority>=85?"#d97706":"#138379")}}>
 <small>{r.demo?"ÖRNEK · ":""}{r.source}</small><h2>{r.name}</h2><p>{r.reason}</p>
 <button className="primary" onClick={()=>navigate(r.page,r.field,r.options)}>Kaynağı incele →</button></article>)}
 {data?.events.length>0&&<details style={{background:"white",padding:18,borderRadius:16}}>
 <summary>Son 24 saat · Arka planda kaydedilen değişimler ({data.events.length})</summary>
 <p>Geçmiş kayıtlardır. Güncel durumu ilgili ekrandan doğrula.</p>
 {data.events.map((e,i)=><p key={i}><button className="secondary" onClick={()=>navigate(e.topic,e.field)}>{e.demo?"Örnek · ":""}{e.name} · {({"sensors":"Nem","vision":"Görüntü","solar":"Enerji","microclimate":"Don","soil-twin":"Toprak"})[e.topic]} · {new Date(e.at).toLocaleString("tr-TR")}</button></p>)}
 </details>}
 </section>;
}
