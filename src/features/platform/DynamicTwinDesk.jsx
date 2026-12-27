import { currencyFormatter } from "../../i18n/currency.js";
import SpatialEntry from "../spatial/SpatialEntry";
import { lazy, Suspense } from "react";
import { useEffect, useState } from "react";
import { ArrowUpRight, Droplets, Layers3, SlidersHorizontal } from "lucide-react";
import { api } from "../../api";
import { getLocale } from "../../i18n/locale";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import "./dynamic-twin.css";

const labels={
  twin:["Dijital tarlanın bugünkü durumu","The field twin today"],scenarios:["Tarlan için seçenekleri dene","Test options for your field"],
  economics:["Her kararın maliyeti","The cost of each decision"],
  baseline:["Referans takvim","Reference schedule"],none:["Sulamasız","No irrigation"],manual:["Benim planım","My schedule"],
  split:["İki uygulamaya böl","Split application"],verify_on_field:["Uygulama öncesi kök nemini doğrula.","Check root-zone moisture before applying."],
  stress_tradeoff:["Bu seçenek daha fazla stres günü yaratabilir. Su tasarrufunu buna göre değerlendir.","This option may increase stress days. Weigh the water savings against this."],
  drainage_tradeoff:["Islak koşulda daha fazla derine sızma görülebilir. Miktarı azaltarak yeniden dene.","More water may drain below the roots in wet conditions. Try a lower dose."],
  review_required:["Önce güncel Tarla Zekâsı değerlendirmesi gerekli.","A current Field Intelligence assessment is required."],
  forecast_required:["Kök bölgesi durumu ve gün gün hava girdileri gerekli.","Root-zone status and daily weather inputs are required."],
  forecast_stale:["Güncel bir hava sürümü gerekli.","A fresh weather snapshot is required."],
  source_conflict:["Önce çelişen kaynakları Tarla Zekâsı’nda incele.","Review conflicting sources in Field Intelligence first."],
  source_changed:["Başlangıç kaynağı değişti. Veriyi yenile.","The source changed. Refresh the field snapshot."],
  weather_gap:["Seçili sürede hava verisi eksik.","Weather data is missing in the selected window."],
  invalid_schedule:["Takvim tarihleri seçili süreye sığmalı.","Schedule dates must fall within the selected window."],
  invalid_source:["Hesap için kaynak doğrulanamadı.","The calculation source could not be verified."],
  water_limit:["Su kotası","Water quota"],budget_limit:["Yüksek fiyat bütçesi","High-price budget"],
  tariff_required:["Tarife eksik","Tariff needed"],stress_limit:["Stres günü sınırı","Stress-day limit"],
  time_limit:["Pompa çalışma süresi","Pump operating time"],pump_required:["Debi bilgisi eksik","Flow rate needed"],
  unavailable_day:["Uygun gün dışında","Unavailable day"],mass_balance:["Su dengesi doğrulanamadı","Mass balance failed"],
};
const fields=[
  ["water","Su (₺/m³)","Water (TRY/m³)"],["energy","Elektrik (₺/kWh)","Energy (TRY/kWh)"],
  ["labor","İşçilik (₺/saat)","Labor (TRY/hour)"],["setup","Uygulama başı (₺)","Per visit (TRY)"],
  ["power","Pompa gücü (kW)","Pump power (kW)"],["flow","Debi (m³/saat)","Flow rate (m³/hour)"],
  ["people","Çalışan sayısı","Workers"],["minutes","Hazırlık (dk)","Setup (min)"],
];

function WaterTrace({option,baseline,threshold,number,say,day}) {
  const central=option.traces[0].rows;
  const width=600, height=168, left=45, right=18, top=15, bottom=23;
  const reference=baseline.key!==option.key?baseline.traces[0].rows:[];
  const max=Math.max(threshold*1.15,...option.traces.flatMap(item=>item.rows.map(row=>row.depletionMm)),...reference.map(row=>row.depletionMm),1);
  const x=i=>left+i*(width-left-right)/(central.length-1);
  const y=value=>height-bottom-value/max*(height-top-bottom);
  const envelope=central.map((_,i)=>[Math.min(...option.traces.map(track=>track.rows[i].depletionMm)),Math.max(...option.traces.map(track=>track.rows[i].depletionMm))]);
  const shape=[...envelope.map(([low],i)=>[x(i),y(low)]),...envelope.map(([,high],i)=>[x(i),y(high)]).reverse()].map(point=>point.join(",")).join(" ");
  return <div className="dynamic-trace">
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={say("Günlük kök bölgesi açığı ve hava duyarlılığı","Daily root depletion and weather sensitivity")}>
      {[0,max/2,max].map(tick=><g key={tick}><line x1={left} x2={width-right} y1={y(tick)} y2={y(tick)} stroke="#d9e4db"/><text x={left-7} y={y(tick)+4} textAnchor="end" fill="#455a4f" fontSize="12">{number(tick,0)}</text></g>)}
      <polygon points={shape} fill="#b8d7c5"/>
      <line x1={left} x2={width-right} y1={y(threshold)} y2={y(threshold)} stroke="#a65e29" strokeDasharray="7 5"/>
      {reference.length>0&&<polyline points={reference.map((row,i)=>[x(i),y(row.depletionMm)].join(",")).join(" ")} fill="none" stroke="#3c668a" strokeDasharray="5 4" strokeWidth="2"/>}
      <polyline points={central.map((row,i)=>[x(i),y(row.depletionMm)].join(",")).join(" ")} fill="none" stroke="#23674c" strokeWidth="3"/>
      {central.map((row,i)=><circle key={row.date} cx={x(i)} cy={y(row.depletionMm)} r="4" fill="#23674c"><title>{day(row.date)} · {number(row.depletionMm)} mm</title></circle>)}
    </svg>
    {reference.length>0&&<p><small>{say("Yeşil çizgi seçili planı, mavi kesikli çizgi referans takvimi gösterir.","Green shows the selected plan. Dashed blue shows the reference schedule.")}</small></p>}
    <small>{day(central[0].date)} — {day(central.at(-1).date)} · {say("Stres eşiği","Stress threshold")} {number(threshold)} mm · {say("Gölge, kuru ve yağışlı varsayımların aralığıdır.","Shading shows the range across dry and wet assumptions.")}</small>
  </div>;
}

const ScenarioTerrain=lazy(()=>import("../spatial/ScenarioTerrain"));
export default function DynamicTwinDesk({field,fieldId,page,onNavigate,canWrite,initialRun,onExport}) {
  const tr=getLocale()==="tr";
  const say=(a,b)=>tr?a:b;
  const label=key=>labels[key]?.[tr?0:1]??key;
  const [state,setState]=useState(null),[run,setRun]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [show3d,setShow3d]=useState(false);
  const [active,setActive]=useState(""),[refresh,setRefresh]=useState(0),[horizon,setHorizon]=useState(7),[rates,setRates]=useState(false);
  const url="v1/fields/"+fieldId+"/learning/dynamic-twin";
  const workspaceRevision=useWorkspaceSync();
  const number=(value,digits=1)=>value==null?"—":new Intl.NumberFormat(tr?"tr-TR":"en-GB",{maximumFractionDigits:digits}).format(value);
  const money=value=>value==null?"—":currencyFormatter(tr?"tr-TR":"en-GB", {currency:"TRY"}).format(value/100);
  const day=date=>new Intl.DateTimeFormat(tr?"tr-TR":"en-GB",{month:"short",day:"numeric",timeZone:"UTC"}).format(new Date(date));
  useEffect(()=>{
    const controller=new AbortController();
    api(url,undefined,"GET",{signal:controller.signal}).then(async data=>{
      if(controller.signal.aborted) return;
      setState(data);
      const id=initialRun||data.history?.[0]?.id;
      if(id) {
        const detail=await api(url+"/"+id,undefined,"GET",{signal:controller.signal});
        if(!controller.signal.aborted) setRun(detail.run);
      }
    }).catch(reason=>{if(!controller.signal.aborted)setError(reason.message);});
    return ()=>controller.abort();
  },[url,initialRun,refresh,workspaceRevision]);
  if(state?.enabled===false) return null;
  const source=state?.source;
  const config=run?.verified ? run.result : null;
  const option=config?.options.find(item=>item.key===(active||config.advice?.option||"baseline"))??config?.options[0];
  const title=(key,result=config)=>key.startsWith("day-")?day(result.dates[Number(key.slice(4))]):label(key);
  async function calculate(event) {
    event.preventDefault();
    setBusy(true);setError("");
    const form=new FormData(event.currentTarget);
    const val=name=>form.get(name)===""||form.get(name)==null?null:Number(form.get(name));
    const minor=name=>Math.round(val(name)*100);
    const schedule=key=>[0,1].flatMap(i=>form.get(key+"Day"+i)?[{date:form.get(key+"Day"+i),grossMm:val(key+"Depth"+i)}]:[]);
    const payload={report:source.report,horizon,goal:form.get("goal"),depthMm:val("depth"),
      efficiencyPercent:val("efficiency"),rainDownPercent:val("dry"),rainUpPercent:val("wet"),
      etVariationPercent:val("et"),priceVariationPercent:val("price"),maxWaterM3:val("waterLimit"),
      maxCostMinor:val("budget")===null?null:minor("budget"),maxStressDays:val("stressLimit"),maxWorkMinutes:val("timeLimit"),
      availableOffsets:form.has("restrict")?form.getAll("accessDay").map(Number):null,
      baseline:schedule("baseline").length?schedule("baseline"):undefined,manual:schedule("manual"),
      tariff:rates?{waterMinorPerM3:minor("water"),energyMinorPerKWh:minor("energy"),laborMinorPerHour:minor("labor"),
        setupMinorPerApplication:minor("setup"),pumpWatts:Math.round(val("power")*1000),
        flowLitersPerHour:Math.round(val("flow")*1000),laborPeople:val("people"),setupMinutes:val("minutes")}:null};
    try {
      const value=await api(url,payload,"POST");
      if(value.state!=="ready") {
        setError(label(value.state)+(value.details?.missing ? " "+value.details.missing.map(day).join(", ") : ""));
        return;
      }
      setRun(value.run);setActive("");
      onNavigate(page,fieldId,{metric:"dynamic-twin",analysis:value.id,preserveScroll:true});
    }catch(reason){setError(reason.message);}
    finally{setBusy(false);}
  }
  function numberInput(name,text,{min=0,max,step="any",value,required=false}={}) {
    return <label>{text}<input name={name} type="number" min={min} max={max} step={step} defaultValue={value} required={required}/></label>;
  }
  return <section className="dynamic-desk" aria-label={say("Dinamik tarla modeli","Dynamic field model")}>
    <header><div><span><Layers3 size={17}/> {say("Dinamik tarla modeli","Dynamic field model")}</span><h2>{label(page)}</h2></div>
      <nav className="dynamic-nav" aria-label={say("Model ekranları","Model screens")}>{["twin","scenarios","economics"].map(key=>
        <button className="dynamic-button" type="button" aria-current={page===key?"page":undefined} key={key} onClick={()=>
          onNavigate(key,fieldId,run?{metric:"dynamic-twin",analysis:run.id}:{})}>{({twin:say("Dijital İkiz","Twin"),scenarios:say("Senaryolar","Scenarios"),economics:say("Maliyet","Costs")})[key]}</button>)}</nav>
    </header>
    {field?.geometry&&<div className="spatial-entry-row">
      <SpatialEntry field={field} view={page==="economics"?"costs":"scenario"} onNavigate={onNavigate}
        selection={run?.verified?{analysis:run.id,plan:option?.key}:undefined}/>
      {run?.verified&&run.sameBoundary&&<SpatialEntry view="scenario" active={show3d} onOpen={()=>setShow3d(value=>!value)}
        labels={show3d?["3D karşılaştırmayı kapat","Close 3D comparison"]:["İki planı burada yan yana aç","Open both plans side by side"]}/>}
    </div>}
    {show3d&&run?.verified&&run.sameBoundary&&field?.geometry&&<Suspense fallback={<p role="status">{say("3D arazi yükleniyor…","Loading 3D terrain…")}</p>}>
      <ScenarioTerrain key={run.id+":"+option?.key} field={field} run={run} initialPlan={option?.key}/></Suspense>}
    {!state&&!error&&<p role="status">{say("Tarla durumu yükleniyor…","Loading the field snapshot…")}</p>}
    {error&&<p role="alert">{error}</p>}
    {source&&source.state!=="ready"&&<div className="dynamic-note"><b>{label(source.state)}</b>
      <button className="dynamic-button" onClick={()=>onNavigate("intelligence",fieldId)}>{say("Tarla Zekâsı’nı aç","Open Field Intelligence")} <ArrowUpRight size={15}/></button>
      <button className="dynamic-button" onClick={()=>{setError("");setRefresh(value=>value+1);}}>{say("Yenile","Refresh")}</button></div>}
    {source?.state==="ready"&&<div className="dynamic-context">
      <div><small>{say("Başlangıç kök açığı · Model","Starting root depletion · Model")}</small><b>{number(source.initialMm)} mm</b></div>
      <div><small>{say("Kök profili","Root profile")}</small><b>{number(source.soil.rootDepthM*100,0)} cm</b></div>
      <div><small>{say("Hava sürümü","Weather issue")}</small><b>{day(source.issuedOn)}</b></div>
      <div><small>{source.synthetic?say("Sentetik çalışma","Synthetic study"):say("Son saha ölçümü","Last field measurement")}</small>
        <b>{source.synthetic?say("Örnek veri","Sample data"):source.water.observedMm==null?say("Eksik","Missing"):number(source.water.observedMm)+" mm"}</b></div>
      {source.discovery&&<button className="dynamic-button" onClick={()=>onNavigate("intelligence",fieldId,{metric:"discovery",analysis:source.discovery.id})}>
        {source.discovery.control.title[tr?0:1]} <ArrowUpRight size={15}/></button>}
    </div>}
    {state?.history?.length>0&&<label className="dynamic-history">{say("Araştırma koşumu","Research run")}
      <select value={run?.id||""} onChange={event=>{setActive("");onNavigate(page,fieldId,{metric:"dynamic-twin",analysis:event.target.value,preserveScroll:true});}}>
        {run&&!state.history.some(value=>run.id===value.id)&&<option value={run.id}>{say("Açık koşum","Open run")}</option>}
        {state.history.map(item=><option key={item.id} value={item.id}>{new Date(item.createdAt).toLocaleString(tr?"tr-TR":"en-GB")} · {item.season}{item.synthetic?say(" · Örnek"," · Sample"):""}</option>)}
      </select></label>}
    {run&&!run.verified&&<p role="alert">{say("Arşiv hesabı doğrulanamadı.","Archived calculation could not be verified.")}</p>}
    {config&&<>
      {(!run.active || run.manifest.synthetic)&&<p className="dynamic-note">{run.manifest.synthetic?say("Sentetik örnek · Araştırma sonucu","Synthetic sample · Research result"):
        say("Arşiv koşumu · Geçmiş başlangıç koşulları","Archived run · Historical starting conditions")}</p>}
      <div className="dynamic-advice"><Droplets size={24}/><div><b>{say("Karar özeti","Decision summary")}</b>
        {config.advice?<><h3>{title(config.advice.option)}</h3><p>{say("Referans takvime göre","Compared with the reference schedule")} {number(config.advice.volumeDeltaM3)} m³ ·
          {" "}{number(config.advice.stressDelta)} {say("stres günü","stress days")} · {money(config.advice.moneyDeltaMinor)}. {label(config.advice.caution)}</p></>:
          <p>{say("Bu hedef ve sınırlarla seçilebilir sonuç yok. Uygun günleri, su kotasını ve tarifeyi gözden geçir.","No option meets this goal and constraints. Check available dates, water quota and tariff.")}</p>}</div>
      </div>
      <div className="dynamic-cards">{config.options.map(item=><button key={item.key} className="dynamic-option" onClick={()=>setActive(item.key)}
        aria-pressed={option?.key===item.key}><strong>{title(item.key)}</strong><span>{number(item.volumeM3)} m³ · {number(item.maxStressDays)} {say("stres günü","stress days")}</span>
        <span>{money(item.bill?.totalMinor)}</span><small>{item.excluded.length?item.excluded.map(label).join(", "):config.frontier.includes(item.key)?say("Dengeli seçenek","Trade-off option"):say("Uygun","Feasible")}</small></button>)}</div>
      {option&&<>
        <WaterTrace {...{option,baseline:config.options[0],threshold:config.thresholdMm,number,say,day}}/>
        {page==="economics"&&<div className="dynamic-context">
          {[[say("Su","Water"),option.bill?.waterMinor],[say("Elektrik","Energy"),option.bill?.energyMinor],[say("İşçilik","Labor"),option.bill?.laborMinor],
            [say("Uygulama","Setup"),option.bill?.setupMinor]].map(([name,cost])=><div key={name}><small>{name}</small><b>{money(cost)}</b></div>)}
          <div><small>{say("Fiyat değişimiyle toplam","Total under price variation")}</small><b>{option.prices?money(option.prices.minMinor)+" – "+money(option.prices.maxMinor):"—"}</b></div>
          <div><small>{say("Enerji ve çalışma süresi","Energy and operating time")}</small><b>{number(option.bill?.energyWh/1000|| (option.bill?0:null))} kWh · {number(option.bill?.workMinutes)} dk</b></div>
        </div>}
        <details><summary>{say("Günlük su dengesi ve kaynaklar","Daily water balance and sources")}</summary>
          <div className="dynamic-table"><table><thead><tr>{[say("Gün","Day"),say("Yağış","Rain"),say("Sulama","Irrigation"),
            say("Bitkinin kullandığı su","Crop water use"),say("Derine sızma","Drainage"),say("Kök açığı","Root depletion")].map(value=><th key={value}>{value}</th>)}</tr></thead>
            <tbody>{option.traces[0].rows.map((row,i)=><tr key={row.date}><th>{day(row.date)}</th>
              {[config.weatherDays[i].effectiveRainMm,row.grossIrrigationMm,row.actualEtMm,row.drainageMm,row.depletionMm].map((value,j)=><td key={j}>{number(value)} mm</td>)}</tr>)}</tbody></table></div>
          <p>{run.manifest.method} · {say("Hava kaydı","Weather record")} {run.manifest.forecast.future.id}</p>
          <p>{say("Başlangıç kaydı","Baseline record")} {run.manifest.initialSource}</p>
          <p>{say("Tarla kapasitesi","Field capacity")} {number(config.soil.fieldCapacity*100)}% · {say("Solma noktası","Wilting point")} {number(config.soil.wiltingPoint*100)}% · {say("Verim","Application efficiency")} {number(config.efficiency*100)}%</p>
        </details>
        <details><summary>{say("Saha ölçümüyle karşılaştır","Compare with field readings")}</summary>
          {!!run.outcomeHistory?.length&&<p>{run.outcomeHistory.length} {say("arşivlenmiş değerlendirme","archived assessments")}</p>}
          {run.outcomes?.filter(row=>row.option===option.key).map(row=><p key={row.day}>{day(row.day)} · {say("Hesap","Model")} {number(row.predictedMm)} mm · {say("Ölçüm","Reading")} {number(row.observedMm)} mm · {say("Hata","Error")} {number(row.errorMm)} mm</p>)}
          {!run.outcomes?.some(row=>row.option===option.key)&&<p>{say("Uygulama günleri ve tam kök profili eşleştiğinde hata burada görünür.","Errors appear after the applied schedule and a complete root profile can be matched.")}</p>}
        </details>
      </>}
      <button className="dynamic-button" onClick={()=>onNavigate("assistant",fieldId,{assistantContext:{screen:page,twinRun:run.id},
        question:say("Bu koşumdaki seçenekleri, maliyet farkını ve önerinin gerekçesini açıkla.","Explain the options, cost difference and recommendation in this run.")})}>{say("Filiz’e sor","Ask Filiz")} <ArrowUpRight size={15}/></button>
      <button className="dynamic-button" onClick={()=>onExport("agromax-dinamik-ikiz-"+run.id+".json",run)}>{say("Kaynaklı koşumu indir","Download run with sources")}</button>
    </>}
    {page==="twin"&&<button className="dynamic-button" onClick={()=>onNavigate("intelligence",fieldId,{metric:"crop-profile"})}>
      {say("Ölçümlü bölge ikizlerini aç","Open measured zone twins")} <ArrowUpRight size={15}/></button>}
    {page!=="scenarios"&&source?.state==="ready"&&<button className="dynamic-button" onClick={()=>onNavigate("scenarios",fieldId,
      run?{metric:"dynamic-twin",analysis:run.id}:{})}>{say("Yeni senaryo hesapla","Calculate a new scenario")} <ArrowUpRight size={15}/></button>}
    {page==="scenarios"&&canWrite&&source?.state==="ready"&&<form className="dynamic-form" onSubmit={calculate} key={source.report}>
      <h3><SlidersHorizontal size={19}/> {say("Planı ve çalışma sınırlarını ayarla","Set the plan and constraints")}</h3>
      <div className="dynamic-inputs">
        <label>{say("Süre","Horizon")}<select value={horizon} onChange={e=>setHorizon(Number(e.target.value))}>{[3,5,7].map(n=><option key={n} value={n}>{n} {say("gün","days")}</option>)}</select></label>
        <label>{say("Önceliğin","Priority")}<select name="goal"><option value="protect_crop">{say("Stresi azalt","Reduce stress")}</option><option value="save_water">{say("Suyu koru","Save water")}</option><option value="save_money">{say("Maliyeti düşür","Reduce costs")}</option></select></label>
        {numberInput("depth",say("Denenecek miktar (mm)","Irrigation depth (mm)"),{max:100,value:20,required:true})}
        {numberInput("efficiency",say("Uygulama verimi (%)","System efficiency (%)"),{min:1,max:100,step:1,value:Math.round(source.efficiency*100),required:true})}
        {numberInput("waterLimit",say("Su kotası (m³)","Water quota (m³)"),{max:100000000})}
        {numberInput("budget",say("Bütçe (₺)","Budget (TRY)"),{max:10000000000,step:.01})}
      </div>
      <details><summary>{say("Takvim, pompa ve hava varsayımları","Schedule, pump and weather assumptions")}</summary>
        <div className="dynamic-inputs">
          {numberInput("dry",say("Kuru durumda yağış azalması (%)","Dry case rain reduction (%)"),{max:100,value:30,step:1,required:true})}
          {numberInput("wet",say("Yağışlı durumda yağış artışı (%)","Wet case rain increase (%)"),{max:80,value:25,step:1,required:true})}
          {numberInput("et",say("Su talebi değişimi (%)","Water demand variation (%)"),{max:25,value:10,step:1,required:true})}
          {numberInput("price",say("Fiyat değişimi (%)","Price variation (%)"),{max:50,value:10,step:1,required:true})}
          {numberInput("stressLimit",say("Azami stres günü","Maximum stress days"),{max:horizon,step:1})}
          {numberInput("timeLimit",say("Günlük pompa sınırı (dk)","Daily pump limit (min)"),{min:1,max:1440,step:1})}
          {["baseline","manual"].flatMap(key=>[0,1].map(i=><div key={key+i}><label>{title(key)} · {say("Uygulama günü","Application date")} {i+1}<input name={key+"Day"+i} type="date"/></label>
            {numberInput(key+"Depth"+i,say("Miktar (mm)","Depth (mm)"),{max:100,value:0})}</div>))}
        </div>
        <label className="dynamic-check"><input name="restrict" type="checkbox"/> {say("Uygulama günlerini sınırla","Restrict application dates")}</label>
        <div className="dynamic-days">{Array.from({length:horizon},(_,i)=><label className="dynamic-check" key={i}><input type="checkbox" name="accessDay" value={i} defaultChecked/> {i+1}. {say("gün","day")}</label>)}</div>
      </details>
      <details><summary>{say("Su, elektrik ve işçilik tarifesi","Water, energy and labor tariff")}</summary>
        <label className="dynamic-check"><input type="checkbox" checked={rates} onChange={e=>setRates(e.target.checked)}/> {say("Kendi tarifemle hesapla","Use my tariff")}</label>
        {rates&&<div className="dynamic-inputs">{fields.map(([key,a,b])=><div key={key}>{numberInput(key,say(a,b),
          {min:key==="flow"?.001:0,max:{flow:2000,power:150,people:30,minutes:240,setup:100000}[key]??10000,step:["people","minutes"].includes(key)?1:["power","flow"].includes(key)?.001:.01,value:key==="flow"?10:0,required:true})}</div>)}</div>}
      </details>
      <button className="dynamic-button dynamic-primary" disabled={busy}>{busy?say("Hesaplanıyor…","Calculating…"):say("Seçenekleri hesapla ve kaydet","Calculate and save options")}</button>
    </form>}
  </section>;
}
