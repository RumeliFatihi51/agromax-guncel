import {usePlaybackKeys} from "../../components/ui/BodyVisuals";
import {useEffect,useState} from "react";
import {ArrowDownToLine,ArrowUpRight,ChartNoAxesCombined,FlaskConical,Layers3,Sprout} from "lucide-react";
import {api} from "../../api";
import {t} from "./TradePassportView";
import "./agronomy-desk.css";

const profiles={early:["Erkenci","Early"],balanced:["Dengeli","Balanced"],late:["Geççi","Late"]};
const crops={wheat:["Kışlık buğday","Winter wheat"],maize:["Mısır","Maize"],cereal:["Tahıl","Cereal"],legume:["Baklagil","Legume"],oilseed:["Yağlı tohum","Oilseed"]};
const stages={sowing:["Ekim","Sowing"],emergence:["Çıkış","Emergence"],vegetative:["Vejetatif","Vegetative"],
  flowering:["Çiçeklenme","Flowering"],"grain-fill":["Tane dolumu","Grain filling"],maturity:["Olgunlaşma","Maturity"]};
const weather={dry:["Kurak yıl","Dry year"],normal:["Temel yıl","Baseline year"],wet:["Yağışlı yıl","Wet year"]};
const strategies={monoculture:["Monokültür","Monoculture"],rotation:["Münavebe","Rotation"],"cover-controlled":["Örtü + kontrollü gübre","Cover + controlled nutrients"]};
const assay={mineralN:["Mineral N","Mineral N"],organicN:["Organik N","Organic N"],p:["Alınabilir P","Extractable P"],k:["Değişebilir K","Exchangeable K"],
  soc:["Organik karbon","Organic carbon"],ec:["Toprak ECe","Soil ECe"],ph:["Toprak pH","Soil pH"]};
const risks={salinity:["Tuz birikimi","Salt buildup"],ph:["pH kayması","pH shift"],carbon:["Karbon kaybı","Carbon loss"],
  nitrogen:["Yüksek mineral azot","High mineral nitrogen"],uptake:["Besin kısıtı","Nutrient limitation"]};
const titles={"growth-twin":["Bitki Büyüme & Çeşit Kıyaslama (G×E×M)","Crop Growth & Cultivar Comparison (G×E×M)"],
  "soil-twin":["Toprak Sağlığı İkizi (5–10 Yıl)","Soil Health Twin (5–10 Years)"]};
const colors=["#17695a","#b06021","#466b9f"];
const tr=(dictionary,key)=>t(...(dictionary[key]??[key,key]));
const f=(n,d=1)=>n==null?"—":Number(n).toLocaleString(t("tr-TR","en-US"),{maximumFractionDigits:d});
const pct=n=>n==null?"—":f(n*100)+"%";
const now=new Date().toISOString().slice(0,10);
const year=Number(now.slice(0,4));
const route=(field,kind)=>"v1/fields/"+field+"/agronomy/"+kind;
function download(value){
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download="agromax-"+value.record.kind+"-"+value.record.id+".json";a.click();
  setTimeout(()=>URL.revokeObjectURL(url),500);
}
function Numeric({label,value,onChange,min,max,step="any",required=true}){
  return <label>{label}<input type="number" {...{min,max,step,required}} value={value}
    onChange={e=>onChange(e.target.value===""?"":Number(e.target.value))}/></label>;
}
function Metrics({items}){
  return <dl className="ag-metrics">{items.map(([label,value,note])=><div key={label}><dt>{label}</dt><dd>{value}</dd>{note&&<span>{note}</span>}</div>)}</dl>;
}
function Chart({lines,title,unit,index,labels,onIndex}){
  const values=lines.flatMap(row=>row.values.filter(Number.isFinite));
  if(!values.length)return null;
  const length=Math.max(...lines.map(row=>row.values.length));
  const min=Math.min(...values),max=Math.max(...values),range=Math.max(max-min,.1);
  const x=i=>58+Math.max(0,i)/Math.max(1,length-1)*606;
  const y=value=>173-(value-min)/range*145;
  const ticks=[0,.25,.5,.75,1],dates=[...new Set([0,Math.floor((length-1)/2),length-1])];
  return <figure className="ag-chart">
    <figcaption><strong>{title}</strong> <span>{unit}</span></figcaption>
    <svg viewBox="0 0 690 210" role="img" aria-label={title} onClick={event=>{if(onIndex){const r=event.currentTarget.getBoundingClientRect();onIndex(Math.max(0,Math.min(length-1,Math.round(((event.clientX-r.left)/r.width*690-58)/606*(length-1)))));}}}>
      {ticks.map(a=><g key={a}><line x1="58" x2="664" y1={y(min+a*range)} y2={y(min+a*range)} className="ag-grid"/>
        <text x="50" y={y(min+a*range)+4} textAnchor="end">{f(min+a*range,2)}</text></g>)}
      {dates.map(i=><text key={i} x={x(i)} textAnchor="middle" y="197">{labels[i]}</text>)}
      {lines.map((line,k)=><path key={line.name} d={line.values.reduce((d,n,i)=>Number.isFinite(n)?d+(Number.isFinite(line.values[i-1])?" L":" M")+x(i)+" "+y(n):d,"")}
        stroke={colors[k]} fill="none" strokeWidth="2.7" vectorEffect="non-scaling-stroke"/>)}
      {index!==undefined&&<line x1={x(index)} x2={x(index)} y1="25" y2="175" className="ag-cursor"/>}
      {index!==undefined&&lines.map((line,k)=>!Number.isFinite(line.values[index])?null:
        <circle key={line.name} cx={x(index)} cy={y(line.values[index])} r="5" fill={colors[k]} stroke="white" strokeWidth="2"/>)}
    </svg>
    {index!==undefined&&<div className="la-chart-readout">{lines.map(line=><span key={line.name}>{line.name} · {f(line.values[index],2)} {unit}</span>)}</div>}
    <div className="ag-legend">{lines.map((line,i)=><span key={line.name}><i style={{background:colors[i]}}/>{line.name}</span>)}</div>
  </figure>;
}
function GrowthForm({meta,submit,busy}){
  const [waterRun,setWater]=useState(""),[scenario,setScenario]=useState(0),[crop,setCrop]=useState("wheat");
  const [selected,setSelected]=useState(Object.keys(profiles));
  const [sowing,setSowing]=useState((year-2)+"-10-15"),[duration,setDuration]=useState(300);
  const [initialN,setInitialN]=useState(105),[mineral,setMineral]=useState(.32),[irrigation,setIrrigation]=useState(20);
  const [inputs,setInputs]=useState([]),[radiation,setRadiation]=useState(null),[uploadError,setUploadError]=useState("");
  const waterRow=meta.water.find(row=>row.id===waterRun);
  const addFertilizer=()=>setInputs(rows=>[...rows,{date:"",n:""}]);
  function updateFertilizer(index,key,value){setInputs(rows=>rows.map((row,i)=>i===index?{...row,[key]:value}:row));}
  async function upload(file){
    setUploadError("");setRadiation(null);
    if(!file)return;
    if(file.size>500_000){setUploadError(t("Dosya 500 KB sınırını aşıyor.","File exceeds 500 KB."));return;}
    try{setRadiation({name:file.name,data:JSON.parse(await file.text())});}
    catch{setUploadError(t("Geçerli bir JSON dosyası seç.","Select a valid JSON file."));}
  }
  return <form className="ag-card ag-form" onSubmit={e=>{
    e.preventDefault();submit({plan:{crop,profiles:selected,sowing,duration,initialN,mineralization:mineral,fertilizer:inputs,
      referenceIrrigation:waterRow?0:irrigation},...(waterRun?{waterRun,irrigationPlan:scenario}:{}),...(radiation?{radiation:radiation.data}:{})});
  }}>
    <div className="ag-card-head"><h2>{t("Sezonu kur","Set up the season")}</h2><span className="ag-chip">{t("Referans çeşit profilleri","Reference cultivar profiles")}</span></div>
    <div className="ag-form-grid">
      <label>{t("Hava ve su kaynağı","Weather and water source")}<select value={waterRun} onChange={e=>{
        const id=e.target.value,row=meta.water.find(item=>item.id===id);setWater(id);setScenario(0);if(row){setCrop("wheat");setSowing(row.sowing);}
      }}><option value="">{t("Temsili günlük iklim","Illustrative daily climate")}</option>
        {meta.water.map(row=><option key={row.id} value={row.id}>FAO‑56 · {row.sowing} · {row.days} {t("gün","days")} · {row.weatherSource}</option>)}
      </select></label>
      <label>{t("Ürün","Crop")}<select value={crop} disabled={!!waterRow} onChange={e=>{
        setCrop(e.target.value);setSowing((year-2)+(e.target.value==="wheat"?"-10-15":"-04-20"));setDuration(e.target.value==="wheat"?300:175);
      }}>{Object.keys(crops).slice(0,2).map(id=><option key={id} value={id}>{tr(crops,id)}</option>)}</select></label>
      <label>{t("Ekim tarihi","Sowing date")}<input type="date" value={sowing} readOnly={!!waterRow} required onChange={e=>setSowing(e.target.value)}/></label>
      <Numeric label={t("Ufuk · gün","Horizon · days")} value={duration} onChange={setDuration} min={30} max={340} step={1}/>
      {waterRow?<label>{t("Arşivdeki sulama planı","Archived irrigation schedule")}<select value={scenario} onChange={e=>setScenario(Number(e.target.value))}>
        {waterRow.plans.map((name,i)=><option key={name} value={i}>{name}</option>)}</select></label>:
        <Numeric label={t("Temsili sulama · mm/uygulama","Reference irrigation · mm/event")} value={irrigation} onChange={setIrrigation} min={0} max={60}/>}
      <Numeric label={t("Başlangıç mineral N · kg/ha","Initial mineral N · kg/ha")} value={initialN} onChange={setInitialN} min={0} max={400}/>
    </div>
    <fieldset className="ag-options"><legend>{t("Kıyaslanacak profiller","Profiles to compare")}</legend>
      {Object.keys(profiles).map(id=><label key={id}><input type="checkbox" checked={selected.includes(id)} onChange={e=>
        setSelected(rows=>e.target.checked?[...rows,id]:rows.filter(row=>row!==id))}/>{tr(profiles,id)}</label>)}
    </fieldset>
    <details className="ag-details">
      <summary>{t("Azot takvimi ve ölçülmüş radyasyon","Nitrogen schedule and recorded radiation")}</summary>
      <div className="ag-form-grid"><Numeric label={t("Mineralizasyon tavanı · kg N/ha/gün","Mineralization cap · kg N/ha/day")}
        value={mineral} onChange={setMineral} min={0} max={1}/>
        <label>{t("Günlük radyasyon dosyası · JSON","Daily radiation file · JSON")}
          <input type="file" accept="application/json,.json" onChange={e=>upload(e.target.files?.[0])}/>
          <small>{t("source, version, days: [{date, mj}] · MJ/m²/gün","source, version, days: [{date, mj}] · MJ/m²/day")}</small>
        </label></div>
      {uploadError&&<p role="alert">{uploadError}</p>}{radiation&&<p>{radiation.name}</p>}
      {inputs.map((row,i)=><div className="ag-form-grid ag-fertilizer" key={i}>
        <label>{t("Uygulama günü","Application day")}<input type="date" required value={row.date} onChange={e=>updateFertilizer(i,"date",e.target.value)}/></label>
        <Numeric label={t("Uygulanan N · kg/ha","Applied N · kg/ha")} value={row.n} min={0} max={250} onChange={value=>updateFertilizer(i,"n",value)}/>
        <button className="ag-quiet" type="button" onClick={()=>setInputs(rows=>rows.filter((_,j)=>i!==j))}>{t("Günü kaldır","Remove day")}</button>
      </div>)}
      <button className="ag-quiet" type="button" disabled={inputs.length===24} onClick={addFertilizer}>{t("Azot uygulaması ekle","Add nitrogen application")}</button>
    </details>
    {waterRow&&Number(waterRow.days)<duration&&<p className="ag-notice">{t("Kaynak, seçilen ufuktan kısa. Son gözlemden sonra sezon hesabı durur.","The archive is shorter than the horizon. The run stops after the last available day.")}</p>}
    <button type="submit" className="ag-primary" disabled={!meta.canRun||busy||selected.length<2||!!uploadError}>
      <ChartNoAxesCombined size={17}/>{t("Çeşit kıyasını çalıştır","Run cultivar comparison")}</button>
  </form>;
}
function HarvestForm({data,busy,onSave}){
  const options=data.result.comparison.filter(item=>item.normal.maturity);
  const [profile,setProfile]=useState(options[0]?.profile),[day,setDay]=useState(options[0]?.normal.maturity),[kg,setKg]=useState(""),[source,setSource]=useState("");
  if(!options.length)return null;
  return <details className="ag-card ag-details"><summary>{t("Hasat ölçümü ve model sapması","Harvest observation and model deviation")}</summary>
    {data.measurements?.length>0&&<ul className="ag-records">{data.measurements.map(row=><li key={row.id}>
      <strong>{tr(profiles,row.payload.profile)} · {row.payload.date}</strong>
      <span>{t("Ölçüm","Observed")} {f(row.payload.kgHa)} kg/ha · {t("Model − ölçüm","Model − observed")} {f(row.payload.signedErrorKgHa)} kg/ha · {f(row.payload.maturityErrorDays)} {t("gün","days")}</span>
      <small>{row.payload.source} · {row.payload.comparison==="reference"?t("Referans koşu kıyası","Reference run comparison"):t("Saha kaydı kıyası","Field record comparison")}</small>
    </li>)}</ul>}
    {onSave&&<form onSubmit={e=>{e.preventDefault();onSave({profile,date:day,kgHa:kg,source});}}>
      <p>{t("Aynı profil ve sezon için kuru dane verimini kullan. Kayıt, tahminle yan yana saklanır.","Use dry grain yield for the same profile and season. The observation is stored next to the projection.")}</p>
      <div className="ag-form-grid">
        <label>{t("Ölçülen profil","Observed profile")}<select value={profile} onChange={e=>{
          setProfile(e.target.value);setDay(options.find(item=>item.profile===e.target.value).normal.maturity);
        }}>{options.map(item=><option key={item.profile} value={item.profile}>{tr(profiles,item.profile)}</option>)}</select></label>
        <label>{t("Hasat tarihi","Harvest date")}<input type="date" required max={now} value={day??""} onChange={e=>setDay(e.target.value)}/></label>
        <Numeric label={t("Kuru dane · kg/ha","Dry grain · kg/ha")} value={kg} onChange={setKg} min={.01} max={30000}/>
        <label>{t("Saha kaynağı veya belge no","Field source or document no.")}<input minLength={5} maxLength={180} required value={source} onChange={e=>setSource(e.target.value)}/></label>
      </div><button type="submit" className="ag-primary" disabled={busy}>{t("Hasat ölçümünü kaydet","Save harvest observation")}</button>
    </form>}
  </details>;
}
function GrowthResult({data,busy,onSave}){
  const {result,record}=data;
  const [profile,setProfile]=useState(result.comparison[0].profile),[climate,setClimate]=useState("normal"),[day,setDay]=useState(0);
  const curve=result.curves.find(row=>row.profile===profile&&row.climate===climate);
  const point=curve.days[Math.min(day,curve.days.length-1)],model=curve.summary,r=result.radiationDays;
  const water=record.manifest.water;
  const days=curve.days,labels=days.map(item=>item.date.slice(5));
  usePlaybackKeys({seek:setDay,current:day,max:days.length-1});
  return <>
    <div className="ag-proof">
      <span className="ag-chip">{record.manifest.sample?t("Örnek parsel","Sample parcel"):t("Araştırma koşusu","Research run")}</span>
      <span>{water?water.label+" · "+water.irrigationName:t("Temsili iklim, toprak ve sulama","Illustrative climate, soil and irrigation")}</span>
      <span>{t("Radyasyon günleri","Radiation days")} · {r.recorded} {t("kayıt","recorded")} / {r.estimated} {t("tahmini","estimated")} / {r.reference} {t("temsili","illustrative")}</span>
    </div>
    <Metrics items={[[t("Kuru dane verimi","Dry grain yield"),model.yieldKgHa==null?"—":f(model.yieldKgHa/1000,2)+" t/ha",
    model.maturity??t("Olgunlaşma görülmedi","Maturity not reached")],[t("Toplam biyokütle","Total biomass"),f(model.biomass/1000,2)+" t/ha",t("Kök + toprak üstü","Root + shoot")],
    [t("Su kullanım verimi","Water productivity"),model.wue==null?"—":f(model.wue,2)+" kg/m³",t("Gerçekleşen model ET’si","Modeled actual ET")],
    [t("Kritik stres hafızası","Critical stress memory"),pct(model.memory),t("Çiçeklenme + tane dolumu","Flowering + grain filling")]]}/>
    <section className="ag-card">
      <div className="ag-card-head"><h2>{t("Günlük fenoloji ve büyüme","Daily phenology and growth")}</h2>
        <div className="ag-inline">
          <select aria-label={t("Grafik profili","Chart profile")} value={profile} onChange={e=>{setProfile(e.target.value);setDay(0);}}>
            {result.comparison.map(item=><option key={item.profile} value={item.profile}>{tr(profiles,item.profile)}</option>)}</select>
          <select aria-label={t("İklim senaryosu","Climate scenario")} value={climate} onChange={e=>{setClimate(e.target.value);setDay(0);}}>
            {Object.keys(weather).map(id=><option key={id} value={id}>{tr(weather,id)}</option>)}</select>
        </div>
      </div>
      <ol className="ag-stages">{model.stageDates.map(({stage,date})=><li key={stage} data-active={stage===point.stage}>
        <button className="la-stage-button" disabled={!date} onClick={()=>{const next=days.findIndex(item=>item.date===date);if(next>=0)setDay(next);}}><strong>{tr(stages,stage)}</strong><span>{date??"—"}</span></button></li>)}</ol>
      <label className="ag-range"><strong>{point.date} · {f(point.gdd)} GDD</strong><span>Kc {f(point.kc,2)} · {t("Su açığı","Water deficit")} {f(point.depletion)} mm</span>
        <input type="range" min="0" max={days.length-1} value={day} aria-label={t("Fenoloji zaman çizelgesi","Phenology timeline")} onChange={e=>setDay(Number(e.target.value))}/></label>
      <div className="ag-chart-grid">
        <Chart title={t("Biyokütle dağılımı","Biomass partition")} unit="t/ha" index={day} labels={labels} onIndex={setDay}
          lines={[{name:t("Toprak üstü","Shoot"),values:days.map(item=>item.shoot/1000)},{name:t("Kök","Root"),values:days.map(item=>item.roots/1000)}]}/>
        <Chart title={t("Stres ve kritik evre hafızası","Stress and critical-stage memory")} unit="%" index={day} labels={labels} onIndex={setDay}
          lines={[{name:t("Kritik stres hafızası","Critical memory"),values:days.map(item=>item.criticalMemory*100)},
            {name:t("Günlük birleşik stres","Daily combined stress"),values:days.map(item=>item.stress*100)},{name:t("Azot kısıtı","Nitrogen limitation"),values:days.map(item=>(1-item.nFactor)*100)}]}/>
      </div>
    </section>
    <section className="ag-card"><h2>{t("Çeşit profilleri yan yana","Cultivar profiles side by side")}</h2>
      <p>{t("Aralık, olgunlaşmaya ulaşan kurak, temel ve yağışlı senaryo sonuçlarının en düşük ve en yüksek değeridir.","The range is the minimum and maximum across dry, baseline and wet scenarios that reach maturity.")}</p>
      <div className="ag-table"><table><thead><tr>{[
        t("Profil","Profile"),t("Temel verim · t/ha","Baseline yield · t/ha"),t("Senaryo aralığı · t/ha","Scenario range · t/ha"),
        t("Olgunlaşma","Maturity"),t("ET / Sulama · mm","ET / Irrigation · mm"),t("Su verimi · kg/m³","Water productivity · kg/m³"),t("Stres hafızası","Stress memory"),
      ].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead><tbody>
        {result.comparison.map(row=><tr key={row.profile}><th scope="row">{tr(profiles,row.profile)}</th>
          <td>{row.normal.yieldKgHa==null?"—":f(row.normal.yieldKgHa/1000,2)}</td><td>{row.range?row.range.map(x=>f(x/1000,2)).join("–"):"—"} <small>({row.completed}/3)</small></td>
          <td>{row.normal.maturity??"—"} {row.normal.duration!=null&&<small>({row.normal.duration} {t("gün","days")})</small>}</td>
          <td>{f(row.normal.etMm)} / {f(row.normal.irrigationMm)}</td><td>{f(row.normal.wue,2)}</td><td>{pct(row.normal.memory)}</td></tr>)}
      </tbody></table></div>
      <p className="ag-note">{t("Profil katsayıları AgroMax referans varsayımları. Su bütçesi FAO‑56 kök bölgesiyle kapanır. Kışlık buğdayda çiçeklenme için soğuklanma ve gün uzunluğu ayrı kalibre edilmedi.",
        "Profiles use AgroMax assumptions. The FAO‑56 root-zone water budget closes. Winter wheat vernalization and photoperiod are not separately calibrated.")}</p>
    </section>
    <HarvestForm key={record.id} {...{data,busy,onSave}}/>
  </>;
}


const managementFields=[
  ["n","Azot · kg N/ha/yıl","Nitrogen · kg N/ha/yr",350,125],["p","Fosfor · kg P/ha/yıl","Phosphorus · kg P/ha/yr",160,22],
  ["k","Potasyum · kg K/ha/yıl","Potassium · kg K/ha/yr",240,42],["irrigation","Sulama · mm/yıl","Irrigation · mm/yr",1600,280],
  ["waterEc","Sulama suyu EC · dS/m","Irrigation EC · dS/m",12,1.2],["drainage","Derin drenaj · mm/yıl","Deep drainage · mm/yr",1600,103],
  ["lime","Kireç · t/ha/yıl","Lime · t/ha/yr",3,.15],["residue","Toprağa dönen karbon · Mg C/ha/yıl","Returned carbon · Mg C/ha/yr",5,1.45],
];
const assayRanges={mineralN:[0,500],organicN:[0,4000],p:[0,500],k:[0,1500],soc:[.01,20],ec:[0,30],ph:[3,10]};
function SoilForm({meta,submit,busy}){
  const [years,setYears]=useState(8),[firstYear,setFirstYear]=useState(year);
  const [management,setManagement]=useState(()=>Object.fromEntries(managementFields.map(([key,,,,value])=>[key,value])));
  const [recipe,setRecipe]=useState(""),[mrv,setMrv]=useState(""),[hasLab,setHasLab]=useState(false);
  const [lab,setLab]=useState({date:now,reference:"",method:"",depthCm:30,density:1.35,coarse:5});
  const editLab=(key,value)=>setLab(row=>({...row,[key]:value}));
  return <form className="ag-card ag-form" onSubmit={e=>{
    e.preventDefault();
    const values=Object.fromEntries(Object.entries(lab).filter(([,value])=>value!==""));
    if(hasLab)values.coarse=lab.coarse/100;
    submit({years,firstYear,management,...(recipe?{recipe}:{}),...(mrv?{mrv}:{}),...(hasLab?{lab:values}:{})});
  }}>
    <div className="ag-card-head"><h2>{t("Toprak stratejisi kur","Set up a soil strategy")}</h2><span className="ag-chip">{t("3 yönetim seçeneği","3 management strategies")}</span></div>
    <div className="ag-form-grid">
      <Numeric label={t("İlk sezon yılı","First season year")} value={firstYear} onChange={setFirstYear} min={1900} max={2100} step={1}/>
      <Numeric label={t("Zaman ufku · yıl","Projection horizon · years")} value={years} onChange={setYears} min={5} max={10} step={1}/>
      <label>{t("Onaylı 2A gübre reçetesi","Approved 2A nutrient prescription")}<select value={recipe} onChange={e=>setRecipe(e.target.value)}>
        <option value="">{t("Reçete seçilmedi","No prescription selected")}</option>
        {meta.recipes.map(row=><option key={row.id} value={row.id}>{row.label||"2A"} · v{row.version}</option>)}</select></label>
      <label>{t("2C parsel MRV raporu","2C parcel MRV report")}<select value={mrv} onChange={e=>setMrv(e.target.value)}>
        <option value="">{t("Rapor seçilmedi","No report selected")}</option>
        {meta.mrv.map(row=><option key={row.id} value={row.id}>{row.label} · {row.hasCarbon?t("Karbon örnekli","With carbon samples"):t("Parsel raporu","Parcel report")}</option>)}</select></label>
    </div>
    {recipe&&<p className="ag-note">{t("2A reçetesi kaynak olarak saklanır. Ürün bileşimine göre elementel N, P, K miktarlarını aşağıya gir.",
      "The 2A prescription is saved as evidence. Enter elemental N, P and K below using the product composition.")}</p>}
    <details className="ag-details"><summary>{t("Yıllık su, gübre ve organik girdiler","Annual water, fertilizer and organic inputs")}</summary>
      <div className="ag-form-grid">{managementFields.map(([key,tr,en,max])=><Numeric key={key} label={t(tr,en)} value={management[key]} min={0} max={max}
        onChange={value=>setManagement(values=>({...values,[key]:value}))}/>)}</div>
    </details>
    <fieldset className="ag-options"><legend>{t("Başlangıç tahlili","Baseline assay")}</legend>
      <label><input type="checkbox" checked={hasLab} onChange={e=>setHasLab(e.target.checked)}/>{t("Laboratuvar sonucu ekle","Enter laboratory results")}</label>
    </fieldset>
    {hasLab&&<div className="ag-form-grid">
      <label>{t("Numune tarihi","Sample date")}<input type="date" required max={now} value={lab.date} onChange={e=>editLab("date",e.target.value)}/></label>
      <label>{t("Belge veya numune no","Document or sample no.")}<input required minLength={5} maxLength={180} value={lab.reference} onChange={e=>editLab("reference",e.target.value)}/></label>
      <label>{t("Tahlil yöntemi","Assay method")}<input required minLength={3} maxLength={120} value={lab.method} onChange={e=>editLab("method",e.target.value)}/></label>
      <Numeric label={t("Derinlik · cm","Depth · cm")} value={lab.depthCm} onChange={v=>editLab("depthCm",v)} min={10} max={100}/>
      <Numeric label={t("Hacim ağırlığı · Mg/m³","Bulk density · Mg/m³")} value={lab.density} onChange={v=>editLab("density",v)} min={.5} max={2.2}/>
      <Numeric label={t("İri parça oranı · %","Coarse fraction · %")} value={lab.coarse} onChange={v=>editLab("coarse",v)} min={0} max={60}/>
      {Object.entries(assayRanges).map(([key,[min,max]])=><Numeric key={key}
        label={tr(assay,key)+({soc:" · %",ec:" · dS/m",ph:""}[key]??" · mg/kg")}
        value={lab[key]??""} onChange={v=>editLab(key,v)} {...{min,max}} required={false}/>)}
    </div>}
    <button className="ag-primary" type="submit" disabled={!meta.canRun||busy}><Layers3 size={18}/>{t("Toprak senaryolarını çalıştır","Run soil scenarios")}</button>
  </form>;
}
const poolMetrics={
  n:[["Mineral azot","Mineral nitrogen"],"kg N/ha",row=>row.pool.mineralN],
  p:[["Alınabilir fosfor","Extractable phosphorus"],"kg P/ha",row=>row.pool.availableP],
  k:[["Değişebilir potasyum","Exchangeable potassium"],"kg K/ha",row=>row.pool.availableK],
  ec:[["Tuzluluk göstergesi","Salinity proxy"],"dS/m",row=>row.ec],
  ph:[["pH göstergesi","pH proxy"],"pH",row=>row.ph],
  carbon:[["Organik karbon stoku","Organic carbon stock"],"Mg C/ha",row=>row.carbon],
};
function SoilResult({data,field,onNavigate}){
  const {result,record}=data;
  const [metric,setMetric]=useState("carbon"),[selected,setSelected]=useState("monoculture"),[at,setAt]=useState(0);
  const [label,unit,value]=poolMetrics[metric];
  const variant=result.strategies.find(row=>row.strategy===selected),step=variant.years[at];
  const {plan,recipe,mrv}=record.manifest,threshold=result.thresholds;
  usePlaybackKeys({seek:setAt,current:at,max:variant.years.length-1});
  return <>
    <div className="ag-proof">
      <span className="ag-chip">{record.manifest.sample?t("Örnek parsel","Sample parcel"):t("Uzun vadeli araştırma senaryosu","Long-term research scenario")}</span>
      <span>{t("İncelenen derinlik","Evaluated depth")} · {result.baseline.values.depthCm} cm</span>
      <span>{t("Yıllık denge doğrulandı","Annual balances closed")} · {plan.years*result.strategies.length} {t("strateji-yıl","strategy-years")}</span>
    </div>
    {result.missing.length>0&&<div className="ag-notice"><strong>{t("Eksik tahlil · varsayım kullanıldı","Missing assays · assumptions used")}</strong>
      <span>{result.missing.map(key=>tr(assay,key)).join(" · ")}</span></div>}
    {result.sampleIncompatible&&<p className="ag-notice">{t("MRV karbon numunesi seçili tahlille aynı derinlik, hacim ağırlığı ve iri parça oranına sahip olmalı.",
      "The MRV carbon sample and selected assay must have matching depth, bulk density and coarse fraction.")}</p>}
    <section className="ag-card soil-strategy-card">
      <div className="ag-card-head"><h2>{t("Yıllara göre strateji karşılaştırması","Strategy comparison by year")}</h2>
        <label className="ag-inline">{t("Grafik ölçütü","Chart metric")}<select value={metric} onChange={e=>setMetric(e.target.value)}>
          {Object.entries(poolMetrics).map(([key,[item]])=><option key={key} value={key}>{t(...item)}</option>)}</select></label>
      </div>
      <div className="la-soil-scene">
      <figure className="la-soil-profile"><svg viewBox="0 0 195 241" role="img" aria-label="İncelenen toprak derinliği"><defs><pattern id="la-soil-hatch" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M0 8L8 0" stroke="#b5a48b" strokeWidth="1"/></pattern></defs><rect x="45" y="18" width="141" height="206" fill="url(#la-soil-hatch)" stroke="#b7a98f"/><rect x="45" y="18" width="141" height={206*result.baseline.values.depthCm/Math.max(120,result.baseline.values.depthCm)} fill="#855b39"/>{[0,30,60,90,120].filter(v=>v<=Math.max(120,result.baseline.values.depthCm)).map(v=><g key={v}><path d={"M35 "+(18+206*v/Math.max(120,result.baseline.values.depthCm))+"H186"} stroke="#b8a98d" strokeDasharray="2 4"/><text x="31" y={22+206*v/Math.max(120,result.baseline.values.depthCm)} textAnchor="end">{v}</text></g>)}<text x="114" y="12" textAnchor="middle">cm</text></svg><figcaption><strong>{result.baseline.values.depthCm} cm</strong> · İncelenen katman. Taralı bölge için ayrı derinlik ölçümü yok. {plan.lab?"Tahlil kayıtlı.":"Referans profil."}</figcaption></figure>
      <Chart title={t(...label)} {...{unit}} index={at} onIndex={setAt} labels={variant.years.map(row=>row.year)} lines={result.strategies.map(item=>({
        name:tr(strategies,item.strategy),values:item.years.map(value),
      }))}/>
      </div>
      <label className="ag-range"><strong>{step.year} · {tr(crops,step.crop)}</strong>
        <span>{t("Modelde besin alım oranı","Modeled nutrient uptake fraction")} {pct(step.uptakeFactor)}</span>
        <input type="range" min="0" max={variant.years.length-1} value={at} aria-label={t("Toprak sağlığı zaman çizelgesi","Soil health timeline")} onChange={e=>setAt(Number(e.target.value))}/></label>
      <div className="ag-table"><table><thead><tr>{[t("Strateji","Strategy"),t("Karbon farkı · Mg C/ha","Carbon change · Mg C/ha"),t("Son EC göstergesi","Final EC proxy"),
        t("Son pH","Final pH"),t("İlk inceleme yılı","First review year")].map(item=><th key={item}>{item}</th>)}</tr></thead><tbody>
        {result.strategies.map(item=><tr key={item.strategy}><th scope="row">{tr(strategies,item.strategy)}</th>
          <td>{f(item.carbonDelta,2)}</td><td>{f(item.final.ec,2)}</td><td>{f(item.final.ph,2)}</td><td>{item.firstRisk??"—"}</td></tr>)}
      </tbody></table></div>
    </section>
    <Metrics items={[[t("Başlangıç karbonu","Baseline carbon"),f(result.baseline.carbon,2)+" Mg C/ha",result.measured.includes("soc")?t("Kaynaklı numune","Sourced sample"):t("Referans varsayım","Reference assumption")],
      [t("Yıl sonu pH","End-of-year pH"),f(step.ph,2),step.year],[t("Yıl sonu tuzluluk","End-of-year salinity"),f(step.ec,2)+" dS/m",t("Araştırma göstergesi","Research proxy")],
      [t("Seçili yıl uyarıları","Selected-year alerts"),String(step.risks.length),step.risks.map(id=>tr(risks,id)).join(" · ")]]}/>
    <section className="ag-card">
      <div className="ag-card-head"><h2>{t("Kütle dengesi","Mass balance")} · {step.year}</h2>
        <select aria-label={t("Bütçe stratejisi","Budget strategy")} value={selected} onChange={e=>setSelected(e.target.value)}>
          {Object.keys(strategies).map(id=><option key={id} value={id}>{tr(strategies,id)}</option>)}</select>
      </div>
      <div className="ag-table"><table><thead><tr>{[t("Stok","Stock"),t("Açılış","Opening"),t("Giriş","Inputs"),t("Çıkış","Outputs"),
        t("Kapanış","Closing"),t("Fark","Residual")].map(item=><th key={item}>{item}</th>)}</tr></thead>
        <tbody>{Object.entries(step.budget).map(([id,row])=><tr key={id}><th scope="row">{id==="carbon"?"C · Mg/ha":id==="salt"?t("Tuz · kg/ha","Salt · kg/ha"):id.toUpperCase()+" · kg/ha"}</th>
          {[row.opening,row.inputs,row.outputs,row.closing,row.residual].map((item,i)=><td key={i}>{f(item,i===4?7:3)}</td>)}</tr>)}</tbody></table></div>
      <p>{t("İnceleme eşikleri","Review thresholds")} · ECe ≥ {f(threshold.ec)} dS/m · pH {f(threshold.phLow)}–{f(threshold.phHigh)} · {t("karbon kaybı","carbon loss")} &gt; {pct(threshold.carbonLossFraction)} · N ≥ {threshold.mineralN} kg/ha</p>
      <p className="ag-note">{t("pH ve tuzluluk basitleştirilmiş araştırma göstergeleridir. Sonuçları aynı derinlikte yeni toprak numunesiyle karşılaştır.",
        "pH and salinity are simplified research proxies. Compare results with a repeat soil sample at the same depth.")}</p>
    </section>
    <section className="ag-card"><h2>{t("Saha kontrolü ve bağlı kayıtlar","Field checks and linked records")}</h2>
      <p>{plan.lab?plan.lab.reference+" · "+plan.lab.date+" · "+plan.lab.method:t("Başlangıç laboratuvar kaydı girilmedi.","No baseline assay was entered.")}</p>
      <p>{recipe?recipe.label+" · "+recipe.id.slice(0,8):t("2A reçete bağlantısı kurulmadı.","No 2A prescription is linked.")} · {mrv?"2C MRV · "+mrv.label:t("2C MRV bağlantısı kurulmadı.","No 2C MRV report is linked.")}</p>
      <div className="ag-inline">{[["application-center","Reçeteleri aç","Open prescriptions"],["impact","Ekonomi ve MRV","Economics and MRV"],
        ["assistant","Filiz karar asistanı","Filiz decision assistant"]].map(([page,tr,en])=><button key={page} type="button" className="ag-quiet"
          onClick={()=>onNavigate(page,field.id)}>{t(tr,en)} <ArrowUpRight size={16}/></button>)}</div>
    </section>
  </>;
}

function Workbench({page,field,onNavigate}){
  const kind=page==="growth-twin"?"growth":"soil",path=route(field.id,kind);
  const [meta,setMeta]=useState(null),[data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  useEffect(()=>{
    const abort=new AbortController(),request={signal:abort.signal};
    async function load(){
      try{
        const listing=await api(path,undefined,undefined,request);
        setMeta(listing);
        const latest=listing.archive.find(row=>row.geometry===listing.geometry);
        if(latest)setData(await api(path+"/"+latest.id,undefined,undefined,request));
      }catch(e){if(!abort.signal.aborted)setError(e.message);}
    }
    load();return ()=>abort.abort();
  },[path]);
  async function work(operation){
    setBusy(true);setError("");
    try{await operation();}catch(e){setError(e.details?.[0]?.message??e.message);}
    finally{setBusy(false);}
  }
  const submit=source=>work(async()=>{
    const next=await api(path,{geometry:meta.geometry,...source});
    setData(next);
    setMeta(row=>({...row,archive:[next.record,...row.archive.filter(item=>item.id!==next.record.id)].slice(0,20)}));
  });
  const onSave=measurement=>work(async()=>{
    const run=path+"/"+data.record.id;
    await api(run+"/harvest",{geometry:meta.geometry,measurement});
    setData(await api(run));
  });
  return <>
    {error&&<p className="ag-notice ag-error" role="alert">{error}</p>}
    {!meta&&!error&&<p role="status">{t("Parsel kaynakları yükleniyor…","Loading parcel sources…")}</p>}
    {meta&&<>
      {data&&(kind==="growth"?<GrowthResult key={data.record.id} {...{data,busy}} onSave={data.current&&meta.canRun?onSave:null}/>:
        <SoilResult key={data.record.id} {...{data,field,onNavigate}}/>)}
      <div className="ag-workbench">
        {kind==="growth"?<GrowthForm {...{meta,submit,busy}}/>:<SoilForm {...{meta,submit,busy}}/>}
        <aside className="ag-card ag-archive"><h2>{t("Çalışma arşivi","Run archive")}</h2>
          {meta.archive.length?<label>{t("Kaydedilmiş koşu","Saved run")}
            <select value={data?.record.id??""} disabled={busy} onChange={e=>{
              const id=e.target.value;if(id)work(async()=>setData(await api(path+"/"+id)));
            }}>
              <option value="">{t("Koşu seç","Select run")}</option>
              {meta.archive.map(row=><option key={row.id} value={row.id}>{new Date(row.createdAt).toLocaleString(t("tr-TR","en-US"))} · {row.id.slice(0,6)} {row.geometry!==meta.geometry?" · "+t("eski sınır","old boundary"):""}</option>)}
            </select></label>:<p>{t("İlk sonuç çalıştırıldığında bu arşive eklenir.","The first completed run appears here.")}</p>}
          <button className="ag-quiet" disabled={!data||busy} type="button" onClick={()=>download(data)}><ArrowDownToLine size={16}/>{t("Kaynaklı JSON indir","Download sourced JSON")}</button>
          {data&&<p className="ag-note">{data.record.manifest.method} · <span title={data.record.resultDigest}>{data.record.resultDigest.slice(0,12)}</span></p>}
          {!meta.canRun&&<p className="ag-note">{t("Yeni koşu için yetkili ve doğrulanmış işletme hesabı kullan.","Use an authorized, verified workspace account to start a run.")}</p>}
        </aside>
      </div>
      {busy&&<p role="status" className="ag-proof">{t("Çalışma işleniyor…","Processing run…")}</p>}
      {data?.current===false&&<p className="ag-notice">{t("Eski parsel sınırı. Bu sonuç arşivde görüntüleniyor.","Previous field boundary. This is an archived result.")}</p>}

    </>}
  </>;
}
export default function AgronomyDesk({page,fields,location,onNavigate}){
  const isGrowth=page==="growth-twin",Icon=isGrowth?Sprout:FlaskConical;
  const parcels=fields.filter(row=>row.geometry),field=parcels.find(row=>row.id===location.field)??parcels[0];
  return <div className="ag-desk">
    <header className="ag-header">
      <div><span className="ag-header-icon"><Icon size={21}/>{t("Dijital İkiz","Digital Twin")}</span>
        <h1>{t(...titles[page])}</h1>
        <p>{isGrowth?t("Aynı parselde çeşit, hava ve yönetim değiştikçe büyüme nasıl değişiyor?","Compare how cultivar, weather and management change growth on the same parcel."):
          t("Münavebe, örtü bitkisi ve gübreleme kararlarının toprak stoklarını yıllar içinde nasıl değiştirdiğini izle.","See how rotation, cover crops and nutrient management change soil stocks over time.")}</p>
      </div>
    </header>
    {field?<Workbench key={page+field.id} {...{page,field,onNavigate}}/>:
      <p className="ag-notice">{t("Sınırı kayıtlı bir işletme parseli seç.","Select a workspace parcel with a saved boundary.")}</p>}
  </div>;
}
