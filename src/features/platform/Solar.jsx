import {Waterfall,usePlaybackKeys} from "../../components/ui/BodyVisuals";
import { formatTry } from "../../i18n/currency.js";
import {useState,useMemo} from "react";
import {Sun,ArrowRight} from "lucide-react";
import {optimizeSolar} from "../../../shared/solar";
import {api} from "../../api";
import {usePlans} from "./SolarBudget";
import "./solar.css";

const defaults={hours:72,power:18,flow:60,solar:16,night:2,day:4,peak:7,prices:"",rain:"",
 tank:3000,initial:2500,reserve:150,recharge:50,fc:.32,wp:.14,depth:.8,deficit:32,fraction:.5,intake:20,
 et0:5,kc:1,eff:.9,preferred:18};
const groups=[
 ["Plan ve enerji",{hours:"Ufuk · 24–168 sa",preferred:"Standart saat · 0–23",power:"Pompa · kW",flow:"Debi · m³/sa",solar:"GES tepe · kW",night:"Gece · ₺/kWh",day:"Gündüz · ₺/kWh",peak:"Puant · ₺/kWh"}],
 ["Kuyu / havuz",{tank:"Kapasite · m³",initial:"Başlangıç · m³",reserve:"Alt sınır · m³",recharge:"Besleme · m³/sa"}],
 ["Kök bölgesi",{fc:"Tarla kapasitesi · oran",wp:"Solma noktası · oran",depth:"Kök · m",deficit:"İlk açık · mm",fraction:"İzinli tüketim oranı",intake:"Sızma limiti · mm/sa",et0:"ET₀ · mm/gün",kc:"Kc",eff:"Sulama verimi · oran"}]
];
const fmt=n=>n.toLocaleString("tr-TR",{maximumFractionDigits:2});
const series=str=>str.trim()?str.trim().split(/[;\s]+/).map(s=>Number(s.replace(",","."))):[];
const date=(day,i)=>new Date(Date.parse(day)+86400000*i).toISOString().slice(0,10);
const clock=s=>String(s.h).padStart(2,"0")+":00";
function Chart({rows,day,limit,peakHours}){
 const [hour,set]=useState(0);
 const i=Math.min(hour,rows.length-1),s=rows[i];
 usePlaybackKeys({seek:set,current:i,max:rows.length-1});
 const x=j=>800*(j+.5)/rows.length;
 const curves=[["sun","GES · kW","#c57804"],["price","Tarife · ₺/kWh","#825ac6"],["moisture","Nem · %","#087978"]];
 return <article><h3>Saatlik denge</h3>
 <div className="sol-line">{curves.map(([k,label,c])=><strong key={k} style={{color:c}}>{label}　{k==="price"?formatTry(s[k]):fmt(s[k])}</strong>)}<b>Pompa {s.on?"açık":"kapalı"}</b></div>
 <svg viewBox="0 0 800 195" role="img" aria-label="GES, tarife, pompa ve kök nemi" onPointerMove={event=>{if(event.pointerType==="mouse"){const rect=event.currentTarget.getBoundingClientRect();set(Math.max(0,Math.min(rows.length-1,Math.floor((event.clientX-rect.left)/rect.width*rows.length))));}}}>
 {peakHours&&rows.map((row,j)=>row.h>=17&&row.h<22?<rect key={j} x={800*j/rows.length} y="0" width={800/rows.length} height="175" fill="#f4e8d4"/>:null)}
 {(()=>{const top=Math.max(.001,...rows.map(r=>r.sun));return <path d={"M0 175 "+rows.map((r,j)=>"L"+x(j)+" "+(175-155*r.sun/top)).join(" ")+" L800 175Z"} fill="#f4dca0" opacity=".65"/>;})()}
 {[15,55,95,135,175].map(y=><path key={y} d={"M0 "+y+"h800"} stroke="#dde6e4"/>)}
 {rows.map(r=>r.on&&<rect key={r.i} x={800*r.i/rows.length} y="8" width={800/rows.length} height="169" fill="#c0e1fc"/>)}
 {curves.map(([key,,color])=>{
 const top=Math.max(.001,...rows.map(r=>r[key]));
 if(key==="price")return <path key={key} d={rows.map((r,j)=>(j?"H"+(800*j/rows.length)+" V":"M0 ")+(175-155*r[key]/top)).join(" ")+" H800"} stroke={color} strokeWidth="2.5" fill="none"/>;
 return <polyline key={key} stroke={color} strokeWidth="3" fill="none" points={rows.map((r,j)=>x(j)+","+(175-155*r[key]/top)).join(" ")}/>})}
 <path d={"M"+x(i)+" 4v180"} stroke="#153747" strokeDasharray="4 3"/>
 </svg>
 <input aria-label="Saati incele" type="range" min="0" max={rows.length-1} value={i} onChange={e=>set(+e.target.value)}/>
 <b>{date(day,Math.floor(i/24))} · {clock(s)}</b>　Açık {fmt(s.deficit)} / {fmt(limit)} mm · Rezerv {fmt(s.low)} m³
 <p>Eğriler kendi maksimumlarına göre ölçekli. Mavi bantlar pompa saatlerini, sarı alan GES üretimini gösterir. {peakHours?"Bej bantlar puant saatleridir.":""}</p></article>
}
function Run({field,onNavigate}){
 const data=usePlans(field),area=data?.zones?.[0]?.areaM2;
 const [form,set]=useState(defaults),[busy,lock]=useState(false),[error,fail]=useState("");
 const outcome=useMemo(()=>{
 if(!area)return {};
 try{
 const settings={...form,prices:series(form.prices),rain:series(form.rain)};
 return {...optimizeSolar(settings,area),settings,mutation:crypto.randomUUID().replaceAll("-","")};
 }catch(e){return {problem:e.issues?"Girdi aralıklarını ve saatlik değerleri kontrol edin.":e.message}}
 },[area,form]);
 if(!area)return <p>{data?.error||"Parsel su bütçesi yükleniyor…"}</p>;
 const start=date(data.today,1),{standard:a,optimized:b,saving,problem}=outcome;
 async function save(page){
 lock(true);fail("");
 try{
 const {row}=await api("v1/fields/"+field.id+"/application-plans",{action:"createSolar",mutation:outcome.mutation,geometry:data.geometry,settings:outcome.settings,start},"POST");
 onNavigate(page,field.id,{plan:row.id});
 }catch(e){fail(e.message)}finally{lock(false)}
 }
 return <div className="sol-layout">
 <section className="sol-results">{problem?<article role="alert">{problem}</article>:<>
 <div className="sol-comparison">
 <Chart rows={b.rows} day={start} limit={outcome.limit} peakHours={!form.prices.trim()}/>
 <Waterfall start={a.cost} end={b.cost} format={formatTry} label="Standart plandan optimize plana enerji maliyeti"/>
 </div>
 <div className="sol-summary"><div className="sol-gain"><Sun size={32}/><div>Net tasarruf<h2>{formatTry(saving)} · {a.cost?"%"+fmt(100*saving/a.cost):"oran yok"}</h2></div>
 <span>Stres 0 sa · En düşük rezerv {fmt(Math.min(...b.rows.map(r=>r.low)))} m³</span></div>
 <article><table><thead><tr><th>Enerji ve su</th><th>Standart</th><th>Optimize</th></tr></thead><tbody>
 {[["Maliyet ₺","cost"],["GES %","pv"],["Puant kWh","peak"],["Su m³","water"]].map(([l,k])=><tr key={k}><td>{l}</td><td>{k==="cost"?formatTry(a[k]):fmt(a[k])}</td><td><b>{k==="cost"?formatTry(b[k]):fmt(b[k])}</b></td></tr>)}</tbody></table></article></div>
 <article><h3>Pompa takvimi · Türkiye saati</h3><p>Bir hücre bir saat. Üst sıra standart, alt sıra optimize.</p>
 {Array.from({length:Math.ceil(b.rows.length/24)},(_,j)=><div key={j}><strong>{date(start,j)}</strong>
 {[a,b].map((p,k)=><div className="sol-days" key={k}>{p.rows.slice(j*24,j*24+24).map(s=><span key={s.i} title={clock(s)+" · "+fmt(s.low)+" m³"} className={s.on?k?"active":"regular":""}>{s.h}</span>)}</div>)}</div>)}
 <p>Başlangıç açığını aşmadan sezon kesitini bitiren en az tam saat sayısı kullanılır. ET₀ × Kc güne eşit yayılır. Sabit debi, saat sonunda sınırlı besleme ve homojen toprak varsayılır.</p>
 {field.demo?<p>Demo · kayıt için kendi parselinizi seçin.</p>:b.water>0?<div className="sol-line">{[["application-center","2A taslağı oluştur"],["impact","Taslağı 2C’de kıyasla"]].map(([id,t])=><button disabled={busy} key={id} onClick={()=>save(id)}>{t}<ArrowRight size={16}/></button>)}</div>:<b>Sulama gerekmiyor.</b>}
 {error&&<p role="alert">{error}</p>}<p>Simülasyon · Pompa komutu gönderilmez. Donanım için saha kabulü gerekir.</p></article></>}</section>
 <article className="sol-controls"><b>{fmt(area/10000)} ha · {start}</b><p>Referans senaryo. Ölçümlerinizi ve tarifenizi girin.</p>
 <fieldset disabled={busy}>
 {groups.map(([title,items],idx)=><details key={title} open={!idx}><summary>{title}</summary><div className="sol-input">{Object.entries(items).map(([k,label])=><label key={k}>{label}<input type="number" step="any" value={form[k]} onChange={e=>set({...form,[k]:e.target.value===""?"":+e.target.value})}/></label>)}</div></details>)}
 <details><summary>Saatlik fiyat ve yağış</summary><p>Boşlukla ayrılmış 24 değer her gün tekrarlanır. Tüm saatleri de girebilirsiniz.</p>
 {["prices","rain"].map(k=><label key={k}>{k==="prices"?"Spot ₺/kWh":"Etkin yağış mm"}<textarea value={form[k]} onChange={e=>set({...form,[k]:e.target.value})}/></label>)}</details></fieldset>
 <p>06–17 gündüz · 17–22 puant · 22–06 gece. GES 06–18 referans eğrisi. Yağış boşsa sıfır kabul edilir.</p></article>
 </div>
}
export default function Solar({fields,location,onNavigate}){
 const list=fields.filter(f=>f.geometry),field=list.find(f=>f.id===location.field)??list[0];
 return <div className="sol"><div className="sol-line"><div><small>DİJİTAL İKİZ　 /　 6.3</small><h1>Güneş–Su–Tarife Optimizasyonu</h1></div>
</div>
 {field?<Run key={field.id} {...{field,onNavigate}}/>:<p>Sınırı kayıtlı parsel gerekli.</p>}</div>
}
