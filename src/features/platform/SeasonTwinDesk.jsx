import { currencyFormatter } from "../../i18n/currency.js";
import { useEffect, useState } from "react";
import { ArrowUpRight, CalendarDays, CheckCircle2, Droplets, Plus, RefreshCw, Sprout, Wallet, X } from "lucide-react";
import { getLocale } from "../../i18n/locale";
import { api } from "../../api";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import "./season-twin.css";

const endpoint = id => "v1/fields/" + id + "/learning/season-twin";
const today = () => new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul"}).format(new Date());
const shift = (day, count) => {
  const date = new Date(day+"T12:00:00Z");
  date.setUTCDate(date.getUTCDate()+count);
  return Number.isFinite(date.valueOf()) ? date.toISOString().slice(0,10) : "";
};
const number = value => value === "" || value == null ? null : Number(value);
const moneyMinor = value => number(value) === null ? null : Math.round(Number(value)*100);
const shortId = value => value.slice(0,8);
const words = {
  seed:["Ekim ve tohum","Sowing and seed"], irrigation:["Sulama","Irrigation"], fertilizer:["Gübre ve besleme","Nutrition"],
  protection:["Bitki koruma","Crop protection"], labor:["İşçilik","Labor"], equipment:["Makine","Machinery"], fuel:["Mazot","Fuel"],
  energy:["Enerji","Energy"], rent:["Kira","Rent"], storage:["Depolama","Storage"], transport:["Taşıma","Transport"],
  harvest:["Hasat","Harvest"], inspection:["Saha kontrolü","Field check"], other:["Diğer","Other"],
  dry:["Kuru hava","Dry weather"], wet:["Yağışlı hava","Wet weather"], reference:["Referans hava","Reference weather"],
  cost_unknown:["Gideri eksik satırlar var","Some costs are missing"], no_operations:["Takvim boş","The schedule is empty"],
  harvest_assumption:["Hasat ve satış varsayımı gerekli","Harvest and sales assumptions required"],
  water_window:["Su koşumu bu planın sezonuna sığmıyor","Water run falls outside the season"],
  water_run_required:["Su hesabı eksik","Water run required"], budget_limit:["Bütçe sınırı aşılıyor","Above budget"],
  labor_limit:["Günlük çalışma süresi sınırı aşılıyor","Daily labor limit exceeded"], water_limit:["Su sınırı aşılıyor","Above water limit"],
  water_unknown:["Su miktarı eksik","Water quantity missing"], equipment_conflict:["Ekipman çakışması","Equipment conflict"], team_conflict:["Ekip çakışması","Team conflict"],
  equipment_unavailable:["Ekipman uygun değil","Equipment unavailable"], team_unavailable:["Ekip uygun değil","Team unavailable"],
  schedule_capacity:["Günlük denetim sınırı aşıldı","Daily review limit exceeded"],
  water_schedule_mismatch:["Su takvimiyle iş satırları uyuşmuyor","Work rows differ from the water run"],
  field:["Parsel bilgisi","Field details"], records:["Saha kayıtları","Field records"], analyses:["Uydu analizleri","Satellite analyses"],
  decision:["Tarla Zekâsı kararı ve hava sürümü","Field intelligence decision and weather version"], findings:["Saha bulguları","Field findings"],
  datasets:["Araştırma ölçümleri","Research observations"], thermal:["Sıcaklık kaynağı","Temperature source"],
  water:["Su hesabının geçerliliği","Water-run freshness"], geometry:["Parsel sınırı","Parcel boundary"],
  stress_limit:["Stres günü sınırı","Stress-day limit"], time_limit:["Pompa süre sınırı","Pump operating time"], unavailable_day:["Uygun olmayan gün","Unavailable day"],
  tariff_required:["Tarife eksik","Tariff required"], pump_required:["Pompa debisi eksik","Pump flow required"], mass_balance:["Su dengesi doğrulanamadı","Water balance not verified"],
  baseline:["Referans takvim","Reference schedule"], none:["Sulamasız","No irrigation"], manual:["Elle girilen takvim","Manual schedule"], split:["Bölünmüş uygulama","Split application"],
};
const blankRow = (day,title="",category="other") => ({title,category,day,payOn:day,costMinor:null,waterM3:null,team:"",equipment:"",start:480,minutes:0});
const blankPlan = (title,crop,sowing,harvest) => ({title,crop,variety:"",sowing,harvest,waterOption:null,activities:[],harvestQuote:null,milestones:[]});
const fmtTime=value=>String(Math.floor(value/60)).padStart(2,"0")+":"+String(value%60).padStart(2,"0");
const timeValue=value=>value.split(":").reduce((total,part)=>total*60+Number(part),0);

export default function SeasonTwinDesk({field,fields,page,initial,canWrite,onNavigate}) {
  const tr=getLocale()==="tr";
  const t=(a,b)=>tr?a:b;
  const word=key=>words[key]?.[tr?0:1]??key;
  const fmt = value => value == null ? "—" : new Intl.NumberFormat(tr?"tr-TR":"en-GB",{maximumFractionDigits:2}).format(value);
  const cash = (value,currency="TRY") => value == null ? "—" : currencyFormatter(tr?"tr-TR":"en-GB", {currency}).format(value/100);
  const start = field.sowingDate || today();
  const [input,setInput]=useState(()=>({title:t("Sezon planı","Season plan"),sowing:start,through:shift(start,260),openingMinor:null,
    dailyWaterM3:null,dailyWorkMinutes:null,budgetMinor:null,waterRun:null,discovery:null,
    plans:[blankPlan(t("Mevcut plan","Reference"),field.crop||"",start,shift(start,260)),
      blankPlan(t("Alternatif plan","Alternative"),field.crop||"",start,shift(start,260))]}));
  const [editing,setEditing]=useState(false),[basis,setBasis]=useState(null),[archive,setArchive]=useState([]),[detail,setDetail]=useState(null);
  const [planIndex,setPlanIndex]=useState(0),[outcomeIndex,setOutcomeIndex]=useState(0),[water,setWater]=useState(null);
  const [error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[disabled,setDisabled]=useState(false);
  const [reload,setReload]=useState(0),[operation,setOperation]=useState(null),[sourceRevision,setSourceRevision]=useState(null);
  const revision=useWorkspaceSync();
  const url=endpoint(field.id);
  const selectedId=initial?.metric==="season-twin" ? initial.analysis : "";
  const focusStudy=initial?.metric==="season-study" ? initial.analysis : "";
  const {sowing,through,waterRun}=input;
  const plan=input.plans[planIndex]??input.plans[0];

  useEffect(()=>{
    if(!detail?.run.id)return;
    const refresh=()=>{if(navigator.onLine&&document.visibilityState==="visible")setReload(value=>value+1);};
    const timer=window.setInterval(refresh,60_000);
    window.addEventListener("focus",refresh);
    return ()=>{window.clearInterval(timer);window.removeEventListener("focus",refresh);};
  },[detail?.run.id]);
  useEffect(()=>{
    const controller=new AbortController();
    api(url,undefined,"GET",{signal:controller.signal}).then(async result=>{
      if(controller.signal.aborted)return;
      if(!result.enabled){setDisabled(true);return;}
      setArchive(result.history);
      const opened = selectedId || result.history[0]?.id;
      if(opened){
        const value=await api(url+"/"+opened,undefined,"GET",{signal:controller.signal});
        if(!controller.signal.aborted)setDetail(value);
      }
    }).catch(problem=>{if(!controller.signal.aborted)setError(problem.message);});
    return ()=>controller.abort();
  },[url,selectedId,revision,reload]);
  useEffect(()=>{
    if(focusStudy){setEditing(true);setInput(old=>({...old,discovery:focusStudy}));}
  },[focusStudy]);
  useEffect(()=>{
    if(!editing||!sowing||!through||sowing>through)return;
    const controller=new AbortController();
    const params=new URLSearchParams({start:sowing,through});
    api(url+"?"+params,undefined,"GET",{signal:controller.signal}).then(result=>{
      if(!controller.signal.aborted)setBasis(result.basis);
    }).catch(problem=>{if(!controller.signal.aborted)setError(problem.message);});
    return ()=>controller.abort();
  },[url,editing,sowing,through,revision,reload]);
  useEffect(()=>{
    setWater(null);
    if(!editing||!waterRun)return;
    const controller=new AbortController();
    api(url+"/water?run="+waterRun,undefined,"GET",{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted)setWater(value);})
      .catch(problem=>{if(!controller.signal.aborted)setError(problem.message);});
    return ()=>controller.abort();
  },[url,editing,waterRun]);
  if(disabled)return null;

  const openRun=(destination,id)=>onNavigate(destination,field.id,{metric:"season-twin",analysis:id,preserveScroll:true});
  const update=(key,value)=>setInput(old=>({...old,[key]:value}));
  const patchPlan=(values)=>setInput(old=>({...old,plans:old.plans.map((row,index)=>index===planIndex?{...row,...values}:row)}));
  const patchRows=(rows)=>patchPlan({activities:rows});
  const updateRow=(index,key,value)=>patchRows(plan.activities.map((row,i)=>i===index?{...row,[key]:value}:row));
  const updateQuote=(key,value)=>patchPlan({harvestQuote:{...plan.harvestQuote,[key]:value}});
  const dataCurrent=basis?.season.start===input.sowing&&basis.season.through===input.through;
  const selectedStudy=(detail?.run.manifest.basis.findings??[]).find(row=>row.id===detail?.run.manifest.input.discovery);
  const currentPlan=detail?.run.result.plans[outcomeIndex]??detail?.run.result.plans[0];
  const savedPlan=detail?.run.manifest.input.plans[outcomeIndex]??detail?.run.manifest.input.plans[0];
  const currentComparison=detail?.comparisons[outcomeIndex]??detail?.comparisons[0];

  function begin(previous){
    setError("");setNotice("");setEditing(true);setPlanIndex(0);setSourceRevision(previous?.id??null);
    if(previous)setInput(structuredClone(previous.manifest.input));
  }
  function importSeason(event) {
    const row=basis.records.find(item=>item.id===event.target.value);
    if(!row)return;
    const date=row.data.sowingDate, end=row.data.harvestDate || shift(date,260);
    const crop=row.data.cropName || ({wheat:t("Buğday","Wheat"),maize:t("Mısır","Maize")})[row.data.crop] || "";
    setSourceRevision(null);
    setInput(old=>({...old,sowing:date,through:end,plans:old.plans.map(item=>({...item,crop,sowing:date,harvest:end}))}));
  }
  function importIrrigation() {
    const choice=water?.options.find(row=>row.key===plan.waterOption);
    if(!choice)return;
    const outside=plan.activities.filter(row=>row.category!=="irrigation"||row.day<choice.from||row.day>choice.through);
    const computed=choice.applications.map(row=>({...blankRow(row.day,word("irrigation"),"irrigation"),waterM3:row.waterM3,costMinor:row.costMinor}));
    if(outside.length+computed.length>36){setError(t("Su takvimini eklemek için iş satırı sınırını azalt.","Free work rows before importing the irrigation schedule."));return;}
    patchRows([...outside,...computed]);
  }
  function importNutrition(id) {
    const record=basis.records.find(row=>row.kind==="nutrition"&&row.current&&row.id===id);
    if(!record||plan.activities.length>=36)return;
    const data=record.data;
    patchRows([...plan.activities,{...blankRow(data.date,data.product,"fertilizer"),material:{
      quantity:data.amountKg,unit:"kg",rateMinor:null,nPercent:data.nitrogenPercent??null,
      pPercent:data.phosphorusPercent??null,kPercent:data.potassiumPercent??null}}]);
  }
  async function save(event){
    event.preventDefault();
    if(!dataCurrent||busy)return;
    setError("");setNotice("");setBusy(true);
    try{
      const result=await api(url,{input,stamp:basis.stamp,previous:sourceRevision});
      setDetail(result);setEditing(false);setOutcomeIndex(0);setOperation(null);
      setNotice(t("Sezon karşılaştırması kaydedildi.","The season comparison was saved."));
      setReload(n=>n+1);
      openRun(page,result.run.id);
    }catch(problem){setError(Array.isArray(problem.details)?problem.details.map(({path,message})=>path+" · "+message).join(" / "):problem.message);}
    finally{setBusy(false);}
  }
  async function sendWork(){
    setError("");setBusy(true);
    try {
      const result=await api(url+"/"+detail.run.id+"/handoff",{choice:operation});
      setNotice(t(result.operations.length+" iş Saha taslaklarında.","Fieldwork drafts: "+result.operations.length));
      setOperation(null);setReload(n=>n+1);
    }catch(problem){setError(problem.message);}
    finally{setBusy(false);}
  }
  async function addActual(event){
    event.preventDefault();
    const form=event.currentTarget;
    const data=new FormData(form);
    setError("");setBusy(true);
    try{
      setDetail(await api(url+"/"+detail.run.id+"/harvest",{plan:outcomeIndex,mutation:crypto.randomUUID().replaceAll("-",""),
        on:data.get("harvestDate"),paidOn:data.get("paidOn")||null,saleableKg:number(data.get("kg")),
        revenueMinor:moneyMinor(data.get("realIncome")),reference:data.get("reference")}));
      form.reset();
    }catch(problem){setError(problem.message);}
    finally{setBusy(false);}
  }
  function exportRun() {
    const blob=new Blob([JSON.stringify(detail,null,2)],{type:"application/json"});
    const local=URL.createObjectURL(blob);
    const link=document.createElement("a");link.href=local;link.download="agromax-sezon-"+detail.run.id+".json";link.click();
    setTimeout(()=>URL.revokeObjectURL(local),1000);
  }
  const numberField=(label,value,onChange,opts={})=><label>{label}<input type="number" min="0" step="any" {...opts}
    value={value??""} onChange={event=>onChange(number(event.target.value))}/></label>;
  const costField=(label,value,onChange)=>numberField(label,value===null?null:value/100,x=>onChange(x===null?null:Math.round(x*100)),{step:".01",max:100000000});
  const dateField=(label,value,onChange)=><label>{label}<input type="date" value={value} required onChange={event=>onChange(event.target.value)}/></label>;

  return <section className="season-twin" aria-label={t("Sezon İkizi","Season Twin")}>
    <header className="season-twin-head">
      <div><div className="season-twin-field"><Sprout size={17}/>{field.name}</div><h2>{t("Sezon İkizi","Season Twin")}</h2>
        <p>{t("Ekimden tahsilata kadar alternatif sezon planlarını karşılaştır.","Compare season plans from sowing to payment.")}</p></div>
      <div className="season-twin-commands">
        {canWrite&&<button className="primary" type="button" onClick={()=>begin(null)}><Plus size={17}/>{t("Sezon planı hazırla","Prepare a season plan")}</button>}
        {detail&&<button type="button" className="secondary" onClick={exportRun}>{t("Kaynaklı hesabı indir","Download sourced calculation")}</button>}
      </div>
    </header>
    {error&&<p role="alert" className="season-twin-message">{error}</p>}
    {notice&&<p role="status" className="season-twin-message">{notice}</p>}
    {archive.length>0&&<div className="season-twin-actions">
      <label>{t("Kayıtlı koşum","Saved run")}<select value={detail?.run.id??""} onChange={event=>openRun(page,event.target.value)}>
        <option value="" disabled>{t("Bir çalışma seç","Select a run")}</option>
        {archive.map(row=><option key={row.id} value={row.id}>{row.title} · {row.sowing} · {shortId(row.id)}</option>)}</select></label>
      {detail&&["twin","scenarios","economics"].filter(value=>value!==page).map(key=>
        <button key={key} type="button" className="secondary" onClick={()=>openRun(key,detail.run.id)}>{({twin:t("Dijital İkiz","Digital Twin"),scenarios:t("Senaryolar","Scenarios"),economics:t("Ekonomi","Economics")})[key]}<ArrowUpRight size={15}/></button>)}
      <button type="button" className="secondary" onClick={()=>setReload(n=>n+1)}><RefreshCw size={15}/>{t("Kaynakları kontrol et","Check sources")}</button>
    </div>}
    {detail&&<>
      <div className="season-twin-summary">
        <div><h3>{detail.run.manifest.input.title}</h3>
          <p>{detail.run.manifest.basis.season.start} — {detail.run.manifest.basis.season.through} · {fmt(detail.run.manifest.basis.field.area)} da · {detail.run.manifest.basis.field.sample||detail.run.manifest.waterSynthetic ? t("Örnek çalışma","Sample study"):t("Kayıtlı çalışma","Saved study")}</p>
        </div>
        <button className="secondary" type="button" onClick={()=>onNavigate("assistant",field.id,{assistantContext:{screen:page,seasonTwin:detail.run.id},
          question:t("Bu sezon planlarını su, kısıtlar, giderler ve tahsilat açısından karşılaştır. Güncellenen kaynakları ve sıradaki saha kontrolünü açıkla.",
            "Compare these plans across water, constraints, costs and receipts. Explain changed sources and the next field check.")})}>{t("Filiz’e sor","Ask Filiz")}</button>
      </div>
      {detail.changed&&<div className="season-twin-message">
        <strong>{t("Dayanak değişti","Source changes detected")}</strong><p>{detail.changes.map(word).join(" · ")}</p>
        {canWrite&&detail.current&&<button type="button" className="secondary" onClick={()=>begin(detail.run)}>{t("Güncel kaynaklarla yeni sürüm hazırla","Prepare a revision with current sources")}</button>}
      </div>}
      {detail.previous&&<div className="season-twin-message">
        <strong>{t("Önceki sürümle karşılaştırma","Previous version comparison")}</strong>
        {detail.run.result.plans.map(plan=>{
          const old=detail.previous.plans.find(row=>row.title===plan.title);
          return old&&<p key={plan.title}>{plan.title} · {t("Gider","Cost")} {cash(old.costMinor)} → {cash(plan.costMinor)} · {t("Kayıtlı su","Scheduled water")} {fmt(old.waterM3)} → {fmt(plan.waterM3)} m³</p>;
        })}
        <button type="button" className="text-button" onClick={()=>openRun(page,detail.previous.id)}>{t("Önceki koşumu aç","Open previous run")}</button>
      </div>}
      <div className="season-twin-plans">
        {detail.run.result.plans.map((row,index)=>{
          const mid=row.cases?.[1];
          const difference=index>0?detail.run.result.differences[index-1]:null;
          return <article key={index} className="season-twin-plan">
            <div className="season-twin-plan-heading"><h3>{row.title}</h3><small>{index===0?t("Karşılaştırma temeli","Reference plan"):t("Alternatif","Alternative")}</small></div>
            <dl>
              <div><dt>{t("Girilen toplam gider","Entered cost total")}</dt><dd>{cash(row.costMinor)}</dd></div>
              <div><dt>{t("Su takvimi","Scheduled water")}</dt><dd>{fmt(row.waterM3)} m³</dd></div>
              <div><dt>{t("Gider / dekar","Cost / decare")}</dt><dd>{cash(row.costMinorPerDecare)}</dd></div>
              <div><dt>{t("Orta gelir varsayımı","Middle revenue assumption")}</dt><dd>{cash(mid?.revenueMinor)}</dd></div>
              <div><dt>{t("Başabaş fiyatı / kg","Break-even price / kg")}</dt><dd>{cash(mid?.breakEvenMinorPerKg)}</dd></div>
              <div><dt>{t("En yüksek nakit açığı","Peak cash shortfall")}</dt><dd>{cash(mid?.cash?.gapMinor ?? row.cash?.gapMinor)}</dd></div>
            </dl>
            {row.costMinor===null&&row.knownCostMinor>0&&<p>{t("Bilinen giderler","Known costs")} · {cash(row.knownCostMinor)}</p>}
            {difference&&<p className="season-twin-difference">{t("Referansa göre fark","Difference from reference")} · {cash(difference.costMinor)} · {fmt(difference.waterM3)} m³ · {t("Marj","Margin")} {cash(difference.marginMinor)}</p>}
            {[...row.missing,...row.blocks].length>0&&<p>{[...new Set([...row.missing,...row.blocks])].map(word).join(" · ")}</p>}
            {row.issues.map((issue,i)=><p key={i}>{issue.day} · {word(issue.code)} · {issue.work.join(", ")}</p>)}
            <button type="button" className="secondary" aria-pressed={outcomeIndex===index} onClick={()=>setOutcomeIndex(index)}>{t("Takvim ve maliyeti aç","Open calendar and costs")}</button>
          </article>;
        })}
      </div>
      {detail.run.result.weatherAlternatives.some(item=>item.best!==null)&&<div className="season-twin-weather">
        <h3><Droplets size={19}/>{t("Hava değişirse hangi plan öne çıkıyor?","Which plan leads if weather changes?")}</h3>
        <p>{t("Kısa vadeli su koşumunda, önce stres günü sonra su kullanımı karşılaştırılır.","The short-term water run ranks stress days first, then water use.")}</p>
        {detail.run.result.weatherAlternatives.map(track=><p key={track.condition}><strong>{word(track.condition)}</strong> · {track.best===null?"—":detail.run.result.plans[track.best].title}
          {track.ranked.map(row=>" · "+detail.run.result.plans[row.index].title+": "+row.stress+" "+t("stres günü","stress days")).join("")}</p>)}
      </div>}
      {currentPlan&&<div className="season-twin-detail">
        <div><h3><CalendarDays size={18}/>{currentPlan.title} · {t("Sezon takvimi","Season calendar")}</h3>
          <ul>{currentPlan.timeline.map((row,i)=><li key={i}><time>{row.day}</time><span>{row.title==="harvest"?word("harvest"):row.title}</span></li>)}</ul>
          <small>{t("Ekim, gelişim ve hasat tarihleri kullanıcının plan varsayımlarıdır.","Sowing, growth and harvest dates are user planning assumptions.")}</small>
          {currentPlan.thermal.total!==null&&<p>{t("Kayıtlı sıcaklıktan ısı toplamı","Heat sum from recorded temperatures")} · {fmt(currentPlan.thermal.total)} °C·gün · {currentPlan.thermal.through}</p>}
          {currentPlan.thermal.stages.map((row,index)=><p key={index}>{row.title} · {fmt(row.threshold)} °C·gün · {row.day??t("Kesintisiz sıcaklık dizisinde eşik gözlenmedi","Threshold not reached in the continuous temperature record")}</p>)}
          {Object.values(currentPlan.nutritionKg).some(value=>value!==null)&&<p>{t("Girilen etiket oranlarından uygulanan besin","Applied nutrients from entered label fractions")} · N {fmt(currentPlan.nutritionKg.nPercent)} · P {fmt(currentPlan.nutritionKg.pPercent)} · K {fmt(currentPlan.nutritionKg.kPercent)} kg</p>}
          {currentPlan.linked&&<button type="button" className="text-button" onClick={()=>onNavigate("scenarios",field.id,
            {metric:"dynamic-twin",analysis:detail.run.manifest.input.waterRun})}>{t("Su modelini ve günlük grafiği aç","Open water model and daily chart")}</button>}
          {!!savedPlan?.activities.length&&<details>
            <summary>{t("İşler ve ödeme tarihleri","Work and payment dates")}</summary>
            <ul>{[...savedPlan.activities].sort((a,b)=>a.day.localeCompare(b.day)||a.start-b.start).map((row,index)=>
              <li key={index}><time>{row.day}</time><strong>{row.title}</strong>
                <p>{word(row.category)} · {t("Ödeme","Payment")} {row.payOn}
                  {row.minutes>0&&" · "+fmtTime(row.start)+" · "+row.minutes+" "+t("dk","min")+" · "+row.team}
                  {row.equipment&&" · "+row.equipment}{row.waterM3!==null&&" · "+fmt(row.waterM3)+" m³"}</p>
              </li>)}</ul>
          </details>}
        </div>
        <div><h3><Wallet size={18}/>{t("Gider, gelir ve nakit","Cost, revenue and cash")}</h3>
          {Object.entries(currentPlan.costByCategory).filter(([,amount])=>amount>0).sort((a,b)=>b[1]-a[1]).map(([category,amount])=>
            <div className="season-twin-cost-bar" key={category}>
              <span>{word(category)}</span><strong>{cash(amount)}</strong>
              <span className="season-twin-cost-track" aria-hidden="true"><i style={{width:(amount/currentPlan.knownCostMinor*100)+"%"}}/></span>
            </div>)}
          {currentPlan.cases?.map((item,index)=><p key={index}>{[t("Düşük","Low"),t("Orta","Middle"),t("Yüksek","High")][index]} · {fmt(item.saleableKg)} kg · {cash(item.revenueMinor)} · {t("Marj","Margin")} {cash(item.marginMinor)}</p>)}
          <details><summary>{t("Haftalık ödeme ve tahsilat","Weekly payments and receipts")}</summary>
            {(currentPlan.cases?.[1]?.cash??currentPlan.cash)?.weeks.map(row=><p key={row.week}>{row.week} · {cash(row.changeMinor)} · {t("Kapanış","Closing")} {cash(row.closingMinor)}</p>)}
          </details>
        </div>
      </div>}
      <div className="season-twin-actions">
        {selectedStudy&&<button type="button" className="secondary" onClick={()=>onNavigate("field-studio",field.id,{view:"findings",analysis:selectedStudy.id})}>
          {t("Bulguyu Architect’te aç","Open finding in Architect")}<ArrowUpRight size={15}/></button>}
        {detail.run.manifest.basis.decision&&<button type="button" className="secondary" onClick={()=>onNavigate("intelligence",field.id,{decision:detail.run.manifest.basis.decision.id})}>
          {t("Tarla Zekâsı kararını aç","Open Field Intelligence decision")}<ArrowUpRight size={15}/></button>}
        {canWrite&&!detail.changed&&!detail.run.manifest.basis.field.sample&&!detail.run.manifest.waterSynthetic&&currentPlan?.eligible&&
          <button type="button" className="secondary" onClick={()=>setOperation(outcomeIndex)}>{t("Saha taslaklarını hazırla","Prepare fieldwork drafts")}</button>}
        {operation!==null&&<><button type="button" className="primary" disabled={busy} onClick={sendWork}><CheckCircle2 size={16}/>{t("Onayla ve Saha’ya aktar","Approve and send to Fieldwork")}</button>
          <button type="button" className="secondary" onClick={()=>setOperation(null)}>{t("Vazgeç","Cancel")}</button></>}
      </div>
      <details className="season-twin-disclosure"><summary>{t("Gerçekleşen hasat, maliyet ve saha dönüşü","Actual harvest, costs and fieldwork")}</summary>
        {Object.entries(detail.actualLedger).map(([currency,amount])=><p key={currency}>{t("Parsel gider kaydı","Recorded field expense")} · {cash(amount,currency)}</p>)}
        {detail.ledgerChanged&&<p>{t("Gider defteri bu hesap kaydedildikten sonra güncellendi.","The expense ledger was updated after this calculation was saved.")}</p>}
        {detail.actualLedger.TRY!=null&&currentPlan?.costMinor!=null&&
          <p>{t("Kayıtlı parsel gideri − seçili planın girilen gideri","Recorded field costs − entered costs for the selected plan")}
            {" · "+cash(detail.actualLedger.TRY-currentPlan.costMinor)}</p>}
        {detail.ledgerTruncated&&<p>{t("Son 300 kayıt incelendi. Tutar kısmi olabilir.","The latest 300 records were reviewed. Totals can be partial.")}</p>}
        {!Object.keys(detail.actualLedger).length&&<p>{t("Bu sezon ve sınırla eşleşen gider kaydı yok.","No expenses match this season and boundary.")}</p>}
        {currentComparison?.count>0&&<p>{t("Bildirilen hasat","Reported harvest")} · {fmt(currentComparison.saleableKg)} kg · {cash(currentComparison.revenueMinor)} · {t("Varsayımdan fark","Difference from assumption")} {fmt(currentComparison.harvestDeltaKg)} kg / {cash(currentComparison.revenueDeltaMinor)}</p>}
        {detail.waterMatches?.map((match,index)=><p key={index}>{match.day} · {word(match.option)} · {t("Kök su açığı ölçüm / hesap","Measured / simulated root depletion")} {fmt(match.observedMm)} / {fmt(match.predictedMm)} mm · {t("Fark","Error")} {fmt(match.errorMm)} mm</p>)}
        {detail.jobs.filter(row=>String(row.option)===String(outcomeIndex)).map(row=><p key={row.id}>{row.day} · {row.title} · {({draft:t("Taslak","Draft"),approved:t("Onaylı","Approved"),completed:t("Tamamlandı","Completed"),cancelled:t("İptal","Cancelled")})[row.state]}
          {row.observedOn&&" · "+row.observedOn+" · "+fmt(number(row.water))+" m³ · "+cash(row.cost==null?null:Number(row.cost)*100)}</p>)}
        {detail.jobs.length>0&&<button type="button" className="text-button" onClick={()=>onNavigate("tasks",field.id)}>{t("Saha işlerini aç","Open fieldwork")}</button>}
        {canWrite&&detail.current&&!detail.run.manifest.basis.field.sample&&!detail.run.manifest.waterSynthetic&&<form className="season-twin-form-grid" onSubmit={addActual}>
          <label>{t("Hasat tarihi","Harvest date")}<input name="harvestDate" type="date" max={today()} required/></label>
          <label>{t("Satılabilir hasat (kg)","Saleable harvest (kg)")}<input name="kg" type="number" min="0" step=".001" required/></label>
          <label>{t("Fiş veya parti referansı","Receipt or lot reference")}<input name="reference" maxLength={100} required/></label>
          <label>{t("Tahsilat tarihi","Payment date")}<input name="paidOn" type="date" max={today()}/></label>
          <label>{t("Gerçekleşen tahsilat (₺)","Received payment (TRY)")}<input name="realIncome" type="number" min="0" step=".01"/></label>
          <button type="submit" className="secondary" disabled={busy}>{t("Hasat kaydını ekle","Save harvest record")}</button>
        </form>}
      </details>
      <details className="season-twin-disclosure"><summary>{t("Başlangıç kaynakları ve yöntem","Starting sources and method")}</summary>
        <p>{detail.run.manifest.method} · {shortId(detail.run.digest)}</p>
        <p>{detail.run.manifest.basis.decision?.title}</p>
        {detail.run.manifest.basis.datasets.map(row=><p key={row.id}>{row.kind} · {row.metadata?.source} · {row.metadata?.observedOn} · {shortId(row.digest)}</p>)}
        {detail.run.manifest.basis.analyses.map(row=><button key={row.id} type="button" className="text-button"
          onClick={()=>onNavigate("field-insights",field.id,{analysis:row.id})}>{row.source || t("Uydu analizi","Satellite analysis")} · {String(row.recordedAt).slice(0,10)}<ArrowUpRight size={14}/></button>)}
        <p>{detail.run.manifest.basis.records.filter(row=>row.current).length} {t("güncel sınırla eşleşen kayıt","records matching the boundary")}</p>
        {detail.run.manifest.basis.records.filter(row=>row.current).slice(0,12).map(row=><p key={row.id}>
          {row.kind} · {String(row.data.date??row.data.sowingDate??"")} · {String(row.data.title??row.data.product??row.data.laboratory??"")} · v{row.version}</p>)}
      </details>
      <Portfolio {...{fields,field,detail,outcomeIndex,t,word,cash}}/>
    </>}
    {editing&&<form className="season-twin-editor" onSubmit={save}>
      <div className="season-twin-summary"><h3>{sourceRevision?t("Sezon planını güncelle","Revise season plan"):t("Sezon planını kur","Build a season plan")}</h3>
        <button type="button" className="text-button" onClick={()=>setEditing(false)} aria-label={t("Düzenleyiciyi kapat","Close editor")}><X size={18}/></button></div>
      <fieldset className="season-twin-form-grid">
        <legend>{t("Ortak sezon ve kaynaklar","Shared season and sources")}</legend>
        <label>{t("Çalışma adı","Study name")}<input value={input.title} maxLength={100} required onChange={event=>update("title",event.target.value)}/></label>
        {dateField(t("Sezon başlangıcı","Season starts"),input.sowing,value=>update("sowing",value))}
        {dateField(t("Sezon sonu","Season ends"),input.through,value=>update("through",value))}
        {basis?.records.some(row=>row.kind==="season"&&row.current)&&<label>{t("Kayıtlı ekim ve hasadı kullan","Use saved sowing and harvest")}<select defaultValue="" onChange={importSeason}>
          <option value="">{t("Sezon seç","Select season")}</option>
          {basis.records.filter(row=>row.kind==="season"&&row.current).map(row=><option key={row.id} value={row.id}>{row.data.name} · {row.data.sowingDate}</option>)}</select></label>}
        {costField(t("Başlangıç kasası (₺)","Opening cash (TRY)"),input.openingMinor,value=>update("openingMinor",value))}
        {costField(t("Toplam bütçe (₺)","Budget (TRY)"),input.budgetMinor,value=>update("budgetMinor",value))}
        {numberField(t("Günlük su kotası (m³)","Daily water limit (m³)"),input.dailyWaterM3,value=>update("dailyWaterM3",value))}
        {numberField(t("Günlük toplam iş sınırı (dk)","Daily work limit (min)"),input.dailyWorkMinutes,value=>update("dailyWorkMinutes",value),{step:1,max:100000})}
        <label>{t("Su modeli koşumu","Water model run")}<select value={input.waterRun??""} onChange={event=>{
          const selected=event.target.value||null;setInput(old=>({...old,waterRun:selected,plans:old.plans.map(item=>({...item,waterOption:selected?"baseline":null}))}));
        }}><option value="">{t("Elle planlanan su takvimi","Manual water schedule")}</option>
          {basis?.variants.map(row=><option key={row.id} value={row.id}>{row.dates?.[0]} · {shortId(row.id)}{row.synthetic?" / "+t("Örnek","Sample"):""}</option>)}
        </select></label>
        <label>{t("Bağlı saha bulgusu","Linked field finding")}<select value={input.discovery??""} onChange={event=>update("discovery",event.target.value||null)}>
          <option value="">{t("Bulgu seçilebilir","Select a finding")}</option>
          {basis?.findings.map(row=><option key={row.id} value={row.id}>{row.day} · {row.regional?t("Bölge bulgusu","Zone finding"):t("Parsel bulgusu","Field finding")} · {shortId(row.id)}</option>)}
        </select></label>
      </fieldset>
      <div className="season-twin-tabs" aria-label={t("Plan seçenekleri","Plan options")}>{input.plans.map((item,index)=>
        <button key={index} type="button" aria-pressed={planIndex===index} onClick={()=>setPlanIndex(index)}>{item.title||String(index+1)}</button>)}
        {input.plans.length<4&&<button type="button" onClick={()=>{
          setPlanIndex(input.plans.length);update("plans",[...input.plans,{...structuredClone(plan),title:t("Alternatif ","Alternative ")+(input.plans.length)}]);
        }}>{t("Seçeneği kopyala","Copy option")}</button>}
        {input.plans.length>2&&<button type="button" onClick={()=>{update("plans",input.plans.filter((_,i)=>i!==planIndex));setPlanIndex(0);}}>{t("Seçeneği kaldır","Remove option")}</button>}
      </div>
      <fieldset className="season-twin-form-grid">
        <legend>{t("Ürün ve gelişim takvimi","Crop and development calendar")}</legend>
        {[["title",t("Plan adı","Plan title")],["crop",t("Ürün","Crop")],["variety",t("Çeşit","Variety")]].map(([key,label])=>
          <label key={key}>{label}<input value={plan[key]} required={key!=="variety"} maxLength={100} onChange={event=>patchPlan({[key]:event.target.value})}/></label>)}
        {dateField(t("Ekim","Sowing"),plan.sowing,value=>patchPlan({sowing:value}))}
        {dateField(word("harvest"),plan.harvest,value=>patchPlan({harvest:value}))}
        {input.waterRun&&<label>{t("Bu planın su seçeneği","Water option for this plan")}<select required value={plan.waterOption??""}
          onChange={event=>patchPlan({waterOption:event.target.value})}>
          {water?.options.map(row=><option key={row.key} value={row.key}>{word(row.key)} · {fmt(row.volumeM3)} m³</option>)}
        </select></label>}
      </fieldset>
      <details className="season-twin-disclosure"><summary>{t("Gelişim evrelerini planla","Plan growth stages")}</summary>
        <p>{t("Isı eşikleri için Terra Brain’de ekimden başlayan günlük sıcaklık kaydı gerekir. Eşikleri kendi çeşit bilgine göre gir.",
          "Thermal thresholds need daily temperatures in Terra Brain from sowing onward. Enter thresholds for your cultivar.")}</p>
        {numberField(t("Isı hesabı taban sıcaklığı (°C)","Base temperature (°C)"),plan.baseC,value=>patchPlan({baseC:value}),{min:-10,max:30})}
        {plan.milestones.map((row,index)=><div className="season-twin-form-grid" key={index}>
          <label>{t("Evre","Stage")}<input value={row.title} required onChange={e=>patchPlan({milestones:plan.milestones.map((r,i)=>i===index?{...r,title:e.target.value}:r)})}/></label>
          {numberField(t("Ekimden sonra gün","Days from sowing"),row.offset,value=>patchPlan({milestones:plan.milestones.map((r,i)=>i===index?{...r,offset:value??0}:r)}),{step:1,max:550,required:true})}
          {numberField(t("Isı toplamı eşiği (°C·gün)","Thermal threshold (°C·days)"),row.targetGdd,value=>patchPlan({
            milestones:plan.milestones.map((r,i)=>i===index?{...r,targetGdd:value}:r),
          }),{min:0.1,max:30000})}
          <button type="button" className="text-button" onClick={()=>patchPlan({milestones:plan.milestones.filter((_,i)=>i!==index)})}>{t("Kaldır","Remove")}</button>
        </div>)}
        <button type="button" className="secondary" disabled={plan.milestones.length>=10} onClick={()=>patchPlan({milestones:[...plan.milestones,{title:"",offset:0}]})}>{t("Evre ekle","Add stage")}</button>
      </details>
      <div className="season-twin-actions">
        <button type="button" className="secondary" disabled={plan.activities.length>=36} onClick={()=>patchRows([...plan.activities,blankRow(plan.sowing)])}><Plus size={16}/>{t("İş veya gider ekle","Add work or cost")}</button>
        {water&&<button type="button" className="secondary" onClick={importIrrigation}>{t("Modelin sulama satırlarını al","Import model irrigation rows")}</button>}
        {basis?.records.some(row=>row.kind==="nutrition"&&row.current)&&<label>{t("Besleme kaydını plana al","Copy a nutrient record to plan")}
          <select value="" onChange={event=>importNutrition(event.target.value)}>
            <option value="">{t("Kayıt seç","Select a record")}</option>
            {basis.records.filter(row=>row.kind==="nutrition"&&row.current).map(row=><option key={row.id} value={row.id}>{row.data.date} · {row.data.product}</option>)}
          </select></label>}
      </div>
      {plan.activities.map((row,index)=><details key={planIndex+":"+index} className="season-twin-disclosure season-twin-activity" open>
        <summary>{row.title||t("Yeni iş veya gider","New work or cost")} · {word(row.category)} · {cash(row.costMinor)}</summary>
        <div className="season-twin-form-grid">
          <label>{t("İş adı","Work name")}<input value={row.title} required maxLength={100} onChange={event=>updateRow(index,"title",event.target.value)}/></label>
          <label>{t("Gider türü","Category")}<select value={row.category} onChange={event=>updateRow(index,"category",event.target.value)}>
            {Object.keys(words).slice(0,14).map(key=><option key={key} value={key}>{word(key)}</option>)}</select></label>
          {dateField(t("İş günü","Work date"),row.day,value=>updateRow(index,"day",value))}
          {dateField(t("Ödeme tarihi","Payment date"),row.payOn,value=>updateRow(index,"payOn",value))}
          {row.costRecord?<p>{t("Bağlı gider","Linked expense")} · {cash(row.costMinor)}</p>:
            costField(t("Planlanan gider (₺)","Planned cost (TRY)"),row.costMinor,value=>updateRow(index,"costMinor",value))}
          {basis?.records.some(record=>record.current&&record.kind==="cost"&&record.data.currency==="TRY")&&
            <label>{t("Gider kaydına bağla","Link an expense record")}<select value={row.costRecord??""} onChange={event=>{
              const costRecord=event.target.value;
              const record=basis.records.find(item=>item.id===costRecord);
              const {costRecord:_old,...rest}=row;
              patchRows(plan.activities.map((item,i)=>i===index?{...rest,...record&&{costRecord,costMinor:record.data.amountMinor}}:item));
            }}><option value="">{t("Elle gir","Enter manually")}</option>
              {basis.records.filter(record=>record.current&&record.kind==="cost"&&record.data.currency==="TRY").map(record=>
                <option key={record.id} value={record.id}>{record.data.title} · {cash(record.data.amountMinor)}</option>)}</select></label>}
          {row.category==="irrigation"&&numberField(t("Su hacmi (m³)","Water volume (m³)"),row.waterM3,value=>updateRow(index,"waterM3",value))}
          {numberField(t("Süre (dk)","Duration (min)"),row.minutes,value=>updateRow(index,"minutes",value??0),{step:1,max:600})}
          <label>{t("Başlangıç saati","Start time")}<input type="time" value={fmtTime(row.start)} min="06:00" max="19:45" required onChange={e=>updateRow(index,"start",timeValue(e.target.value))}/></label>
          <label>{t("Ekip","Team")}<input value={row.team} maxLength={100} required={row.minutes>0} onChange={e=>updateRow(index,"team",e.target.value)}/></label>
          <label>{t("Ekipman","Equipment")}<input value={row.equipment} maxLength={100} onChange={e=>updateRow(index,"equipment",e.target.value)}/></label>
        </div>
        <label className="season-twin-checkbox"><input type="checkbox" checked={!!row.material} onChange={e=>patchRows(plan.activities.map((item,i)=>{
          if(i!==index)return item;
          const {material,...rest}=item;
          return e.target.checked?{...rest,material:{quantity:0,unit:"kg",rateMinor:null,nPercent:null,pPercent:null,kPercent:null}}:rest;
        }))}/>{t("Miktar ve birim fiyatla hesapla","Calculate from quantity and unit price")}</label>
        {row.material&&<div className="season-twin-form-grid">
          {numberField(t("Miktar","Quantity"),row.material.quantity,value=>updateRow(index,"material",{...row.material,quantity:value??0}))}
          <label>{t("Birim","Unit")}<select value={row.material.unit} onChange={e=>updateRow(index,"material",{...row.material,unit:e.target.value,
            ...(e.target.value==="kg"?{}:{nPercent:null,pPercent:null,kPercent:null})})}>
            {["kg","L","hour","unit"].map(key=><option key={key} value={key}>{key==="hour"?t("saat","hour"):key==="unit"?t("adet","unit"):key}</option>)}</select></label>
          {costField(t("Birim fiyat (₺)","Unit price (TRY)"),row.material.rateMinor,value=>updateRow(index,"material",{...row.material,rateMinor:value}))}
          {row.category==="fertilizer"&&row.material.unit==="kg"&&[["nPercent","N"],["pPercent","P"],["kPercent","K"]].map(([key,label])=>
            <div key={key}>{numberField(label+" (%)",row.material[key],value=>updateRow(index,"material",{...row.material,[key]:value}),{max:100})}</div>)}
          <small>{t("Toplam gider alanını boş bırakırsan miktar × birim fiyat kullanılır.","Leave the total-cost field blank to use quantity × unit price.")}</small>
        </div>}
        <button type="button" className="text-button" onClick={()=>patchRows(plan.activities.filter((_,i)=>i!==index))}>{t("Satırı kaldır","Remove row")}</button>
      </details>)}
      <div className="season-twin-disclosure">
        <label className="season-twin-checkbox"><input type="checkbox" checked={!!plan.harvestQuote} onChange={e=>patchPlan({harvestQuote:e.target.checked?
          {kgPerDecare:[0,0,0],pricesMinorPerKg:[0,0,0],saleOn:plan.harvest,lossPercent:0}:null})}/>{t("Hasat ve tahsilat varsayımı ekle","Add harvest and payment assumptions")}</label>
        {plan.harvestQuote&&<div className="season-twin-form-grid">
          {["kgPerDecare","pricesMinorPerKg"].map(key=><div className="season-twin-inline" key={key}>{[t("Düşük","Low"),t("Orta","Middle"),t("Yüksek","High")].map((label,index)=>{
            const cost=key==="pricesMinorPerKg",rate=plan.harvestQuote[key][index];
            return <div key={label}>{numberField(label+(cost?" ₺/kg":" kg/da"),cost?rate/100:rate,value=>updateQuote(key,
              plan.harvestQuote[key].map((v,i)=>i!==index?v:(cost?moneyMinor(value):value)??0)),{required:true})}</div>;
          })}</div>)}
          {dateField(t("Tahsilat günü","Payment date"),plan.harvestQuote.saleOn,value=>updateQuote("saleOn",value))}
          {numberField(t("Hasat sonrası fire (%)","Post-harvest losses (%)"),plan.harvestQuote.lossPercent,value=>updateQuote("lossPercent",value??0),{max:100,required:true})}
        </div>}
      </div>
      <button className="primary" disabled={busy||!dataCurrent||!!waterRun&&!water}>{busy?t("Hesaplanıyor…","Calculating…"):t("Hesapla ve karşılaştır","Calculate and compare")}</button>
      {basis&&!dataCurrent&&<p>{t("Sezon kaynakları bekleniyor.","Waiting for season sources.")}</p>}
    </form>}
  </section>;
}

function Portfolio({fields,field,detail,outcomeIndex,t,word,cash}) {
  const [picks,setPicks]=useState({}),[archives,setArchives]=useState({}),[result,setResult]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  if(fields.filter(item=>item.geometry).length<2)return null;
  async function select(id,checked){
    setResult(null);
    if(!checked){setPicks(old=>{const next={...old};delete next[id];return next;});return;}
    setError("");
    try {
      const value=await api(endpoint(id));
      setArchives(old=>({...old,[id]:value.history}));
      setPicks(old=>({...old,[id]:{run:value.history[0]?.id??"",choice:0}}));
    }catch(problem){setError(problem.message);}
  }
  async function review(event){
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    setBusy(true);setError("");setResult(null);
    try{
      setResult(await api(endpoint(field.id)+"/portfolio",{inputs:[{field:field.id,run:detail.run.id,choice:outcomeIndex},
        ...Object.entries(picks).map(([field,pick])=>({field,...pick}))],dailyWaterM3:number(data.get("water")),
        dailyWorkMinutes:number(data.get("time")),budgetMinor:moneyMinor(data.get("money"))}));
    }catch(problem){setError(problem.message);}
    finally{setBusy(false);}
  }
  const chosen=Object.values(picks);
  return <details className="season-twin-disclosure">
    <summary>{t("Parseller arası su, iş ve bütçe karşılaştırması","Compare water, work and budget across fields")}</summary>
    <p>{t("Seçili planı diğer parsellerin kayıtlı seçenekleriyle aynı takvimde dene.","Check the selected plan against saved choices from other parcels.")}</p>
    <form onSubmit={review}>
      {fields.filter(item=>item.id!==field.id&&item.geometry).map(item=><div key={item.id} className="season-twin-actions">
        <label className="season-twin-checkbox"><input type="checkbox" checked={!!picks[item.id]}
          disabled={!picks[item.id]&&chosen.length>=9} onChange={event=>select(item.id,event.target.checked)}/>{item.name}</label>
        {picks[item.id]&&<><label>{t("Sezon kaydı","Season run")}<select value={picks[item.id].run} onChange={event=>setPicks(old=>({...old,[item.id]:{...old[item.id],run:event.target.value}}))}>
          {!archives[item.id]?.length&&<option value="">{t("Bu parselde sezon çalışması yok","No saved season run")}</option>}
          {archives[item.id]?.map(row=><option key={row.id} value={row.id}>{row.title} · {row.sowing}</option>)}</select></label>
          <label>{t("Plan sırası","Plan number")}<select value={picks[item.id].choice} onChange={event=>setPicks(old=>({...old,[item.id]:{...old[item.id],choice:Number(event.target.value)}}))}>
            {[0,1,2,3].map(index=><option key={index} value={index}>{index+1}</option>)}</select></label></>}
      </div>)}
      <div className="season-twin-form-grid">
        <label>{t("Günlük su kotası (m³)","Daily water limit (m³)")}<input name="water" type="number" min="0" step=".001"/></label>
        <label>{t("Günlük iş sınırı (dk)","Daily work limit (min)")}<input name="time" type="number" min="0"/></label>
        <label>{t("Ortak plan bütçesi (₺)","Combined plan budget (TRY)")}<input name="money" type="number" min="0" step=".01"/></label>
      </div>
      <button type="submit" className="secondary" disabled={busy||!chosen.length||chosen.some(row=>!row.run)}>{t("Çakışmaları değerlendir","Review conflicts")}</button>
    </form>
    {error&&<p role="alert">{error}</p>}
    {result&&<div className="season-twin-message">
      <p>{t("Plan bütçesi","Combined plan budget")} {cash(result.portfolioCost)} · {result.work} {t("gelecek iş","upcoming jobs")}</p>
      {result.budget&&<p>{word(result.budget)}</p>}
      {result.fields.map(row=><p key={row.field}>{row.title} · {row.option}{row.stale?" · "+t("Güncel inceleme gerekli","Needs an updated review"):null}
        {!row.eligible?" · "+t("Kendi planında kısıt var","The individual plan has constraints"):null}</p>)}
      {result.review.map((row,index)=><p key={index}>{row.day} · {word(row.code)} · {row.work.join(", ")}</p>)}
      {result.proposals?.map((row,index)=><p key={index}>
        {t("Tek başına denenebilecek saat değişikliği","Suggested time change to test on its own")} · {row.day} · {row.title} · {fmtTime(row.from)} → {fmtTime(row.to)}
      </p>)}
      {!result.budget&&!result.review.length&&<p>{t("Girilen ortak sınırlar içinde takvim çakışması bulunmadı.","No schedule conflict under the entered shared limits.")}</p>}
    </div>}
  </details>;
}
