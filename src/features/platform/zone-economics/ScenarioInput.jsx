import { useRef, useState } from "react";
import { CalendarClock, CloudSun, Droplet, FlaskConical, ListFilter, Plus, RotateCcw, X } from "lucide-react";
import Availability from "./Availability";
import { Field, Metric, Notice, Numeric, Panel, SectionDisclosure, Selector, Status } from "./forms";
import { dayRange, format, forecastBlocks, localDate, requestToken, strategies, time, toLiters, toMinor, toMinutes, valueOf } from "./presentation";

function ForecastCoverage({ context, openData }) {
  const first=context.starting.firstPlanningDay;
  const last=context.days.at(-1)?.date;
  return <SectionDisclosure label="Modelin kullanacağı hava günleri" caption={dayRange(first,last)}>
    <ol className="econ-weather">
      {context.days.map(row=><li key={row.date} data-blocked={Boolean(row.code)}>
        <div><strong>{localDate(row.date)}</strong>
          <small>{row.code?forecastBlocks[row.code]:row.sources.map(source=>source.name).join(", ")}</small></div>
        {row.code?<Status tone="amber">Eksik</Status>:
          <span>{format(row.effectiveRainMm)} mm yağış · ET₀ {format(row.et0Mm)} mm</span>}
      </li>)}
    </ol>
    {context.supportedDays<context.days.length&&openData&&
      <button className="econ-button" type="button" onClick={openData}>Hava verisi ekle</button>}
  </SectionDisclosure>;
}

function ReservationList({ rows }) {
  if(!rows.length)return null;
  return <SectionDisclosure label="Parselde ayrılmış pompa saatleri" caption={rows.length+" takvim satırı"}>
    <ul className="econ-times-list">{rows.map(row=><li key={row.id}>
      <strong>{localDate(row.date)}</strong><span>{time(row.startMinute)}–{time(row.endMinute)}</span><small>{row.resource}</small>
    </li>)}</ul>
  </SectionDisclosure>;
}

function WorkingWindows({ dates, windows, onChange }) {
  const [pattern,setPattern]=useState({start:"08:00",end:"18:00"});
  const [windowDate,setWindowDate]=useState("");
  const chosen=dates.includes(windowDate)?windowDate:dates[0];
  const start=toMinutes(pattern.start),end=toMinutes(pattern.end);
  const valid=start!=null&&end!=null&&end>start;
  const add=()=>onChange([...windows,{key:requestToken(),date:chosen,startMinute:start,endMinute:end}]);
  const template=()=>onChange(dates.map(date=>({key:requestToken(),date,startMinute:start,endMinute:end})));
  return <fieldset className="econ-fieldset">
    <legend>Uygulanabilir günler ve saatler</legend>
    <p>Boş gün seçenek taramasına girmez. Saatler Türkiye yerel saatidir.</p>
    <div className="econ-form-grid econ-form-grid-3">
      <Selector label="Çalışma günü" value={chosen} onChange={setWindowDate} options={dates.map(date=>({value:date,label:localDate(date)}))}/>
      <Field label="Başlangıç saati"><input type="time" value={pattern.start}
        onChange={event=>setPattern(data=>({...data,start:event.target.value}))}/></Field>
      <Field label="Bitiş saati"><input type="time" value={pattern.end}
        onChange={event=>setPattern(data=>({...data,end:event.target.value}))}/></Field>
    </div>
    <div className="econ-actions">
      <button type="button" className="econ-button" disabled={!valid||windows.length>=14} onClick={add}><Plus size={15}/> Seçili güne ekle</button>
      <button type="button" className="econ-button secondary" disabled={!valid} onClick={template}>Bu saatleri tüm günlere kopyala</button>
    </div>
    {windows.length>0&&<ul className="econ-times-list">{windows.map(row=><li key={row.key}>
      <strong>{localDate(row.date)}</strong><span>{time(row.startMinute)}–{time(row.endMinute)}</span>
      <button type="button" className="econ-icon-button" aria-label={localDate(row.date)+" çalışma aralığını kaldır"}
        onClick={()=>onChange(windows.filter(next=>next.key!==row.key))}><X size={16}/></button>
    </li>)}</ul>}
  </fieldset>;
}

function ScenarioRows({ variant, dates, options, value, onChange }) {
  const title=variant==="baseline"?"Mevcut plan":"Elle girilen alternatif";
  const [targetDate,setTargetDate]=useState("");
  const unused=dates.filter(date=>!value.applications.some(row=>row.date===date));
  const chosen=unused.includes(targetDate)?targetDate:unused[0]??"";
  const insert=()=>onChange({...value,applications:[...value.applications,{
    date:chosen,depthMm:options[0]??"",start:"",key:requestToken(),
  }].sort((a,b)=>a.date.localeCompare(b.date))});
  const update=(id,field,next)=>onChange({...value,applications:value.applications.map(row=>row.key===id?{...row,[field]:next}:row)});
  return <fieldset className="econ-fieldset">
    <legend>{title}</legend>
    <div className="econ-form-grid">
      <Field label={title+" adı"}>
        <input required minLength={2} maxLength={100} value={value.name}
          onChange={event=>onChange({...value,name:event.target.value})}/>
      </Field>
      <Selector label={title+" uygulama günü"} value={chosen} onChange={setTargetDate}
        options={unused.map(date=>({value:date,label:localDate(date)}))} empty={!unused.length?"Eklenebilecek gün kalmadı":undefined}/>
    </div>
    <div className="econ-actions"><button type="button" className="econ-button"
      disabled={!chosen} onClick={insert}><Plus size={15}/> {title} satırı ekle</button></div>
    {value.applications.length>0?<ul className="econ-scenario-rows">{value.applications.map(row=><li key={row.key}>
      <strong>{localDate(row.date)}</strong>
      <Numeric label="Brüt uygulama" unit="mm" min={.001} max={100} step={.001} value={row.depthMm}
        onChange={next=>update(row.key,"depthMm",next)}/>
      <Field label="Sabit başlangıç" hint="Boşsa uygun ilk saat seçilir.">
        <input type="time" value={row.start} onChange={event=>update(row.key,"start",event.target.value)}/>
      </Field>
      <button type="button" className="econ-icon-button" aria-label={localDate(row.date)+" plan satırını kaldır"}
        onClick={()=>onChange({...value,applications:value.applications.filter(item=>item.key!==row.key)})}><X size={16}/></button>
    </li>)}</ul>:<p className="econ-form-hint">Bu plan için sulama satırı seçilmedi. Su uygulanmayan model referansı hesaplanır.</p>}
  </fieldset>;
}

const initial={
  water:"",budget:"",resource:"",maxDepth:"",depths:"",gap:"1",maxApplications:"2",stress:"",drainage:"",
  dry:"65",wet:"125",et:"10",price:"10",budgetMode:"tariff",
};
const defaultBase={name:"Mevcut plan",applications:[]};
const defaultAlternative={name:"Alternatif plan",applications:[]};
function depthList(value) {
  if(!value.trim())return [];
  return value.split(/[; ]+/).filter(Boolean).map(item=>Number(item.replace(",",".")));
}

function payloadOf(form,horizon,strategy,windows,baseline,alternative,context,tariff) {
  const plan=item=>({...item,applications:item.applications.map(row=>({
    date:row.date,depthMm:Number(row.depthMm),...(row.start&&{startMinute:toMinutes(row.start)}),
  }))});
  return {handoff:context.transfer.handoff,tariff,horizon:Number(horizon),strategy,
    limits:{availableLiters:toLiters(form.water),budgetMinor:toMinor(form.budget),resource:form.resource,budgetMode:form.budgetMode,
      maxDepthMm:Number(form.maxDepth),minGapDays:Number(form.gap),maxApplications:Number(form.maxApplications),
      worstStressDays:valueOf(form.stress),worstDrainageMm:valueOf(form.drainage),
      windows:windows.map(({key,...slot})=>slot)},
    sensitivity:{dryRainPercent:Number(form.dry),wetRainPercent:Number(form.wet),
      etVariationPercent:Number(form.et),priceVariationPercent:Number(form.price)},
    baseline:plan(baseline),alternative:alternative?plan(alternative):null,depthOptionsMm:depthList(form.depths),
  };
}

export default function ScenarioInput({ context, tariffs, tariff, onTariff, onTariffs, onCompare, busy, openData, writable, endpoint, scope }) {
  const [horizon,setHorizon]=useState(Math.min(3,context.supportedDays));
  const [strategy,setStrategy]=useState("balanced");
  const [form,setForm]=useState(initial);
  const [windows,setWindows]=useState([]);
  const [baseline,setBaseline]=useState(defaultBase);
  const [alternative,setAlternative]=useState(defaultAlternative);
  const [manual,setManual]=useState(false);
  const [problem,setProblem]=useState("");
  const previous=useRef(null);
  const chosenDays=context.days.slice(0,horizon).map(row=>row.date);
  const visibleWindows=windows.filter(row=>chosenDays.includes(row.date));
  const availableTariffs=tariffs.filter(item=>!item.revised&&item.startsOn<=chosenDays[0]&&item.endsOn>=chosenDays.at(-1));
  const tariffOkay=availableTariffs.some(row=>row.id===tariff);
  const field=(name,label,unit,props={})=><Numeric {...{name,label,unit,...props}}
    value={form[name]} onChange={value=>setForm(prior=>({...prior,[name]:value}))}/>;
  const setPeriod=value=>{
    const size=Number(value);
    const days=context.days.slice(0,size).map(row=>row.date);
    setHorizon(size);
    setBaseline(old=>({...old,applications:old.applications.filter(row=>days.includes(row.date))}));
    setAlternative(old=>({...old,applications:old.applications.filter(row=>days.includes(row.date))}));
  };
  const enabled=context.supportedDays>0&&writable;
  const submit=event=>{
    event.preventDefault();
    setProblem("");
    if(!tariffOkay){setProblem("Önce plan tarihlerini kapsayan güncel tarife seç.");return;}
    const depths=depthList(form.depths);
    if(!depths.length||depths.length>7||depths.some(depth=>!Number.isFinite(depth)||depth<.001||depth>Number(form.maxDepth))){
      setProblem("Denenecek derinlikleri boşlukla ayır. Her değer 0,001 mm ile tek uygulama sınırı arasında olmalı.");
      return;
    }
    const current=payloadOf(form,horizon,strategy,visibleWindows,baseline,manual?alternative:null,context,tariff);
    const json=JSON.stringify(current);
    if(previous.current?.json!==json)previous.current={json,key:requestToken()};
    return onCompare({...current,request:previous.current.key});
  };
  return <>
    <Panel title="Aynı tarlada seçenekleri karşılaştır" subtitle="Başlangıç su açığı ve hava verisi bütün adaylar için ortak."
      icon={FlaskConical}>
      <dl className="econ-metrics econ-metrics-4">
        <Metric label="Başlangıç su açığı" value={format(context.starting.depletionMm)+" mm"} caption={localDate(context.starting.from)}/>
        <Metric label="Parseldeki bölge" value={format(context.transfer.scope.areaM2/1000,2)+" da"} caption="Sabit sınır alanı"/>
        <Metric label="Sulama verimi" value={"%"+format(100*context.systemEfficiency)} caption="Kayıtlı bölge ayarı"/>
        <Metric label="Kesintisiz tahmin" value={context.supportedDays+" gün"} caption="Seçilebilecek en uzun süre"/>
      </dl>
      <ForecastCoverage {...{context,openData}}/>
      <ReservationList rows={context.reservations}/>
      {!context.supportedDays&&<Notice variant="warning">İlk plan gününe ait geçerli hava tahmini yok. Tahmin geldikten sonra yeni neden analizi ve karar paketi oluştur.</Notice>}
    </Panel>
    {enabled&&<Panel title="Planın sınırlarını belirle" subtitle="Su, saat ve harcama sınırlarını işletmendeki gerçek değerlere göre gir."
      icon={ListFilter}>
      <form className="econ-planning-form" onSubmit={submit}>
        <div className="econ-form-grid">
          <Selector label="Plan süresi" value={String(horizon)} onChange={setPeriod}
            options={Array.from({length:context.supportedDays},(_,i)=>({value:String(i+1),label:i+1+" gün"}))}/>
          <Selector label="Karar önceliği" value={strategy} onChange={setStrategy}
            options={Object.entries(strategies).map(([value,[label]])=>({value,label}))} hint={strategies[strategy][1]}/>
          <Selector label="Kullanılacak tarife" value={tariffOkay?tariff:""} onChange={onTariff}
            options={availableTariffs.map(item=>({value:item.id,label:item.label+" · v"+item.revision}))} empty="Tarife seç" required/>
          <div className="econ-form-action"><button type="button" className="econ-button" onClick={onTariffs}>
            {availableTariffs.length?"Tarifeleri incele":"Bu tarihler için tarife ekle"}</button></div>
        </div>
        <div className="econ-form-grid econ-form-grid-3">
          {field("water","Kalan su","m³",{step:.001,max:10_000_000})}
          {field("budget","Ayırdığın bütçe","₺",{step:.01,max:100_000_000})}
          <Field label="Ortak pompanın kodu" hint="Bu işletmede aynı pompayı kullanan parsellerde aynı kodu yaz.">
            <input required value={form.resource} pattern={"[a-zA-Z0-9][a-zA-Z0-9_\\-]{1,39}"} maxLength={40}
              placeholder="ana-pompa" onChange={event=>setForm(old=>({...old,resource:event.target.value}))}/>
          </Field>
        </div>
        <Availability {...{endpoint,scope}} dates={chosenDays} resource={form.resource} onApply={values=>
          setWindows(values.map(value=>({...value,key:requestToken()})))}/>
        <WorkingWindows dates={chosenDays} windows={visibleWindows} onChange={setWindows}/>
        <div className="econ-form-grid econ-form-grid-3">
          {field("maxDepth","Tek uygulama üst sınırı","mm",{min:.001,max:100,step:.001})}
          {field("gap","En az ara","gün",{min:1,max:7,step:1})}
          {field("maxApplications","En fazla uygulama","kez",{max:7,step:1})}
        </div>
        <Field label="Denenecek sulama derinlikleri" unit="mm" hint="Örn. 10 20 30 veya 12,5 25. En çok yedi değer.">
          <input required maxLength={85} inputMode="decimal" value={form.depths}
            onChange={event=>setForm(old=>({...old,depths:event.target.value}))}/>
        </Field>
        <SectionDisclosure label="Hava, maliyet ve stres duyarlılığı" caption="İleri ayarlar">
          <div className="econ-form-grid econ-form-grid-3">
            {field("dry","Kurak durumda etkin yağış","%",{max:100,step:1})}
            {field("wet","Yağışlı durumda etkin yağış","%",{min:100,max:180,step:1})}
            {field("et","ET₀ değişimi","± %",{max:25,step:1})}
            {field("price","Birim fiyat değişimi","± %",{max:50,step:1})}
            {field("stress","En fazla stres günü","gün",{max:7,step:1,required:false})}
            {field("drainage","En fazla model drenajı","mm",{max:1000,step:.001,required:false})}
          </div>
          <Selector label="Bütçenin sınanacağı fiyat" value={form.budgetMode}
            onChange={value=>setForm(old=>({...old,budgetMode:value}))} options={[
              {value:"tariff",label:"Kayıtlı tarife"},{value:"high_price",label:"Yüksek fiyat koşulu da bütçede kalmalı"},
            ]}/>
          <p className="econ-form-hint">Birim fiyat ve hava sapmaları ayrı gösterilir.</p>
        </SectionDisclosure>
        <ScenarioRows variant="baseline" dates={chosenDays} options={depthList(form.depths).filter(Number.isFinite)}
          value={baseline} onChange={setBaseline}/>
        <label className="econ-check"><input type="checkbox" checked={manual} onChange={event=>setManual(event.target.checked)}/>
          Kendi alternatifimi de karşılaştır</label>
        {manual&&<ScenarioRows variant="alternative" dates={chosenDays} options={depthList(form.depths).filter(Number.isFinite)}
          value={alternative} onChange={setAlternative}/>}
        {problem&&<Notice variant="error">{problem}</Notice>}
        <div className="econ-actions">
          <button className="econ-button primary" type="submit" disabled={busy||!tariffOkay}><CloudSun size={17}/> Planları karşılaştır</button>
          <button type="button" className="econ-button secondary" onClick={()=>{
            setForm(initial);setWindows([]);setBaseline(defaultBase);setAlternative(defaultAlternative);setManual(false);setProblem("");
          }}><RotateCcw size={15}/> Girdileri temizle</button>
        </div>
      </form>
    </Panel>}
  </>;
}
