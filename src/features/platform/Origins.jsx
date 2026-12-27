import ChoiceRail from "../../components/ui/ChoiceRail";
import {useEffect,useState} from "react";
import {QrCode,Download,ShieldCheck,ArrowRight,Scale,FileCheck2,ScanLine} from "lucide-react";
import {api,apiBinary} from "../../api";
import "./origins.css";
const base="v1/deals/origins";
const labels={active:"Yayında",private:"Gizli",revoked:"İptal edildi"};
function download(blob,name){
 const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
export default function Origins({location,onNavigate}){
 const [data,set]=useState(null),[ticket,choose]=useState(""),[packet,show]=useState(null),[error,fail]=useState(""),[busy,lock]=useState(false);
 async function run(fn){
  lock(true);fail("");
  try{await fn()}catch(e){fail(e.message)}finally{lock(false)}
 }
 async function load(){
  const list=await api(base);set(list);
  const linked=list.tickets.find(t=>t.deal===location.plan)??(list.tickets.length===1?list.tickets[0]:null);
  choose(linked?.ticket||"");
 }
 useEffect(()=>{run(load)},[location.plan]);
 const selected=data?.tickets.find(t=>t.ticket===ticket);
 const existing=data?.rows.find(r=>r.ticket===ticket);
 function preview(id){return api(base+"/"+id).then(show)}
 function create(e){
  e.preventDefault();const form=new FormData(e.currentTarget);
  run(async()=>{
   const {id}=await api(base,{deal:selected.deal,ticket,passport:selected.passport||form.get("passport"),harvest:form.get("harvest"),variety:form.get("variety")});
   await load();choose(ticket);await preview(id);
  });
 }
 function state(row,next){
  if(next==="revoked"&&!confirm("Bu partinin tüm basılı etiketleri kalıcı olarak iptal edilecek. Devam edilsin mi?"))return;
  run(async()=>{await api(base+"/"+row.id,{state:next});show(null);await load()});
 }
 const i=packet?.info;
 return <div className="origins">
 <header><div><small>AGROMAX　 /　 İZLENEBİLİRLİK</small><h1>Menşe Pasaportları & QR</h1></div>
 <button onClick={()=>onNavigate("trade",undefined,{view:"settlement"})}>5C teslimatlar <ArrowRight size={16}/></button></header>
 {error&&<p role="alert">{error}</p>}
 <div className="or-grid"><section><h2>Parti seçimi</h2>
 {data?.tickets.length>0&&<ChoiceRail label="Kabul edilen kantar fişi" disabled={busy} value={ticket}
  onChange={value=>{choose(value);show(null)}} options={data.tickets.map(t=>({id:t.ticket,label:t.product,detail:t.day,icon:Scale}))}/>}
 {data&&!data.tickets.length&&<p>Satıcı olduğunuz kilogram veya ton bazlı teslimatlar, alıcı kantar fişini kabul ettiğinde burada görünür.</p>}
 {selected?.disputed&&<p role="alert">Bu teslimat hakem incelemesinde. Uyuşmazlık sonuçlanana kadar yayın durduruldu.</p>}
 {selected&&!selected.disputed&&!existing&&<form key={ticket} onSubmit={create}>
 <label>5A · Paylaşımı açık tarla<select required name="passport" disabled={!!selected.passport} defaultValue={selected.passport||""}><option value="">Parsel seçin</option>
 {data.fields.map(p=><option key={p.id} value={p.id}>{p.region} · {p.id.slice(-8)}</option>)}</select></label>
 <label>Gerçek hasat tarihi<input required type="date" max={selected.day} name="harvest" defaultValue={selected.harvest||""}/></label>
 <label>Çeşit · üretici beyanı<input name="variety" required maxLength={64}/></label>
 <label className="workflow-confirm"><input type="checkbox" required/> Parti ve tarla bağını doğruluyorum. Parti özeti, paylaşılabilir genelleştirilmiş yüzey ve ton başı çevre göstergeleri QR ile paylaşılsın.</label>
 <button disabled={busy}>Oluştur ve yayınla</button></form>}
 {existing&&<p>{labels[existing.state]} · {existing.variety}</p>}
 <h2>Parti etiketleri</h2>
 {data?.rows.map(r=><div key={r.id} className="or-row"><b>{r.variety} · {r.harvest}</b><p>{r.id.slice(-8)} · {labels[r.state]}</p>
 {r.state==="active"&&<button disabled={busy} onClick={()=>{show(null);run(()=>preview(r.id))}}>Etiketi aç</button>}
 {r.state!=="revoked"&&<><button disabled={busy} onClick={()=>state(r,r.state==="private"?"active":"private")}>{r.state==="private"?"Yayınla":"Gizle"}</button>
 <button disabled={busy} onClick={()=>state(r,"revoked")}>Geri çağır</button></>}</div>)}</section>
 <section>{!i?<><div className="origin-verification-flow"><div><Scale size={30}/><span>Kantar kabulü</span></div><div><FileCheck2 size={30}/><span>Kaynak bağlantısı</span></div><div><ScanLine size={30}/><span>Doğrulanabilir QR</span></div></div><h2>Etiket doğrulaması</h2><p>Her kabul edilmiş fişe tek kod verilir. Kod okutulduğunda güncel kaynaklar yeniden kontrol edilir. Gizlenen veya geri çağrılan kayıtların ayrıntıları açılmaz.</p>
 <p>QR üzerindeki adresin telefonunuzdan erişilebilir olması gerekir. Yerel bilgisayar adresleri başka cihazlarda çalışmaz.</p></>:<>
 <div className="la-passport-card"><small><ShieldCheck size={16}/> AGROMAX　 /　 PARTİ {i.id.slice(-8)}</small><h2>{i.product} · {i.variety}</h2>
 <p>{i.tons} ton · {i.region} · {i.harvest}</p>
 <img alt="Parti doğrulama QR kodu" src={"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(packet.svg)}/>
 <p>Su {i.water??"—"} m³/t · Karbon {i.carbon??"—"} kg CO₂e/t</p><p>{i.protection}</p>
 <div className="la-passport-badges">{i.badges.map(badge=><span key={badge}>{badge}</span>)}</div><details><summary>Doğrulama özeti</summary><code>{packet.digest}</code></details></div>
 <p><a href={packet.url} target="_blank" rel="noreferrer">Doğrulama sayfasını aç</a></p>
 {["localhost","127.0.0.1","[::1]"].includes(new URL(packet.url).hostname)&&<p role="alert">Yerel etiket · yalnızca bu bilgisayarda doğrulanır.</p>}
 <button onClick={()=>download(new Blob([packet.svg],{type:"image/svg+xml"}),i.id+".svg")}><Download size={16}/> QR · SVG</button>
 <button onClick={()=>run(async()=>download(await apiBinary(base+"/"+i.id+"?format=pdf"),i.id+".pdf"))}>PDF etiket</button></>}</section></div></div>
}
