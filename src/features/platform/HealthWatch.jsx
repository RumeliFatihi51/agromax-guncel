import {useEffect,useState} from "react";
import {Radar,Wind,ClipboardCheck,ShieldCheck,ArrowDown,Pause,Play,CloudSun} from "lucide-react";
import BarrierEditor from "./BarrierEditor";
import {api} from "../../api";
import "./health-watch.css";

const names={disease:"Hastalık",pest:"Zararlı",clear:"Bulgu görülmedi"};
const date=value=>new Date(value).toLocaleString("tr-TR",{timeZone:"Europe/Istanbul",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
const n=value=>value==null?"—":value.toLocaleString("tr-TR",{maximumFractionDigits:1});
function Parcel({geometry}){
 const polys=geometry.type==="Polygon"?[geometry.coordinates]:geometry.coordinates;
 const points=polys.flat(2),x=points.map(p=>p[0]),y=points.map(p=>p[1]);
 const mid=a=>(Math.max(...a)+Math.min(...a))/2;
 const cx=mid(x),cy=mid(y),factor=Math.cos(cy*Math.PI/180);
 const scale=178/Math.max(.000001,(Math.max(...x)-Math.min(...x))*factor,Math.max(...y)-Math.min(...y));
 return <svg viewBox="0 0 360 240" role="img" aria-label="Seçili parsel sınırı">
 <defs><pattern id="hw-lines" width="18" height="18" patternUnits="userSpaceOnUse"><path d="M18 0H0V18" stroke="#b0dadb" opacity=".15" fill="none"/></pattern></defs>
 <rect width="360" height="240" fill="url(#hw-lines)"/>
 {polys.map((poly,i)=><path key={i} fillRule="evenodd" fill="#62c8a950" stroke="#9ce6be" strokeWidth="2" d={poly.map(r=>"M"+r.map(([a,b])=>[180+(a-cx)*factor*scale,120-(b-cy)*scale].join(",")).join("L")+"Z").join(" ")}/>)}
 <path d="M324 48l6-20 6 20-6-4Z" fill="#fff"/><text x="330" y="21" fill="white" fontSize="12" textAnchor="middle">K</text></svg>;
}
function Weather({field}){
 const [hours,set]=useState(),[mock,simulate]=useState(false),[i,seek]=useState(0),[playing,play]=useState(false),[error,fail]=useState("");
 useEffect(()=>{
   if(mock)return;
   const controller=new AbortController();
   api("v1/fields/"+field.id+"/health-watch/weather",undefined,"GET",{signal:controller.signal})
    .then(r=>{if(!controller.signal.aborted)set(r)})
    .catch(()=>{if(!controller.signal.aborted)fail("Hava sağlayıcısına erişilemedi.")});
   return ()=>controller.abort();
 },[field.id,mock]);
 const rows=mock?Array.from({length:73},(_,j)=>({from:j<24?270:j<48?180:90,speed:Math.round(18+4*Math.cos(j/8)),temp:19+5*Math.sin(j*Math.PI/12),humidity:62-12*Math.sin(j*Math.PI/12)})):hours?.hours??[];
 const point=rows[i];
 useEffect(()=>{
   if(!playing||i>=72){play(false);return}
   const timer=setTimeout(()=>seek(i+1),420);return ()=>clearTimeout(timer);
 },[playing,i]);
 return <section className="hw-panel">
 <div className="hw-row"><h2><Wind/> Saatlik hava</h2>
 <button aria-pressed={mock} onClick={()=>{simulate(!mock);play(false);seek(0);fail("");set(null)}}>{mock?"Sağlayıcıya dön":"Hava provası"}</button></div>
 <p>{mock?"PROVA · Örnek hava serisi. Sunucuya kaydedilmez.":error||(!hours?"Hava tahmini yükleniyor…":hours.source?hours.source+" · "+date(hours.updated):"Saatlik tahmin yok.")}</p>
 {point&&<>
 <div className="hw-stats">
 <div><small>{mock?"Prova":"Tahmin"}</small><strong>+{i} sa</strong>{point.at&&date(point.at)}</div>
 <div><small>Rüzgârın geldiği yön</small><strong>{point.from!=null&&<ArrowDown style={{transform:"rotate("+point.from+"deg)"}}/>} {n(point.from)}°</strong>{n(point.speed)} km/sa</div>
 <div><small>Sıcaklık</small><strong>{n(point.temp)} °C</strong></div>
 <div><small>Bağıl nem</small><strong>%{n(point.humidity)}</strong></div></div>
 <div className="hw-bars" aria-label="Saatlik rüzgâr hızı">{rows.map((r,j)=><i key={j} style={{height:r.speed==null?1:Math.min(100,2+2*r.speed),background:j===i?"#ce671c":r.speed==null?"#dadede":"#368e90"}}/>)}</div>
 <input aria-label="Tahmin saati" type="range" value={i} onChange={e=>{play(false);seek(+e.target.value)}} min="0" max="72"/>
 <div className="hw-row"><button aria-label={playing?"Duraklat":"Oynat"} onClick={()=>{if(i===72)seek(0);play(!playing)}}>{playing?<Pause/>:<Play/>}</button>{[0,24,48,72].map(h=><button key={h} onClick={()=>{play(false);seek(h)}}>{h} sa</button>)}</div>
 <p>Ok hava akışını gösterir. Boş saatlerde ölçüm veya tahmin yoktur.</p></>}
 </section>
}
function Reports({field,onNavigate}){
 const [preview,previewMode]=useState(false);
 const [drawing,setDrawing]=useState(false);
 const path="v1/fields/"+field.id+"/health-watch";
 const [data,set]=useState(),[error,fail]=useState(""),[busy,save]=useState(false),[kind,choose]=useState("pest");
 useEffect(()=>{
   const controller=new AbortController();
   api(path,undefined,"GET",{signal:controller.signal}).then(r=>{if(!controller.signal.aborted)set(r)}).catch(e=>{if(!controller.signal.aborted)fail(e.message)});
   return ()=>controller.abort();
 },[path]);
 async function record(e){
   e.preventDefault();
   const form=e.currentTarget,values=new FormData(form);
   save(true);fail("");
   try{
     const r=await api(path,{geometry:data.geometry,category:kind,evidence:values.get("evidence"),share:values.has("share"),attested:values.has("attested")});
     set(r);form.reset();choose("pest");
   }catch(e){fail(e.message)}finally{save(false)}
 }
 if(!data)return <p role="status">{error||"Kayıtlar okunuyor…"}</p>;
 const recent=data.history[0];
 const sample=preview&&data.sample;
 const counts=Object.keys(names).map((key,i)=>[names[key],sample?[3,5,12][i]:data.history.filter(r=>r.category===key).length]);
 const weeks=sample?[{week:"Örnek hafta A",category:"pest",range:"6–10"},{week:"Örnek hafta B",category:"disease",range:"11–20"}]:data.weekly;
 return <>
 {data.sample&&<div className="hw-preview hw-row"><strong>{sample?"PROVA · Temsili sayaçlar ve bildirimler. Hiçbir kayıt paylaşılmaz.":"Örnek işletme · Bölgesel paylaşım kapalı"}</strong>
 <button onClick={()=>previewMode(!preview)}>{sample?"Önizlemeyi kapat":"Örnek raporu göster"}</button></div>}
 <div className="hw-grid">
 <section className="hw-map"><small>{data.sample?"ÖRNEK PARSEL":"PARSEL SINIRI"}</small><h2>{field.name}</h2><Parcel geometry={field.geometry}/><small>Yalnızca seçili parsel · Kuzey yukarıda</small></section>
 <section className="hw-panel"><h2><ClipboardCheck/> Yerel saha gözlemleri</h2>
 <p>{sample?"Örnek rapor · 20 saha kontrolü":recent?date(recent.at)+" · "+names[recent.category]:"Henüz belgeye dayalı gözlem yok."}</p>
 {counts.map(([label,num])=><div className="hw-count" key={label}><span>{label}</span><progress value={num} max={sample?20:data.history.length||1}/><b>{num}</b></div>)}
 <small>{sample?"Örnek gösterim":"Son 50 kayıt"} · Sayılar vaka olasılığı değildir.</small>
 {!sample&&<div className="hw-actions">
 {(data.sample||data.canDraft)&&<button className="hw-primary" aria-expanded={drawing} onClick={()=>setDrawing(!drawing)}>{drawing?"Çizim panelini kapat":"Bariyer şeridi çiz"}</button>}
 <button onClick={()=>onNavigate("application-center",field.id,{view:"health"})}>2A saha kontrolü taslağı</button>
 <button onClick={()=>onNavigate("live-scout",field.id)}>3.2 keşif provası</button>
 <button onClick={()=>onNavigate("assistant",field.id,{question:"Parselimdeki son saha kaydı "+(recent?names[recent.category]+" ("+date(recent.at)+")":"bulunmuyor")+". Eksik kayıtları ve uzman incelemesi için gereken belgeleri özetle."})}>Filiz ile incele</button>
 </div>}</section></div>
 {drawing&&!sample&&<BarrierEditor {...{field,onNavigate}} geometry={data.geometry} sample={data.sample}/>}
 <section className="hw-panel"><div className="hw-row"><h2><ShieldCheck/> Bölgesel bildirimler</h2>
 <button onClick={()=>onNavigate("regional-intelligence",field.id)}>3.1 paylaşım ayarları</button></div>
 <p>Son dört tamamlanmış hafta · En az {data.threshold} farklı komşu işletme · Yönetici beyanı</p>
 {weeks.length?weeks.map(r=><div className="hw-row hw-week" key={r.week+r.category}><span>{r.week}</span><b>{names[r.category]}</b><span>{r.range} işletme</span></div>):
 <strong>{data.sample?"Örnek parseller bölgesel havuza katılmaz.":!data.allowed?"İşletme paylaşım izni kapalı.":!data.ready?"Güncel 3.1 eşleşmesi yok.":"Yayımlanabilir grup bulunmuyor."}</strong>}
 </section>
 {data.manage&&<form className="hw-panel" onSubmit={record}><h2>Belgeye dayalı kontrol kaydı</h2>
 <div className="hw-actions"><select aria-label="Gözlem sonucu" value={kind} onChange={e=>choose(e.target.value)}>{Object.entries(names).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
 <input name="evidence" minLength={4} maxLength={96} required placeholder="Saha rapor numarası" aria-label="Saha rapor numarası"/></div>
 <label><input type="checkbox" name="attested" required/> Uzman raporunu kontrol ettim.</label>
 {data.ready&&kind!=="clear"&&<label><input type="checkbox" name="share"/> Bu kaydı anonim haftalık özete dahil et.</label>}
 <button disabled={busy} className="hw-primary">Gözlemi kaydet</button>
 {error&&<p role="alert">{error}</p>}</form>}
 {!sample&&data.history.length>0&&<section className="hw-panel"><h2>Kontrol geçmişi</h2>{data.history.map(r=><p key={r.evidence}>{date(r.at)} · {names[r.category]} · {r.evidence} · {r.shared?"Paylaşım izinli":"İşletmeye özel"}</p>)}</section>}
 </>
}
export default function HealthWatch({fields,location,onNavigate}){
 const list=fields.filter(f=>f.geometry),field=list.find(f=>f.id===location.field)??list[0];
 const [weather,show]=useState(false);
 return <div className="health-watch">
 <div className="hw-row"><div><small>TARLALAR　 /　 BİTKİ SAĞLIĞI</small><h1>Salgın ve Zararlı Radarı</h1></div>
 <select aria-label="Parsel" value={field?.id??""} onChange={e=>onNavigate("health-watch",e.target.value)}>{list.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></div>
 <div className="hw-actions"><button aria-pressed={!weather} onClick={()=>show(false)}><Radar/> Gözlemler</button><button aria-pressed={weather} onClick={()=>show(true)}><CloudSun/> Hava takibi</button></div>
 <small>Gözlem ve takip ekranı · Yayılım tahmini veya kimyasal uygulama önerisi üretmez.</small>
 {!field?<p>Önce sınırı kayıtlı bir parsel seçin.</p>:weather?<Weather key={field.id} field={field}/>:<Reports key={field.id} {...{field,onNavigate}}/>}
 </div>
}
