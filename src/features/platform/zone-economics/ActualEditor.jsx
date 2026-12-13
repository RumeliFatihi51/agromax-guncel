import { useRef, useState } from "react";
import { ClipboardCheck, Droplet, Plus, X, ReceiptText, Save } from "lucide-react";
import ActualSourcePicker from "./ActualSourcePicker";
import { Field, Notice, Numeric, SectionDisclosure, Selector } from "./forms";
import { categories, format, localDate, money, proof, requestToken, toMinor, valueOf } from "./presentation";

const categoryKeys=Object.keys(categories);
const costTypeOptions=Object.entries(categories).map(([value,[label]])=>({value,label}));
const proofOptions=Object.entries(proof).map(([value,label])=>({value,label}));
const emptyCost = category => ({key:requestToken(),category,amount:"",proof:"invoice",reference:""});
function initial(row,today) {
  const previous=row.actual?.payload;
  const done=previous?.kind==="performed";
  return {
    kind:previous?.kind??"performed", date:previous?.date??(row.slot.date<=today?row.slot.date:""), note:previous?.note??"",
    reason:previous?.reason??"",gross:done?previous.grossMm:"",runMinutes:done?(previous.runMinutes??""):"",
    kWh:done&&previous.energyWh!==null?previous.energyWh/1000:"",laborMinutes:done?(previous.laborMinutes??""):"",
    source:done?previous.receipt.source:"",method:done?previous.receipt.method:"",receipt:"",
    accounting:done?previous.financial.accounting:"partial",
    costs:previous?.costs?.map(line=>({...line,key:requestToken(),amount:line.minor/100}))??[],
    permission:false,
  };
}

function pack(form,row) {
  const {kind,date,note}=form;
  const costs=form.costs.map(line=>({category:line.category,minor:toMinor(line.amount),proof:line.proof,reference:line.reference}));
  const outcome=kind==="skipped"?{kind,actualOn:date,reason:form.reason,
    ...(costs.length&&{costs,permission:form.permission})}:{
    kind,actualOn:date,grossMm:Number(form.gross),runMinutes:valueOf(form.runMinutes),
    energyWh:valueOf(form.kWh)===null?null:Math.round(Number(form.kWh)*1000),laborMinutes:valueOf(form.laborMinutes),
    source:form.source,method:form.method,...(form.receipt.trim()&&{receipt:form.receipt.trim()}),
    accounting:form.accounting,permission:form.permission,
    costs,
  };
  return {expected:row.actual?.digest??row.slot.digest,note,outcome};
}

function ExpenseRows({ value, onChange, accounting }) {
  const change=(key,name,item)=>onChange(value.map(row=>row.key===key?{...row,[name]:item}:row));
  const covered=new Set(value.map(row=>row.category));
  const missing=categoryKeys.slice(0,4).filter(key=>!covered.has(key));
  const add=()=>{
    const next=missing[0]??"other";
    onChange([...value,emptyCost(next)]);
  };
  const basic=()=>onChange([...value,...missing.map(emptyCost)]);
  const sum=value.reduce((total,row)=>total+(row.amount===""?0:toMinor(row.amount)),0);
  return <fieldset className="econ-fieldset">
    <legend><ReceiptText size={16}/> Gerçek maliyet kalemleri</legend>
    <p>Fatura, sayaç veya saha defterinden tutar gir. Tutarı bilinmeyen kalemi boş bırak. Ücret alınmadıysa kaynağıyla 0 gir.</p>
    <div className="econ-row">
      <span>{value.length} kalem · Girilen toplam <strong>{money(value.length?sum:null)}</strong></span>
      <div className="econ-actions">
        <button className="econ-button" type="button" disabled={value.length>=40} onClick={add}><Plus size={15}/> Masraf ekle</button>
        {value.length+missing.length<=40&&missing.length>0&&
          <button className="econ-button secondary" type="button" onClick={basic}>Temel kalemleri aç</button>}
      </div>
    </div>
    {accounting==="complete"&&missing.length>0&&<Notice variant="warning">
      Tam karşılaştırma için {missing.map(key=>categories[key][0]).join(", ")} kalemlerini de kaydet.
    </Notice>}
    <ol className="econ-price-rows">{value.map((row,index)=><li key={row.key}>
      <div className="econ-row"><strong>{index+1}. gider kalemi</strong>
        <button type="button" className="econ-icon-button" aria-label={index+1+". gider kalemini kaldır"}
          onClick={()=>onChange(value.filter(item=>item.key!==row.key))}><X size={16}/></button></div>
      <div className="econ-form-grid">
        <Selector label={"Maliyet türü "+(index+1)} value={row.category} options={costTypeOptions} onChange={next=>change(row.key,"category",next)}/>
        <Numeric label={"Gerçek tutar "+(index+1)} unit="₺" max={100_000_000} step={.01} value={row.amount}
          onChange={next=>change(row.key,"amount",next)}/>
        <Selector label={"Belge türü "+(index+1)} value={row.proof} options={proofOptions} onChange={next=>change(row.key,"proof",next)}/>
        <Field label={"Belge referansı "+(index+1)}><input required minLength={3} maxLength={160} value={row.reference}
          onChange={event=>change(row.key,"reference",event.target.value)} placeholder="Fatura no veya saha defteri sayfası"/></Field>
      </div>
    </li>)}</ol>
  </fieldset>;
}

export default function ActualEditor({ row, today, onSave, onClose, busy, sourcePath, scope }) {
  const [form,setForm]=useState(()=>initial(row,today));
  const retry=useRef(null);
  const update=name=>value=>setForm(old=>({...old,[name]:value}));
  const text=(name,event)=>update(name)(event.target.value);
  const maximum=new Date(Date.parse(row.slot.date)+14*86400000).toISOString().slice(0,10);
  const maxDay=maximum<today?maximum:today;
  const modeFixed=Boolean(row.actual);
  const performed=form.kind==="performed";
  return <form className="econ-editor econ-actual-form" onSubmit={async event=>{
    event.preventDefault();
    const payload=pack(form,row),identity=JSON.stringify(payload);
    if(retry.current?.identity!==identity)retry.current={identity,id:requestToken()};
    if(await onSave({...payload,request:retry.current.id}))onClose();
  }}>
    <div className="econ-group-heading"><ClipboardCheck size={19}/>
      <div><strong>{modeFixed?"Saha kaydının yeni sürümü":"Saha sonucunu kaydet"}</strong>
        <p>Planlanan uygulama {localDate(row.slot.date)} · {format(row.slot.payload.depthMm)} mm brüt.</p></div></div>
    <div className="econ-form-grid">
      <Selector label="Saha sonucu" value={form.kind} disabled={modeFixed} onChange={update("kind")} options={[
        {value:"performed",label:"Uygulandı"},{value:"skipped",label:"Gerçekleşmedi"},
      ]}/>
      <Field label="Gerçekleşme günü"><input type="date" value={form.date} required min={row.slot.date}
        max={maxDay} readOnly={modeFixed} onChange={event=>{
          const value=event.target.value;
          setForm(previous=>({...previous,date:value,receipt:""}));
        }}/></Field>
    </div>
    {performed?<>
      <fieldset className="econ-fieldset"><legend><Droplet size={16}/> Ölçülen sulama</legend>
        <div className="econ-form-grid">
          <Numeric label="Uygulanan brüt derinlik" unit="mm" min={.001} max={350} step={.001}
            value={form.gross} onChange={value=>setForm(previous=>({...previous,gross:value,receipt:""}))}/>
          <Field label="Sulama kaynağı"><input required value={form.source} minLength={3} maxLength={160}
            onChange={event=>text("source",event)} placeholder="Sayaç veya sulama defteri"/></Field>
          <Field label="Miktarı ölçme yöntemi"><input required value={form.method} minLength={3} maxLength={160}
            onChange={event=>text("method",event)} placeholder="Örn. debimetre kaydı"/></Field>
          <Selector label="Maliyet kapsamı" value={form.accounting} onChange={update("accounting")} options={[
            {value:"partial",label:"Bazı maliyetler eksik"},{value:"complete",label:"Dört temel kalem tamam"},
          ]}/>
        </div>
        <ActualSourcePicker endpoint={sourcePath} {...{scope}} date={form.date} selected={form.receipt}
          onSelect={row=>setForm(previous=>({...previous,gross:row.grossMm,source:row.source,method:row.method,receipt:row.id}))}
          onClear={()=>update("receipt")("")}/>
        <SectionDisclosure label="Ölçülen enerji ve süreler" caption="Varsa ölçülen değerleri gir.">
          <div className="econ-form-grid econ-form-grid-3">
            <Numeric label="Pompa çalışma süresi" unit="dakika" max={1440} step={1} required={false}
              value={form.runMinutes} onChange={update("runMinutes")}/>
            <Numeric label="Ölçülen elektrik" unit="kWh" max={1_000_000} step={.001} required={false}
              value={form.kWh} onChange={update("kWh")}/>
            <Numeric label="Toplam işçilik süresi" unit="kişi-dakika" max={44640} step={1} required={false}
              value={form.laborMinutes} onChange={update("laborMinutes")}/>
          </div>
        </SectionDisclosure>
        <label className="econ-check"><input type="checkbox" required checked={form.permission}
          onChange={event=>update("permission")(event.target.checked)}/> Ölçüm ve maliyet kayıtlarını bu bölgede kullanma iznim var.</label>
      </fieldset>
      <ExpenseRows value={form.costs} onChange={update("costs")} accounting={form.accounting}/>
    </>:<>
      <Field label="Gerçekleşmeme nedeni"><textarea required value={form.reason} minLength={5} maxLength={360}
        rows={2} onChange={event=>text("reason",event)} placeholder="Yağış, ekip erişimi veya başka saha nedeni"/></Field>
      <SectionDisclosure label="Varsa gerçekleşmeyen işe ait masraflar" caption="Hazırlık, yol veya iptal gideri">
        <ExpenseRows value={form.costs} onChange={update("costs")} accounting="partial"/>
        {form.costs.length>0&&<label className="econ-check"><input type="checkbox" required checked={form.permission}
          onChange={event=>update("permission")(event.target.checked)}/> Masraf belgelerini bu bölgede kullanma iznim var.</label>}
      </SectionDisclosure>
    </>}
    <Field label="Saha kayıt notu"><textarea required minLength={5} maxLength={360} value={form.note}
      onChange={event=>text("note",event)} rows={2}/></Field>
    <div className="econ-actions">
      <button type="submit" className="econ-button primary" disabled={busy}><Save size={16}/> {modeFixed?"Düzeltmeyi kaydet":"Saha sonucunu kaydet"}</button>
      <button type="button" className="econ-button secondary" onClick={onClose}>Vazgeç</button>
    </div>
  </form>;
}
