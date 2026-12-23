import {digestRoom} from "../../../shared/dialogue.mjs";
import TradeStoreProfile from "./TradeStoreProfile";
import {useEffect,useState} from "react";
import {ArrowDownToLine,ChartNoAxesCombined,MessagesSquare,Scale,WalletCards} from "lucide-react";
import {api,apiBinaryResponse} from "../../api";
import {regionNames,t} from "./TradePassportView";
import "./trade-settlement.css";

const base="v1/deals/";
const key=()=>crypto.randomUUID().replaceAll("-","");
const value=(f,name)=>String(f.get(name)??"").trim();
const num=(f,name)=>Number(f.get(name));
const minor=(f,name)=>Math.round(num(f,name)*100);
const cash=x=>new Intl.NumberFormat(t("tr-TR","en-US"),{style:"currency",currency:"TRY"}).format(Number(x)/100);
const day=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul"}).format(new Date());
const at=x=>new Date(x).toLocaleString(t("tr-TR","en-US"));
const states={draft:["Taslak","Draft"],offer:["Karşı tarafın onayı bekleniyor","Awaiting other party"],signed:["Sözleşme onaylı","Contract confirmed"],
  funded:["Yerel fon kaydı işlendi","Local funding recorded"],loading:["Yüklemede","In transit"],quality:["Kalite kabulü","Quality acceptance"],
  dispute:["Uyuşmazlık","Dispute"],deduction:["Kesinti kararı","Deduction approved"],released:["Ödeme kaydı serbest","Release recorded"],closed:["Kapandı","Closed"]};
const actions={sign:["Sözleşmeyi onayla","Confirm contract"],fund:["Yerel fon kaydını işle","Record local funding"],
  ship:["Yüklemeyi kaydet","Record shipment"],ticket:["Kantar ve kalite kaydı","Weight & quality record"],
  accept:["Teslimi kabul et","Accept delivery"],release:["Aşama ödemesini işle","Record milestone payment"],close:["Sözleşmeyi kapat","Close agreement"],
  dispute:["Uyuşmazlık aç ve tutarı dondur","Open dispute and freeze amount"],evidence:["Hakem dosyasına belge ekle","Add evidence"],
  resolve:["Hakem kararını kaydet","Record arbitration decision"]};
const classes={A:"A",B:"B",C:"C",ungraded:t("Sınıfsız","Ungraded")};
const kinds={photo:t("Fotoğraf","Photo"),laboratory:t("Laboratuvar","Laboratory"),scale:t("Kantar fişi","Weigh ticket")};
const lbl=(map,id)=>map[id]?t(...map[id]):id;
function Panel({title,children}){return <section className="deal-panel"><h3>{title}</h3>{children}</section>;}
function Field({label,children,...p}){return <label className="deal-field"><span>{label}</span>{children??<input {...p}/>}</label>;}
function Form({run,make,button,children,reset=false,busy=false}){
  return <form className="deal-form" onSubmit={async e=>{
    e.preventDefault();
    const form=e.currentTarget,data=new FormData(form);
    const saved=await run(()=>make(data));
    if(saved&&reset)form.reset();
    else if(form.elements.code)form.elements.code.value="";
  }}>{children}<button className="deal-primary" disabled={busy}>{button}</button></form>;
}
const codeField=()=> <Field name="code" label={t("Yeni TOTP kodu","Fresh TOTP code")} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required/>;
function readWith(path,set){
  return api(base+path).then(set);
}
function Documents({docs,path,run}){
  const [preview,setPreview]=useState(null);
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview.url);},[preview]);
  if(!docs?.length)return null;
  async function open(documentInfo){
    const response=await apiBinaryResponse(base+path+"?file="+documentInfo.id);
    const blob=await response.blob();
    const url=URL.createObjectURL(blob);
    const name=response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1]??documentInfo.id;
    setPreview({url,name,kind:blob.type});
  }
  return <div><ul className="deal-files">{docs.map(d=><li key={d.id}><button type="button" title={d.digest} onClick={()=>run(()=>open(d))}>
    <ArrowDownToLine size={15}/>{kinds[d.kind]} · {d.digest.slice(0,9)}</button></li>)}</ul>
    {preview&&<div className="deal-document-preview">
      {["image/jpeg","image/png"].includes(preview.kind)&&<img src={preview.url} alt={preview.name}/>}
      {preview.kind==="application/pdf"&&<iframe title={t("Belge önizlemesi","Document preview")} sandbox="" src={preview.url}/>}
      <a href={preview.url} download={preview.name}>{t("Belgeyi indir","Download document")}</a>
      <button type="button" onClick={()=>setPreview(null)}>{t("Önizlemeyi kapat","Close preview")}</button>
    </div>}
  </div>;
}
async function fileBytes(file){
  if(file.size<=300000)return {bytes:new Uint8Array(await file.arrayBuffer()),media:file.type};
  if(!["image/png","image/jpeg"].includes(file.type)||file.size>16_000_000)
    throw new Error(t("PDF için 300 KB, fotoğraf için 16 MB sınırı var.","Use PDFs up to 300 KB or photos up to 16 MB."));
  const bitmap=await createImageBitmap(file);
  try{
    const canvas=document.createElement("canvas"),context=canvas.getContext("2d",{alpha:false});
    if(!context)throw new Error(t("Fotoğraf hazırlanamadı.","Unable to prepare photo."));
    for(const edge of [1300,1000,720]){
      const scale=Math.min(1,edge/Math.max(bitmap.width,bitmap.height));
      canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
      context.fillStyle="white";context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.76));
      if(blob&&blob.size<=300000)return {bytes:new Uint8Array(await blob.arrayBuffer()),media:blob.type};
    }
  }finally{bitmap.close();}
  throw new Error(t("Fotoğraf sıkıştırılamadı.","Unable to compress photo."));
}
function FileForm({path,save,run,busy}){
  return <Form run={fn=>run(async()=>{const uploaded=await api(base+path,await fn());await save(uploaded);})} button={t("Belgeyi yükle","Upload document")} reset busy={busy} make={async f=>{
    const file=f.get("file");
    if(!file?.size)throw new Error(t("Belge seç.","Select a document."));
    const {bytes,media}=await fileBytes(file);
    let str="";
    for(const byte of bytes)str+=String.fromCharCode(byte);
    return {kind:value(f,"kind"),media,encoded:btoa(str)};
  }}>
    <Field label={t("Belge türü","Document type")}><select name="kind">{Object.entries(kinds).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></Field>
    <Field label={t("Fotoğraf veya PDF (300 KB)","Photo or PDF (300 KB)")} name="file" type="file" accept="image/png,image/jpeg,application/pdf" required/>
  </Form>;
}
function DealAction({id,info,choices,quality,run,busy,onAuthority,refresh}){
  const [action,setAction]=useState(choices[0]??""),[token,setToken]=useState(key),[files,setFiles]=useState([]);
  const selected=choices.includes(action)?action:choices[0];
  const current=info.state,pending=info.pending??[];
  const saveCommand=fn=>run(async()=>{
    const result=await api(base+"command/"+id,fn());
    setToken(key());setFiles([]);await refresh();
    return result.decision?t("Finans onayı bekleniyor.","Financial approval pending."):null;
  });
  const make=f=>{
    const payload={action:selected,token,code:value(f,"code")};
    if(selected==="sign"){
      const advanced=f.get("schedule")==="milestones";
      Object.assign(payload,{digest:info.terms.digest,schedule:current.schedule??(advanced?[2000,7000,1000]:[0,10000,0])});
    }else if(selected==="fund")payload.amount=info.fundingTarget;
    else if(selected==="ship")Object.assign(payload,{tracking:value(f,"tracking"),logistics:value(f,"logistics")||undefined});
    else if(selected==="ticket")Object.assign(payload,{gross:num(f,"gross"),tare:num(f,"tare"),day:value(f,"day"),
      quality:Object.fromEntries(quality.filter(([k])=>value(f,k)).map(([k])=>[k,num(f,k)])),documents:files});
    else if(selected==="accept")payload.ticket=value(f,"ticket");
    else if(selected==="release")payload.stage=value(f,"stage");
    else if(selected==="dispute")Object.assign(payload,{amount:minor(f,"amount"),reason:value(f,"reason"),documents:files});
    else if(selected==="evidence")Object.assign(payload,{note:value(f,"reason"),documents:files});
    else if(selected==="resolve")Object.assign(payload,{seller:minor(f,"seller"),buyer:minor(f,"buyer"),reason:value(f,"reason")});
    return payload;
  };
  const docs=info.documents;
  const docAction=["ticket","dispute","evidence"].includes(selected);
  return <>
    {!!pending.length&&<Panel title={t("Çift onayda bekleyen işlemler","Dual-approval queue")}>
      <button type="button" onClick={onAuthority}>{t("Yetkiler ve çift onayı aç","Open roles and dual approval")}</button>
      {pending.map(p=><div key={p.decision} className="trade-entry">
        <strong>{lbl(actions,p.data.action)}</strong> · {p.state} <code>{p.decision}</code>
        {p.state==="approved"&&p.mine&&<Form busy={busy} run={saveCommand} make={f=>({...p.data,code:value(f,"code")})} button={t("Onaylı işlemi tamamla","Complete approved action")}>{codeField()}</Form>}
      </div>)}
    </Panel>}
    {selected&&<Panel title={t("Sözleşme işlemleri","Contract actions")}>
      <Field label={t("İşlem","Action")}><select value={selected} onChange={e=>{setAction(e.target.value);setToken(key());setFiles([]);}}>
        {choices.map(k=><option key={k} value={k}>{lbl(actions,k)}</option>)}</select></Field>
      {docAction&&<details><summary>{t("Teslimat veya uyuşmazlık belgesi yükle","Upload delivery or dispute evidence")}</summary>
        <FileForm path={"deal-file/"+id} run={run} save={async d=>{setFiles(v=>[...v,d.id]);await refresh();}} busy={busy||files.length>=5}/>
      </details>}
      <Form key={selected} busy={busy} run={saveCommand} make={make} button={lbl(actions,selected)}>
        {selected==="sign"&&<>
          <p><code>{info.terms.digest}</code></p>
          {current.schedule?<p>{t("Onaylanacak plan","Schedule to approve")} · {current.schedule.map(x=>"%"+x/100).join(" / ")}</p>:
            <Field label={t("Ödeme planı","Payment schedule")}><select name="schedule">
              <option value="single">{t("Teslim kabulünden sonra tamamı","All after delivery acceptance")}</option>
              <option value="milestones">{t("%20 avans · %70 kalite · %10 mutabakat","20% advance · 70% acceptance · 10% reconciliation")}</option>
            </select></Field>}
        </>}
        {selected==="fund"&&<p>{t("Yerel deftere ayrılacak tutar","Local funds to record")} · <strong>{cash(info.fundingTarget)}</strong></p>}
        {selected==="ship"&&<>
          <Field label={t("Nakliye takip referansı","Shipment tracking reference")} name="tracking" minLength="3" maxLength="100" required/>
          <Field label={t("4.3 onaylı nakliye rezervasyonu · isteğe bağlı","4.3 confirmed transport booking · optional")} name="logistics" pattern="[a-f0-9]{32}"/>
        </>}
        {selected==="ticket"&&<div className="deal-fields">
          <Field label={t("Brüt","Gross")+" · "+info.terms.unit} name="gross" type="number" min="1" required/>
          <Field label={t("Dara","Tare")+" · "+info.terms.unit} name="tare" type="number" min="0" defaultValue="0" required/>
          <Field label={t("Teslim günü","Delivery day")} name="day" type="date" defaultValue={day()} required/>
          {quality.map(([k,name])=><Field key={k} label={name} name={k} type="number" step="any" required={info.terms.rating.some(x=>x.key===k)}/>)}
        </div>}
        {selected==="accept"&&<Field label={t("Bekleyen teslimat","Pending delivery")}><select name="ticket">
          {current.tickets.filter(x=>!x.accepted).map(x=><option key={x.id} value={x.id}>{x.day} · {x.quantity} {info.terms.unit} · {cash(x.amount)}</option>)}</select></Field>}
        {selected==="release"&&<Field label={t("Aşama","Milestone")}><select name="stage">
          {current.schedule?.[0]>0&&!current.shipment&&!current.stages.includes("advance")&&<option value="advance">{t("Avans","Advance")}</option>}
          {current.schedule?.[1]>0&&current.tickets.length>0&&!current.stages.includes("acceptance")&&<option value="acceptance">{t("Kantar ve kalite","Weight & quality")}</option>}
          <option value="final">{t("Son mutabakat","Final reconciliation")}</option></select></Field>}
        {selected==="dispute"&&<Field label={t("Dondurulacak tutar (₺)","Amount to freeze (TRY)")} name="amount" type="number" min=".01" step=".01" max={current.held/100} required/>}
        {selected==="resolve"&&<div className="deal-fields">
          <Field label={t("Satıcıya serbest (₺)","Release to seller (TRY)")} name="seller" type="number" min="0" step=".01" defaultValue="0" required/>
          <Field label={t("Alıcıya iade (₺)","Refund to buyer (TRY)")} name="buyer" type="number" min="0" step=".01" defaultValue={current.frozen/100} required/>
        </div>}
        {["dispute","evidence","resolve"].includes(selected)&&<Field label={t("Gerekçe","Reason")}>
          <textarea name="reason" minLength={selected==="evidence"?4:8} maxLength={selected==="resolve"?1500:800} required/>
        </Field>}
        {docAction&&docs.length>0&&<fieldset><legend>{t("Bu işleme eklenen belgeler","Documents for this action")}</legend>
          {docs.filter(d=>d.mine).map(d=><label key={d.id} className="deal-check"><input type="checkbox" checked={files.includes(d.id)}
            disabled={!files.includes(d.id)&&files.length>=5} onChange={e=>setFiles(xs=>e.target.checked?[...xs,d.id]:xs.filter(x=>x!==d.id))}/>
            {kinds[d.kind]} · {d.digest.slice(0,9)}</label>)}
        </fieldset>}
        {codeField()}
      </Form>
    </Panel>}
  </>;
}
function EscrowProgress({state,terms}){
  const accepted=state.tickets.filter(x=>x.accepted);
  const steps=[
    [t("Sözleşme","Contract"),state.signatures.length===2],
    [t("Emanet","Escrow"),state.funding>0],
    [t("Yükleme","Shipment"),!!state.shipment],
    [t("Kantar ve kalite","Weight and quality"),accepted.reduce((n,x)=>n+x.quantity,0)>=terms.quantity],
    [t("Ödeme","Payment"),state.stages.includes("final")||!!state.dispute?.resolved],
    [t("Kapandı","Closed"),state.closed],
  ];
  const next=steps.findIndex(([,done])=>!done);
  return <div className="deal-progress-card">
    <ol className="deal-progress">{steps.map(([name,done],index)=><li key={name} data-done={done} aria-current={next===index?"step":undefined}>
      <span>{done?"✓":index+1}</span><strong>{name}</strong>
    </li>)}</ol>
    <div className="deal-kpi">
      <span>{t("Emanette","In escrow")} <strong>{cash(state.held)}</strong></span>
      <span>{t("Kantar net","Net weight")} <strong>{accepted.reduce((n,x)=>n+x.quantity,0)} {terms.unit}</strong></span>
      {!!accepted.length&&<span>{t("Son kalite farkı","Latest quality adjustment")} <strong>{accepted.at(-1).basisPoints/100}%</strong></span>}
      {!!state.frozen&&<span className="deal-caution">{t("Dondurulan","Frozen")} {cash(state.frozen)}</span>}
    </div>
  </div>;
}
function Deal({info,meta,organization,run,busy,refresh,onAuthority}){
  const {id,state:s,terms,buyer,seller,referee}=info,roles=organization.assigned;
  const finance=roles.includes("finance"),sales=roles.includes("sales");
  const quality=(meta?.products.find(x=>x.id===terms.product)?.quality??[]).map(k=>[k,meta.qualities[k]?.label??k]);
  const complete=s.tickets.filter(x=>x.accepted).reduce((n,r)=>n+r.quantity,0)===terms.quantity;
  const admin=finance||organization.canManage,choices=[
    !s.closed&&!s.signatures.includes(organization.org)&&!s.funding&&(buyer&&roles.includes("purchase")||seller&&sales)&&"sign",
    buyer&&finance&&s.signatures.length===2&&!s.funding&&"fund",
    seller&&sales&&s.funding&&!s.shipment&&!s.frozen&&"ship",
    seller&&sales&&s.shipment&&!s.frozen&&!s.closed&&s.tickets.reduce((n,r)=>n+r.quantity,0)<terms.quantity&&"ticket",
    buyer&&finance&&!s.frozen&&!s.closed&&s.tickets.some(x=>!x.accepted)&&"accept",
    buyer&&finance&&s.funding&&!s.closed&&!s.dispute&&!s.stages.includes("final")&&(complete||!s.shipment&&s.schedule?.[0]&&!s.stages.includes("advance"))&&"release",
    (buyer||seller)&&admin&&s.held&&s.shipment&&!s.dispute&&!s.closed&&"dispute",
    (buyer||seller)&&admin&&s.frozen&&"evidence",referee&&s.frozen&&"resolve",
    buyer&&finance&&!s.closed&&!s.frozen&&(s.stages.includes("final")||s.dispute?.resolved)&&"close"
  ].filter(Boolean);
  const accounts={local_funding:t("Yerel fon","Local funding"),held:t("Emanette","Held"),seller_release:t("Satıcıya ayrılan","Seller release"),buyer_refund:t("Alıcıya iade","Buyer refund"),disputed:t("Dondurulan","Disputed")};
  const eventsDownload=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(info,null,2)],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="agromax-"+id+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  return <div className="deal-detail">
    {seller&&<button type="button" onClick={()=>{window.location.hash="origins?plan="+id}}>Menşe Pasaportları & QR</button>}
    <EscrowProgress state={s} terms={terms}/>
    <Panel title={info.title}>
      <p className="deal-pill">{lbl(states,info.status)}</p>
      {(buyer||seller)&&<button type="button" onClick={()=>run(async()=>{
        const room=info.room??(await api(base+"open-deal-room/"+id,{})).id;
        window.location.hash="trade?view=room&plan="+room;
      })}>{t("Pazarlık odasını aç","Open negotiation room")}</button>}
      <p>{terms.quantity} {terms.unit} · {cash(terms.total)} · {terms.delivery.from} – {terms.delivery.to}</p>
      <div className="deal-balances">{[[t("Kaydedilen fon","Funding recorded"),s.funding],[accounts.held,s.held],
        [accounts.disputed,s.frozen],[accounts.seller_release,s.released],[accounts.buyer_refund,s.refunded]].map(([name,v])=><div key={name}><small>{name}</small><strong>{cash(v)}</strong></div>)}</div>
      {s.shipment&&<p>{t("Nakliye takibi","Shipment tracking")} · {s.shipment.tracking} {s.shipment.logistics&&<code>{s.shipment.logistics}</code>}</p>}
    </Panel>
    {s.tickets.length>0&&<Panel title={t("Teslimatlar ve kalite hesapları","Deliveries & quality calculations")}>
      <ul className="trade-list">{s.tickets.map(x=><li key={x.id}><strong>{x.day} · {x.accepted?t("Kabul edildi","Accepted"):t("Onay bekliyor","Awaiting acceptance")}</strong>
        <p>{t("Brüt − dara = net","Gross − tare = net")} · {x.gross} − {x.tare} = {x.quantity} {terms.unit} · <strong>{cash(x.amount)}</strong></p>
        <p>{t("Fiyat düzeltmesi","Price adjustment")} · {x.basisPoints/100}% {Object.entries(x.quality).map(([k,v])=>" · "+(quality.find(([name])=>name===k)?.[1]??k)+" "+v)}</p>
        <Documents docs={info.documents.filter(d=>x.documents.includes(d.id))} path={"deal-file/"+id} run={run}/>
      </li>)}</ul>
    </Panel>}
    {s.dispute&&<Panel title={t("Hakem dosyası","Arbitration case")}>
      <p><strong>{cash(s.dispute.amount)}</strong> · {s.dispute.reason}</p>
      {s.dispute.resolved&&<p>{s.dispute.resolved.reason} · {accounts.seller_release} {cash(s.dispute.resolved.seller)} · {accounts.buyer_refund} {cash(s.dispute.resolved.buyer)}</p>}
      <details><summary>{t("Kantar, saha kanıtı ve pazarlık kayıtları","Weight records, field proof & negotiation log")}</summary>
        <Documents docs={info.documents} path={"deal-file/"+id} run={run}/>
        {s.dispute.snapshot?.field&&<pre>{JSON.stringify(s.dispute.snapshot.field,null,2)}</pre>}
        {info.roomEvidence.map(m=><article className="trade-entry" key={m.id}><strong>{at(m.at)}</strong><p>{m.data.text}</p><code>{m.digest}</code>
          <Documents docs={m.data.attachments} path={"deal-evidence-file/"+id} run={run}/></article>)}
        {info.events.filter(e=>e.data.command.action==="evidence").map(e=><p key={e.id}>{e.data.command.note}</p>)}
      </details>
    </Panel>}
    <DealAction {...{id,info,choices,quality,run,busy,onAuthority,refresh}}/>
    {s.closed&&(buyer||seller)&&<Panel title={t("Doğrulanmış işlem yorumları","Verified transaction reviews")}>
      {info.reviews.map(r=><div className="trade-entry" key={String(r.mine)}><strong>{r.score}/5</strong><p>{r.comment}</p></div>)}
      {!!s.released&&s.tickets.some(x=>x.accepted)&&!info.reviews.some(r=>r.mine)&&<Form busy={busy} button={t("İşlem yorumunu kaydet","Save transaction review")}
        make={f=>({score:num(f,"score"),comment:value(f,"comment")})} run={fn=>run(async()=>{await api(base+"review-deal/"+id,fn());await refresh();})}>
        <Field label={t("Puan","Rating")} name="score" type="number" min="1" max="5" defaultValue="5" required/>
        <Field label={t("Yorum","Review")}><textarea name="comment" minLength="4" maxLength="700" required/></Field>
      </Form>}
    </Panel>}
    <Panel title={t("Muhasebe ve denetim izi","Ledger & audit trail")}>
      <p>{info.chainValid?t("Sözleşme olay zinciri doğrulandı.","Contract event trail verified."):t("Olay zinciri doğrulanamadı.","Unable to verify event trail.")}</p>
      <button type="button" onClick={eventsDownload}><ArrowDownToLine size={16}/> {t("Dosyayı JSON indir","Download JSON record")}</button>
      <details><summary>{t("Borç ve alacak kayıtları","Debit and credit entries")} · {info.ledger.length}</summary>
        <ul className="trade-list">{info.ledger.map(x=><li key={x.event+":"+x.line}>{accounts[x.debit]} ← {accounts[x.credit]} · <strong>{cash(x.amount)}</strong></li>)}</ul>
      </details>
      <details><summary>{t("Zaman çizelgesi","Timeline")} · {info.events.length}</summary><ol className="trade-list">{info.events.map(x=><li key={x.id}>
        <strong>{lbl(actions,x.data.command.action)}</strong> · {at(x.at)} <code>{x.digest}</code>
      </li>)}</ol></details>
    </Panel>
  </div>;
}
function Prices({meta,run,busy,enabled}){
  const [report,setReport]=useState(null),[watch,setWatch]=useState(null),[query,setQuery]=useState(null);
  const refresh=()=>readWith("watch",setWatch);
  useEffect(()=>{run(refresh);},[]);
  const lookup=input=>run(async()=>{
    setReport(await api(base+"prices?"+new URLSearchParams(input)));setQuery(input);
  });
  const change=body=>run(async()=>{await api(base+"watch",body);await refresh();});
  const product=id=>meta?.products.find(p=>p.id===id)?.name??id;
  return <>
    <Panel title={t("Bölgesel fiyat endeksi","Regional price index")}>
      <p className="deal-muted">{t("Kapanmış yerel defter işlemlerini ürün, bölge ve kalite sınıfına göre kıyasla.","Compare closed local-ledger trades by product, region and quality grade.")}</p>
      {meta&&<Form run={fn=>lookup(fn())} make={f=>Object.fromEntries(f)} busy={busy} button={t("Fiyat bandını getir","Show price band")}>
        <div className="deal-fields">
          <Field label={t("Ürün","Product")}><select name="product">{meta.products.filter(p=>p.active).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label={t("Bölge","Region")}><select name="region">{Object.entries(regionNames).map(([k,l])=><option key={k} value={k}>{t(...l)}</option>)}</select></Field>
          <Field label={t("Kalite sınıfı","Quality grade")}><select name="grade" defaultValue="ungraded">{Object.entries(classes).map(([k,l])=><option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label={t("Dönem","Period")}><select name="days"><option value="90">{t("Son 90 gün","Last 90 days")}</option><option value="30">{t("Son 30 gün","Last 30 days")}</option></select></Field>
        </div>
      </Form>}
      {report&&<div className="deal-price">
        <strong>{product(query.product)} · {t(...regionNames[query.region])} · {classes[query.grade]}</strong>
        <small>{report.days} {t("gün","days")} · {report.until} · ₺/{report.unit}</small>
        {report.price?<><div className="deal-balances">{[[t("Alt bant","Lower band"),report.price.low],[t("Ortanca","Median"),report.price.median],
          [t("Üst bant","Upper band"),report.price.high],[t("En iyi %10","Top 10%"),report.price.top],[t("İşletmenizin ortalaması","Your business average"),report.price.own]].map(([l,v])=><div key={l}><small>{l}</small><strong>{v==null?"—":cash(v)}</strong></div>)}</div>
          <p>{report.price.premium==null?t("Doğrulama primi için iki grupta da yeterli işlem gerekli.","Both cohorts require sufficient trades to estimate a verification premium."):
            (report.price.premium>0?"+":"")+report.price.premium+"% · "+t("MRV / su doğrulaması fiyat farkı · gözlemsel","MRV / water verification price difference · observational")}</p>
        </>:<p className="deal-muted">{t("Sonuç için en az beş bağımsız alıcı ve beş satıcı gerekli.","Results require at least five independent buyers and five sellers.")}</p>}
        {enabled&&<button type="button" onClick={()=>change({product:query.product,region:query.region,grade:query.grade,enabled:true})} disabled={busy}>{t("Bu fiyat grubunu takip et","Follow this price group")}</button>}
      </div>}
    </Panel>
    {watch&&<Panel title={t("Takip ve ticari bağlantılar","Watchlist & business connections")}>
      {!watch.tracked.length&&!watch.partners.length&&<p>{t("Henüz takip kaydı veya kapanmış işlemden gelen bağlantı yok.","No watchlist entries or connections from closed trades yet.")}</p>}
      <ul className="trade-list">{watch.tracked.map(x=><li key={x.product+x.region+x.grade}><button type="button" onClick={()=>lookup({...x,days:"90"})}>{product(x.product)} · {t(...regionNames[x.region])} · {classes[x.grade]}</button>
        {enabled&&<button type="button" onClick={()=>change({...x,enabled:false})}>{t("Takibi kaldır","Unfollow")}</button>}</li>)}
      {watch.partners.map(x=><li key={x.id}><span>{x.name}</span>{enabled&&<button type="button" onClick={()=>change({peer:x.id,enabled:!x.followed})}>{x.followed?t("Takibi kaldır","Unfollow"):t("Takip et","Follow")}</button>}</li>)}</ul>
    </Panel>}
  </>;
}
export default function TradeSettlement({location,organization,onAuthority,onSection}){
  const [tab,setTab]=useState(["room","settlement","arbitration","prices"].includes(location?.view)?location.view:"room");
  const [query,setQuery]=useState(""),[unreadOnly,setUnreadOnly]=useState(false);
  const [id,setId]=useState(location?.plan??""),[detail,setDetail]=useState(null),[list,setList]=useState(null),[meta,setMeta]=useState(null);
  const [error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
  const editable=organization.emailVerified&&organization.profile?.verified;
  const canWrite=editable&&(organization.canManage||organization.assigned.some(k=>["sales","purchase"].includes(k)));
  const run=async fn=>{
    setError("");setNotice("");setBusy(true);
    try{const n=await fn();if(typeof n==="string")setNotice(n);return true;}
    catch(e){setError(e.message);return false;}
    finally{setBusy(false);}
  };
  const name=tab==="room"?"rooms":"deals";
  const refresh=async()=>{
    const [rows,d]=await Promise.all([api(base+name),id?api(base+name+"/"+id):null]);
    setList(rows);setDetail(d);
  };
  useEffect(()=>{
    api("v1/market/catalog").then(setMeta).catch(e=>setError(e.message));
  },[]);
  useEffect(()=>{
    if(tab==="prices")return;
    let live=true;
    const controller=new AbortController();
    let occupied=false;
    const tick=async(first=false)=>{
      if(occupied)return;
      occupied=true;
      try{
        const options={signal:controller.signal};
        const [rows,d]=await Promise.all([api(base+name,undefined,undefined,options),id?api(base+name+"/"+id,undefined,undefined,options):null]);
        if(live){setList(rows);setDetail(d);}
      }catch(e){if(live&&first)setError(e.message);}
      finally{occupied=false;}
    };
    tick(true);
    const timer=setInterval(()=>{if(document.visibilityState!=="hidden")tick();},10000);
    return ()=>{live=false;controller.abort();clearInterval(timer);};
  },[tab,id,name]);
  const tabs=[["room",MessagesSquare,t("Pazarlık odaları","Negotiation rooms")],["settlement",WalletCards,t("Emanet ve teslimat","Escrow & delivery")],
    ["arbitration",Scale,t("Hakemlik","Arbitration")],["prices",ChartNoAxesCombined,t("Bölgesel fiyatlar","Regional prices")]];
  const rows=tab==="room"?list?.rooms??[]:(list?.deals??[]).filter(x=>tab==="arbitration"?["dispute","deduction"].includes(x.status):x.buyer||x.seller);
  return <div className="deal-desk">
    <p className="deal-local-note">{t("Yerel emanet defteri · gerçek para hareketi yok","Local escrow ledger · no real funds")}</p>
    <nav className="deal-tabs" aria-label={t("Ticaret sonrası görünümleri","Trade aftercare views")}>
      {tabs.map(([k,Icon,label])=><button type="button" key={k} aria-current={tab===k?"page":undefined} onClick={()=>{if(tab!==k){setList(null);setDetail(null);setId("");setError("");setNotice("");setTab(k);onSection?.(k);}}}><Icon size={18}/>{label}</button>)}
    </nav>
    {error&&<p className="trade-alert" role="alert">{error}</p>}
    {notice&&<p className="trade-success" role="status">{notice}</p>}
    {tab==="prices"?<Prices meta={meta} run={run} busy={busy} enabled={editable}/>:<div className="deal-layout">
      <Panel title={tabs.find(([k])=>k===tab)?.[2]}>
        {list&&rows.length===0?<p className="deal-muted">{t("Bu görünümde kayıt yok.","No records in this view.")}</p>:null}
        {tab==="room"&&<div className="deal-search"><input type="search" aria-label={t("Konuşmalarda ara","Search conversations")} value={query} onChange={e=>setQuery(e.target.value)}/><label><input type="checkbox" checked={unreadOnly} onChange={e=>setUnreadOnly(e.target.checked)}/>{t("Okunmamış","Unread")}</label></div>}
        <ul className="deal-queue">{rows.filter(r=>tab!=="room"||(!unreadOnly||r.unread>0)&&(r.title??"").toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(r=><li key={r.id}><button type="button" aria-pressed={id===r.id} onClick={()=>{setDetail(null);setId(r.id);setError("");}}>
          <strong>{r.title??meta?.products.find(p=>p.id===r.product)?.name??r.product}</strong>
          <small>{tab==="room"?r.unread+" "+t("okunmamış","unread"):lbl(states,r.status)+" · "+cash(r.total)}</small>
        </button></li>)}</ul>
      </Panel>
      {detail?.id===id&&(tab==="room"?<Room key={id} {...{id,title:rows.find(r=>r.id===id)?.title,room:detail,refresh,run,busy,canWrite}}/>:
        <Deal key={id} {...{info:detail,meta,organization,run,busy,refresh,onAuthority}}/>)}
    </div>}
  </div>;
}
function Room({id,room,title,refresh,run,busy,canWrite}){
  const [docs,setDocs]=useState([]),[messageKey,setMessageKey]=useState(key);
  const last=room?.messages.at(-1)?.serial??0;
  useEffect(()=>{
    if(id&&last&&canWrite)api(base+"read-room/"+id,{serial:last}).then(refresh).catch(()=>{});
  },[id,last,canWrite]);
  if(!room)return null;
  return <Panel title={title??t("Pazarlık odası","Negotiation room")}>
    <TradeStoreProfile source="room" reference={id} name={t("Karşı tarafın mağazası","Other party's storefront")}/>
    <p className="deal-caution">{t("IBAN, telefon ve harici ödeme bağlantısını görüşmede paylaşmadan önce güvenlik uyarılarını kontrol edin.","Check safety notices before sharing banking details, phone numbers or external payment links.")}</p>
    <p className="deal-muted">{room.chainValid?t("Mesaj zinciri doğrulandı.","Message trail verified."):t("Mesaj zinciri doğrulanamadı.","Unable to verify message trail.")}</p>
    <div className="deal-messages" aria-live="polite">
      {!room.messages.length&&<p>{t("Bu odada henüz mesaj yok.","No messages yet.")}</p>}
      {room.messages.map(m=><article className="deal-message" data-own={m.mine} key={m.id}>
        <header>{m.mine?t("İşletmeniz","Your business"):t("Karşı taraf","Other party")} <time>{at(m.at)}</time></header>
        <p>{m.data.text}</p>
        {m.data.flags.includes("hidden_review")&&<p className="deal-caution">Mesaj incelemede. Ekleri ve teklifi onaydan sonra yeniden gönderin.</p>}
        {!!m.data.flags.length&&<p className="deal-caution">{t("Ödemenizi güvence altına almak için AgroMax Emanet dışına çıkmayın. Yerel defter gerçek para kabul etmez.","Keep payment arrangements within AgroMax. The local ledger does not accept real funds.")}</p>}
        {m.data.offer&&<div className="deal-offer-card"><strong>{t("Resmi teklif","Formal offer")}</strong><span>{cash(m.data.offer.price)} × {m.data.offer.quantity}</span>
          <a href={"#trade?view=lot&plan="+room.lot}>{t("Teklifi ilanda incele","Review offer on listing")}</a></div>}
        <Documents docs={m.data.attachments} path={"room-file/"+id} run={run}/>
        {m.mine&&<small>{room.peerSeen>=m.serial?t("Okundu","Read"):t("Gönderildi","Sent")}</small>}
      </article>)}
    </div>
    {canWrite&&<>
      <a href={"#trade?view=lot&plan="+room.lot}>{t("İlanı ve resmi teklif alanını aç","Open listing and formal offer form")}</a>
      <details><summary>{t("Fotoğraf veya belge ekle","Attach photo or document")}</summary>
        <FileForm path={"room-file/"+id} save={doc=>setDocs(old=>[...old,doc])} run={run} busy={busy||docs.length>=4}/>
      </details>
      <Documents docs={docs} path={"room-file/"+id} run={run}/>
      <Form reset busy={busy} button={t("Mesajı gönder","Send message")} make={f=>({token:messageKey,text:value(f,"text"),
        documents:docs.map(d=>d.id),offer:value(f,"offer")||undefined})} run={fn=>run(async()=>{
          await api(base+"message/"+id,fn());setDocs([]);setMessageKey(key());await refresh();
        })}>
        <details><summary>Görüşme özeti · {room.messages.length} mesaj</summary>
        {(()=>{const d=digestRoom(room.messages);return <div><p>{d.questions} soru · Son konu başlıkları · Sözleşme yerine geçmez</p>
        {d.topics.map(([title,m])=><p key={title}><b>{title} · {m.stance}</b> · {m.mine?"Siz":"Karşı taraf"} — {m.text}</p>)}
        {d.missing.length>0&&<p>Yazışmada teyit edilecekler · {d.missing.join(", ")}</p>}</div>})()}
        <p>{room.messages.filter(m=>m.data.offer).length} resmi teklif · {room.messages.filter(m=>m.data.flags.length).length} uyarı</p>
        {room.messages.filter(m=>m.data.offer||m.data.text?.includes("?")).slice(-4).map(m=><p key={m.id}>{m.mine?"Siz":"Karşı taraf"} · {m.data.offer?m.data.offer.quantity+" × "+m.data.offer.price+" kuruş":m.data.text.slice(0,150)}</p>)}
        <button type="button" onClick={e=>{const box=e.currentTarget.form.elements.namedItem("text");const last=room.messages.filter(x=>x.data.offer&&!x.mine).at(-1)?.data.offer;
        if(!box.value)box.value=last?last.quantity+" birim için "+cash(last.price)+" birim fiyatlı teklifinizi aldım. Kalite ve teslim tarihini teyit eder misiniz?":"Miktar, kalite ve teslim tarihini teyit ederseniz resmi teklif üzerinden ilerleyelim.";box.focus();}}>Yanıt taslağı hazırla</button></details>
        <Field label={t("Mesaj","Message")}><textarea name="text" rows="3" maxLength="2400"/></Field>
        {!!room.official?.length&&<Field label={t("Resmi teklif veya karşı teklif ekle","Attach a formal offer or counteroffer")}>
          <select name="offer"><option value="">{t("Teklifsiz gönder","Send without offer")}</option>{room.official.map(o=><option key={o.id} value={o.id}>{o.mode} · {cash(o.price)} × {o.quantity}</option>)}</select>
        </Field>}
      </Form>
    </>}
  </Panel>;
}
