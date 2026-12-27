import { currencyFormatter } from "../../i18n/currency.js";
import {canShowDesktopDemoArchive} from "./desktopDemoArchive.js";
import { useEffect,useState } from "react";
import { api,apiBinary } from "../../api";
import { getLocale } from "../../i18n/locale";
import "./season-finance.css";

const t=(tr,en)=>getLocale()==="tr"?tr:en;
const day=(date,offset)=>new Date(Date.parse(date)+offset*86400000).toISOString().slice(0,10);
const number=new Intl.NumberFormat("tr",{maximumFractionDigits:2});
const pct=n=>n==null?"—":new Intl.NumberFormat(getLocale(),{style:"percent",maximumFractionDigits:1}).format(n);
const assumptions=[
  ["startQuotaM3","Su kotası · m³","Water quota · m³",700,0,100000000,1],
  ["quotaChance","Kota kesintisi olasılığı · %","Quota cut probability · %",40,0,100,1],
  ["maxQuotaCut","En büyük kota kesintisi · %","Maximum quota cut · %",40,0,100,1],
  ["heatChance","Sıcak dalgası olasılığı · %","Heat-wave probability · %",40,0,100,1],
  ["maxHeatC","Sıcaklık artışı · °C","Temperature increase · °C",7,0,12,.1],
  ["heatDays","Sıcak dalgası süresi · gün","Heat-wave duration · days",7,1,21,1],
  ["fromDayHeatC","Sıcak gün eşiği · günlük ortalama °C","Hot-day threshold · mean °C",28,15,45,.1],
  ["rainChance","Yağış kayması olasılığı · %","Rain-shift probability · %",50,0,100,1],
  ["maxRainShift","Yağış kayması · ± gün","Rain shift · ± days",8,0,21,1],
  ["rainChange","Yağış miktarı değişimi · ± %","Rainfall amount change · ± %",25,0,100,1],
  ["inputChange","Girdi fiyatı değişimi · ± %","Input price change · ± %",25,0,100,1],
  ["priceChange","Ürün fiyatı değişimi · ± %","Crop price change · ± %",25,0,100,1],
  ["waterSensitivity","Verimin su açığına duyarlılığı · %","Yield sensitivity to water deficit · %",75,0,150,1],
  ["heatSensitivity","Sıcak gün başına verim duyarlılığı · %","Yield sensitivity per hot day · %",2,0,10,.1],
  ["cutoffRainMm","Kritik evre yağış tetik eşiği · mm","Critical-stage rain threshold · mm",20,0,1000,.1],
];

function Options({items,render}){
  return items.map(item=><option key={item.id} value={item.id}>{render(item)}</option>);
}

function Chart({result,money}){
  const [index,setIndex]=useState(result.robust??result.strategies[0].index);
  const row=result.strategies.find(strategy=>strategy.index===index)??result.strategies[0];
  const peak=Math.max(...row.histogram,1);
  const [bin,setBin]=useState(0);
  const currentBin=result.bins[Math.min(bin,result.bins.length-1)];
  return <section className="season-sheet" aria-label={t("Kâr ve zarar dağılımı","Profit and loss distribution")}>
    <header className="season-sheet-title"><h2>{t("Kâr ve zarar dağılımı","Profit and loss distribution")}</h2>
      <label>{t("Grafikteki strateji","Chart strategy")}<select value={row.index} onChange={event=>setIndex(Number(event.target.value))}>
        {result.strategies.map(item=><option key={item.index} value={item.index}>{item.name}</option>)}</select></label></header>
    <dl className="season-quantiles">{[["p10",t("Düşük","Low")],["p50",t("Ortanca","Median")],["p90",t("Yüksek","High")]].map(([code,label])=>
      <div key={code}><dt>{code.toUpperCase()} · {label}</dt><dd>{money(row[code])}</dd></div>)}</dl>
    <div className="os27-quantile-range" role="img" aria-label={t("Kâr aralığı","Profit range")+" · P10 "+money(row.p10)+" · P50 "+money(row.p50)+" · P90 "+money(row.p90)}>
      <div className="os27-quantile-track"><i style={{left:100*(row.p50-row.p10)/Math.max(1,row.p90-row.p10)+"%"}}/></div>
      <div><span>P10 · {money(row.p10)}</span><span>P50 · {money(row.p50)}</span><span>P90 · {money(row.p90)}</span></div>
    </div>
    <div className="season-hist" aria-label="Senaryo dağılım grafiği" style={{"--season-bins":result.bins.length}}>{row.histogram.map((count,i)=>
      <div key={i} onPointerEnter={()=>setBin(i)} title={money(result.bins[i].fromMinor)+" · "+count} style={{height:100*count/peak+"%",outline:i===bin?"2px solid #12464b":undefined}}/>)}</div>
    <div className="season-axis"><span>{money(result.bins[0].fromMinor)}</span><span>{money(result.bins.at(-1).throughMinor)}</span></div>
    <label className="la-hist-readout">Dağılım aralığını incele<input type="range" aria-label="Kâr dağılım aralığı" min="0" max={result.bins.length-1} value={Math.min(bin,result.bins.length-1)} onChange={e=>setBin(+e.target.value)}/><strong>{money(currentBin.fromMinor)} – {money(currentBin.throughMinor)} · {row.histogram[bin]??0} senaryo</strong></label>
    <details><summary>{t("Dağılım tablosu","Distribution table")}</summary><table><thead><tr>
      <th>{t("Aralık başlangıcı","Bin start")}</th><th>{t("Bir sonraki sınır","Next edge")}</th><th>{t("Senaryo","Scenarios")}</th>
      </tr></thead><tbody>{row.histogram.map((count,i)=><tr key={i}><td>{money(result.bins[i].fromMinor)}</td>
        <td>{money(result.bins[i].throughMinor)}</td><td>{count}</td></tr>)}</tbody></table></details>
  </section>;
}

function Result({record,pending,save,verified,open,archive}){
  const {manifest:m,result:r}=record;
  const money=n=>currencyFormatter(getLocale(), {currency:m.roi.currency,maximumFractionDigits:2}).format(n/100);
  const best=r.strategies.find(item=>item.index===r.robust);
  return <>
    <Chart key={record.id} {...{result:r,money}}/>
    {r.riskReview&&<section className="season-sheet"><h2>Saha kanıtına bağlı risk incelemesi</h2>{r.riskReview.signals.map(s=><p key={s.metric}>{s.metric} · {s.value} {s.unit} · {s.note}</p>)}{r.riskReview.unknown.map(s=><p key={s}>Eksik: {s}</p>)}{r.riskReview.strategies.map(s=><p key={s.index}>{r.strategies[s.index]?.name} · Simülasyon {s.originalScore} / kanıt inceleme puanı {s.reviewScore}</p>)}</section>}
    <section className="season-sheet"><h2>{t("Stratejilerin dayanıklılığı","Strategy resilience")}</h2>
      <p><strong>{best?best.name:t("Kısıtları yeterince sık sağlayan strateji yok","No strategy consistently meets the constraints")}</strong>
        {" · "}{t("En kötü %10 ortalama kârına göre sıralandı.","Ranked by average profit in the worst 10%.")}</p>
      <div className="season-table"><table><thead><tr>
        {[t("Strateji","Strategy"),"P10","P50","P90",t("Zarar","Loss"),t("Kritik su stresi","Critical water stress"),
          t("Ortanca su","Median water"),t("Kısıt ihlali","Constraint breach"),t("Risk / 100","Risk / 100")].map(name=><th key={name}>{name}</th>)}
      </tr></thead><tbody>{r.strategies.map(row=><tr key={row.index}>
        <th scope="row">{row.name}</th><td>{money(row.p10)}</td><td>{money(row.p50)}</td><td>{money(row.p90)}</td>
        <td>{pct(row.loss)}</td><td>{pct(row.criticalStress)}</td><td>{number.format(row.medianWaterM3)} m³</td><td>{pct(row.constraintRisk)}</td><td>{row.risk.score}</td>
      </tr>)}</tbody></table></div>
      <details><summary>{t("Evre riski ve puan bileşenleri","Stage risks and score components")}</summary>
        <ul>{r.strategies.map(row=><li key={row.index}><strong>{row.name}</strong>{" · "}
          {t("Önce / kritik evre / sonra","Before / critical phase / after")} {pct(row.earlyStress)} / {pct(row.criticalStress)} / {pct(row.lateStress)}
          {" · "}{t("Risk puanları","Risk points")} {row.risk.points.loss} + {row.risk.points.criticalStress} + {row.risk.points.constraints}
          {" · "}{t("Referansa göre ortanca fark","Median paired change")} {money(row.deltaP50)}</li>)}</ul></details>
      <p>{t("Risk puanı 50 zarar, 30 kritik stres ve 20 kısıt ihlali ağırlığıyla hesaplanır. Örneklenen koşullara bağlıdır.",
        "The score weights loss 50, critical stress 30 and constraint breach 20. It is conditional on the sampled assumptions.")}</p>
    </section>
    <section className="season-sheet" aria-label={t("Finans ve sigorta kanıt paketi","Finance and insurance evidence package")}>
      <header className="season-sheet-title"><h2>{t("Finans ve sigorta kanıt paketi","Finance and insurance evidence package")}</h2>
        {!!archive.length&&<select aria-label={t("Kayıtlı sezon","Saved season")} value={record.id} onChange={event=>open(event.target.value)}>
          {!archive.some(row=>row.id===record.id)&&<option value={record.id}>{m.selection.seed}</option>}
          {archive.map(row=><option key={row.id} value={row.id}>{new Date(row.createdAt).toLocaleString(getLocale())}</option>)}
        </select>}</header>
      <p>{m.selection.critical.label} · {m.selection.critical.from} — {m.selection.critical.through} · seed {m.selection.seed}</p>
      <p>{t("Yağış eşiği","Rainfall threshold")} {r.climate.rainIndex.thresholdMm} mm · {t("Senaryolarda","In scenarios")} {pct(r.climate.rainIndex.simulatedRate)}
        {" · "}{t("Kritik evrede sıcak gün görülen senaryolar","Scenarios with a hot day in the critical phase")} {pct(r.climate.heatInCritical)}</p>
      <p>{r.climate.rainIndex.observed?
        t("Kayıtlı ölçümlerde toplam ","Recorded measurements total ")+r.climate.rainIndex.observed.mm+" mm":
        t("Kritik evrede kesintisiz kayıtlı yağış ölçümü yok.","No continuous recorded rainfall observations for the critical phase.")}</p>
      <p>{t("Kanıt kapsamı","Evidence coverage")} <strong>{r.evidence.coverageScore}/100</strong>
        {" · "}{t("Kaynak","Sources")} {r.evidence.coveragePoints.sources} / {t("Yağış","Rainfall")} {r.evidence.coveragePoints.rainfall}
        {" / "}{t("Kök profili","Root profiles")} {r.evidence.coveragePoints.rootProfiles}</p>
      <p>{t("Saha ölçümü eşleşmesi","Matched field observations")} · {r.evidence.matches}{r.evidence.limited?" +":""}
        {" · "}{m.hybrid?t("Yerel hibrit aday · gölge","Local hybrid candidate · shadow"):t("FAO-56 fizik referansı","FAO-56 physical reference")}</p>
      {!!m.matches.length&&<details><summary>{t("Saha doğrulama geçmişi","Field validation history")}</summary>
        <ul>{m.matches.map(row=><li key={row.id}>{row.date} · {row.observedMm} mm · {row.horizon} {t("gün","days")} · {row.measurement.slice(0,8)}</li>)}</ul></details>}
      <p>{t("Eşik, zarar tespiti veya ödeme kararı vermez. Risk puanı kredi onayı değildir.",
        "The threshold establishes neither loss nor payment. The risk score does not establish credit approval.")}</p>
      <div className="season-actions">
        <button disabled={pending} type="button" className="secondary" onClick={()=>save("verify")}>{t("Yeniden çalıştır ve doğrula","Replay and verify")}</button>
        <button disabled={pending} type="button" className="secondary" onClick={()=>save("pdf")}>{t("PDF indir","Download PDF")}</button>
        <button disabled={pending} type="button" className="secondary" onClick={()=>save("json")}>{t("JSON indir","Download JSON")}</button>
      </div>
      {verified&&<p role="status">{t("Sonuç yeniden üretildi","Result reproduced")} <code>{verified}</code></p>}
    </section>
  </>;
}

function SeasonField({field,onNavigate}){
  const root="v1/fields/"+field.id+"/season-finance";
  const [data,setData]=useState(null),[model,setModel]=useState(""),[economy,setEconomy]=useState("");
  const [record,setRecord]=useState(null),[pending,setPending]=useState(false),[verified,setVerified]=useState("");
  const [error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    api(root,undefined,"GET",{signal:controller.signal}).then(async value=>{
      if(controller.signal.aborted)return;
      setData(value);
      const latest=value.archive.find(row=>row.geometry===value.geometry);
      if(latest){
        const response=await api(root+"/"+latest.id,undefined,"GET",{signal:controller.signal});
        if(!controller.signal.aborted)setRecord(response.record);
      }
    })
      .catch(cause=>{if(!controller.signal.aborted)setError(cause.message);});
    return ()=>controller.abort();
  },[root]);
  const water=data?.waters.find(row=>row.id===model)??data?.waters[0];
  const roi=data?.roi.filter(row=>row.period?.from<=water?.from&&row.period?.through>=water?.through)??[];
  const selected=roi.find(row=>row.id===economy)??roi[0];
  async function work(operation){
    setError("");setPending(true);
    try{await operation();}catch(cause){setError(cause.message);}
    finally{setPending(false);}
  }
  const open=id=>work(async()=>{
    const response=await api(root+"/"+id);
    setRecord(response.record);setVerified("");
  });
  async function run(event){
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const dataPoints=Object.fromEntries(assumptions.map(([name,tr])=>[name,Number(form.get(name))/(tr.includes("%")?100:1)]));
    await work(async()=>{
      if(form.getAll("strategy").length<2||form.getAll("strategy").length>4)throw new Error(t("İki ile dört takvim seç.","Select two to four schedules."));
      const answer=await api(root,{geometry:data.geometry,water:water.id,roi:selected.id,roiOption:Number(form.get("option")),
        seed:Number(form.get("seed")),trials:Number(form.get("trials")),
        critical:{label:form.get("label"),from:form.get("from"),through:form.get("through")},
        hybrid:form.get("hybrid")||undefined,rainEvidence:form.get("rainEvidence")||undefined,
        strategies:form.getAll("strategy").map(Number),...dataPoints,evidencePermission:form.has("permission")},"POST");
      setRecord(answer.record);setVerified("");
      if(!data.archive.some(row=>row.id===answer.record.id))setData(value=>({...value,archive:[answer.record,...value.archive]}));
    });
  }
  const save=format=>work(async()=>{
    if(format==="verify"){
      const response=await api(root+"/"+record.id+"/verify");
      if(!response.valid)throw new Error(t("Sonuç doğrulanamadı.","The result could not be verified."));
      setVerified(response.digest);return;
    }
    const blob=await apiBinary(root+"/"+record.id+"/export?format="+format+"&locale="+getLocale());
    const link=document.createElement("a");link.href=URL.createObjectURL(blob);link.download="agromax-season-"+record.id+"."+format;
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  });
  return <>
    {error&&<p role="alert" className="season-sheet">{error}</p>}
    {!data&&!error&&<p role="status">{t("Sezon kaynakları yükleniyor…","Loading season sources…")}</p>}
    {record&&<Result {...{record,pending,save,verified,open}} archive={data?.archive??[]}/>}
    {data&&<section className="season-sheet"><header className="season-sheet-title"><h2>{t("Senaryo parametreleri","Scenario parameters")}</h2>
      {!!data.archive.length&&!record&&<label>{t("Kayıtlı çalışma","Saved run")}<select value="" onChange={event=>open(event.target.value)}>
        <option value="">{t("Çalışma seç","Select run")}</option>{data.archive.map(row=><option key={row.id} value={row.id}>
          {new Date(row.createdAt).toLocaleString(getLocale())}{row.geometry!==data.geometry?" · "+t("Eski sınır","Old boundary"):""}</option>)}
      </select></label>}</header>
      {!water&&<p>{t("Bu parsel için en az 30 günlük kayıtlı FAO-56 su dengesi gerekli.","This parcel needs a saved FAO-56 record of at least 30 days.")}</p>}
      {!!water&&<div className="season-grid">
        <label>{t("Su dengesi kaydı","Water balance record")}<select value={water.id} onChange={event=>{setModel(event.target.value);setEconomy("");}}>
          <Options items={data.waters} render={row=>row.from+" – "+row.through+" · "+row.days+" "+t("gün","days")}/></select></label>
        {selected&&<label>{t("2C kârlılık raporu","2C profitability report")}<select value={selected.id} onChange={event=>setEconomy(event.target.value)}>
          <Options items={roi} render={row=>row.period.from+" – "+row.period.through+" · "+row.currency}/></select></label>}
      </div>}
      <div className="season-actions">
        {!water&&<button type="button" className="secondary" onClick={()=>onNavigate("twin",field.id)}>{t("Dijital İkiz’i aç","Open Digital Twin")}</button>}
        {water&&!selected&&<button type="button" className="secondary" onClick={()=>onNavigate("impact",field.id,{view:"roi"})}>
          {t("Aynı dönemi kapsayan parsel 2C raporunu hazırla","Prepare a parcel-wide 2C report covering the same period")}</button>}
      </div>
      {water&&selected&&data.canRun&&<form key={water.id+":"+selected.id} onSubmit={run}>
        <div className="season-grid">
          <label>{t("2C maliyet ve verim referansı","2C cost and yield reference")}<select name="option">
            {selected.options.map((label,i)=><option key={i} value={i}>{label}</option>)}</select></label>
          <label>{t("Tohum değeri","Seed")}<input name="seed" type="number" min={0} max={4294967295} required defaultValue={3301}/></label>
          <label>{t("Senaryo sayısı","Number of scenarios")}<input name="trials" type="number" min={1000} max={3000} step={1} required defaultValue={1200}/></label>
          <label>{t("Kritik evrenin adı","Critical stage name")}<input name="label" required minLength={3} maxLength={60} defaultValue={t("Çiçeklenme","Flowering")}/></label>
          <label>{t("Kritik evre başlangıcı","Critical stage start")}<input name="from" required type="date" min={water.from} max={water.through} defaultValue={day(water.from,Math.floor(water.days*.5))}/></label>
          <label>{t("Kritik evre sonu","Critical stage end")}<input name="through" required type="date" min={water.from} max={water.through} defaultValue={day(water.from,Math.min(water.days-1,Math.floor(water.days*.5)+12))}/></label>
          {!!data.hybrid.length&&<label>{t("Yerel hibrit aday","Local hybrid candidate")}<select name="hybrid"><option value="">{t("FAO-56 referansı","FAO-56 reference")}</option>
            <Options items={data.hybrid} render={row=>row.day+" · "+row.id.slice(0,8)}/></select></label>}
          {!!data.rainfall.length&&<label>{t("Kayıtlı yağış kanıtı","Recorded rainfall evidence")}<select name="rainEvidence"><option value="">—</option>
            <Options items={data.rainfall} render={row=>row.source+" · "+row.day}/></select></label>}
        </div>
        <fieldset className="season-checks"><legend>{t("Karşılaştırılacak sulama takvimleri","Irrigation schedules to compare")}</legend>
          {water.strategies.map((name,i)=><label key={i}><input name="strategy" type="checkbox" value={i} defaultChecked={i<2}/> {name}</label>)}
        </fieldset>
        <details><summary>{t("Su, hava ve piyasa varsayımları","Water, weather and market assumptions")}</summary>
          <div className="season-grid">{assumptions.map(([name,tr,en,value,min,max,step])=><label key={name}>{t(tr,en)}
            <input name={name} type="number" required defaultValue={value} {...{min,max,step}}/></label>)}</div></details>
        <label className="season-permit"><input name="permission" type="checkbox" required/>
          {t("Kaynak kayıtların finans kanıt paketinde kullanılmasına izin veriyorum.","I approve using these source records in the finance evidence package.")}</label>
        <button className="primary" disabled={pending}>{pending?t("Çalışıyor…","Running…"):t("Sezonu simüle et","Simulate season")}</button>
      </form>}
    </section>}
  </>;
}
export default function SeasonFinance({fields,location,onNavigate}){
  const options=fields.filter(field=>field.geometry&&(!field.demo || canShowDesktopDemoArchive()));
  const field=options.find(item=>item.id===location.field)??(!location.field?options[0]:null);
  return <div className="season-finance">
    <header className="season-finance-hero"><div><h1>{t("Sezon Simülatörü ve Finans Kanıt Merkezi","Season Simulator and Finance Evidence Center")}</h1>
      <p>{t("Aynı hava ve piyasa koşullarında sulama takvimlerini karşılaştır.","Compare irrigation schedules under the same weather and market draws.")}</p></div>
    </header>
    {field?<SeasonField key={field.id} {...{field,onNavigate}}/>:<p>{t("Sınırı kayıtlı bir parsel gerekli.","A parcel with a saved boundary is required.")}</p>}
  </div>;
}
