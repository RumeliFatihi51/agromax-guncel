import { currencyFormatter } from "../../i18n/currency.js";
import { useEffect,useMemo, useState } from "react";
import { ArrowUpRight, Crosshair, Download } from "lucide-react";
import { translate as t } from "../../i18n/locale";
import { architectStats } from "../../../shared/architect-spatial";
import { colorFor, rgb } from "./colors";

const num=(value,digits=2)=>Number.isFinite(value)?value.toLocaleString("tr-TR",{maximumFractionDigits:digits}):"—";
const hectares=value=>num(value/1000,2)+" da";
const money=value=>value==null?"—":currencyFormatter("tr-TR", {currency:"TRY"}).format(value/100);
const label=(key,dates)=>({baseline:"Referans takvim",none:"Sulamasız",manual:"Özel plan",split:"İkiye bölünmüş plan"})[key]||
  (key.startsWith("day-")?dates[Number(key.slice(4))]:key);

export function ArchitectDistribution({raster,geometry,scale,selection,filter,onFilter}) {
  const stats=useMemo(()=>architectStats(raster,selection||geometry,scale),[raster,geometry,selection,scale]);
  if(!stats) return null;
  const largest=Math.max(...stats.buckets,1);
  const high=scale.max;
  function choose(index) {
    const step=(high-scale.min)/8;
    if(!step) return;
    const next=[index===0?-Infinity:scale.min+step*index,index===7?Infinity:scale.min+step*(index+1)];
    onFilter(filter?.[0]===next[0]&&filter?.[1]===next[1]?null:next);
  }
  const selected=filter?stats.samples.filter(cell=>cell.value>=filter[0]&&cell.value<filter[1]).reduce((sum,cell)=>sum+cell.areaM2,0):null;
  function exportArea() {
    const {samples,...summary}=stats;
    const {analysisId,sceneId,source,metric,unit,method,date,priorDate,priorScene,geometryHash,resolution}=raster;
    const result={type:"Feature",geometry:selection||geometry,properties:{method:"area-weighted-source-cells-v1",
      analysisId,sceneId,source,metric,unit,rasterMethod:method,date,priorDate,priorScene,geometryHash,resolution,summary}};
    const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:"application/geo+json"}));
    const link=document.createElement("a");link.href=url;link.download="agromax-alan-"+(date||metric)+".geojson";
    link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <div className="architect-measurements">
    <div className="architect-stats"><div><small>{t("Alan ortalaması")}</small><b>{num(stats.mean,3)} {raster.unit}</b></div>
      <div><small>{t("Geçerli alan")}</small><b>{num(stats.coverage*100,0)}%</b></div>
      <div><small>{t("Ölçülen alan")}</small><b>{hectares(stats.covered)}</b></div>
      <div><small>{t("Değer aralığı")}</small><b>{num(stats.min,3)} – {num(stats.max,3)}</b></div></div>
    <div className="architect-histogram" aria-label={t("Değer aralığına göre alan")}>{stats.buckets.map((bucket,index)=>{
      const low=scale.min+(high-scale.min)*index/8;
      const upper=scale.min+(high-scale.min)*(index+1)/8;
      const text=num(low,3)+" – "+num(upper,3)+" · "+hectares(bucket);
      return <button type="button" key={index} aria-label={text} title={text} disabled={!bucket||high===scale.min}
        aria-pressed={!!filter&&(index===0?filter[0]===-Infinity:filter[0]===low)}
        onClick={()=>choose(index)}><i style={{"--bar":Math.max(2,bucket/largest*100)+"%","--tone":rgb(colorFor((low+upper)/2,scale))}}/></button>;
    })}</div>
    {selected!==null&&<button className="field-studio-link" onClick={()=>onFilter(null)}>{t("Seçili değer alanı")} · {hectares(selected)} · {t("Filtreyi kaldır")}</button>}
    <button className="field-studio-link" onClick={exportArea}>{t("Alan ve kaynakları indir")}<Download size={15}/></button>
  </div>;
}

export function ArchitectProfile({data}) {
  if(!data) return null;
  const valid=data.rows.filter(item=>item.elevation!==null);
  if(!valid.length) return <p>{t("Kesit boyunca yükseklik verisi yok.")}</p>;
  const min=Math.min(...valid.map(item=>item.elevation)),max=Math.max(...valid.map(item=>item.elevation));
  const x=item=>14+item.distance/data.distance*244;
  const y=item=>84-(item.elevation-min)/Math.max(1,max-min)*65;
  const path=data.rows.map((item,i)=>item.elevation===null?"":(i===0||data.rows[i-1].elevation===null?"M":"L")+x(item)+" "+y(item)).join(" ");
  return <div className="architect-profile"><svg viewBox="0 0 272 101" role="img" aria-label={t("Seçilen hattın yükseklik profili")}>
    <path d="M14 22H258 M14 84H258" stroke="#8ba798" strokeDasharray="3 4"/><path d={path} fill="none" stroke="#cde5a1" strokeWidth="2.5"/>
    {valid.map(item=><circle key={item.distance} cx={x(item)} cy={y(item)} r="2" fill="#eef6c9"><title>{num(item.distance)} m · {num(item.elevation)} m</title></circle>)}
  </svg><p>{num(data.distance)} m · {num(min)}–{num(max)} m · {t("Örnek adımı")} {num(data.spacing)} m</p></div>;
}

export function ArchitectFindings({findings,selected,onSelect,onFocus,onNavigate,onTask,field,loading,error}) {
  if(loading) return <p role="status">{t("Araştırma kayıtları yükleniyor…")}</p>;
  if(error) return <p role="alert">{error}</p>;
  if(!findings.length) return <><p>{t("Bu parsel sınırında açık araştırma bulunamadı.")}</p>
    <button className="field-studio-link" onClick={()=>onNavigate("intelligence",field)}>{t("Tarla Zekâsı’nı aç")}<ArrowUpRight size={15}/></button></>;
  const study=selected?findings.find(item=>item.id===selected):findings[0];
  if(!study) return <p>{t("Seçili araştırma bu parsel sınırında doğrulanamadı.")}</p>;
  return <>
    <label>{t("Araştırma")}<select value={study.id} onChange={event=>onSelect(event.target.value)}>
      {findings.map(item=><option key={item.id} value={item.id}>{item.day}{item.synthetic?" · Örnek":""}</option>)}
    </select></label>
    {study.region?<div className="architect-stats"><div><small>{t("Hedefte NDVI farkı")}</small><b>{num(study.region.change,3)}</b></div>
      <div><small>{t("Ortak veri")}</small><b>{num(study.region.commonCoverage*100,0)}%</b></div></div>:
      <p>{t("Bu araştırma parsel genelinde. Haritada doğrulanmış alt bölge kaydı yok.")}</p>}
    {study.control&&<p><b>{study.control.title[0]}</b><br/>{study.control.instruction[0]}</p>}
    {study.region&&<button className="field-studio-link" onClick={()=>onFocus(study)}>{t("Hedef ve kontrolü haritada gör")}<Crosshair size={16}/></button>}
    {onTask&&study.region?.point&&<button className="field-studio-link" onClick={()=>onTask(study,study.region.point,t("Discovery · Hedef alanda ölçüm"))}>{t("Hedefte saha görevi hazırla")}</button>}
    {onTask&&study.region?.reference&&<button className="field-studio-link" onClick={()=>onTask(study,study.region.reference,t("Discovery · Kontrol noktasında ölçüm"))}>{t("Kontrol noktasında görev hazırla")}</button>}
    {onTask&&study.region?.point&&!study.synthetic&&<button className="field-studio-link"
      onClick={()=>onNavigate("tasks",field,{metric:"ops-target",analysis:study.id})}>{t("Operasyon planına aktar")}</button>}
    {onTask&&study.region?.reference&&!study.synthetic&&<button className="field-studio-link"
      onClick={()=>onNavigate("tasks",field,{metric:"ops-reference",analysis:study.id})}>{t("Kontrol noktasını operasyon planına aktar")}</button>}
    <button className="field-studio-link" onClick={()=>onNavigate("earth-network",field,{metric:"water"})}>{t("Benzer tarlalarla karşılaştır")}<ArrowUpRight size={15}/></button>
    <details><summary>{t("Değerlendirilen nedenler")}</summary>{study.hypotheses.map(row=><p key={row.title[0]}><b>{row.title[0]}</b><br/>
      {row.support} {t("destek")} · {row.opposing} {t("zayıflatan")} · {row.missing} {t("eksik kanıt")}</p>)}</details>
    <button className="field-studio-link" onClick={()=>onNavigate("intelligence",field,{metric:"discovery",analysis:study.id})}>{t("Araştırma kaydını aç")}<ArrowUpRight size={15}/></button>
    <button className="field-studio-link" onClick={()=>onNavigate("assistant",field,{assistantContext:{screen:"field-studio",discovery:study.id},
      question:"Bu araştırmanın haritadaki hedefini, karşılaştırma noktasını ve doğrulanacak kanıtı açıkla."})}>{t("Filiz’e bu bölgeyi sor")}<ArrowUpRight size={15}/></button>
  </>;
}

export function ArchitectZoneTimeline({zone,detail,loading,onOverlay,initialPlan}) {
  const run=detail?.run;
  const [index,setIndex]=useState(0),[candidate,setCandidate]=useState(initialPlan||"");
  const result=run?.result;
  const options=result?[...result.alternatives,result.reference]:[];
  const plan=options.find(item=>item.id===candidate)||options.find(item=>item.id===result?.verdict.preferred)||options[0];
  const trace=plan?.traces.find(item=>item.name==="reference"&&item.verifiedMass);
  const day=trace?.days[Math.min(index,trace.days.length-1)];
  useEffect(()=>{
    onOverlay(day?{boundary:zone.id,stress:day.stressed}:null);
    return ()=>onOverlay(null);
  },[zone.id,day,onOverlay]);
  if(loading) return <p role="status">{t("Kayıtlı bölge senaryosu yükleniyor…")}</p>;
  if(!day) return <p>{t("Bu bölge ve sezon için görüntülenebilir senaryo koşumu yok.")}</p>;
  return <div className="architect-profile" aria-label={t("Bölge senaryosu")}>
    <p><b>{zone.name}</b> · {t("Bölgeye özgü arşiv koşumu")}</p>
    <label>{t("Bölge planı")}<select value={plan.id} onChange={event=>{setCandidate(event.target.value);setIndex(0);}}>
      {options.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    <label>{t("Bölge senaryo günü")} · {day.date}<input type="range" min="0" max={trace.days.length-1} value={Math.min(index,trace.days.length-1)}
      onChange={event=>setIndex(Number(event.target.value))}/></label>
    <div className="architect-stats"><div><small>{t("Bölge su açığı")}</small><b>{num(day.remainingDeficitMm)} mm</b></div>
      <div><small>{t("Toplam su")}</small><b>{num(plan.bill.volumeLiters/1000)} m³</b></div>
      <div><small>{t("Tahmini gider")}</small><b>{money(plan.bill.totalMinor)}</b></div>
      <div><small>{t("Stres günü aralığı")}</small><b>{num(plan.risk.minStressDays)}–{num(plan.risk.maxStressDays)}</b></div></div>
    <details><summary>{t("Bu bölgenin maliyet kalemleri")}</summary><dl>
      {[["Su",plan.bill.waterMinor],["Enerji",plan.bill.energyMinor],["İşçilik",plan.bill.laborMinor],["Hazırlık",plan.bill.setupMinor]].map(([title,cost])=>
        <div key={title}><dt>{t(title)}</dt><dd>{money(cost)}</dd></div>)}
    </dl></details>
    <p>{t("Turuncu: seçili günde model stresi · Mavi: model stresi yok")}</p>
  </div>;
}

export function ArchitectScenario({resource,detail,onRun,onOverlay,field,onNavigate,initialPlan,loading}) {
  const run=detail?.run?.verified ? detail.run : null;
  const history=resource?.history||[];
  const [position,setPosition]=useState(0);
  const [choice,setChoice]=useState(initialPlan||"");
  const option=run?.result.options.find(item=>item.key===choice)||
    run?.result.options.find(item=>item.key===run.result.advice?.option)||run?.result.options[0];
  const selected=option?.traces[0].rows[Math.min(position,option.traces[0].rows.length-1)];
  useEffect(()=>{
    onOverlay(run?.sameBoundary&&selected?{id:run.id,stress:selected.actualEtMm+1e-9<selected.potentialEtMm}:null);
    return ()=>onOverlay(null);
  },[run?.sameBoundary,run?.id,selected,onOverlay]);
  if(loading) return <p role="status">{t("Kayıtlı senaryo yükleniyor…")}</p>;
  if(!run?.sameBoundary) return <>
    <p>{t("Bu parsel sınırına bağlı güncel senaryo koşumu bulunamadı.")}</p>
    <button className="field-studio-link" onClick={()=>onNavigate("scenarios",field)}>{t("Sulama senaryolarını aç")}<ArrowUpRight size={15}/></button>
  </>;
  const {options,dates,thresholdMm}=run.result, index=Math.min(position,dates.length-1);
  const chosen=option;
  const reference=options[0];
  const central=chosen.traces[0].rows[index];
  const [low,high]=[Math.min,Math.max].map(fn=>fn(...chosen.traces.map(tr=>tr.rows[index].depletionMm)));
  return <>
    <label>{t("Koşum")}<select value={run.id} onChange={event=>{onRun(event.target.value);setPosition(0);setChoice("");}}>
      {!history.some(item=>item.id===run.id)&&<option value={run.id}>{t("Açık koşum")}</option>}
      {history.map(item=><option key={item.id} value={item.id}>{item.dates[0]} / {item.dates.at(-1)}{item.synthetic?" · Örnek":""}</option>)}
    </select></label>
    <label>{t("Plan")}<select value={chosen.key} onChange={event=>setChoice(event.target.value)}>
      {options.map(item=><option key={item.key} value={item.key}>{label(item.key,dates)}</option>)}</select></label>
    <label>{t("Senaryo günü")} · {dates[index]}<input type="range" min="0" max={dates.length-1} value={index}
      onChange={event=>{setPosition(Number(event.target.value));}}/></label>
    <p>{t("Parsel geneli · Model")}{run.manifest.synthetic?" · Sentetik örnek":!run.active?" · Arşiv":""}<br/>{t("Turuncu: seçili günde model stresi · Mavi: model stresi yok")}</p>
    <div className="architect-stats"><div><small>{t("Kök bölgesi su açığı")}</small><b>{num(central.depletionMm)} mm</b></div>
      <div><small>{t("Referans su açığı")}</small><b>{num(reference.traces[0].rows[index].depletionMm)} mm</b></div>
      <div><small>{t("Stres eşiği")}</small><b>{num(thresholdMm)} mm</b></div>
      <div><small>{t("Hava duyarlılığı")}</small><b>{num(low)}–{num(high)} mm</b></div>
      <div><small>{t("Toplam su")}</small><b>{num(chosen.volumeM3)} m³</b></div>
      <div><small>{t("Tahmini toplam gider")}</small><b>{money(chosen.bill?.totalMinor)}</b></div></div>
    <div className="architect-context-actions">{[["twin","Dijital ikizde aç"],["scenarios","Senaryolarda aç"],["economics","Maliyeti aç"]].map(([page,title])=>
      <button key={page} className="field-studio-link" onClick={()=>onNavigate(page,field,{metric:"dynamic-twin",analysis:run.id})}>{t(title)}<ArrowUpRight size={15}/></button>)}</div>
  </>;
}
