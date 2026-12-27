import { ArrowDownLeft, ArrowUpRight, CalendarCheck, LockKeyhole } from "lucide-react";
import {canShowDesktopDemoArchive} from "./desktopDemoArchive.js";
import {useEffect,useState} from "react";
import {api} from "../../api";
import {getLocale} from "../../i18n/locale";
import "./clearing-desk.css";

const t=(tr,en)=>getLocale()==="tr"?tr:en;
const kinds={harvest:["Hasat","Harvest","kg"],tractor:["Traktör","Tractor","dk"],drone:["Drone","Drone","dk"],
  cold:["Soğuk depo","Cold storage","kg"],silo:["Silo","Silo","kg"],water:["Su kotası","Water quota","L"],equipment:["Ekipman","Equipment","dk"],
  harvester:["Biçerdöver","Harvester","dk"],transport:["Nakliye","Transport","dk"]};
const crops={wheat:"Buğday",barley:"Arpa",corn:"Mısır",sunflower:"Ayçiçeği",rice:"Pirinç",fruit:"Meyve",vegetable:"Sebze",other:"Diğer"};
const names={pending:["Onay bekliyor","Awaiting approval"],confirmed:["Onaylandı","Confirmed"],cancelled:["İptal edildi","Cancelled"],expired:["Süresi doldu","Expired"]};
const fmt=x=>new Intl.NumberFormat(getLocale()).format(x);
const date=x=>new Intl.DateTimeFormat(getLocale(),{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Istanbul"}).format(new Date(x));
const local=hours=>new Date(Date.now()+3600000*hours).toLocaleString("sv-SE").replace(" ","T").slice(0,16);
const label=k=>kinds[k]?t(...kinds[k]):"—";
function Choice({children,title,...props}){return <label>{title}<select {...props}>{children}</select></label>;}
function Input({title,...props}){return <label>{title}<input {...props}/></label>;}
function EntryForm({field,details,onSave,busy}){
  const [side,setSide]=useState("offer"),[kind,setKind]=useState("harvest"),[method,setMethod]=useState("roi"),[basis,setBasis]=useState("");
  const [grade,setGrade]=useState("ungraded");
  const offering=side==="offer", harvest=offering&&kind==="harvest", movable=["tractor","drone","equipment"].includes(kind);
  const reports=(method==="roi"?details.roi:details.season)??[];
  const selected=reports.find(row=>row.id===basis)??reports[0];
  return <form className="clearing-sheet clearing-form" onSubmit={event=>{
    event.preventDefault();const f=new FormData(event.currentTarget),get=name=>f.get(name)||undefined;
    onSave({field,side,kind,from:new Date(String(f.get("from"))).toISOString(),to:new Date(String(f.get("to"))).toISOString(),
      amount:Number(f.get("amount")),grade,crop:get("crop"),baselineKm:get("baseline")?Number(get("baseline")):undefined,
      maxKm:get("distance")?Number(get("distance")):undefined,resource:get("resource"),asset:get("asset"),evidence:get("evidence"),transferable:f.has("transfer")?true:undefined,
      ...(harvest?{source:method,basis:get("basis"),...(method==="roi"?{option:Number(f.get("variant"))}:{strategy:Number(f.get("variant"))})}:{})});
  }}>
    <h2>{t("İlan veya talep oluştur","Create an offer or request")}</h2>
    <div className="clearing-grid">
      <Choice title={t("Kayıt yönü","Record direction")} value={side} onChange={e=>setSide(e.target.value)}>
        <option value="offer">{t("Kapasite veya hasat ilanı","Capacity or harvest offer")}</option><option value="request">{t("Kaynak talebi","Resource request")}</option>
      </Choice>
      <Choice title={t("Kaynak türü","Resource type")} value={kind} onChange={e=>{setKind(e.target.value);setGrade("ungraded");}}>
        {Object.keys(kinds).map(k=><option key={k} value={k}>{label(k)}</option>)}
      </Choice>
      <Input title={t("Miktar","Quantity")+" ("+kinds[kind][2]+")"} type="number" name="amount" min="1" max="1000000000" required defaultValue={kind==="water"?10000:100}/>
      <Input title={t("Pencere başlangıcı","Window start")} type="datetime-local" name="from" defaultValue={local(24)} required/>
      <Input title={t("Pencere bitişi","Window end")} type="datetime-local" name="to" defaultValue={local(72)} required/>
      {!offering&&<>
        <Input title={t("Mevcut taşıma mesafesi (km)","Current transport distance (km)")} type="number" name="baseline" min="0" max="1000"/>
        <Input title={t("Azami mesafe (km)","Maximum distance (km)")} type="number" name="distance" min="1" max="80" defaultValue="80"/>
      </>}
      {["harvest","cold","silo"].includes(kind)&&<>
        <Choice title={t("Ürün","Crop")} name="crop" required={kind==="harvest"}>
          {kind!=="harvest"&&<option value="">{t("Her ürün","Any crop")}</option>}
          {Object.entries(crops).map(([id,name])=><option value={id} key={id}>{getLocale()==="tr"?name:id}</option>)}
        </Choice>
        <Choice title={t("Kalite sınıfı","Quality grade")} value={grade} onChange={e=>setGrade(e.target.value)}>
          <option value="ungraded">{t("Sınıf şartı yok","No grade requirement")}</option>{["A","B","C"].map(g=><option key={g}>{g}</option>)}
        </Choice>
      </>}
      {harvest&&<>
        <Choice title={t("Tahmin yöntemi","Forecast source")} value={method} onChange={e=>{setMethod(e.target.value);setBasis("");}}>
          <option value="roi">2C · ROI</option><option value="season">3.3 · Monte Carlo</option>
        </Choice>
        <Choice title={t("Kayıtlı tahmin","Saved forecast")} name="basis" value={selected?.id??""} required onChange={e=>setBasis(e.target.value)}>
          {!selected&&<option value="">{t("Bu parselde rapor yok","No report for this parcel")}</option>}
          {reports.map(r=><option value={r.id} key={r.id}>{r.period?.from??r.day} · {r.id.slice(0,8)}</option>)}
        </Choice>
        {selected&&<Choice key={selected.id} title={t("Senaryo / strateji","Scenario / strategy")} name="variant">
          {(method==="roi"?selected.choices?.map((name,i)=>[i,name]):selected.strategies?.map(i=>[i,t("Strateji","Strategy")+" "+(i+1)]))?.map(([i,name])=>
            <option key={i} value={i}>{name}</option>)}
        </Choice>}
      </>}
      {offering&&movable&&<Choice title={t("4.2 filo aracı","4.2 fleet vehicle")} name="asset" required={kind!=="equipment"}>
        <option value="">{t("Araç seç","Select vehicle")}</option>
        {details.assets.filter(a=>kind==="equipment"||kind==="tractor"&&a.kind==="tractor"||kind==="drone"&&a.kind.endsWith("_drone")).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
      </Choice>}
      {offering&&["water","cold","silo","equipment","harvester","transport"].includes(kind)&&<Input title={t("Benzersiz kaynak referansı","Unique resource reference")} name="resource" maxLength="90" required/>}
      {offering&&(kind==="water"||grade!=="ungraded")&&<Input title={t("Yetki veya kalite kanıtı referansı","Authority or quality evidence reference")}
        name="evidence" minLength="5" maxLength="180" required/>}
    </div>
    {offering&&kind==="water"&&<label className="clearing-check"><input name="transfer" type="checkbox" required/>
      {t("Bu kotanın devredilebilirliğine ilişkin kaydı beyan ediyorum.","I declare a record authorizing transfer of this quota.")}</label>}
    <button type="submit" className="primary" disabled={busy}>{t("Kaydı yayımla","Publish record")}</button>
  </form>;
}
function Calendar({rows}){
  const height=Math.max(1,...rows.map(r=>r.bandUpper));
  return <section className="clearing-sheet">
    <h2>{t("Bölgesel arz takvimi ve kapasite","Regional supply calendar and capacity")}</h2>
    <p>{t("Aralıklar, aynı hafta ve kaynak grubunda en az üç diğer rızalı işletme varsa gösterilir.","Bands appear when at least three other consenting businesses share a weekly resource group.")}</p>
    {!rows.length?<p>{t("Görünür bir bölgesel grup oluşmadı.","No publishable regional group yet.")}</p>:
      <div className="clearing-calendar">{rows.map(r=><article key={[r.week,r.kind,r.crop].join("/")}>
        <span>{r.week}</span><strong>{label(r.kind)} {r.crop&&"· "+(crops[r.crop]??r.crop)}</strong>
        <div className="clearing-bar"><i style={{width:Math.max(6,100*r.bandUpper/height)+"%"}}/></div>
        <span>{fmt(r.bandLower)}–{fmt(r.bandUpper)} {kinds[r.kind]?.[2]} {r.grades.length>0&&"· "+r.grades.join("/")}</span>
        {r.stressSignal&&<small>{t("Ortak 3.1 su stresi sinyali","Shared 3.1 water-stress signal")}</small>}
      </article>)}</div>}
  </section>;
}
function Suggestions({details,data,busy,create}){
  return <section className="clearing-sheet">
    <h2>{t("Eşleştirme önerileri","Matching suggestions")}</h2>
    {!details.suggestions.length&&<p>{t("Bu bölgede taleplerin için uygun kapasite bulunmadı.","No matching capacity for your requests in this region.")}</p>}
    <div className="clearing-cards">{details.suggestions.map(s=>{
      const own=data.entries.find(e=>e.id===s.request),unit=kinds[own?.kind]?.[2];
      return <article key={s.request}><strong>{label(own?.kind)} · {fmt(s.amount)} {unit}</strong>
        <span>{t("Kalan talep","Remaining demand")} {fmt(s.unfilled)} {unit}</span>
        <span>{date(s.from)} — {date(s.to)}</span>
        <span>{s.distanceBand}–{s.distanceBand+20} km · {t("Yaklaşık kuş uçuşu","Approximate straight line")}</span>
        {s.savingBand!==null&&<span>{t("Tahmini mesafe farkı","Estimated distance saving")} {s.savingBand}–{s.savingBand+20} km</span>}
        <small>{t("Bölge, tarih ve kapasite uyumlu","Region, time and capacity match")} {s.reasons.includes("grade")&&t("· Kalite eşleşti","· Grade matched")}</small>
        {data.canManage&&<button type="button" className="primary" disabled={busy} onClick={()=>create(s)}>{t("Geçici rezervasyon iste","Request reservation hold")}</button>}
      </article>;
    })}</div>
  </section>;
}
export default function ClearingDesk({fields,location}){
  const parcels=fields.filter(f=>f.geometry&&(!f.demo || canShowDesktopDemoArchive())),[field,setField]=useState(parcels.find(f=>f.id===location.field)?.id??parcels[0]?.id??"");
  const [data,setData]=useState(null),[details,setDetails]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const [ack,agree]=useState(false);
  async function refresh(){
    const result=await api("v1/clearing");setData(result);
    setDetails(result.share.allowed&&field?await api("v1/clearing/fields/"+field):null);
  }
  useEffect(()=>{
    let disposed=false;
    setDetails(null);
    api("v1/clearing").then(async d=>{
      if(disposed)return;setData(d);
      if(d.share.allowed&&field){
        const loaded=await api("v1/clearing/fields/"+field);
        if(!disposed)setDetails(loaded);
      }
    }).catch(e=>{if(!disposed)setError(e.message);});
    return ()=>{disposed=true;};
  },[field]);
  async function send(path,body){
    setBusy(true);setError("");
    try{await api("v1/clearing/"+path,body,"POST");await refresh();}
    catch(e){setError(e.message);if(e.status===409)try{await refresh();}catch{}}
    finally{setBusy(false);}
  }
  return <div className="clearing-desk">
    <header className="clearing-hero"><div><h1>{t("Bölgesel Kaynak Takas","Regional Resource Exchange")}</h1>
      <p>{t("Hasadı, boş makine süresini, depolama ve kota taleplerini bölgesel pencerelerde eşleştir.","Match harvest, spare machine time, storage and quotas by regional availability.")}</p></div>
      {!!parcels.length&&<Choice title={t("Bölge için parsel","Parcel for region")} value={field} onChange={e=>{setError("");setField(e.target.value);}}>
        {parcels.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
      </Choice>}
    </header>
    {error&&<p role="alert" className="clearing-error">{error}</p>}
    {!data&&!error&&<p role="status">{t("Kaynak kayıtları yükleniyor…","Loading resource records…")}</p>}
    {data&&<>
      <div className="clearing-activity">
        <div><ArrowUpRight size={23}/><span>{t("Etkin arz ilanı","Active offers")}</span><strong>{data.entries.filter(row=>row.side==="offer"&&row.active).length}</strong></div>
        <div><ArrowDownLeft size={23}/><span>{t("Etkin talep","Active requests")}</span><strong>{data.entries.filter(row=>row.side==="request"&&row.active).length}</strong></div>
        <div><CalendarCheck size={23}/><span>{t("Onaylı rezervasyon","Confirmed bookings")}</span><strong>{data.bookings.filter(row=>row.state==="confirmed").length}</strong></div>
      </div>
      <section className="clearing-sheet clearing-consent"><figure className="clearing-editorial-photo"><img src="/visuals/workspace-quality/clearing.webp" alt={t("Temsili tarımsal depo ve silo","Illustrative farm silo and storage")}/><figcaption>{t("Temsili görsel","Illustration")}</figcaption></figure>
        <div className="clearing-consent-head"><LockKeyhole size={25}/><h2>{t("Gizlilik ve işletme rızası","Privacy and business consent")}</h2><span data-active={data.share.allowed}>{data.share.allowed?t("Paylaşım açık","Sharing enabled"):t("Paylaşım kapalı","Sharing disabled")}</span></div>
        <p>{t("Bölgesel özetler bantlar halinde paylaşılır. Eşleştirmede işletme adı, parsel kimliği ve koordinat yayımlanmaz. Rıza geri çekilirse açık ilanlar kapanır ve bekleyen rezervasyonlar iptal edilir.",
          "Regional totals are shared in bands. Matches omit business names, parcel IDs and coordinates. Withdrawal closes active offers and cancels pending reservations.")}</p>
        {data.canManage&&(data.share.allowed?<button className="secondary" type="button" disabled={busy} onClick={()=>send("consent",{allowed:false,expected:data.share.version})}>
          {t("Paylaşım rızasını geri çek","Withdraw sharing consent")}</button>:
          <div><label className="clearing-check"><input type="checkbox" checked={ack} onChange={e=>agree(e.target.checked)}/>
            {t("Bu işletmenin anonim kapasite paylaşımına açık rıza veriyorum.","I consent to anonymous resource sharing for this business.")}</label>
            <button className="primary" disabled={busy||!ack} type="button" onClick={()=>send("consent",{allowed:true,expected:data.share.version})}>
              {t("Bölgesel paylaşımı aç","Enable regional sharing")}</button></div>)}
      </section>
      {data.share.allowed&&details&&<>
        <Calendar rows={details.summary}/>
        {data.canManage&&<EntryForm key={field} {...{field,details,busy}} onSave={input=>send("entries",input)}/>}
        <Suggestions {...{details,data,busy}} create={s=>send("reserve",{request:s.request,offer:s.offer,amount:s.amount,token:crypto.randomUUID().replaceAll("-","")})}/>
      </>}
      {data.entries.length>0&&<section className="clearing-sheet"><h2>{t("İşletmenin ilan ve talepleri","Your offers and requests")}</h2>
        <ul className="clearing-list">{data.entries.map(row=><li key={row.id}><strong>{label(row.kind)} · {fmt(row.amount)} {kinds[row.kind][2]}</strong>
          <span>{row.side==="offer"?t("İlan","Offer"):t("Talep","Request")} · {date(row.from)} — {date(row.to)}</span>
          {row.harvest&&<span>{t("Tahmin","Forecast")} {fmt(row.harvest.low)}–{fmt(row.harvest.high)} kg · {row.harvest.source==="roi"?"2C":"3.3"}</span>}
          {row.active&&data.canManage&&<button type="button" className="text-button" disabled={busy} onClick={()=>send("close/"+row.id,{})}>{t("Kaydı kapat","Close record")}</button>}
        </li>)}</ul></section>}
      <section className="clearing-sheet"><h2>{t("Rezervasyonlar","Reservations")}</h2>
        {!data.bookings.length&&<p>{t("Rezervasyon kaydı yok.","No reservations yet.")}</p>}
        <ul className="clearing-list">{data.bookings.map(row=><li key={row.id}><strong>{label(row.kind)} · {fmt(row.amount)} {kinds[row.kind]?.[2]}</strong>
          <span>{t(...names[row.state])} · {date(row.from)} — {date(row.to)}</span>
          {row.state==="pending"&&row.side==="provider"&&data.canManage&&<button type="button" className="primary" disabled={busy} onClick={()=>send("booking/"+row.id,{action:"confirm"})}>{t("Rezervasyonu onayla","Confirm reservation")}</button>}
          {(row.state==="pending"||row.state==="confirmed"&&Date.parse(row.from)>Date.now())&&data.canManage&&<button type="button" className="secondary" disabled={busy} onClick={()=>send("booking/"+row.id,{action:"cancel"})}>{t("İptal et","Cancel")}</button>}
        </li>)}</ul>
      </section>
    </>}
  </div>;
}
