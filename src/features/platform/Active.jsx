import { Filter, Flame } from "lucide-react";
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
export const useActiveFeed=()=>useContext(Feed);
export function ActiveCount(){
 const data=useContext(Feed);
 return data?.rows.length?<sup aria-hidden="true" style={{background:"#f4c15c",color:"#153e40",padding:"2px 5px",borderRadius:10}}>{data.rows.length}</sup>:null;
}
export function Active({navigate,compact=false}){
 const data=useContext(Feed);
 const [source,setSource]=useState("");
 const [urgent,setUrgent]=useState(false);
 const sources=[...new Set(data?.rows.map(row=>row.source)??[])];
 const sourceFilter=sources.includes(source)?source:"";
 const rows=(data?.rows??[]).filter(row=>(!sourceFilter||row.source===sourceFilter)&&(!urgent||row.priority>=85));
 if(compact)return <button className="secondary" onClick={()=>navigate("active-ai")}>Bugün Öncelikli · {data?.rows.length??"…"}</button>;
 return <section className="active-ai os27-active">
 <header className="os27-heading">
 <div><h1>Bugün Öncelikli</h1><p>Filiz · Aktif Zekâ Merkezi</p></div>
 {data?<span>Son tarama · {data.time}</span>:"Kaynaklar kontrol ediliyor…"}</header>
 {data&&<div className="os27-kpis os27-active-kpis">{[["İzlenen parseller",data.count],["Öncelikli öneri",data.rows.length],["Arka plan kontrolü",data.scans.length],["Okunamayan kaynak",data.missing.length]].map(([label,value])=><article key={label}><small>{label}</small><strong>{value}</strong></article>)}</div>}
 {data&&<div className="os27-active-status" role="status">{data.rows.length>0&&<strong>Öncelik sırasına göre {data.rows.length} öneri</strong>}{data.scans.length>0&&<p>Arka plan taraması · {data.scans.length}/{data.count} parsel · En eski kontrol {new Date(Math.min(...data.scans)).toLocaleString("tr-TR")}{data.missingTopics.length>0&&" · Eksik kaynak "+data.missingTopics.join(", ")}</p>}{data.missing.length>0&&<p>Okunamayan kaynaklar · {data.missing.join(", ")}</p>}
 {!data.rows.length&&(data.count?"Okunan kaynaklarda öncelikli sinyal yok.":"Sınırı kayıtlı bir işletme parseli gerekli.")}</div>}
 {data&&<div className="la-priority active-dispatch"><div className="active-priority-matrix"><div><h2>Öncelik görünümü</h2><p>{rows.length} seçili öneri</p></div>{[["Acil / yüksek",data.rows.filter(row=>row.priority>=85).length,"high"],["İnceleme / izleme",data.rows.filter(row=>row.priority<85).length,"normal"]].map(([title,count,tone])=><article key={tone} data-tone={tone}><small>{title}</small><strong>{count}</strong><meter min="0" max={Math.max(1,data.rows.length)} value={count}/></article>)}</div>{rows.slice(0,3).map(row=><label className="active-priority-row" key={row.key}><span>{row.name} · {row.source}</span><b>{row.priority}</b><meter min="0" max="100" value={row.priority}/></label>)}<div className="focus-filters">
 <div className="focus-sources" role="group" aria-label="Öneri kaynağı"><span><Filter size={15}/> Kaynak</span>
 {["",...sources].map(value=><button type="button" key={value} aria-pressed={sourceFilter===value} onClick={()=>setSource(value)}>{value||"Tümü"}</button>)}
 </div>
 <button className="focus-urgent" type="button" aria-pressed={urgent} onClick={()=>setUrgent(value=>!value)}><Flame size={16}/> Yüksek öncelik</button>
 </div>{!rows.length&&<p>Filtreye uygun öneri yok.</p>}</div>}
 {rows.map(r=><article key={r.key} className="os27-active-row" data-priority={r.priority>=85?"high":"normal"}>
 <small>{r.demo?"ÖRNEK · ":""}{r.source}</small><h2>{r.name}</h2><p>{r.reason}</p>
 <button className="primary" onClick={()=>navigate(r.page,r.field,r.options)}>Kaynağı incele →</button></article>)}
 {data?.events.length>0&&<details style={{background:"white",padding:18,borderRadius:16}}>
 <summary>Son 24 saat · Arka planda kaydedilen değişimler ({data.events.length})</summary>
 <p>Geçmiş kayıtlardır. Güncel durumu ilgili ekrandan doğrula.</p>
 {data.events.map((e,i)=><p key={i}><button className="secondary" onClick={()=>navigate(e.topic,e.field)}>{e.demo?"Örnek · ":""}{e.name} · {({"sensors":"Nem","vision":"Görüntü","solar":"Enerji","microclimate":"Don","soil-twin":"Toprak"})[e.topic]} · {new Date(e.at).toLocaleString("tr-TR")}</button></p>)}
 </details>}
 </section>;
}
