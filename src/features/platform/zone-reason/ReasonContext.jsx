import { useState } from "react";
import { Activity, ArrowUpRight, Droplets, LocateFixed, MapPin } from "lucide-react";
import { dayRange, format, localDate } from "../zone-twin/presentation";
import { formatPoint } from "./presentation";
import { SourceButton } from "./ReasonEvidence";

const kinds={
  irrigation:"Kayıtlı sulama",rain:"Hesapta kullanılan yağış",drainage:"Model drenajı",
  water_stress:"Model stres dönemi",paired_measurement:"Aynı gün kök ölçümü",missing_input:"Tamamlanacak günlük kayıt",
};
const bases={model:"Model çıktısı",record:"Girdi kaydı",point:"Saha karşılaştırması"};
const quantities={
  gross:"Brüt sulama",net:"Kök bölgesine ulaşan sulama",effective:"Etkin yağış",
  drainage:"Kök altına geçen su",duration:"Süre",closing:"Son su açığı",
  measured:"Saha ölçümü",model:"Aynı gün model",error:"Model − ölçüm",sample_count:"Örnek noktası",
};
const units={mm:"mm",days:"gün",locations:"nokta"};
const columns=[
  ["grossMm","Brüt sulama","irrigation"],
  ["effectiveRainMm","Etkin yağış","rain"],
  ["drainageMm","Model drenajı","drainage"],
];

function SiteComparison({ site, onPoint, onSource }) {
  if(!site.target)return null;
  const pairs=[
    {key:"target",point:site.target,title:site.kind==="interior_only"?"Bölge içi örnek noktası":"Uydu işaretinin örnek noktası"},
    {key:"control",point:site.control,title:"Aynı bölgedeki karşılaştırma noktası"},
  ].filter(row=>row.point);
  return <section className="reason-panel" aria-label="Saha noktalarının seçimi">
    <div className="reason-section-heading">
      <div><h4>Haritada nereden başlamalı?</h4>
        <p>{site.scene?"Hedef, geçerli uydu hücreleri içinden seçildi. Saha koşullarını aynı yerde karşılaştır.":
          "Bölge içinde bir başlangıç noktası gösteriliyor. Uygun uydu işareti geldiğinde örnek noktası yeniden seçilebilir."}</p></div>
      <LocateFixed size={25}/>
    </div>
    <div className="reason-site-grid">{pairs.map(row=><button key={row.key} type="button" onClick={()=>onPoint(row.point)}>
      <span className="reason-site-pin" data-role={row.key}><MapPin size={18}/></span>
      <span><strong>{row.title}</strong><small>{formatPoint(row.point)}</small></span><ArrowUpRight size={15}/>
    </button>)}</div>
    {site.scene&&<div className="reason-site-meta">
      <span>{localDate(site.date)} · {site.supportPixels} geçerli işaretli hücre · yaklaşık {format(site.resolutionM)} m grid</span>
      {site.separationM!=null&&<span>{format(site.separationM,0)} m örnekler arası</span>}
      <button type="button" className="reason-source-link" onClick={()=>onSource(site.scene)}>Görüntü kaynağını aç <ArrowUpRight size={15}/></button>
    </div>}
    {site.kind==="raster_target"&&<p className="reason-note">Aynı görüntüde yeterli, işaretsiz bir karşılaştırma hücresi bulunamadı. Sahada iki ölçüm yapılacaksa ayrı bir nokta seç.</p>}
  </section>;
}

function DailyObservation({ day, ledger, sources, onSource, onPoint }) {
  if(!day)return null;
  const matches=ledger.paired.filter(row=>row.date===day.date);
  return <div className="reason-day">
    <div className="reason-section-heading">
      <div><h5>{localDate(day.date)} · Günlük iz</h5>
        <p>{day.stressed?"Kayıtlı eşik aşıldı.":"Model, günü stres eşiğinin altında tamamladı."}</p></div>
      <span className="reason-tag">Gün sonu · {format(day.depletionMm)} mm açık</span>
    </div>
    <div className="reason-day-values">
      {columns.map(([key,title,id])=><div key={key} data-kind={id}><span>{title}</span><strong>{format(day[key])} mm</strong></div>)}
    </div>
    {matches.length>0&&<div className="reason-aligned">
      <strong>Aynı gün, aynı kök derinliğinde</strong>
      {matches.map(row=><div key={row.reference}>
        <span><strong>{format(row.measuredMm)} mm</strong> ölçülen · {format(row.modelMm)} mm model · {format(row.deltaMm)} mm fark</span>
        <small>{row.depthCm} cm profil · {row.count} nokta</small>
        <div className="reason-source-links"><SourceButton id={row.reference} source={sources.get(row.reference)} onClick={onSource}/>
          {row.point&&<button type="button" className="reason-source-link" onClick={()=>onPoint(row.point)}><MapPin size={15}/> Ölçüm noktası</button>}</div>
      </div>)}
    </div>}
    <div className="reason-source-links">
      {[...new Set([...day.weatherIds,...day.irrigationIds])].filter(id=>sources.has(id)).map(id=>
        <SourceButton key={id} source={sources.get(id)} {...{id}} onClick={onSource}/>)}
    </div>
  </div>;
}

function DailyGrid({ ledger, selected, onSelect }) {
  const index=new Map(ledger.rows.map(row=>[row.date,row]));
  const max=Math.max(1,...ledger.rows.flatMap(row=>columns.map(([key])=>row[key])));
  const length=Date.parse(ledger.through)-Date.parse(ledger.from);
  const days=length>=0?Array.from({length:Math.min(14,1+Math.round(length/86400000))},
    (_,idx)=>new Date(Date.parse(ledger.from)+idx*86400000).toISOString().slice(0,10)):[];
  if(!days.length)return null;
  return <>
    <div className="reason-chart-key" aria-label="Grafik göstergeleri">
      {columns.map(([key,title,kind])=><span key={key} data-kind={kind}>{title}</span>)}
      <span data-kind="unobserved">Tam hesap yok</span>
    </div>
    <div className="reason-day-view" role="group" aria-label="Günlük sulama ve yağış grafiği">
      {days.map(date=>{
        const row=index.get(date);
        return <button type="button" key={date} disabled={!row} aria-pressed={selected===date}
          data-unobserved={!row} onClick={()=>onSelect(date)} aria-label={localDate(date)+(row?
            " · sulama "+format(row.grossMm)+" mm, yağış "+format(row.effectiveRainMm)+" mm, drenaj "+format(row.drainageMm)+" mm":
            " · tam günlük hesap yok")}>
          <span className="reason-day-bars" aria-hidden="true">
            {row&&columns.map(([key,,kind])=><i key={key} data-kind={kind} style={{"--fill":(100*row[key]/max)+"%"}}/>)}
          </span>
          <time dateTime={date}>{Number(date.slice(8))}</time>
        </button>;
      })}
    </div>
  </>;
}

function EventFeed({ ledger, sources, onSource }) {
  const [kind,setKind]=useState("all");
  const visible=ledger.events.filter(row=>kind==="all"||row.type===kind);
  return <details className="reason-disclosure reason-event-feed">
    <summary>Tarihli olaylar ve kaynakları <span>{ledger.events.length}</span></summary>
    {ledger.events.length>0&&<label>Olay türü<select value={kind} onChange={event=>setKind(event.target.value)}>
      <option value="all">Tümü</option>
      {Object.entries(kinds).filter(([value])=>ledger.events.some(row=>row.type===value)).map(([value,title])=>
        <option key={value} value={value}>{title}</option>)}
    </select></label>}
    {visible.length?<ul>{visible.map(row=><li key={row.id} data-event={row.type}>
      <div><strong>{kinds[row.type]}</strong><small>{dayRange(row.date,row.through)} · {bases[row.basis]}</small></div>
      {row.quantities.length>0&&<dl className="reason-values">{row.quantities.map(quantity=><div key={quantity.name}>
        <dt>{quantities[quantity.name]}</dt><dd>{format(quantity.value)} {units[quantity.unit]}</dd>
      </div>)}</dl>}
      <div className="reason-source-links">{row.references.filter(id=>sources.has(id)).map(id=>
        <SourceButton key={id} source={sources.get(id)} {...{id}} onClick={onSource}/>)}</div>
    </li>)}</ul>:<p className="reason-note">Bu pencere içinde kayda değer olay oluşturulmadı.</p>}
  </details>;
}

export default function ReasonContext({ run, onSource, onPoint }) {
  const {ledger,imagery}=run.result;
  const [selected,setSelected]=useState("");
  const hasComparableProfiles=ledger.paired.length>0;
  const sources=new Map(run.result.sources.map(row=>[row.id,row]));
  const day=ledger.rows.find(row=>row.date===selected)??ledger.rows.at(-1);
  return <>
    <SiteComparison site={imagery.site} {...{onSource,onPoint}}/>
    <section className="reason-panel" aria-label="Olaylar ve su bütçesi">
      <div className="reason-section-heading">
        <div><h4>Gözlem gününün su geçmişi</h4><p>Yağış ve sulamayı aynı takvimde incele.
          Ölçüm geldiğinde modelle aynı günün farkı görünür.</p></div><Activity size={24}/>
      </div>
      <div className="reason-ledger-period"><Droplets size={18}/><strong>{dayRange(ledger.from,ledger.through)}</strong>
        <span>{ledger.modeledDays}/{ledger.calendarDays} gün tam su hesabı{imagery.anchor?" · Uydu dönemi çevresi":""}</span>
      </div>
      {!ledger.complete&&<p className="reason-note">Grafikteki boş günlerin tam su bütçesi bulunmuyor. Miktarı sıfır olan kayıtlar seçilebilir.</p>}
      <DailyGrid {...{ledger}} selected={day?.date} onSelect={setSelected}/>
      <DailyObservation {...{day,ledger,sources,onSource,onPoint}}/>
      {hasComparableProfiles&&<div className="reason-profile-days">
        <strong>Kök ölçümü olan günler</strong>
        <div className="reason-actions">
          {[...new Set(ledger.paired.map(row=>row.date))].map(date=>
            <button className="reason-icon-action" type="button" key={date} aria-pressed={day?.date===date}
              onClick={()=>setSelected(date)}>{localDate(date)}</button>)}
        </div>
      </div>}
      <EventFeed {...{ledger,sources,onSource}}/>
    </section>
  </>;
}
