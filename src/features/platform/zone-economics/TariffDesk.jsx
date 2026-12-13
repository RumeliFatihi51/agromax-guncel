import { useState } from "react";
import { BookOpen, CreditCard, Edit3, Plus, Save } from "lucide-react";
import { Field, Metric, Notice, Numeric, Panel, SectionDisclosure, Status } from "./forms";
import { categories, dayRange, format, money, dateStamp, toMinor } from "./presentation";

const rateFields=[
  {name:"water",key:"waterMinorPerM3",label:"Suyun birim fiyatı",unit:"₺ / m³",step:.01,max:100000},
  {name:"energy",key:"energyMinorPerKWh",label:"Elektriğin birim fiyatı",unit:"₺ / kWh",step:.01,max:100000},
  {name:"labor",key:"laborMinorPerHour",label:"İşçi saat ücreti",unit:"₺ / kişi-saat",step:.01,max:100000},
  {name:"setup",key:"setupMinorPerApplication",label:"Uygulamaya hazırlık bedeli",unit:"₺ / ziyaret",step:.01,max:100000},
];
const systemFields=[
  {name:"pump",key:"pumpWatts",label:"Pompa gücü",unit:"kW",step:.001,max:150},
  {name:"flow",key:"flowLitersPerHour",label:"Pompa debisi",unit:"m³ / saat",step:.001,min:.001,max:2000},
  {name:"crew",key:"laborPeople",label:"Çalışan kişi sayısı",unit:"kişi",step:1,max:30},
  {name:"setupTime",key:"setupMinutes",label:"Kurulum süresi",unit:"dakika",step:1,max:240},
];

function draftOf(tariff,today) {
  return {
    label:tariff?.label??"",source:tariff?.source??"",reason:"",
    startsOn:tariff?.startsOn??today,endsOn:tariff?.endsOn??"",
    ...Object.fromEntries(rateFields.map(field=>[field.name,tariff?tariff.rates[field.key]/100:""])),
    pump:tariff?tariff.rates.pumpWatts/1000:"",flow:tariff?tariff.rates.flowLitersPerHour/1000:"",
    crew:tariff?.rates.laborPeople??"",setupTime:tariff?.rates.setupMinutes??"",
    permission:false,
  };
}

function tariffPayload(draft, previous) {
  return { label:draft.label,source:draft.source,reason:draft.reason,
    startsOn:draft.startsOn,endsOn:draft.endsOn,permission:draft.permission,
    ...(previous&&{previous:previous.id}),
    rates:{...Object.fromEntries(rateFields.map(field=>[field.key,toMinor(draft[field.name])])),
      pumpWatts:Math.round(Number(draft.pump)*1000),flowLitersPerHour:Math.round(Number(draft.flow)*1000),
      laborPeople:Number(draft.crew),setupMinutes:Number(draft.setupTime)},
  };
}

export function TariffCard({ tariff, current, onUse, onRevise, writable }) {
  const {rates}=tariff;
  return <article className="econ-tariff-card" data-active={current}>
    <div className="econ-row">
      <div><strong>{tariff.label}</strong><p>{dayRange(tariff.startsOn,tariff.endsOn)} · {tariff.source}</p></div>
      <Status tone={tariff.revised?"quiet":"green"}>{tariff.revised?"Geçmiş sürüm":"v"+tariff.revision}</Status>
    </div>
    <dl className="econ-metrics econ-metrics-4">
      {rateFields.map(field=><Metric key={field.key} label={categories[field.name][0]}
        value={money(rates[field.key])} caption={field.unit}/>)}
    </dl>
    <div className="econ-row econ-tariff-meta">
      <small>{format(rates.flowLitersPerHour/1000,3)} m³/sa · {format(rates.pumpWatts/1000,3)} kW · {rates.laborPeople} kişi</small>
      <small>{dateStamp(tariff.createdAt)}</small>
    </div>
    <div className="econ-actions">
      {writable&&!tariff.revised&&<>
        <button type="button" className="econ-button" aria-pressed={current} onClick={()=>onUse(tariff.id)}>Tarifeyi seç</button>
        <button type="button" className="econ-button secondary" onClick={()=>onRevise(tariff)}><Edit3 size={15}/> Yeni fiyat sürümü</button>
      </>}
    </div>
    <SectionDisclosure label="Tarife notu" caption="Kaynak ve gerekçe">
      <p>{tariff.reason}</p><code>{tariff.digest}</code>
    </SectionDisclosure>
  </article>;
}

function TariffEditor({ previous, today, busy, onSave, onClose }) {
  const [draft,setDraft]=useState(()=>draftOf(previous,today));
  const update=key=>value=>setDraft(prior=>({...prior,[key]:value}));
  const string=(name,event)=>update(name)(event.target.value);
  return <form className="econ-editor" onSubmit={async event=>{
    event.preventDefault();
    if(await onSave(tariffPayload(draft,previous)))onClose();
  }}>
    <div className="econ-group-heading"><BookOpen size={18}/><div>
      <strong>{previous?previous.label+" · yeni sürüm":"Tarife oluştur"}</strong>
      <p>Ücret alınmayan kalemlere belgelenmiş 0 gir. Birim fiyatları ve debiyi kendi kaynağına göre doldur.</p></div></div>
    <div className="econ-form-grid">
      <Field label="Tarife adı"><input required minLength={2} maxLength={100} value={draft.label}
        onChange={event=>string("label",event)} placeholder="Örn. Kooperatif mulkiyetli pompa"/></Field>
      <Field label="Fiyat kaynağı"><input required minLength={3} maxLength={160} value={draft.source}
        onChange={event=>string("source",event)} placeholder="Örn. Kasım sayaç tarifesi veya fatura no"/></Field>
      <Field label="Geçerlilik başlangıcı"><input type="date" required value={draft.startsOn}
        onChange={event=>string("startsOn",event)}/></Field>
      <Field label="Geçerlilik bitişi"><input type="date" required min={draft.startsOn} value={draft.endsOn}
        onChange={event=>string("endsOn",event)}/></Field>
    </div>
    <fieldset className="econ-fieldset"><legend>Fiyat kalemleri</legend>
      <div className="econ-form-grid econ-form-grid-4">{rateFields.map(({key,name,...props})=>
        <Numeric key={key} {...props} value={draft[name]} onChange={update(name)}/>)}</div>
    </fieldset>
    <fieldset className="econ-fieldset"><legend>Pompa ve ekip</legend>
      <div className="econ-form-grid econ-form-grid-4">{systemFields.map(({key,name,...props})=>
        <Numeric key={key} {...props} value={draft[name]} onChange={update(name)}/>)}</div>
    </fieldset>
    <Field label={previous?"Sürüm değişikliğinin nedeni":"Tarife notu"}>
      <textarea required minLength={5} maxLength={360} rows={3} value={draft.reason}
        onChange={event=>string("reason",event)} placeholder="Fiyatın hangi işletme veya uygulamalar için geçerli olduğunu yaz."/>
    </Field>
    <label className="econ-check"><input type="checkbox" required checked={draft.permission}
      onChange={event=>update("permission")(event.target.checked)}/> Bu tarife ve kaynak bilgisini kullanma iznim var.</label>
    <div className="econ-actions">
      <button className="econ-button primary" type="submit" disabled={busy}><Save size={16}/> Tarifeyi kaydet</button>
      <button className="econ-button secondary" type="button" onClick={onClose}>Vazgeç</button>
    </div>
  </form>;
}

export default function TariffDesk({ tariffs, selected, today, onUse, onSave, writable, busy, onReturn }) {
  const [open,setOpen]=useState(false);
  const [previous,setPrevious]=useState(null);
  const [history,setHistory]=useState(false);
  const shown=tariffs.filter(item=>history||!item.revised);
  const current=tariffs.find(row=>row.id===selected);
  return <Panel title="Maliyet tarifeleri" subtitle="Bölge ve sezon için kaydettiğin fiyatları, debiyi ve ekip bilgisini yönet."
    icon={CreditCard} action={writable&&<button type="button" className="econ-button primary" onClick={()=>{setPrevious(null);setOpen(true);}}>
      <Plus size={17}/> Tarife ekle</button>}>
    {!tariffs.length&&!open&&<Notice>Su, enerji ve işçilik ücretlerini kaydettikten sonra aynı tarifeyle iki takvimi karşılaştırabilirsin.</Notice>}
    {current&&onReturn&&<div className="econ-row econ-inline-note">
      <span><strong>{current.label}</strong> karşılaştırma için seçildi.</span>
      <button className="econ-button" type="button" onClick={onReturn}>Karşılaştırmaya geç</button>
    </div>}
    {open&&<TariffEditor key={previous?.id??"new"} {...{previous,today,busy,onSave}} onClose={()=>setOpen(false)}/>}
    {tariffs.some(row=>row.revised)&&<label className="econ-check">
      <input type="checkbox" checked={history} onChange={event=>setHistory(event.target.checked)}/> Önceki fiyat sürümlerini göster
    </label>}
    <div className="econ-card-stack">{shown.map(tariff=><TariffCard key={tariff.id} {...{tariff,writable,onUse}}
      current={tariff.id===selected} onRevise={value=>{setPrevious(value);setOpen(true);}}/>)}</div>
  </Panel>;
}
