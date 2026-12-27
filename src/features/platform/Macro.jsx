import {useState,useEffect} from "react";
import {Droplets,Globe2,Download,ShieldCheck} from "lucide-react";
import {api,apiBinary} from "../../api";
import "./macro.css";

const fmt=x=>x.toLocaleString("tr-TR",{maximumFractionDigits:1});
const day=(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10);
const defaults={source:"live",reserve:30000000,quota:30000000,rain:0,dam:0,heat:0};
const root="v1/macro";
function VolumeInput({value,onChange,label}){
 const [editing,setEditing]=useState(false),[draft,setDraft]=useState("");
 const numberFormat=new Intl.NumberFormat("tr-TR",{maximumFractionDigits:3});
 function parse(text){return Number(text.trim().replaceAll(".","").replace(",","."));}
 return <label className="mc-volume">{label}<span className="mc-volume-control"><input inputMode="decimal" type="text" required value={editing?draft:value===""?"":numberFormat.format(value)}
   onFocus={()=>{setDraft(value===""?"":numberFormat.format(value));setEditing(true)}}
   onChange={event=>{const next=event.target.value;setDraft(next);const parsed=parse(next);
     const valid=next.trim()!==""&&/^(?:[0-9]+|[0-9]{1,3}(?:\.[0-9]{3})+)(?:,[0-9]+)?$/.test(next)&&Number.isFinite(parsed)&&parsed>=0&&parsed<=1e12;
     event.target.setCustomValidity(valid?"":"0–1 trilyon m³ arasında bir değer girin.");
     if(valid)onChange(parsed);else if(!next.trim())onChange("");
   }} onBlur={event=>{if(event.target.validity.valid)setEditing(false)}}/><b>m³</b></span></label>;
}
function download(blob,name){
 const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
function Participation({meta,fields,change,busy}){
 const p=meta.permission;
 return <details className="mc-box"><summary><ShieldCheck size={18}/> Paylaşım izinleri · Bölgesel ağ {p.allowed?"açık":"kapalı"}</summary>
 <p>Makro katkı her parsel için ayrıca onaylanır. Son 7 günlük kayıtlar kullanılır. Aynı işletmenin parselleri tek işletme sayılır. En az {meta.k} işletme gerekir. Bir işletmenin tonaj veya su payı %40’ı aşarsa grup gizlenir.</p>
 {meta.manage&&<button disabled={busy} onClick={()=>change("v1/regional-intelligence/consent",{allowed:!p.allowed,expected:p.version})}>{p.allowed?"Bölgesel paylaşımı kapat":"3.1 bölgesel paylaşımına izin ver"}</button>}
 {meta.mine.map(r=><div key={r.field_id} className="mc-line"><p>{fields.find(f=>f.id===r.field_id)?.name} · {r.crop} · {r.day} · {p.allowed&&p.version===r.consent_version&&day(r.day,6)>=meta.day&&day(meta.day,30)<=r.harvest?"Katkı açık":"Etkin değil"}</p>
 {meta.manage&&<button disabled={busy} onClick={()=>change(root+"/withdraw",{field:r.field_id})}>Katkıyı çek</button>}</div>)}
 {p.allowed&&meta.manage&&<form onSubmit={e=>{e.preventDefault();change(root+"/share",{...Object.fromEntries(new FormData(e.currentTarget)),allow:true,version:p.version})}}>
 <div className="mc-cards">
 <label>Parsel<select name="field" required><option value="">Seçin</option>{fields.filter(f=>f.geometry&&!f.demo).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
 {Object.entries({province:"İl",basin:"Havza",crop:"Ürün"}).map(([key,title])=><label key={key}>{title}<select name={key} required><option value="">Seçin</option>{meta[key+"s"].map(v=><option key={v}>{v}</option>)}</select></label>)}
 <label>Beklenen hasat<input name="harvest" type="date" min={day(meta.day,30)} max={day(meta.day,60)} required/></label></div>
 <p>Buğdayda 3.3 ilk strateji ve 4.6 ilk profil kullanılır. Diğer ürünlerde 2C ilk seçenek, mısırda varsa 4.6 kullanılır. Tüm katkılar için 4.4 ve 4.7 gerekir.</p>
 <label><input type="checkbox" required/> Bölge, ürün ve hasat beyanımı doğruluyorum. Bu parselin model özetini anonim toplulaştırmaya açıyorum.</label>
 <button disabled={busy}>Katkıyı kaydet / yenile</button></form>}</details>
}
function Results({report}){
 const [group,select]=useState("basins");
 const r=report.result;
 if(!r)return <article className="mc-box"><h2>Yeterli örneklem yok</h2><p>İl, havza ve ürün eşleşmesinde paylaşılabilir grup oluşmadı. Örnek verilerle denemek için Prova seçin.</p></article>;
 const max=Math.max(1,...r.crops.map(x=>x.p90));
 return <>
 <div className="mc-cards">{[["Medyan rekolte",fmt(r.country.p50)+" t"],["Su talebi",fmt(r.demand)+" m³"],["Su açığı",fmt(r.gap)+" m³"],["Arz şoku payı","%"+fmt(r.country.shock)]].map(([label,n])=><article className="mc-box" key={label}><small>{label}</small><h2>{n}</h2></article>)}</div>
 <article className="mc-box"><div className="mc-line"><b><Droplets size={19}/> Su yeterliliği</b><strong>%{fmt(r.coverage)}</strong></div>
 <meter min="0" max="100" value={r.coverage}/><p>Kullanılabilir {fmt(r.available)} m³ · Rezerv ve kotanın düşük olanı esas alınır.</p></article>
 <article className="mc-box"><div className="mc-line"><h2>Rekolte bandı</h2><span>P10　 /　 P50　 /　 P90 · ton</span></div>
 {r.crops.map(x=><div key={x.name} className="mc-band"><div className="mc-line"><b>{x.name}</b><span>{fmt(x.p10)}　 /　 <strong>{fmt(x.p50)}</strong>　 /　 {fmt(x.p90)}</span></div>
 <div className="mc-scale"><i style={{left:x.p10/max*100+"%",width:(x.p90-x.p10)/max*100+"%"}}/><em style={{left:x.p50/max*100+"%"}}/></div></div>)}</article>
 <div className="mc-line"><h2>Risk dağılımı</h2><div>{[["basins","Havza"],["provinces","İl"],["national","Ülke"]].map(([k,t])=><button key={k} aria-pressed={group===k} onClick={()=>select(k)}>{t}</button>)}</div></div>
 <div className="mc-cards">{(group==="national"?[r.country]:r[group]).map(x=><article key={x.name} className="mc-box"><b>{x.name}</b><p>{fmt(x.p50)} ton · kayıp %{fmt(x.loss)}</p>
 <strong className={x.shock>30?"mc-warn":""}>Arz şoku %{fmt(x.shock)}</strong><meter min="0" max="100" value={x.shock} aria-label={x.name+" arz şoku"}/><p>Su açığı {fmt(x.gap)} m³</p></article>)}</div></>
}
export default function Macro({fields}){
 const [meta,setMeta]=useState(),[q,set]=useState(defaults),[report,show]=useState(),[error,fail]=useState(""),[busy,lock]=useState(false);
 async function run(query,mutation){
  lock(true);fail("");show(null);
  try{
   if(mutation)await mutation();
   setMeta(await api(root));
   show(await api(root+"/report",query));
  }catch(e){fail(e.message)}finally{lock(false)}
 }
 useEffect(()=>{run(defaults)},[]);
 function source(source){const next={...q,source};set(next);run(next)}
 async function exportFile(pdf){
  try{
   const blob=pdf?await apiBinary(root+"/pdf",{method:"POST",body:JSON.stringify(report.input),headers:{"Content-Type":"application/json"}}):new Blob([JSON.stringify(report,null,2)],{type:"application/json"});
   download(blob,"AgroMax-"+report.input.source+"-"+report.day+(pdf?".pdf":".json"));
  }catch(e){fail(e.message)}
 }
 return <div className="mc">
 <div className="mc-line"><div><small><Globe2 size={18}/>　AGROMAX　/　06.5</small><h1>Makro Gıda & Kuraklık Merkezi</h1></div>
 <div><button disabled={busy} aria-pressed={q.source==="live"} onClick={()=>source("live")}>Rızalı ağ</button><button disabled={busy} aria-pressed={q.source==="rehearsal"} onClick={()=>source("rehearsal")}>Prova</button></div></div>
 <p className={q.source==="live"?"mc-tag":"mc-tag mc-warn"}>{q.source==="live"?"Türkiye · Yalnızca katılımcılar · Ulusal istatistik değildir":"PROVA · Sentetik veriler · Gerçek havuza eklenmez"}　/　Hasada 30–60 gün</p>
 <div className="mc-layout"><form className="mc-box" onSubmit={e=>{e.preventDefault();run(q)}}><h2>Kuraklık senaryosu</h2>
 <p>Referans girdileri · Bakanlık veya canlı baraj verisi bağlı değil.</p>
 <fieldset disabled={busy}><div className="mc-volume-pair">{[["reserve","Kullanılabilir rezerv"],["quota","Dönem kotası"]].map(([key,label])=><VolumeInput key={key} value={q[key]} label={label} onChange={value=>{show(null);set({...q,[key]:value})}}/>)}</div>
 <div className="mc-scenario-sliders">{[["rain","Yağış azalması · %",100],["dam","Rezerv azalması · %",100],["heat","Sıcak hava artışı · °C",10]].map(([key,label,max])=><label key={key}><span>{label}<b>{fmt(q[key])}</b></span>
 <input type="range" min="0" max={max} step="any" value={q[key]} required onChange={e=>{show(null);set({...q,[key]:+e.target.value})}}/></label>)}</div>
 <button type="button" onClick={()=>{set({...q,rain:30,dam:20,heat:6});show(null)}}>−%30 yağış · −%20 rezerv · +6°C</button>
 <button className="mc-go">Senaryoyu çalıştır</button></fieldset></form>
 <section>{error&&<p role="alert">{error}</p>}{busy?<p>Toplulaştırılıyor…</p>:report?<><Results report={report}/>
 <article className="mc-box"><b>Makro brifing · {report.day}</b><p>{report.method}. Arz şoku, üretimin başlangıca göre %20’den fazla düştüğü senaryoların payıdır. Bantlar temsili duyarlılık aralıklarıdır.</p>
 <button onClick={()=>exportFile(false)}><Download size={16}/> JSON</button><button onClick={()=>exportFile(true)}>PDF indir</button></article></>:!error&&<p>Yeni girdileri karşılaştırmak için senaryoyu çalıştırın.</p>}</section></div>
 {meta&&<Participation {...{meta,fields,busy}} change={(path,body)=>run(q,()=>api(path,body))}/>}</div>
}
