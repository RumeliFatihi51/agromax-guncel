import ChoiceRail from "../../components/ui/ChoiceRail";
import {Waterfall,Donut} from "../../components/ui/BodyVisuals";
import { currencyFormatter } from "../../i18n/currency.js";
import { useEffect, useState } from "react";
import { ArrowUpRight, ChartNoAxesColumnIncreasing, Download, Droplets, Leaf, Plus, RotateCcw, Trash2 } from "lucide-react";
import { api, apiBinary } from "../../api";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import { getLocale } from "../../i18n/locale";
import "./roi-mrv.css";

const text=(tr,en)=>getLocale()==="tr"?tr:en;
const number=value=>Number.isFinite(value)?new Intl.NumberFormat(getLocale(),{maximumFractionDigits:3}).format(value):"—";
const money=(v,currency)=>Number.isFinite(v)?currencyFormatter(getLocale(), {currency}).format(v/100):"—";
const input=(data,key)=>String(data.get(key)??"").trim();
const numeric=(data,key)=>input(data,key)===""?null:Number(input(data,key));
const cents=(data,key)=>numeric(data,key)===null?null:Math.round(numeric(data,key)*100);
const levels=[["Düşük","Low"],["Orta","Central"],["Yüksek","High"]];
const rates=[
  ["waterMinorM3","Uygulanan su / m³","Applied water / m³"],
  ["nitrogenMinorKg","Besin maddesi fiyatı / kg N","Nutrient price / kg N"],
  ["electricityMinorKwh","Elektrik / kWh","Electricity / kWh"],
  ["dieselMinorL","Motorin / L","Diesel / L"],
];
const doses=[
  ["appliedM3Ha","Uygulanan su (m³/ha)","Applied water (m³/ha)"],
  ["nitrogenKgHa","Elementel azot (kg N/ha)","Elemental nitrogen (kg N/ha)"],
  ["electricityKwhHa","Elektrik (kWh/ha)","Electricity (kWh/ha)"],
  ["dieselLHa","Motorin (L/ha)","Diesel (L/ha)"],
  ["otherMinorHa","Diğer maliyet / ha","Other costs / ha"],
];
const limits=[
  ["appliedM3","Toplam su sınırı (m³)","Applied water cap (m³)","water"],
  ["nitrogenKg","Toplam azot sınırı (kg N)","Nitrogen cap (kg N)","nitrogen"],
  ["budgetMinor","Toplam bütçe sınırı","Budget cap","budget"],
  ["electricityKwh","Toplam elektrik sınırı (kWh)","Electricity cap (kWh)","electricity"],
  ["minimumYieldKgHa","En düşük hasat (kg/ha)","Minimum output (kg/ha)","yield_floor"],
];
const observations=[
  ["withdrawal","Sayaçtan çekilen su (m³)","Metered withdrawal (m³)"],
  ["applied","Tarlaya uygulanan su (m³)","Water applied (m³)"],
  ["output","Bölgeden satılabilir hasat (kg)","Saleable zone harvest (kg)"],
  ["fertilizerN","Uygulanan elementel azot (kg N)","Elemental nitrogen applied (kg N)"],
  ["electricity","Kullanılan elektrik (kWh)","Electricity consumed (kWh)"],
  ["diesel","Kullanılan motorin (L)","Diesel consumed (L)"],
];
const emissionFactors=[
  ["grid","Elektrik (kg CO₂e/kWh)","Electricity (kg CO₂e/kWh)"],
  ["diesel","Dizel (kg CO₂e/L)","Diesel (kg CO₂e/L)"],
  ["upstreamN","Gübre üretimi (kg CO₂e/kg N)","Fertilizer production (kg CO₂e/kg N)"],
  ["directN","Doğrudan N₂O (kg N₂O-N/kg N)","Direct N₂O (kg N₂O-N/kg N)"],
  ["gwp","N₂O GWP100 (kg CO₂e/kg N₂O)","N₂O GWP100 (kg CO₂e/kg N₂O)"],
];

function Num({name,title,required=false,step=".001",min=0,defaultValue}) {
  return <label>{title}<input type="number" name={name} min={min} step={step} required={required} defaultValue={defaultValue}/></label>;
}
function Source({name,title=text("Belge veya kaynak","Document or source"),required=false}) {
  return <label>{title}<input name={name} minLength={5} maxLength={220} required={required}/></label>;
}

function RoiForm({options,add,remove,currency}) {
  return <>
    <fieldset><legend>{text("Fiyat ve maliyet dayanakları","Prices and cost basis")}</legend>
      <div className="rm-grid">
        {levels.map(([tr,en],i)=><Num key={tr} title={text(tr+" satış fiyatı ("+currency+"/kg)",en+" price ("+currency+"/kg)")} name={"price"+i} required step=".01"/>)}
        <Source name="priceSource" title={text("Satış fiyatı kaynağı","Sale price source")} required/>
        {rates.map(([id,tr,en])=><Num key={id} name={id} title={text(tr,en)+" · "+currency} step=".01" required/>)}
        <Source name="rateSource" title={text("Tarife ve girdi fiyatı kaynağı","Tariff and input price source")} required/>
      </div></fieldset>
    <fieldset><legend>{text("Su, bütçe ve girdi sınırları","Water, budget and input limits")}</legend>
      <div className="rm-grid">{limits.map(([id,tr,en])=><Num key={id} name={id} title={text(tr,en)} step={id==="budgetMinor"?".01":".001"}/>)}</div>
    </fieldset>
    {options.map((key,index)=><fieldset className="rm-option" key={key}>
      <legend>{index===0?text("Baz plan","Baseline"):text("Alternatif "+index,"Alternative "+index)}</legend>
      <div className="rm-grid">
        <label>{text("Plan adı","Plan name")}<input name={key+"name"} required minLength={2} maxLength={75}
          defaultValue={index===0?text("Mevcut plan","Current plan"):""}/></label>
        {doses.map(([id,tr,en])=><Num key={id} name={key+id} title={text(tr,en)} step={id==="otherMinorHa"?".01":".001"} required/>)}
        {levels.map(([tr,en],i)=><Num key={tr} name={key+"yield"+i} title={text(tr+" hasat (kg/ha)",en+" output (kg/ha)")} required/>)}
        <Source name={key+"evidence"} title={text("Verim aralığı ve girdi dayanağı","Yield range and inputs basis")} required/>
      </div>
      {index>1&&<button type="button" className="text-button" onClick={()=>remove(key)}><Trash2 size={15}/> {text("Alternatifi kaldır","Remove option")}</button>}
    </fieldset>)}
    {options.length<12&&<button type="button" className="secondary" onClick={add}><Plus size={15}/> {text("Alternatif ekle","Add option")}</button>}
  </>;
}

function MrvForm() {
  return <>
    <fieldset><legend>{text("Gerçekleşen ölçümler","Recorded measurements")}</legend>
      <p>{text("Elindeki ölçümleri gir. Belgelenmiş sıfır değerleri kaydet. Tarlaya uygulanan su için tamamlanan Reçete kayıtlarını kullanabilirsin.",
        "Add recorded measurements, including documented zeroes. Completed prescription records can supply applied water.")}</p>
      <div className="rm-pairs">{observations.map(([key,tr,en])=><div key={key}>
        <Num name={key} title={text(tr,en)}/><Source name={key+"Source"} title={text("Kaynak · "+tr,"Source · "+en)}/>
      </div>)}</div>
      <label className="rm-check workflow-confirm"><input type="checkbox" name="register"/>
        {text("Seçili bölge ve dönemdeki Reçete gerçekleşmeleri sulama kayıtlarının tamamını kapsıyor.",
          "Prescription outcomes cover all irrigation records for this zone and period.")}</label>
    </fieldset>
    <details><summary>{text("Sayaçla ölçülen baz dönemi karşılaştır","Compare a metered baseline period")}</summary>
      <div className="rm-grid"><Num name="baseline" title={text("Baz dönemde çekilen su (m³)","Baseline withdrawal (m³)")}/>
        <label>{text("Baz başlangıcı","Baseline start")}<input name="baselineFrom" type="date"/></label>
        <label>{text("Baz bitişi","Baseline end")}<input name="baselineThrough" type="date"/></label>
        <Source name="baselineSource" title={text("Sayaç kaynağı","Meter source")}/></div>
    </details>
    <details><summary>{text("Emisyon katsayıları","Emission factors")}</summary>
      <p>{text("Her katsayı için kullanılan yayımlanmış kaynak ve sürümü gir.", "Enter the published source and version for each factor.")}</p>
      {emissionFactors.map(([key,tr,en])=><div className="rm-grid rm-factor" key={key}>
        <Num name={"ef"+key} title={text(tr,en)} step=".000001"/>
        <Source name={"ef"+key+"Source"} title={text(tr+" kaynağı",en+" source")}/>
        <Source name={"ef"+key+"Version"} title={text(tr+" sürümü",en+" version")}/></div>)}
    </details>
    <details><summary>{text("Eşlenik toprak karbonu ölçümü","Paired soil carbon measurements")}</summary>
      <p>{text("Aynı örnekleme tasarımını, laboratuvar yöntemini ve derinliği kullan.", "Use the same sampling design, laboratory method and depth.")}</p>
      {[0,1].map(i=><fieldset key={i}><legend>{i?text("Son ölçüm","Latest measurement"):text("Baz ölçüm","Baseline measurement")}</legend>
        <div className="rm-grid">
          <label>{text("Örnekleme tarihi","Sampling date")}<input name={"soilDate"+i} type="date"/></label>
          <Num name={"soilC"+i} title={text("Organik C (%)","Organic C (%)")}/>
          <Num name={"soilDensity"+i} title={text("Hacim ağırlığı (g/cm³)","Bulk density (g/cm³)")}/>
          <Num name={"soilCoarse"+i} title={text("İri parça hacmi (%)","Coarse fragment volume (%)")}/>
          <Num name={"soilDepth"+i} title={text("Derinlik (cm)","Depth (cm)")}/>
          <Num name={"soilSamples"+i} title={text("Örnek adedi","Sample count")} step="1"/>
          <Source name={"soilDesign"+i} title={text("Örnekleme tasarımı","Sampling design")}/>
          <Source name={"soilMethod"+i} title={text("Laboratuvar yöntemi","Laboratory method")}/>
          <Source name={"soilSource"+i} title={text("Laboratuvar raporu","Laboratory report")}/>
        </div>
      </fieldset>)}
    </details>
  </>;
}

function makeRequest(data,mode,options) {
  if(mode==="roi") {
    const optionsData=options.map(key=>({
      name:input(data,key+"name"),evidence:input(data,key+"evidence"),
      ...Object.fromEntries(doses.map(([id])=>[id,id==="otherMinorHa"?cents(data,key+id):numeric(data,key+id)])),
      yieldKgHa:levels.map((_,i)=>numeric(data,key+"yield"+i)),
    }));
    return {kind:"roi",priceMinorKg:levels.map((_,i)=>cents(data,"price"+i)),priceSource:input(data,"priceSource"),
      rates:{...Object.fromEntries(rates.map(([id])=>[id,cents(data,id)])),source:input(data,"rateSource")},
      limits:Object.fromEntries(limits.map(([id])=>[id,id==="budgetMinor"?cents(data,id):numeric(data,id)])),options:optionsData};
  }
  const value=(key)=>numeric(data,key);
  const carbon=[0,1].some(i=>["Date","C","Density","Coarse","Depth","Samples","Design","Method","Source"].some(key=>input(data,"soil"+key+i)))?
    [0,1].map(i=>({day:input(data,"soilDate"+i),concentrationPercent:value("soilC"+i),bulkDensity:value("soilDensity"+i),
      coarsePercent:value("soilCoarse"+i),depthCm:value("soilDepth"+i),samples:value("soilSamples"+i),
      design:input(data,"soilDesign"+i),labMethod:input(data,"soilMethod"+i),source:input(data,"soilSource"+i)})):null;
  return {kind:"mrv",actual:Object.fromEntries(observations.map(([key])=>[key,
    value(key)===null?null:{value:value(key),source:input(data,key+"Source")}])),
    baseline:value("baseline")===null?null:{value:value("baseline"),source:input(data,"baselineSource"),
      period:{from:input(data,"baselineFrom"),through:input(data,"baselineThrough")}},
    factors:Object.fromEntries(emissionFactors.map(([key])=>[key,value("ef"+key)===null?null:
      {value:value("ef"+key),source:input(data,"ef"+key+"Source"),version:input(data,"ef"+key+"Version")} ])),
    carbon,application:data.has("register")?"closed_register":"context"};
}

const table=(head,rows)=><div className="rm-scroll"><table><thead><tr>{head.map((value,i)=><th scope="col" key={i}>{value}</th>)}</tr></thead>
  <tbody>{rows.map((row,i)=><tr key={i}>{row.map((value,j)=>j===0?<th scope="row" key={j}>{value}</th>:<td key={j}>{value}</td>)}</tr>)}</tbody></table></div>;

function RoiResult({result,currency}) {
  const chosen=result.recommended===null?null:result.rows[result.recommended];
  return <>
    {result.riskReview&&<details open={result.riskReview.reviewRequired}><summary>Doğrulanmış saha sinyalleri ve gelir duyarlılığı</summary>{result.riskReview.signals.map(s=><p key={s.metric}>{s.metric} · {s.value} {s.unit} · {s.note}</p>)}{result.riskReview.unknown.map(s=><p key={s}>Eksik: {s}</p>)}{result.riskReview.sensitivity?.map(s=><p key={s.index}>{result.rows[s.index]?.name} · Koşullu marj {s.outcomes.map(o=>money(o.marginMinor,currency)).join(" / ")}</p>)}</details>}
    <div className="rm-result-lead"><ChartNoAxesColumnIncreasing size={22}/>
      <div><small>{text("Düşük koşuldaki marja göre","Ranked by downside margin")}</small>
        <h3>{chosen?.name??text("Sınırları karşılayan plan yok","No plan meets all limits")}</h3></div>
      {chosen&&<strong>{money(chosen.outcomes[0].marginMinor,currency)}</strong>}</div>
    {chosen&&Number.isFinite(chosen.outcomes[1]?.marginMinor)&&Number.isFinite(chosen.costMinor)&&<Waterfall start={chosen.outcomes[1].marginMinor+chosen.costMinor} end={chosen.outcomes[1].marginMinor} format={v=>money(v,currency)} label={chosen.name+" · Orta senaryo gelirinden marja"}/>}
    {table([text("Plan","Plan"),text("Maliyet","Cost"),text("Düşük / orta / yüksek marj","Low / central / high margin"),
      text("Orta marj farkı","Central margin change"),"ROI",text("Su / azot","Water / nitrogen"),text("Başa baş fiyatı","Break-even price"),text("Uygunluk","Feasibility")],
      result.rows.map(row=>[row.name,money(row.costMinor,currency),row.outcomes.map(o=>money(o.marginMinor,currency)).join(" / "),
        money(row.deltas[1].marginMinor,currency),row.deltas[1].roiPercent===null?"—":number(row.deltas[1].roiPercent)+"%",
        number(row.inputs.waterM3)+" m³ / "+number(row.inputs.nitrogenKg)+" kg N",money(row.breakEvenMinorKg,currency)+"/kg",
        row.constraints.length?row.constraints.map(code=>{const cap=limits.find(item=>item[3]===code);return text(cap[1],cap[2]);}).join(" · "):
          result.frontier.includes(row.index)?text("Öne çıkan seçenek","Non-dominated option"):text("Uygun","Feasible")]))}
    <p>{text("ROI, baz plana göre ek maliyet pozitif olduğunda hesaplanır. Sonuçlar girilen hasat ve fiyat aralıklarına dayanır.",
      "Incremental ROI applies when added cost is positive. Results use the entered yield and price ranges.")}</p>
  </>;
}

function MrvResult({result,manifest}) {
  const {water,emissions,soil}=result;
  const units=(value,unit)=>value===null?text("Veri eksik","Missing data"):number(value)+" "+unit;
  const cards=[
    [Droplets,"Uygulanan su","Applied water",water.appliedM3,"m³"],
    [Droplets,"Sayaç çekimi","Metered withdrawal",water.withdrawalM3,"m³"],
    [Leaf,"Kapsam içi brüt emisyon","Scoped gross emissions",emissions.grossKgCo2e,"kg CO₂e"],
  ];
  return <>
    <div className="rm-metrics">{cards.map(([Icon,tr,en,value,unit])=><article key={tr}><Icon size={19}/>
      <p>{text(tr,en)}</p><strong>{units(value,unit)}</strong></article>)}</div>
    <section className="la-water-ledger"><h4>Su kayıtları · m³</h4>{[[text("Sayaç çekimi","Metered withdrawal"),water.withdrawalM3],[text("Uygulanan su","Applied water"),water.appliedM3],[text("Model ET","Modeled ET"),water.modelEtM3]].map(([label,v])=><label key={label}>{label} · {units(v,"m³")}{Number.isFinite(v)&&<meter min="0" max={Math.max(1,...[water.withdrawalM3,water.appliedM3,water.modelEtM3].filter(Number.isFinite))} value={v}/>}</label>)}</section>
    <Donut label="Bilinen emisyon kalemleri" items={Object.entries(emissions.terms).map(([key,value])=>({label:({electricity:"Elektrik",diesel:"Motorin",fertilizerSupply:"Gübre üretimi",directN2o:"Doğrudan N₂O"})[key]??key,value}))}/>
    {table([text("Su göstergesi","Water metric"),text("Değer","Value")],[
      [text("Model toplam evapotranspirasyonu","Modeled total evapotranspiration"),units(water.modelEtM3,"m³")],
      [text("Baz döneme göre çekim farkı","Withdrawal difference against baseline"),units(water.baselineDifferenceM3,"m³")],
      [text("Hasat başına çekilen / uygulanan su","Withdrawal / applied water per kg"),units(water.withdrawalM3PerKg,"m³/kg")+" / "+units(water.appliedM3PerKg,"m³/kg")],
      [text("Bölgeden satılabilir hasat","Saleable zone harvest"),units(water.harvestKg,"kg")],
    ])}
    {table([text("Emisyon kalemi","Emission line"),text("Değer","Value")],[
      ...[["electricity","Elektrik","Electricity"],["diesel","Motorin","Diesel"],["fertilizerSupply","Gübre üretimi","Fertilizer production"],
        ["directN2o","Doğrudan N₂O","Direct N₂O"]].map(([id,tr,en])=>[text(tr,en),units(emissions.terms[id],"kg CO₂e")]),
      [text("Bilinen kalemlerin toplamı","Subtotal of known lines"),units(emissions.partialKnownKgCo2e,"kg CO₂e")],
      [text("Hasat başına kapsam içi emisyon","Scoped emissions per kg of harvest"),units(emissions.intensityKgCo2eKg,"kg CO₂e/kg")],
    ])}
    <p>{text("Kapsam, elektrik, dizel, gübre üretimi ve doğrudan N₂O kalemlerini içerir. Eksik kalemler toplamda sıfır sayılmaz.",
      "Scope covers electricity, diesel, fertilizer production and direct N₂O. Missing lines stay out of the headline total.")}</p>
    {soil&&<section className="rm-stock"><h4>{text("Toprakta ölçülen karbon stoku farkı","Measured soil carbon stock comparison")}</h4>
      <p>{text("Baz ve son ölçüm","Baseline and latest")} · {soil.stocksTonnesCHa.map(value=>units(value,"t C/ha")).join(" / ")}</p>
      <p>{soil.state==="indicative_stock_change"?units(soil.changeTonnesCHa,"t C/ha"):
        soil.state==="soil_mass_mismatch"?text("Toprak kütleleri uyumsuz. Fark saklı tutuldu.","Soil masses differ. The change is withheld."):
          text("Örnekleme yöntemleri uyumsuz. Fark saklı tutuldu.","Sampling designs differ. The change is withheld.")}</p></section>}
    {manifest.inventoryTruncated&&<p role="status">{text("Uygulama kayıtları sınırı aşıldı. Rapor dönemini daralt.","The application limit was exceeded. Use a shorter period.")}</p>}
  </>;
}

export default function RoiMrvDesk({field,mode,canWrite,onNavigate,initialReport}) {
  const revision=useWorkspaceSync();
  const path="v1/fields/"+field.id+"/roi-mrv";
  const [state,setState]=useState(null),[options,setOptions]=useState(["a","b"]),[currency,setCurrency]=useState("TRY");
  const [modeTab,setTab]=useState(canWrite&&!initialReport?"compose":"archive"),[draft,setDraft]=useState(null),[saved,setSaved]=useState(null);
  const [error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
  useEffect(()=>{
    const ctl=new AbortController();
    api(path+"?kind="+mode,undefined,"GET",{signal:ctl.signal}).then(value=>{if(!ctl.signal.aborted)setState(value);})
      .catch(cause=>{if(!ctl.signal.aborted)setError(cause.message);});
    return ()=>ctl.abort();
  },[path,mode,revision]);
  useEffect(()=>{
    if(!initialReport)return;
    const ctl=new AbortController();
    api(path+"/"+encodeURIComponent(initialReport),undefined,"GET",{signal:ctl.signal}).then(value=>{
      if(!ctl.signal.aborted&&value.record?.kind===mode)setSaved(value.record);
    }).catch(cause=>{if(!ctl.signal.aborted)setError(cause.message);});
    return ()=>ctl.abort();
  },[path,initialReport,mode]);
  async function work(fn) {
    setBusy(true);setError("");setNotice("");
    try {await fn();} catch(cause) {
      const item = Array.isArray(cause.details) ? cause.details[0] : null;
      setError(item?.path ? item.path.join(" / ")+" · "+item.message : cause.message);
    } finally {setBusy(false);}
  }
  async function preview(event) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const request={geometry:state.geometry,zone:input(form,"zone"),period:{from:input(form,"from"),through:input(form,"through")},
      currency,evidencePermission:form.has("permission"),request:makeRequest(form,mode,options)};
    await work(async()=>{const value=await api(path+"/preview",request);setSaved(null);setDraft({input:request,report:value.preview});});
  }
  async function save() {
    await work(async()=>{
      const response=await api(path,{...draft.input,expected:draft.report.digest});
      setSaved(response.record);setDraft(null);setTab("archive");
      setNotice(text("Rapor sürümü kaydedildi.","Report version saved."));
      const archive=await api(path+"?kind="+mode);setState(archive);
    });
  }
  async function open(id) {
    if(!id){setSaved(null);return;}
    await work(async()=>{const response=await api(path+"/"+id);setSaved({...response.record,historical:!response.current});});
  }
  async function download(format) {
    await work(async()=>{
      const bytes=await apiBinary(path+"/"+saved.id+"/export?format="+format+"&locale="+getLocale());
      const href=URL.createObjectURL(bytes);
      const anchor=document.createElement("a");anchor.href=href;anchor.download="agromax-roi-mrv-"+saved.id+"."+format;
      document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(href),1000);
    });
  }
  const report=modeTab==="compose"?draft?.report:saved;
  return <section className="roi-mrv" aria-label={mode==="roi"?text("Bölge kârlılığı","Zone profitability"):text("Su ve karbon MRV","Water and carbon MRV")}>
    <header className="rm-hero"><div>
      <small>{field.name}</small>
      <h2>{mode==="roi"?text("Bölge kârlılığı","Zone profitability"):text("Su ve karbon MRV","Water and carbon MRV")}</h2>
      <p>{mode==="roi"?text("Aynı bölge için suyu, girdiyi ve marjı karşılaştır.","Compare water, inputs and margin in the same zone."):
        text("Ölçülen suyu, emisyonları ve toprak karbonunu kaynaklarıyla raporla.","Report measured water, emissions and soil carbon with sources.")}</p>
    </div><button type="button" className="secondary" onClick={()=>onNavigate(mode==="roi"?"mrv":"economics",field.id)}>
      {mode==="roi"?text("Su ve karbon raporlarına git","Open water and carbon reports"):text("Bölge kârlılığına git","Open zone profitability")} <ArrowUpRight size={15}/></button></header>
    {error&&<p role="alert" className="rm-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {!state&&!error&&<p role="status">{text("Bölge kayıtları açılıyor…","Loading zone records…")}</p>}
    {state&&<>
      <div className="rm-tabs">
        {canWrite&&<button type="button" aria-pressed={modeTab==="compose"} onClick={()=>setTab("compose")}>{text("Yeni hesap","New calculation")}</button>}
        <button type="button" aria-pressed={modeTab==="archive"} onClick={()=>setTab("archive")}>{text("Rapor arşivi","Report archive")}</button>
      </div>
      {canWrite&&<form onSubmit={preview} onChange={()=>{setDraft(null);setNotice("");}} hidden={modeTab!=="compose"}>
        <fieldset disabled={busy}><legend>{text("Bölge ve dönem","Zone and period")}</legend><div className="rm-grid">
          <label>{text("Rapor bölgesi","Report zone")}<select name="zone">{state.zones.map(zone=>
            <option key={zone.id} value={zone.id}>{zone.id==="parcel"?text("Parsel geneli","Whole field"):zone.name+" · v"+zone.version} · {number(zone.areaM2/10000)} ha</option>)}</select></label>
          <label>{text("Dönem başlangıcı","Period start")}<input name="from" type="date" defaultValue={state.today.slice(0,8)+"01"} required/></label>
          <label>{text("Dönem bitişi","Period end")}<input name="through" type="date" defaultValue={state.today} max={mode==="mrv"?state.today:undefined} required/></label>
          <ChoiceRail label={text("Para birimi","Currency")} name="report-currency" value={currency} onChange={setCurrency} options={[{id:"TRY",label:"₺ TRY"},{id:"EUR",label:"€ EUR"},{id:"USD",label:"$ USD"}]}/>
        </div></fieldset>
        {mode==="roi"?<RoiForm {...{options,currency}} add={()=>{setDraft(null);setOptions(current=>[...current,crypto.randomUUID()]);}}
          remove={key=>{setDraft(null);setOptions(current=>current.filter(item=>item!==key));}}/>:<MrvForm/>}
        <label className="rm-check"><input type="checkbox" name="permission" required/>{text("Bu belgeleri ve ölçümleri raporda kullanma yetkim var.","I am authorized to use these records in this report.")}</label>
        <button type="submit" className="primary" disabled={busy}>{text("Hesabı önizle","Preview calculation")}</button>
      </form>}
      {modeTab==="archive"&&<div className="rm-archive">
        {state.entries.length===0?<p>{text("Bu parsel için kayıtlı rapor yok.","No reports for this field.")}</p>:
          <label>{text("Kayıtlı rapor","Saved report")}<select value={saved?.id??""} disabled={busy} onChange={event=>open(event.target.value)}>
            <option value="">{text("Sürüm seç","Select a version")}</option>{state.entries.map(row=>
              <option key={row.id} value={row.id}>{row.zoneName} · {row.period.from} – {row.period.through} · {row.id.slice(0,8)}</option>)}</select></label>}
        {state.next!==null&&<button type="button" className="secondary" disabled={busy} onClick={()=>work(async()=>{
          const page=await api(path+"?kind="+mode+"&offset="+state.next);
          setState(previous=>({...previous,entries:[...previous.entries,...page.entries],next:page.next}));
        })}>{text("Daha eski raporlar","Older reports")}</button>}
      </div>}
      {report&&<section className="rm-result" aria-label={text("Hesap sonucu","Calculation result")}>
        {saved?.historical&&modeTab==="archive"&&<p>{text("Eski bölge veya parsel sınırıyla hesaplanmış sürüm.","Version calculated for an earlier zone or field boundary.")}</p>}
        {report.result.procurement&&<section className="roi-sheet">
          <h3>{text("Reçeteye bağlı onaylı tedarik","Approved prescription procurement")}</h3>
          <p>{currencyFormatter(undefined, {currency:report.manifest.currency}).format(report.result.procurement.totalMinor/100)}</p>
          <p>{text("Onaylanan teslimat maliyetleri. Saha uygulama maliyetleri ayrı gösterilir.","Accepted delivery costs. Field application costs are tracked separately.")}</p>
          <ul>{report.result.procurement.rows.map(row=><li key={row.id}>{row.day} · {row.contract.slice(0,10)}</li>)}</ul>
        </section>}
        {mode==="roi"?<RoiResult result={report.result} currency={report.manifest.currency}/>:<MrvResult result={report.result} manifest={report.manifest}/>}
        <details><summary>{text("Dayanaklar ve yöntem","Sources and method")}</summary>
          <p>{report.manifest.zone.name} · {number(report.manifest.zone.areaM2/10000)} ha · {report.manifest.period.from} – {report.manifest.period.through}</p>
          <p>{text("Reçete gerçekleşmesi","Prescription outcomes")} · {report.manifest.applied.length}</p>
          <ul>{report.manifest.applied.slice(0,10).map(row=><li key={row.id}>{row.day} · {row.reference || row.kind} · {row.id.slice(0,8)} v{row.version}</li>)}</ul>
          <p className="rm-digest">SHA-256 · <code>{report.digest}</code></p>
          {mode==="mrv"&&<div className="rm-actions">{Object.entries(state.references).map(([name,url])=>
            <a key={name} href={url} target="_blank" rel="noreferrer">{({water:"FAO AQUASTAT",nitrogen:"IPCC",carbon:"GHG Protocol"})[name]}<ArrowUpRight size={13}/></a>)}</div>}
        </details>
        <div className="rm-actions">
          {modeTab==="compose"?<button type="button" className="primary" onClick={save} disabled={busy}>{text("Rapor sürümünü kaydet","Save report version")}</button>:<>
            {["PDF","CSV","JSON"].map(format=><button type="button" className="secondary" disabled={busy} key={format} onClick={()=>download(format.toLowerCase())}><Download size={15}/> {text(format+" indir","Download "+format)}</button>)}
            <button type="button" className="secondary" disabled={busy} onClick={()=>work(async()=>{
              const value=await api(path+"/"+saved.id+"/replay");
              setNotice(value.valid?text("Dondurulan girdiler aynı sonucu üretti.","Frozen inputs reproduced the same result."):
                text("Hesap özeti uyuşmadı.","The recalculated digest did not match."));
            })}><RotateCcw size={15}/> {text("Yeniden üret","Reproduce")}</button>
          </>}
        </div>
      </section>}
    </>}
  </section>;
}
