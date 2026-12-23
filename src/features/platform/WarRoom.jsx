import {useEffect,useRef,useState} from "react";
import {Pause,Play,GitBranch,History,SkipBack,SkipForward} from "lucide-react";
import {api} from "../../api";
import "./war-room.css";
const fmt=v=>v==null?"—":v.toLocaleString("tr-TR",{maximumFractionDigits:2});
const delta=(a,b)=>a==null||b==null?"—":(b>a?"+":"")+fmt(b-a);
const layers={root:["Kök su açığı","mm",0,140],temp:["Gece sıcaklığı","°C",-6,28],ndvi:["Küp · NDVI","",-.2,.9],gdd:["Termal zaman","°C·gün",0,1600],biomass:["Biyokütle","kg/ha",0,18000]};
const presets={heat:[6,0,7,null,false],dry:[0,-40,30,null,false],skip:[0,0,1,0,false],frost:[0,0,1,null,true]};
function change(k){
 const [temperature,rainPct,duration,irrigation,frost]=presets[k];
 return {temperature,rainPct,duration,irrigation,frost};
}
function Terrain({surface,frame,layer,other,angle,title}){
 const ref=useRef(),[hover,setHover]=useState("");
 const [,unit,lo,hi]=layers[layer];
 const vals=f=>Array.isArray(f[layer])?f[layer]:Array(surface.cells.filter(Boolean).length).fill(f[layer]);
 const values=vals(frame),prior=other&&vals(other);
 const data=values.map((n,i)=>n==null||prior&&prior[i]==null?null:prior?n-prior[i]:n);
 const span=Math.max(.01,...data.map(n=>Math.abs(n??0)));
 useEffect(()=>{
   const canvas=ref.current,ctx=canvas.getContext("2d"),w=960,h=510;
   ctx.clearRect(0,0,w,h);
   const cells=surface.cells.filter(Boolean),min=Math.min(...cells.map(c=>c.elevation)),max=Math.max(...cells.map(c=>c.elevation));
   const a=angle*Math.PI/180,cos=Math.cos(a),sin=Math.sin(a);
   const scale=740/Math.hypot(surface.cols*surface.dx,surface.rows*surface.dy);
   const project=([x,y],z)=>[w/2+(x*cos-y*sin)*scale,270+(x*sin+y*cos)*scale*.49-z];
   const paths=[];
   const rows=cells.map((c,i)=>({c,i,depth:c.x*sin+c.y*cos})).sort((a,b)=>a.depth-b.depth);
   for(const {c,i} of rows){
     const n=data[i],ratio=n==null?0:Math.max(0,Math.min(1,prior ? .5+n/(2*span):(n-lo)/(hi-lo)));
     const z=26+(c.elevation-min)*Math.min(scale*6,92/(max-min||1))+(n==null?0:ratio*37);
     const color=n==null?"#9caeb3":prior?"hsl("+(ratio>.5?12:184)+" 62% "+(91-100*Math.abs(ratio-.5))+"%)":
       "hsl("+(185-167*ratio)+" 62% "+(35+22*Math.sin(Math.PI*ratio))+"%)";
     for(const rings of c.footprint??[]){
       const top=new Path2D();
       for(const ring of rings){
         const points=ring.map(p=>project(p,z));
         points.forEach(([x,y],k)=>{
           if(!k){top.moveTo(x,y);return}
           top.lineTo(x,y);
           const [u,v]=points[k-1];
           ctx.beginPath();ctx.moveTo(u,v);ctx.lineTo(x,y);ctx.lineTo(x,y+z);ctx.lineTo(u,v+z);ctx.closePath();
           ctx.fillStyle="#235660";ctx.fill();
         });
         top.closePath();
       }
       ctx.fillStyle=color;ctx.fill(top,"evenodd");ctx.strokeStyle="#ffffff45";ctx.lineWidth=1;ctx.stroke(top);
       paths.push({top,c,n});
     }
   }
   canvas.onpointermove=e=>{
     const r=canvas.getBoundingClientRect();
     const hit=paths.findLast(p=>ctx.isPointInPath(p.top,(e.clientX-r.left)*w/r.width,(e.clientY-r.top)*h/r.height,"evenodd"));
     setHover(hit?hit.c.lat.toFixed(5)+" · "+hit.c.lon.toFixed(5)+" / "+fmt(hit.n)+" "+unit:"");
   };
   return ()=>{canvas.onpointermove=null};
 },[surface,frame,layer,other,angle]);
 return <article><header><strong>{title}</strong><span>{fmt(data.filter(n=>n!=null).length?data.reduce((v,n)=>v+(n??0),0)/data.filter(n=>n!=null).length:null)} {unit}</span></header>
 <canvas ref={ref} width="960" height="510" aria-label={title} onPointerLeave={()=>setHover("")}/>
 <footer>{hover||(!data.some(n=>n!=null)?"Bu gün için veri yok":<>{fmt(prior?-span:lo)} <i className={prior?"wr-div":""}/> {fmt(prior?span:hi)} {unit}</>)}</footer></article>
}
const metrics=[["deficit","Su açığı","mm"],["stress","Stres","gün"],["biomass","Biyokütle","kg/ha"],["yieldKg","Verim","kg/ha"],["cost","Maliyet","₺"],["profit","Kâr","₺"]];
function Room({field,onNavigate}){
 const root="v1/fields/"+field.id+"/war-room";
 const [res,set]=useState(),[error,fail]=useState(""),[busy,wait]=useState(false),[pos,seek]=useState(0),[playing,play]=useState(false),[speed,pace]=useState(4);
 const [layer,show]=useState("root"),[angle,rotate]=useState(32),[diff,toggle]=useState(false),[draft,edit]=useState(change("heat"));
 const [date,pin]=useState(""),[selected,select]=useState("");
 const [sowing,choose]=useState("");
 async function load(id="",body,signal,ref=""){
  wait(true);fail("");play(false);
  try{
    const r=await api(root+(id?"/"+id:ref?"?sowing="+ref:""),body,body?"POST":"GET",{signal});
    if(signal?.aborted)return;
    const start=r.index??Math.max(0,r.base.frames.findIndex(f=>f.mm>0));
    choose(r.base.frames[0].date);set(r);seek(Math.min(r.base.frames.length-1,start+(r.q?r.q.duration-1:0)));pin(r.base.frames[start].date);
    select(id||r.archive.find(a=>a.digest===r.digest)?.id||"");
    if(r.q)edit(r.q);toggle(false);
  }catch(e){if(!signal?.aborted)fail(e.message)}
  finally{if(!signal?.aborted)wait(false)}
 }
 useEffect(()=>{const ctrl=new AbortController();load("",undefined,ctrl.signal);return ()=>ctrl.abort()},[root]);
 const frames=res?.base.frames,end=(frames?.length??1)-1;
 useEffect(()=>{
   if(!playing)return;
   if(pos>=end){play(false);return}
   const timer=setTimeout(()=>{seek(pos+1);pin(frames[pos+1].date)},1000/speed);
   return ()=>clearTimeout(timer);
 },[playing,speed,pos,end]);
 if(!res)return <p role="status">{error||"Sezon birleştiriliyor…"}</p>;
 const a=frames[pos],b=res.branch?.frames[pos],base=res.base.summary,branch=res.branch?.summary;
 function jump(i){play(false);seek(i);pin(frames[i].date)}
 const summary=branch?metrics.map(([key,name,u])=>name+" "+delta(base[key],branch[key])+" "+u).join(", "):"";
 return <>
 <section className="wr-panel">
 <div className="wr-row" style={{marginBottom:12}}><strong>{res.labels[0]}</strong><small>{res.labels[1]}</small>
 <details><summary>Sezon değiştir</summary><div className="wr-row"><label>Referans buğday · Ekim tarihi<input type="date" value={sowing} min="1980-01-01" max="2100-12-31" onChange={e=>choose(e.target.value)}/></label>
 <button disabled={busy||!sowing} onClick={()=>load("",undefined,undefined,sowing)}>300 gün oluştur</button><button disabled={busy} onClick={()=>load()}>Son kayıtlı sezon</button></div></details>
 </div>
 <div className="wr-row"><button aria-label="Geri" disabled={!pos} onClick={()=>jump(pos-1)}><SkipBack size={16}/></button>
 <button className="wr-go" aria-label={playing?"Durdur":"Oynat"} onClick={()=>{if(pos===end)seek(0);play(!playing)}}>{playing?<Pause size={16}/>:<Play size={16}/>}</button>
 <button aria-label="İleri" disabled={pos===end} onClick={()=>jump(pos+1)}><SkipForward size={16}/></button>
 <select aria-label="Oynatma hızı" value={speed} onChange={e=>pace(+e.target.value)}>{[1,4,12,24].map(x=><option key={x} value={x}>{x} gün/sn</option>)}</select>
 <strong>{a.date} · {pos+1}/{end+1}</strong>
 <span>Etkin yağış {fmt(a.rain)} mm {a.rainObserved?"(ölçüm)":"(girdi)"} · Sulama {fmt(a.mm)} mm {a.actual?"(kayıt)":"(plan)"} · NDVI {fmt(a.ndvi)}</span></div>
 <div className="wr-row"><small>Kök nemi %{fmt(a.moisture)} · GDD {fmt(a.gdd)} · Biyokütle {fmt(a.biomass)} kg/ha · {a.image?"Görüntü kaydı":""}</small>
 {Object.entries(a.signals).map(([channel,value])=><small key={channel}>{channel} {fmt(value)}</small>)}</div>
 <div className="wr-track" onClick={e=>{const r=e.currentTarget.getBoundingClientRect();jump(Math.min(end,Math.max(0,Math.floor((e.clientX-r.left)*frames.length/r.width))))}}>{frames.map((f,i)=><i key={i} style={{height:(f.mm||f.rain?Math.min(30,5+f.rain+f.mm):2),background:f.image?"#be6f22":f.mm?"#098876":f.rain?"#65a8db":"#cedad7"}}/>)}</div>
 <input aria-label="Sezon günü" type="range" min="0" max={end} value={pos} onChange={e=>jump(+e.target.value)}/>
 <div className="wr-row"><small>{frames[0].date}</small><small style={{margin:"auto"}}>🟦 Yağış　🟩 Sulama　🟧 Görüntü</small><small>{frames[end].date}</small></div>
 </section>
 <form className="wr-panel wr-row" onSubmit={e=>{e.preventDefault();load("",{source:res.source,change:{...draft,date}},undefined,res.reference)}}>
 <label>Şok<select value={draft.frost?"frost":draft.irrigation===0?"skip":draft.rainPct<0?"dry":"heat"} onChange={e=>edit(change(e.target.value))}>
 <option value="heat">Sıcak dalgası</option><option value="dry">Yağış azalışı</option><option value="skip">Sulamayı kaldır</option><option value="frost">Erken don</option></select></label>
 <label>Dal başlangıcı<input type="date" required min={frames[0].date} max={frames[end].date} value={date} onChange={e=>pin(e.target.value)}/></label>
 {[[ "duration","Gün",1,90],["temperature","Δ °C",-20,15],["rainPct","Δ Yağış %",-100,200],["irrigation","İlk gün mm",0,150]].map(([key,label,min,max])=><label key={key}>{label}<input type="number" min={min} max={max} step={key==="duration"?1:.1} required={key!=="irrigation"} placeholder="Plandaki" value={draft[key]??""} onChange={e=>edit({...draft,[key]:e.target.value===""?null:+e.target.value})}/></label>)}
 <button className="wr-go" disabled={busy}><GitBranch size={17}/> Dalı hesapla ve kaydet</button></form>
 {error&&<p role="alert">{error}</p>}
 <div className="wr-row">{Object.entries(layers).map(([key,[name]])=><button key={key} aria-pressed={layer===key} onClick={()=>show(key)}>{name}</button>)}
 <label>Bakış<input type="range" min="-180" max="180" value={angle} onChange={e=>rotate(+e.target.value)}/></label>
 {b&&<button onClick={()=>toggle(!diff)} aria-pressed={diff}>Fark haritası</button>}</div>
 <div className={b?"wr-pair":"wr-single"}><Terrain {...{angle,layer}} surface={res.surface} frame={a} title="Ana sezon"/>
 {b&&<Terrain {...{angle,layer}} surface={res.surface} frame={b} other={diff?a:null} title={diff?"Dal − Ana sezon":"Dal · "+res.q.date}/>}</div>
 <small>{fmt(res.surface.dx)} × {fmt(res.surface.dy)} m · Yükseklik ve katman değeri görsel olarak büyütülür. NDVI, GDD ve biyokütle parsel ortalamasıdır. {a.climate?"4.4 tahmin minimumu":"Gece sıcaklığı tahmini · ortalama −5 °C ve arazi düzeltmesi"} · ≤ 0 °C don riski</small>
 {b&&<div className="wr-row"><strong>Seçili günde değişim</strong><span>Su açığı {delta(a.deficit,b.deficit)} mm · Kök nemi {delta(a.moisture,b.moisture)} puan · Stres {delta(a.stress,b.stress)} gün · Biyokütle {delta(a.biomass,b.biomass)} kg/ha</span></div>}
 <h2>Sezon sonu {b?"· dal farkı":""}</h2>
 <div className="wr-metrics">{metrics.map(([key,name,u])=><div key={key}><small>{name} · {u}</small><strong>{branch?delta(base[key],branch[key]):fmt(base[key])}</strong>{branch&&<small>{fmt(base[key])} → {fmt(branch[key])}</small>}</div>)}</div>
 {branch&&<div className="wr-row"><button className="wr-go" onClick={()=>onNavigate("application-center",field.id,{view:"war",analysis:selected})}>Bu daldan 2A Reçete Taslağı Oluştur</button>
 <button onClick={()=>onNavigate("assistant",field.id,{question:"4D araştırma simülasyonumun varsayımlarını ve saha kontrolünü değerlendir. "+JSON.stringify(res.q)+" · "+summary+" · "+res.labels.join(", ")})}>Filiz ile İncele</button></div>}
 <section className="wr-panel"><div className="wr-row"><History size={18}/><strong>Dal arşivi</strong>
 <select disabled={busy} aria-label="Dal arşivi" value={selected} onChange={e=>load(e.target.value)}><option value="">Güncel sezon</option>{res.archive.map(r=><option key={r.id} value={r.id}>{r.summary.date} · {r.digest.slice(0,8)}</option>)}</select>
 <button disabled={busy} onClick={()=>load()}>Sezonu yenile</button></div>
 <p>{res.labels.join("　·　")}</p>
 <small>Koşullu simülasyon · Dal sonrası hava ve plan ana sezonla ortak girdidir. Yeni görüntü kanıtı dala taşınmaz. Olgunlaşma yoksa verim ve kâr hesaplanmaz. Şok sezon sonunda kesilir. Don senaryosunda günlük ortalama en fazla −2 °C olur.</small>
 {branch&&<details><summary>SHA-256 · {res.index} gün aynı · {res.resultDigest.slice(0,12)}</summary>Girdi {res.digest}<br/>Ortak geçmiş {res.prefix}<br/>Sonuç {res.resultDigest}</details>}</section>
 </>
}
export default function WarRoom({fields,location,onNavigate}){
 const list=fields.filter(f=>f.geometry),field=list.find(f=>f.id===location.field)??list[0];
 return <div className="wr"><div className="wr-row"><div style={{marginRight:"auto"}}><small>DİJİTAL İKİZ　 /　 WAR-ROOM</small><h1>4D Zaman Makinesi</h1></div>
 <select aria-label="Parsel" value={field?.id??""} onChange={e=>onNavigate("war-room",e.target.value)}>{list.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></div>
 {field?<Room key={field.id} {...{field,onNavigate}}/>:<p>Sınırı kayıtlı bir parsel seçin.</p>}</div>
}
