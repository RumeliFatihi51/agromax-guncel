import {useEffect,useRef,useState} from "react";
import {ArrowUpRight, Search, Gavel, Warehouse, Wheat, Bean, Sun, Sprout, Apple, Droplet, Trees, Tractor, FlaskConical, Package, ShieldCheck, MapPin, Plus, SlidersHorizontal, X, Store, ArrowLeft} from "lucide-react";
import {api,apiBinary} from "../../api";
import {regionNames,t} from "./TradePassportView";
import "./trade-market.css";
import TradeStoreProfile from "./TradeStoreProfile";

const base="v1/market";
const names={spot:["Spot pazar","Spot market"],auction:["Açık artırma","Auction"],forward:["Vadeli hasat","Forward harvest"],
  rfq:["Ters ihale","Reverse auction"],pool:["Kooperatif havuzu","Cooperative pool"],capacity:["Kapasite","Capacity"],
  open:["Açık","Open"],closed:["Kapalı","Closed"],ready:["Güvenlik kontrolü tamam","Screened"],review:["İncelemede","Under review"],
  queued:["Onay veya işleme bekliyor","Awaiting approval or processing"],active:["Geçerli teklif","Active bid"],contracted:["Kontrat hazır","Contract ready"],
  counter:["Karşı teklif","Counteroffer"],lapsed:["Süresi doldu","Lapsed"],waiting:["Alıcı onayı bekliyor","Awaiting buyer approval"],
  accepted:["Kabul edildi","Accepted"],declined:["Reddedildi","Declined"],outbid:["Teklifin geçildi","You were outbid"],
  contract:["Kontrat taslağı oluştu","Contract draft created"],pool_contract:["Havuz kontratı oluştu","Pool contract created"]};
const label=k=>names[k]?t(...names[k]):k;
const number=n=>new Intl.NumberFormat(t("tr-TR","en-US")).format(Number(n));
const price=n=>number(Number(n)/100)+" ₺";
const when=d=>new Date(d).toLocaleString(t("tr-TR","en-US"));
const dd=(h=0)=>new Date(Date.now()+h*3600000).toISOString().slice(0,10);
const local=(h=24)=>new Date(Date.now()+(h*60-new Date().getTimezoneOffset())*60000).toISOString().slice(0,16);
const dateTime=x=>new Date(x).toISOString();
const token=()=>crypto.randomUUID().replaceAll("-","");
const opt=(v,name=label(v))=><option key={v} value={v}>{name}</option>;
const val=(f,k)=>String(f.get(k)??"").trim();
const optional=(f,k)=>val(f,k)||undefined;
const cash=(f,k)=>Math.round(Number(val(f,k))*100);
const amount=(f,k)=>Number(val(f,k));
const values=f=>Object.fromEntries([...f].filter(([k,v])=>k.startsWith("quality.")&&v!=="").map(([k,v])=>[k.slice(8),Number(v)]));
function Field({title,children,...rest}){
  return <label className="trade-field"><span>{title}</span>{children?<select {...rest}>{children}</select>:<input {...rest}/>}</label>;
}
const codeField=()=> <Field title="TOTP" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required/>;
const priceField=(title,name="price",required=true)=> <Field title={title} name={name} type="number" min=".01" step=".01" required={required}/>;
const quantityField=(max,def)=> <Field title={t("Miktar","Quantity")} name="quantity" type="number" min="1" max={max} defaultValue={def} required/>;
const grades=()=> <Field title={t("Kalite sınıfı","Grade")} name="grade">{["ungraded","A","B","C"].map(v=>opt(v,v==="ungraded"?t("Sınıfsız","Ungraded"):v))}</Field>;
const parcelField=(fields,attrs)=> <Field title={t("Parsel","Parcel")} name="field" {...attrs}>
  {opt("",t("Parsel seç","Select parcel"))}{fields.filter(f=>f.geometry&&!f.demo).map(f=>opt(f.id,f.name))}
</Field>;
function Form({onSave,children,className="",busy,submitLabel,onAdvance}){
  return <form className={"trade-form "+className} noValidate={!!onAdvance} onSubmit={e=>{
    e.preventDefault();
    const form=e.currentTarget;
    if(onAdvance){
      const current=form.querySelector("fieldset.market-wizard-stage:not([hidden])");
      const invalid=[...(current?.querySelectorAll("input,select,textarea")??[])].find(field=>!field.checkValidity());
      if(invalid){invalid.reportValidity();return;}
      if(onAdvance(new FormData(form)))return;
    }
    const data=new FormData(form);
    form.querySelector("input[name=code]")?.setAttribute("value","");
    const input=form.elements.namedItem("code");
    if(input)input.value="";
    onSave(data);
  }}>{children}<button type="submit" disabled={busy}>{submitLabel??t("Kaydet","Submit")}</button></form>;
}
function Sheet({title,children}){return <section className="trade-sheet"><h2>{title}</h2>{children}</section>;}
function Quality({product,meta}){
  return <div className="trade-grid">{product?.quality.map(key=>{
    const q=meta.qualities[key];
    return <Field key={key} title={q.label} name={"quality."+key} type="number" min={q.min} max={q.max} step={key==="productionYear"?1:".01"}/>;
  })}</div>;
}
async function pictures(files){
  return Promise.all(files.filter(f=>f.size).map(async f=>{
    if(f.size>210000||!["image/png","image/jpeg"].includes(f.type))throw new Error(t("210 KB’a kadar PNG veya JPEG kullan.","Use PNG or JPEG up to 210 KB."));
    const bytes=new Uint8Array(await f.arrayBuffer());
    let raw="";
    for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return btoa(raw);
  }));
}
function LotForm({mode,setMode,meta,fields,act,busy,show,initial}){
  const [category,setCategory]=useState(""),[selected,select]=useState(""),[field,setField]=useState(initial?.field??""),[sources,saveSources]=useState(null);
  const [step,setStep]=useState(1),[photos,setPhotos]=useState([]),[preview,setPreview]=useState({});
  useEffect(()=>{const urls=photos.map(photo=>URL.createObjectURL(photo));setPreview(old=>({...old,urls}));return ()=>urls.forEach(url=>URL.revokeObjectURL(url));},[photos]);
  const [sourceKind,setSourceKind]=useState("roi"),[ratingCount,setRatingCount]=useState(0);
  const categories=[...new Set(meta.products.map(p=>p.category))],items=meta.products.filter(p=>p.active&&(!category||p.category===category));
  const product=items.find(p=>p.id===selected);
  useEffect(()=>{
    saveSources(null);
    if(!field)return;
    const abort=new AbortController();
    api(base+"/sources/"+field,undefined,undefined,{signal:abort.signal}).then(saveSources).catch(e=>{if(!abort.signal.aborted)show(e.message);});
    return ()=>abort.abort();
  },[field,show]);
  const steps=[t("Tür ve kategori","Type and category"),t("Ürün ve görseller","Product and photos"),t("Fiyat ve teslimat","Pricing and delivery"),t("Önizleme","Preview")];
  return <Sheet title={t("İlan ver","Create listing")}>
    <ol className="market-wizard-steps">{steps.map((name,i)=><li key={name} data-current={step===i+1}>{i+1}. {name}</li>)}</ol>
    <Form busy={busy} className="market-wizard" submitLabel={step<4?t("Devam et","Continue"):t("Yayınla veya taslak kaydet","Publish or save draft")}
      onAdvance={data=>{
        if(step===4)return false;
        if(step===3)setPreview(old=>({...old,title:val(data,"title"),price:cash(data,"price"),quantity:amount(data,"quantity"),
          from:val(data,"from"),to:val(data,"to"),escrow:data.has("escrow")}));
        setStep(step+1);return true;
      }} onSave={f=>act("lots",async()=>({
      product:val(f,"product"),mode,title:val(f,"title"),description:val(f,"description"),region:val(f,"region"),province:amount(f,"province"),
      quantity:amount(f,"quantity"),price:cash(f,"price"),grade:val(f,"grade"),quality:values(f),origin:optional(f,"origin"),organicReference:optional(f,"organic"),escrow:f.has("escrow"),
      from:val(f,"from"),to:val(f,"to"),ends:dateTime(val(f,"ends")),harvest:optional(f,"harvest"),
      auction:mode==="auction"?{step:cash(f,"step"),ceiling:cash(f,"ceiling"),reserve:val(f,"reserve")?cash(f,"reserve"):undefined,privateReserve:f.has("private")}:undefined,
      forecast:mode==="forward"?{field,passport:val(f,"passport"),report:val(f,"report"),source:sourceKind,option:amount(f,"option")}:undefined,
      rating:mode==="forward"?Array.from({length:ratingCount},(_,i)=>({key:val(f,"ratingKey"+i),baseline:amount(f,"baseline"+i),step:amount(f,"interval"+i),
        direction:val(f,"direction"+i),basisPoints:amount(f,"bps"+i),maxSteps:amount(f,"maxSteps"+i)})):[],
      sealed:mode==="rfq"&&f.has("sealed"),maximumKm:optional(f,"km")?amount(f,"km"):undefined,
      deliveryField:mode==="rfq"?field||undefined:undefined,
      prescription:mode==="rfq"&&optional(f,"plan")?{field,id:val(f,"plan")}:undefined,
      capacity:mode==="capacity"?{entry:val(f,"entry"),rateUnit:val(f,"rateUnit"),basis:amount(f,"basis")}:undefined,
      code:optional(f,"code"),images:await pictures(f.getAll("photos")),
    }))}>
      <fieldset hidden={step!==1} className="market-wizard-stage">
      <div className="trade-grid">
        <Field title={t("Ticaret türü","Market type")} value={mode} onChange={e=>setMode(e.target.value)}>{Object.keys(names).slice(0,6).map(v=>opt(v))}</Field>
        <Field title={t("Kategori","Category")} value={category} onChange={e=>{setCategory(e.target.value);select("");}}>
          {opt("",t("Tüm kategoriler","All categories"))}{categories.map(v=>opt(v))}
        </Field>
        <Field title={t("Katalog ürünü","Catalog product")} name="product" value={selected} onChange={e=>select(e.target.value)} required>
          {opt("",t("Ürün seç","Select product"))}{items.map(p=>opt(p.id,p.branch+" · "+p.name))}
        </Field>
      </div></fieldset>
      <fieldset hidden={step!==2} className="market-wizard-stage"><div className="trade-grid">
        {product&&<aside><strong>{product.category} · {product.branch}</strong><p>Kalite için {product.quality.map(k=>meta.qualities[k].label).join(", ")}</p>
        <button type="button" onClick={e=>{const form=e.currentTarget.form.elements;
        if(!form.namedItem("title").value)form.namedItem("title").value=(product.name+" · "+product.branch).slice(0,100);
        if(!form.namedItem("description").value)form.namedItem("description").value=product.name+" için miktar ve teslim koşullarını ilan detaylarında inceleyebilirsiniz.";}}>Boş alanlara taslak öner</button></aside>}
        <Field title={t("İlan başlığı","Listing title")} name="title" maxLength="100" minLength="4" required/>
        <Field title={t("Açıklama","Description")} name="description" maxLength="1400"/>
        <Field title={t("Bölge","Region")} name="region">{Object.entries(regionNames).map(([k,v])=>opt(k,t(...v)))}</Field>
        <Field title={t("İl","Province")} name="province">{meta.provinces.map((v,i)=>opt(i+1,v))}</Field>
        <Field title={t("Menşe","Origin")} name="origin" maxLength="70"/>
        <Field title={t("Organik belge referansı · beyan","Organic document reference · declaration")} name="organic" maxLength="90"/>
        {grades()}
        <Field title={t("En fazla iki ürün görseli","Up to two product images")} name="photos" type="file" multiple accept="image/png,image/jpeg" onChange={e=>setPhotos([...e.target.files].slice(0,2))}/>
      </div><Quality product={product} meta={meta}/>
      {!!preview?.urls?.length&&<div className="market-preview-thumbs">{preview.urls.map(url=><img key={url} src={url} alt=""/>)}</div>}
      </fieldset><fieldset hidden={step!==3} className="market-wizard-stage"><div className="trade-grid">
        {priceField(t("Birim fiyat (₺)","Unit price (TRY)"))}
        {quantityField(undefined,100)}
        <Field title={t("Teslimat başlangıcı","Delivery start")} type="date" name="from" defaultValue={dd()} required/>
        <Field title={t("Teslimat bitişi","Delivery end")} type="date" name="to" defaultValue={dd(168)} required/>
        <Field title={t("Son teklif zamanı","Offer deadline")} type="datetime-local" name="ends" defaultValue={local()} required/>
        <Field title={t("Hasat günü","Harvest date")} type="date" name="harvest" required={mode==="forward"}/>
      </div>
      {!["capacity","pool"].includes(mode)&&<label className="trade-inline"><input type="checkbox" name="escrow"/>{t("Yerel emanet defteri ile işlem","Use local escrow ledger")}</label>}
      {mode==="auction"&&<div className="trade-grid">
        {priceField(t("Asgari artış (₺)","Minimum increment (TRY)"),"step")}
        {priceField(t("Kurum içi onay tavanı (₺ / birim)","Internal approval ceiling (TRY / unit)"),"ceiling")}
        {priceField(t("Rezerv (₺ / birim)","Reserve (TRY / unit)"),"reserve",false)}
        <label className="trade-inline"><input type="checkbox" name="private" defaultChecked/>{t("Rezerv fiyatını gizle","Keep reserve private")}</label>
      </div>}
      {["forward","capacity","rfq"].includes(mode)&&parcelField(fields,{value:field,onChange:e=>setField(e.target.value),required:mode!=="rfq"})}
      {mode==="rfq"&&<div className="trade-grid">
        <label className="trade-inline"><input name="sealed" type="checkbox"/>{t("Kapalı zarf","Sealed bids")}</label>
        <Field title={t("Azami mesafe (km)","Maximum distance (km)")} name="km" type="number" min="1" max="2500"/>
        <Field title={t("Onaylı 2A reçetesi","Approved 2A prescription")} name="plan" key={sources?.prescriptions.length??"loading"} defaultValue={initial?.plan??""}>
          {opt("",t("Reçeteye bağlama","No prescription"))}{sources?.prescriptions.map(p=>opt(p.id,label(p.kind)+" · "+p.quantity+" "+p.unit+" · "+p.id.slice(0,8)))}
        </Field>
      </div>}
      {mode==="capacity"&&<div className="trade-grid">
        <Field title={t("Açık 4.3 kapasite kaydı","Open 4.3 capacity record")} name="entry" required>
          {opt("",t("Kaynak seç","Select source"))}{sources?.capacities.map(p=>opt(p.id,p.kind+" · "+p.amount+" · "+p.id.slice(0,8)))}
        </Field>
        <Field title={t("Fiyat birimi","Pricing unit")} name="rateUnit">{["saat","da","km","ton","dk","kg"].map(v=>opt(v))}</Field>
        <Field title={t("Tam hizmet karşılığı miktar","Quantity for the full service")} name="basis" type="number" min="1" defaultValue="1" required/>
      </div>}
      {mode==="forward"&&<>
        <div className="trade-grid">
          <Field title={t("Canlı pasaport","Live passport")} name="passport" required>{opt("",t("Seç","Select"))}{sources?.passports.map(p=>opt(p.id,p.id.slice(0,10)))}</Field>
          <Field title={t("Tahmin yöntemi","Forecast method")} value={sourceKind} onChange={e=>setSourceKind(e.target.value)}>{opt("roi","2C ROI")}{opt("season","3.3 Monte Carlo")}</Field>
          <Field title={t("Doğrulanmış rapor","Verified report")} name="report" required>{opt("",t("Seç","Select"))}{sources?.[sourceKind]?.map(p=>opt(p.id,p.id.slice(0,10)))}</Field>
          <Field title={t("Seçenek / strateji sırası","Option / strategy index")} name="option" type="number" min="0" max="11" defaultValue="0" required/>
        </div>
        <div className="trade-actions"><button type="button" onClick={()=>setRatingCount(n=>Math.min(8,n+1))} disabled={ratingCount>=8||!product}>{t("Kalite baremi ekle","Add quality pricing rule")}</button>
          {!!ratingCount&&<button type="button" onClick={()=>setRatingCount(n=>n-1)}>{t("Son baremi kaldır","Remove last pricing rule")}</button>}</div>
        {Array.from({length:ratingCount},(_,i)=><div className="trade-grid" key={i}>
          <Field title={t("Ölçüm","Measurement")} name={"ratingKey"+i}>{product?.quality.map(k=>opt(k,meta.qualities[k].label))}</Field>
          <Field title={t("Baz değer","Baseline")} name={"baseline"+i} type="number" step=".01" required/>
          <Field title={t("Adım","Step")} name={"interval"+i} type="number" min=".01" step=".01" required/>
          <Field title={t("Yön","Direction")} name={"direction"+i}>{opt("above",t("Üstünde","Above"))}{opt("below",t("Altında","Below"))}</Field>
          <Field title={t("Adım başına baz puan","Basis points per step")} name={"bps"+i} type="number" min="-2000" max="2000" required/>
          <Field title={t("Azami adım","Maximum steps")} name={"maxSteps"+i} type="number" min="1" max="10" required/>
        </div>)}
      </>}
      </fieldset><fieldset hidden={step!==4} className="market-wizard-stage">
      <div className="trade-entry"><h3>{preview.title??product?.name}</h3><p>{label(mode)} · {category||product?.category}</p>
        {preview.price!=null&&<p><strong>{price(preview.price)} / {product?.unit}</strong> · {preview.quantity} {product?.unit}</p>}
        {preview.from&&<p>{t("Teslimat","Delivery")} · {preview.from} – {preview.to}{preview.escrow?" · "+t("Yerel emanet","Local escrow"):""}</p>}
        {!!preview?.urls?.length&&<div className="market-preview-thumbs">{preview.urls.map(url=><img key={url} src={url} alt=""/>)}</div>}
      </div>
      {mode!=="rfq"&&<Field title={t("Yayın için TOTP · taslakta boş bırakılabilir","Publication TOTP · optional for a draft")} name="code" inputMode="numeric" pattern="[0-9]{6}"/>}
      </fieldset>
      {step>1&&<button type="button" onClick={()=>setStep(step-1)}>{t("Geri","Back")}</button>}
    </Form>
  </Sheet>;
}

function ListFilters({meta,filter,setFilter,busy,search,section}){
  return <Form busy={busy} submitLabel={t("İlanları filtrele","Filter listings")} onSave={f=>{
    const fields=Object.fromEntries([...f].filter(([,v])=>v!==""));
    for(const key of ["priceMin","priceMax"])if(fields[key])fields[key]=cash(f,key);
    if(["auction","rfq","capacity"].includes(section))fields.mode=section;
    setFilter(fields);search(fields);
  }}>
    <div className="trade-grid">
      <input type="hidden" name="q" value={filter.q??""}/>
      <Field title={t("Kategori","Category")} name="category" defaultValue={filter.category}>
        {opt("",t("Tümü","All"))}{[...new Set(meta.products.map(p=>p.category))].map(v=>opt(v))}
      </Field>
      <Field title={t("Bölge","Region")} name="region" defaultValue={filter.region}>
        {opt("",t("Tümü","All"))}{Object.entries(regionNames).map(([key,v])=>opt(key,t(...v)))}
      </Field>
      <Field title={t("İl","Province")} name="province" defaultValue={filter.province}>
        {opt("",t("Tümü","All"))}{meta.provinces.map((v,i)=>opt(i+1,v))}
      </Field>
    </div>
    <div>
      <div className="trade-grid">
        {priceField(t("En düşük fiyat (₺)","Minimum price (TRY)"),"priceMin",false)}{priceField(t("En yüksek fiyat (₺)","Maximum price (TRY)"),"priceMax",false)}
        <Field title={t("En az miktar","Minimum quantity")} name="qtyMin" type="number" min="1" defaultValue={filter.qtyMin}/>
        <Field title={t("En çok miktar","Maximum quantity")} name="qtyMax" type="number" min="1" defaultValue={filter.qtyMax}/>
        <Field title={t("Kalite","Grade")} name="grade" defaultValue={filter.grade}>{opt("",t("Tümü","All"))}{["A","B","C","ungraded"].map(v=>opt(v))}</Field>
        <Field title={t("Hasat en erken","Earliest harvest")} name="harvestFrom" type="date" defaultValue={filter.harvestFrom}/>
        <Field title={t("Hasat en geç","Latest harvest")} name="harvestTo" type="date" defaultValue={filter.harvestTo}/>
        <Field title={t("Ticaret türü","Market type")} name="mode" defaultValue={filter.mode}>{opt("",t("Tümü","All"))}{Object.keys(names).slice(0,6).map(v=>opt(v))}</Field>
        <Field title={t("Tarla Pasaportu rozeti","Field Passport badge")} name="badge" defaultValue={filter.badge}>
          {opt("",t("Tümü","All"))}{opt("any",t("Tarla Pasaportu Doğrulanmış","Verified Field Passport"))}{opt("water_balance",t("Su dengesi doğrulanmış","Verified water balance"))}
          {opt("controlled_application",t("Kontrollü uygulama","Controlled application"))}
          {opt("satellite_field",t("Uydu ve saha ölçümlü","Satellite and field measurements"))}{opt("mrv_report",t("MRV raporlu","MRV report recorded"))}
        </Field>
        <label className="trade-inline"><input type="checkbox" name="verified" value="1" defaultChecked={filter.verified==="1"}/>{t("Doğrulanmış kurum","Verified organization")}</label>
        <label className="trade-inline"><input type="checkbox" name="escrow" value="1" defaultChecked={filter.escrow==="1"}/>{t("Emanet ödeme açık","Escrow enabled")}</label>
        <label className="trade-inline"><input type="checkbox" name="own" value="1"/>{t("Kendi kayıtlarım","My records")}</label>
      </div>
    </div>
  </Form>;
}
function CatalogTree({meta,act,busy,reload,selectCategory}){
  const [selected,setSelected]=useState("");
  const p=meta.products.find(row=>row.id===selected);
  const branches=Map.groupBy(meta.products.filter(row=>row.active),row=>row.category);
  return <details><summary>{t("Kategori ağacını aç","Browse category tree")}</summary>
    {[...branches.entries()].map(([cat,items])=><details key={cat}><summary>{cat} · {items.length}</summary>
      {[...Map.groupBy(items,row=>row.branch).entries()].map(([group,rows])=><details key={group}><summary>{group} · {rows.length}</summary>
        <ul className="trade-list">{rows.map(row=><li key={row.id}>{row.name} · {row.unit}</li>)}</ul>
      </details>)}
      <button type="button" onClick={()=>selectCategory(cat)}>{t("Bu kategorideki ilanları getir","Show listings in this category")}</button>
    </details>)}
    {meta.canManage&&<details><summary>{t("Kataloğu yönet","Manage catalog")}</summary>
      <Field title={t("Düzenlenecek ürün","Product to edit")} value={selected} onChange={e=>setSelected(e.target.value)}>
        {opt("",t("Yeni ürün","New product"))}{meta.products.map(row=>opt(row.id,row.name))}
      </Field>
      <Form className="trade-market-catalog" key={selected} busy={busy} onSave={f=>act("catalog",()=>({
        code:val(f,"code"),product:{id:val(f,"id"),name:val(f,"name"),category:val(f,"category"),branch:val(f,"branch"),unit:val(f,"unit"),
          commodity:val(f,"commodity"),quality:f.getAll("quality"),active:f.has("active")}
      }),reload)}>
        <div className="trade-grid">
          <Field title={t("Ürün kodu","Product code")} name="id" defaultValue={p?.id} pattern="[a-z0-9-]{3,80}" required/>
          <Field title={t("Ürün adı","Product name")} name="name" defaultValue={p?.name} required/>
          <Field title={t("Kategori","Category")} name="category" defaultValue={p?.category} required/>
          <Field title={t("Alt kategori","Subcategory")} name="branch" defaultValue={p?.branch} required/>
          <Field title={t("Birim","Unit")} name="unit" defaultValue={p?.unit}>{["kg","adet","litre","dk","ton","saat","da","km"].map(v=>opt(v))}</Field>
          <Field title={t("Fiyat referans ailesi","Reference price family")} name="commodity" defaultValue={p?.commodity??"other"}>
            {["wheat","barley","corn","sunflower","rice","fruit","vegetable","equipment","other"].map(v=>opt(v))}
          </Field>
        </div>
        <fieldset className="trade-checks"><legend>{t("Kalite alanları","Quality fields")}</legend>
          {Object.entries(meta.qualities).map(([k,v])=><label key={k}><input type="checkbox" name="quality" value={k} defaultChecked={p?.quality.includes(k)}/>{v.label}</label>)}
        </fieldset>
        <label className="trade-inline"><input type="checkbox" name="active" defaultChecked={p?.active??true}/>{t("Etkin","Active")}</label>{codeField()}
      </Form>
    </details>}
  </details>;
}
function LotDetail({detail,meta,fields,act,busy,data,open,now}){
  const {lot,offers,parts,rank,sealed}=detail,p=meta.products.find(item=>item.id===lot.product);
  const [photo,setPhoto]=useState(1),[reporting,setReporting]=useState(false);
  const [reservationRequest,setReservationRequest]=useState("");
  const [roomError,setRoomError]=useState("");
  const openNegotiation=id=>api("v1/deals/open-room/"+id,{}).then(r=>{window.location.hash="trade?view=room&plan="+r.id;}).catch(e=>setRoomError(e.message));
  const [mode,setMode]=useState(lot.mode==="auction"?"bid":lot.mode==="rfq"?"quote":lot.mode==="capacity"?"reserve":"buy");
  const own=lot.own,canPurchase=data.roles.includes("purchase"),canSell=data.roles.includes("sales");
  const showOffer=!own&&(lot.mode==="rfq"?canSell:canPurchase)||own&&["spot","forward"].includes(lot.mode)&&canSell&&offers.some(o=>!o.mine);
  const actions=async(path,make)=>act(path,make,()=>open(lot.id));
  useEffect(()=>{
    if(lot.mode!=="auction"||lot.state!=="open")return;
    const timer=setInterval(()=>{if(!document.hidden)open(lot.id);},15000);
    return ()=>clearInterval(timer);
  },[lot.id,lot.mode,lot.state]);
  const moderate=async(path,payload)=>{
    try{await api("v1/trade/"+path+"/"+lot.admission,payload);setRoomError(t("İşlem kaydedildi.","Action saved."));setReporting(false);}
    catch(e){setRoomError(e.message);}
  };
  return <div className="market-detail">
    <div className="market-detail-main">
      <section className="trade-sheet market-gallery">
        <div className="market-gallery-photo"><ListingImage lot={lot} product={p} categories={[...new Set(meta.products.map(x=>x.category))]} photo={photo}/></div>
        {lot.photoCount>1&&<div className="market-preview-thumbs">{Array.from({length:lot.photoCount},(_,i)=><button type="button" key={i}
          aria-pressed={photo===i+1} onClick={()=>setPhoto(i+1)} aria-label={t("Görsel","Photo")+" "+(i+1)}><ListingImage lot={lot} product={p} categories={[]} photo={i+1}/></button>)}</div>}
      </section>
      <Sheet title={lot.title}>
        <p>{lot.description}</p>
        <p>{t("Teslimat","Delivery")} · {lot.from} – {lot.to} {lot.grade!=="ungraded"&&" · "+lot.grade}</p>
        {!!lot.organicReference&&<p>{t("Organik belge beyanı","Organic document declaration")} · {lot.organicReference}</p>}
        <h3>{t("Ürün özellikleri ve kalite","Product specifications and quality")}</h3>
        <dl className="market-quality-table"><div><dt>{t("Ürün","Product")}</dt><dd>{p?.name??lot.product}</dd></div>
          <div><dt>{t("İl","Province")}</dt><dd>{meta.provinces[lot.province-1]}</dd></div>
          {Object.entries(lot.quality??{}).map(([key,value])=><div key={key}><dt>{meta.qualities[key]?.label??key}</dt><dd>{number(value)}</dd></div>)}
        </dl>
        <small>{t("İlan numarası","Listing ID")} · {lot.id.slice(0,10)}</small>
        {own&&<small>{t("Güvenlik kayıt kimliği","Safety record ID")} · {lot.admission}</small>}
      </Sheet>
      {lot.linked?.forecast&&<Sheet title={t("Canlı Tarla Pasaportu","Live Field Passport")}>
        <TradeStoreProfile source="lot" reference={lot.id} name={t("Paylaşılan pasaportları incele","View shared passports")}/>
      </Sheet>}
    </div>
    <aside className="market-detail-aside"><section className="trade-sheet market-transaction">
      <ListingBadges lot={lot} now={now}/>
      <div className="market-detail-quote"><div><small>{lot.auction?t("Güncel en yüksek teklif","Current highest bid"):label(lot.mode)}</small>
        <strong>{price(lot.highestBid??lot.price)} / {lot.capacity?.rateUnit??lot.unit}</strong></div>
        <div><small>{t("Kalan miktar","Remaining")}</small><strong>{number(lot.stock)} {lot.unit}</strong></div></div>
      {lot.auction&&<p>{t("Asgari artış","Minimum increment")} · {price(lot.auction.step)} · {lot.auction.reserve?price(lot.auction.reserve):t("Rezerv açıklanmıyor","Reserve undisclosed")}</p>}
      {lot.escrow&&<p className="trade-success"><ShieldCheck size={15}/> {t("Yerel emanet defteri etkin","Local escrow ledger enabled")}</p>}
      {["spot","forward","auction","rfq"].includes(lot.mode)&&<div className="trade-actions">{own?<a href="#trade?view=room">{t("Pazarlık odaları","Negotiation rooms")}</a>:
        !sealed&&lot.verified&&<button type="button" disabled={busy} onClick={()=>openNegotiation(lot.id)}>{t("Satıcıya mesaj gönder","Message seller")}</button>}</div>}
      <TradeStoreProfile source="lot" reference={lot.id} name={lot.seller?.name} trust={lot.seller?.score}/>
      {!own&&lot.verified&&<div className="trade-actions">
        <button type="button" onClick={()=>setReporting(v=>!v)}>{t("İlanı Bildir","Report listing")}</button>
        <button type="button" onClick={()=>{if(window.confirm(t("Bu satıcıyı engellemek istiyor musun?","Block this seller?")))moderate("user-block",{blocked:true});}}>{t("Engelle","Block")}</button>
      </div>}
      {reporting&&<Form busy={busy} onSave={f=>moderate("report",{reason:val(f,"reason")})}><Field title={t("Bildirim nedeni","Reason")} name="reason" minLength="6" maxLength="350" required/></Form>}
      {roomError&&<p role="status">{roomError}</p>}
    {lot.own&&!lot.verified&&<p>{t("Yayın için kurum, güvenlik ve gerekiyorsa finans onayı bekleniyor.","Publication awaits business, safety and applicable financial approval.")} {lot.admissionState&&label(lot.admissionState)}</p>}
    {lot.own&&!lot.decision&&lot.mode!=="rfq"&&canSell&&<Form busy={busy} onSave={f=>actions("authorize/"+lot.id,()=>({code:val(f,"code")}))}>
      <h3>{t("Yayın yetkisi iste","Request publication approval")}</h3>{codeField()}
    </Form>}
    {lot.mode==="pool"&&!lot.own&&canSell&&<Form busy={busy} onSave={f=>actions("pool/"+lot.id,()=>({source:val(f,"source"),code:val(f,"code")}))}>
      <h3>{t("Üretici lotunu havuza kat","Contribute a producer lot")}</h3>
      <Field title={t("Kendi spot lot kimliğin","Your spot lot ID")} name="source" pattern="[a-f0-9]{32}" required/>{codeField()}
    </Form>}
    {!!parts.length&&<ul className="trade-list">{parts.map(r=><li key={r.source}><code>{r.source}</code>{number(r.quantity)} {lot.unit} · {label(r.state)}</li>)}</ul>}
    {!own&&canPurchase&&mode==="reserve"&&lot.state==="open"&&<details><summary>{t("Kapasite talebi oluştur","Create a capacity request")}</summary>
      <Form busy={busy} onSave={f=>act("capacity-request/"+lot.id,()=>({field:val(f,"field"),from:dateTime(val(f,"from")),
        to:dateTime(val(f,"to")),amount:amount(f,"quantity")}),result=>setReservationRequest(result.id))}>
        <p>{t("Bölgesel Kaynak Takas paylaşım izni kullanılır.","Uses the regional exchange consent setting.")}</p>
        <div className="trade-grid">{parcelField(fields,{required:true})}{quantityField(Math.max(1,lot.stock),lot.stock)}
          <Field title={t("Başlangıç","Starts")} type="datetime-local" name="from" defaultValue={local(24)} required/>
          <Field title={t("Bitiş","Ends")} type="datetime-local" name="to" defaultValue={local(30)} required/>
        </div>
      </Form>
    </details>}
    {showOffer&&lot.state==="open"&&<Form busy={busy} submitLabel={mode==="buy"?t("Hemen Al","Buy now"):t("Teklif Ver","Make offer")} onSave={f=>actions("offers/"+lot.id,async()=>({
      token:token(),mode:own?"counter":mode,quantity:amount(f,"quantity"),price:optional(f,"price")?cash(f,"price"):undefined,quality:values(f),
      grade:optional(f,"grade")??"ungraded",reference:optional(f,"reference"),request:optional(f,"request"),field:optional(f,"field"),
      message:val(f,"message"),code:val(f,"code"),images:await pictures(f.getAll("photos")),
    }))}>
      <h3>{own?t("Karşı teklif","Counteroffer"):t("Yeni teklif","New offer")}</h3>
      <div className="trade-grid">
        {!own&&["spot","forward","pool"].includes(lot.mode)&&<Field title={t("İşlem","Action")} value={mode} onChange={e=>setMode(e.target.value)}>
          {opt("buy",t("Hemen al","Buy now"))}{opt("offer",t("Teklif ver","Make offer"))}
        </Field>}
        {quantityField(Math.max(1,lot.stock),lot.stock)}
        {(own||!["buy","reserve"].includes(mode))&&priceField(t("Teklif birim fiyatı (₺)","Offer unit price (TRY)"))}
        {own&&<Field title={t("İlk teklif","Original offer")} name="reference" required>
          {opt("",t("Teklif seç","Select offer"))}{offers.filter(row=>!row.mine&&row.mode==="offer").map(row=>opt(row.id,price(row.price)+" · "+row.id.slice(0,6)))}
        </Field>}
        {!own&&mode==="buy"&&offers.some(o=>o.mode==="counter")&&<Field title={t("Kabul edilecek karşı teklif","Counteroffer to accept")} name="reference">
          {opt("",t("İlan fiyatı","Listing price"))}{offers.filter(row=>row.mode==="counter").map(row=>opt(row.id,price(row.price)+" · "+row.id.slice(0,6)))}
        </Field>}
        {mode==="reserve"&&<Field title={t("Kendi 4.3 talep kimliğin","Your 4.3 capacity request ID")} name="request" key={reservationRequest} defaultValue={reservationRequest} pattern="[a-f0-9]{32}" required/>}
        {mode==="quote"&&parcelField(fields)}
        {mode==="quote"&&grades()}
        <Field title={t("Teklif notu","Offer note")} name="message" maxLength="1400"/>
        <Field title={t("Teklif görselleri · en fazla iki","Offer images · up to two")} name="photos" type="file" accept="image/png,image/jpeg" multiple/>
        {codeField()}
      </div>
      {mode==="quote"&&<Quality product={p} meta={meta}/>}
    </Form>}
    </section></aside>
    <section className="trade-sheet market-offer-history">
    <div className="trade-heading"><h3>{t("Teklif geçmişi","Offer history")}</h3>
      <button type="button" onClick={()=>actions("refresh/"+lot.id,()=>({}))} disabled={busy||!lot.verified||lot.state!=="open"}>
        {t("Onay ve sonucu yenile","Refresh approvals and outcome")}
      </button></div>
    {sealed&&<p>{t("Kapalı zarf · diğer teklifler kapanışa kadar gizli.","Sealed bids · other offers stay hidden until closing.")}</p>}
    {!!rank.length&&<ol className="trade-list">{rank.map(row=><li key={row.id}>{price(row.price)} · {number(row.score)} / 100 · {t("Mesafe","Distance")} {row.distance===2500?"—":number(row.distance)+" km"} · {t("Kalite","Quality")} {row.quality} · {t("Güven","Trust")} {row.trust??"—"}</li>)}</ol>}
    <ul className="trade-list">{offers.map(row=><li key={row.id}>
      <div className="trade-heading"><strong>{price(row.price)} · {number(row.quantity)} {lot.unit}</strong><span>{label(row.state)}</span></div>
      <small>{when(row.at)} {row.screen?" · "+label(row.screen):""} {row.decision?" · "+label(row.decision):""}</small>
      {!row.mine&&own&&(lot.mode==="rfq"?!sealed&&new Date(lot.ends)<=new Date():["spot","forward","pool"].includes(lot.mode))&&row.state==="queued"&&
        <Form busy={busy} onSave={f=>actions("accept/"+lot.id,()=>({offer:row.id,code:val(f,"code")}))}>
          <h3>{t("Seçilen teklifi onaya gönder","Submit selected offer for approval")}</h3>{codeField()}
        </Form>}
      {row.mine&&lot.mode==="capacity"&&row.state==="queued"&&<Form busy={busy} onSave={f=>actions("capacity/"+lot.id,()=>({offer:row.id,action:"reserve",code:val(f,"code")}))}>
        <h3>{t("Onaylı teklifle kapasite ayır","Reserve capacity with approved offer")}</h3>{codeField()}
      </Form>}
    </li>)}</ul>
  </section></div>;
}
function Contracts({contracts,meta,act,busy,reload}){
  const [roomError,setRoomError]=useState("");
  const openRoom=id=>api("v1/deals/open-deal-room/"+id,{}).then(r=>{window.location.hash="trade?view=room&plan="+r.id;}).catch(e=>setRoomError(e.message));
  return <Sheet title={t("Kontratlar ve kısmi teslimatlar","Contracts and partial deliveries")}>
    {roomError&&<p className="trade-alert" role="alert">{roomError}</p>}
    {!contracts.length&&<p>{t("Sözleşme taslağı oluştuğunda burada görünür.","Contract drafts appear here when created.")}</p>}
    {contracts.map(row=><article className="market-contract" key={row.id}>
      <div className="trade-heading"><h3>{meta.products.find(p=>p.id===row.data.product)?.name??row.data.product} · {label(row.data.mode)}</h3>
        {row.data.total!=null&&<strong>{price(row.data.total)}</strong>}</div>
      <p><code>{row.id}</code> · {row.data.quantity??"—"} {row.data.unit??""}</p>
      {!!row.data.allocation?.length&&<ul className="trade-list">{row.data.allocation.map(r=><li key={r.id}><code>{r.id}</code>{price(r.value)}</li>)}</ul>}
      {row.data.booking&&<p>{t("Rezervasyon","Booking")} · {label(row.bookingState??"pending")}</p>}
      {row.data.booking&&(row.seller||row.buyer)&&!["expired","cancelled"].includes(row.bookingState)&&<Form busy={busy} onSave={f=>act("capacity/"+row.data.lot,()=>({booking:row.data.booking,
        offer:row.offer,action:val(f,"action"),code:val(f,"code")}),reload)}>
        <Field title={t("Rezervasyon işlemi","Reservation action")} name="action">
          {row.seller&&opt("confirm",t("Rezervasyonu onayla","Confirm booking"))}{opt("cancel",t("Rezervasyonu iptal et","Cancel booking"))}
        </Field>{codeField()}
      </Form>}
      {(row.seller||row.buyer)&&["spot","auction","forward","rfq"].includes(row.data.mode)&&<button type="button" onClick={()=>openRoom(row.id)}>{t("Pazarlık odasını aç","Open negotiation room")}</button>}
      {row.escrow&&<div className="trade-actions"><a href={"#trade?view=settlement&plan="+row.id}>{t("Emanet ve teslimatı aç","Open escrow & delivery")}</a></div>}
      {row.seller&&!row.data.booking&&!row.escrow&&<details><summary>{t("Kısmi teslimat kaydet","Record partial delivery")}</summary>
        <Form busy={busy} onSave={f=>act("deliver/"+row.id,()=>({token:token(),quantity:amount(f,"quantity"),day:val(f,"day"),
          quality:values(f),receipt:val(f,"receipt"),code:val(f,"code")}),reload)}>
          <div className="trade-grid">{quantityField(row.data.quantity)}<Field title={t("Teslim tarihi","Delivery date")} name="day" type="date" defaultValue={dd()} required/>
            <Field title={t("Teslim fişi SHA-256 özeti","Delivery receipt SHA-256 digest")} name="receipt" pattern="[a-f0-9]{64}" required/>{codeField()}</div>
          <Quality product={meta.products.find(p=>p.id===row.data.product)} meta={meta}/>
        </Form>
      </details>}
      {row.deliveries.map(d=><div className="trade-entry" key={d.id}><strong>{number(d.quantity)} {row.data.unit} · {price(d.data.charge.total)}</strong>
        <p>{d.data.day} · {label(d.state)} {d.data.charge.basisPoints?" · "+d.data.charge.basisPoints+" bps":""}</p>
        {row.buyer&&d.state==="waiting"&&<Form busy={busy} onSave={f=>act("confirm-delivery/"+row.id,()=>({delivery:d.id,
          accept:val(f,"answer")==="accept",code:val(f,"code")}),reload)}>
          <Field title={t("Teslimat kararı","Delivery review")} name="answer">{opt("accept",t("Kabul et","Accept"))}{opt("decline",t("Reddet","Decline"))}</Field>{codeField()}
        </Form>}
      </div>)}
    </article>)}
  </Sheet>;
}
const categoryIcons=[Wheat,Bean,Sun,Sprout,Apple,Droplet,Trees,Package,FlaskConical,Tractor,Warehouse];
function ListingImage({lot,product,categories,photo=1}){
  const [image,setImage]=useState(null);
  useEffect(()=>{
    if(!(lot.photoCount>=photo))return;
    const controller=new AbortController();let url;
    apiBinary("v1/market/photo-"+(photo===1?"first":"second")+"/"+lot.id,{signal:controller.signal}).then(blob=>{
      if(controller.signal.aborted)return;
      url=URL.createObjectURL(blob);setImage(url);
    }).catch(()=>{});
    return ()=>{controller.abort();if(url)URL.revokeObjectURL(url);setImage(null);};
  },[lot.id,lot.photoCount,photo]);
  const index=Math.max(0,categories.indexOf(product?.category));
  const Icon=categoryIcons[index%categoryIcons.length];
  return image?<img src={image} alt={lot.title} loading="lazy"/>:
    product?.commodity==="wheat"?<div className="market-category-photo">
      <img src="/visuals/intelligence-wheat.webp" alt="" loading="lazy"/><small>{t("Kategori görseli","Category image")}</small>
    </div>:<div className="market-category-image" data-palette={index%5}><Icon size={52} strokeWidth={1.35}/><span>{product?.category??label(lot.mode)}</span></div>;
}
function ListingBadges({lot,now}){
  const left=Math.max(0,Math.floor((Date.parse(lot.ends)-now)/1000));
  const countdown=left>=86400?Math.floor(left/86400)+" "+t("gün","days"):
    [Math.floor(left/3600),Math.floor(left/60)%60,left%60].map(n=>String(n).padStart(2,"0")).join(":");
  return <div className="market-badges">
    {lot.verified&&<span className="verified"><ShieldCheck size={12}/>{t("Doğrulanmış","Verified")}</span>}
    {lot.mode==="auction"&&<span className="auction"><Gavel size={12}/>{t("Açık Artırma","Auction")} · {lot.state==="open"&&left?countdown:t("Kapandı","Ended")}</span>}
    {lot.escrow&&<span>{t("Emanet","Escrow")}</span>}
  </div>;
}
export default function TradeMarket({fields,initial,section,setSection}){
  const [mode,setMode]=useState(initial?.view==="procurement"?"rfq":"spot"),[meta,setMeta]=useState(null),[inventory,setInventory]=useState(null);
  const nextSearch=useRef(null);
  const [filter,setFilter]=useState({}),[detail,setDetail]=useState(null),[contracts,setContracts]=useState([]),[busy,setBusy]=useState(false);
  const [error,setError]=useState(""),[message,setMessage]=useState("");
  useEffect(()=>{api(base+"/catalog").then(setMeta).catch(e=>setError(e.message));api(base).then(setInventory).catch(e=>setError(e.message));
    if(initial?.view==="lot"&&initial.plan)api(base+"/lots/"+initial.plan).then(setDetail).catch(e=>setError(e.message));},[initial]);
  const [now,setNow]=useState(Date.now),[filtersOpen,setFiltersOpen]=useState(()=>window.matchMedia("(min-width: 801px)").matches);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return ()=>clearInterval(timer);},[]);
  useEffect(()=>{
    if(!["catalog","auction","rfq","capacity"].includes(section))return;
    if(initial?.view!=="lot")setDetail(null);const query=nextSearch.current??(section==="catalog"?{}:{mode:section});nextSearch.current=null;setFilter(query);
    const controller=new AbortController();
    api(base+"?"+new URLSearchParams(query),undefined,undefined,{signal:controller.signal})
      .then(setInventory).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[section]);
  const marketSearch=async(q={},append=false)=>{
    setBusy(true);
    try{const out=await api(base+"?"+new URLSearchParams(q));
      setInventory(old=>append?{...out,lots:[...old.lots,...out.lots]}:out);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  const loadContracts=()=>api(base+"/contracts").then(r=>setContracts(r.contracts)).catch(e=>setError(e.message));
  const open=async id=>{setError("");try{setDetail(await api(base+"/lots/"+id));}catch(e){setError(e.message);}};
  const act=async(path,make,after)=>{
    setBusy(true);setError("");setMessage("");
    try{const result=await api(base+"/"+path,await make());
      setMessage(result.screen?.state==="review"?t("Güvenlik incelemesine alındı.","Sent for safety review."):t("İşlem kaydedildi.","Record saved."));
      if(after)await after(result);
      else if(path==="lots"){nextSearch.current={own:"1"};setSection("catalog");}
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  if(!meta||!inventory)return <p role={error?"alert":"status"}>{error||t("Pazar kayıtları yükleniyor…","Loading market records…")}</p>;
  const categories=[...new Set(meta.products.map(p=>p.category))];
  const search=q=>{const next={...q,...(["auction","rfq","capacity"].includes(section)?{mode:section}:{})};setFilter(next);marketSearch(next);};
  return <div className="trade-market">
    <form className="market-search" onSubmit={e=>{
      e.preventDefault();const f=new FormData(e.currentTarget);
      search(Object.fromEntries(Object.entries({...filter,q:val(f,"q"),province:val(f,"province")}).filter(([,v])=>v!=="")));
    }}>
      <label><Search size={20}/><input name="q" type="search" defaultValue={filter.q}
        aria-label={t("Pazarda ara","Search marketplace")} placeholder={t("Buğday, domates, gübre, traktör, soğuk depo ara…","Search wheat, tomatoes, fertilizer, tractors, cold storage…")}/></label>
      <select name="province" defaultValue={filter.province} aria-label={t("İl seç","Select province")}>{opt("",t("Tüm iller","All provinces"))}{meta.provinces.map((name,i)=>opt(i+1,name))}</select>
      <button type="submit">{t("Ara","Search")}</button>
      <button type="button" className="market-amber" onClick={()=>{setDetail(null);setSection("create");}}><Plus size={18}/>{t("İlan Ver","Create listing")}</button>
    </form>
    {error&&<p role="alert" className="trade-alert">{error}</p>}{message&&<p role="status" className="trade-success">{message}</p>}
    {section==="create"?<LotForm {...{mode,setMode,meta,fields,act,busy,initial}} show={setError}/>:section==="contracts"?<>
      <Contracts {...{contracts,meta,act,busy}} reload={loadContracts}/>
      <button type="button" onClick={()=>{setSection("create");setMode("pool");}}>{t("Kooperatif havuzu oluştur","Create cooperative pool")}</button>
    </>:detail?<><button className="market-back" type="button" onClick={()=>setDetail(null)}><ArrowLeft size={17}/>{t("İlanlara dön","Back to listings")}</button>
      <LotDetail key={detail.lot.id} {...{detail,meta,fields,act,busy,open,now}} data={inventory}/></>:<>
      <nav className="market-category-strip" aria-label={t("Ürün kategorileri","Product categories")}>
        {categories.map((category,index)=>{const Icon=categoryIcons[index%categoryIcons.length];return <button type="button" key={category}
          aria-pressed={filter.category===category} onClick={()=>{const next={...filter};
            if(next.category===category)delete next.category;else next.category=category;search(next);}}>
          <span><Icon size={23}/></span>{category}</button>;})}
      </nav>
      <div className="market-browse">
        <details className="market-filters" open={filtersOpen} onToggle={e=>setFiltersOpen(e.currentTarget.open)}>
          <summary><SlidersHorizontal size={17}/>{t("Filtreler","Filters")}</summary>
          <button type="button" className="market-reset" onClick={()=>search({})}>{t("Temizle","Clear")}</button>
          <ListFilters key={JSON.stringify(filter)} {...{meta,filter,setFilter,busy,section}} search={marketSearch}/>
        </details>
        <section className="market-results">
          <header className="market-results-header"><div>
            <h2>{section==="auction"?t("Açık Artırmalar","Auctions"):section==="rfq"?t("İhaleler","Tenders"):section==="capacity"?t("Makine & Depo","Machinery & storage"):t("Pazar vitrini","Marketplace")}</h2>
            <p>{number(inventory.lots.length)} {t("görüntülenen ilan","listings shown")}</p>
          </div><button type="button" onClick={()=>{setSection("contracts");loadContracts();}}>{t("Kontratlar ve havuzlama","Contracts and pooling")}</button></header>
          {!!inventory.inbox.length&&<details className="market-inbox"><summary>{t("Ticaret bildirimleri","Market notifications")} · {inventory.inbox.length}</summary>
            <ul>{inventory.inbox.slice(0,5).map(r=><li key={r.reference+"-"+r.kind}><button type="button" onClick={()=>r.kind==="outbid"?open(r.lot):(setSection("contracts"),loadContracts())}>{label(r.kind)} · {when(r.at)}</button></li>)}</ul>
          </details>}
          <div className="market-lots">{inventory.lots.map(lot=>{
            const product=meta.products.find(r=>r.id===lot.product);
            return <article key={lot.id}>
              <button type="button" className="market-card-image" aria-label={lot.title} onClick={()=>open(lot.id)}>
                <ListingImage {...{lot,product,categories}}/><ListingBadges lot={lot} now={now}/>
              </button>
              <div className="market-card-body">
                <strong>{price(lot.highestBid??lot.price)} <small>/ {lot.capacity?.rateUnit??lot.unit}</small></strong>
                <button type="button" className="market-card-title" onClick={()=>open(lot.id)}>{lot.title}</button>
                <small><MapPin size={13}/>{meta.provinces[lot.province-1]} · {number(lot.stock)} {lot.unit}</small>
                {lot.seller&&<TradeStoreProfile source="lot" reference={lot.id} compact name={lot.seller.name} trust={lot.seller.score}/>}
              </div>
            </article>;
          })}</div>
          {!inventory.lots.length&&<p className="trade-empty">{t("Bu görünümde kayıt bulunamadı.","No records match this view.")}</p>}
          {inventory.next!==null&&<button type="button" onClick={()=>marketSearch({...filter,offset:inventory.next},true)}>{t("Devamını yükle","Load more")}</button>}
          <CatalogTree {...{meta,act,busy}} reload={()=>api(base+"/catalog").then(setMeta)} selectCategory={category=>search({...filter,category})}/>
        </section>
      </div>
    </>}
  </div>;
}
