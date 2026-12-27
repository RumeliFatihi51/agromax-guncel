import { currencyFormatter } from "../../i18n/currency.js";
import { useEffect, useMemo, useState } from "react";
import { metricFrame } from "../../../shared/spatial";
import GeospatialMap from "./GeospatialMap";
import { useDroneTerrain } from "./DroneTerrain";
import { useDroneTerrainSource, useTerrainSample } from "./map-terrain";
import { getLocale } from "../../i18n/locale";
import "./scenario-terrain.css";

const command={type:"mission-overview",instant:true};
const stressed=row=>row.actualEtMm+1e-9<row.potentialEtMm;
export default function ScenarioTerrain({field,run,initialPlan}) {
  const tr=getLocale()==="tr";
  const text=(a,b)=>tr?a:b;
  const { dates, options, capacityMm, soil }=run.result;
  const [index,setIndex]=useState(0),[leftKey,setLeftKey]=useState(options[0].key);
  const [rightKey,setRightKey]=useState(initialPlan&&initialPlan!==options[0].key?initialPlan:options[1]?.key||options[0].key);
  const [leftMap,setLeftMap]=useState(null),[rightMap,setRightMap]=useState(null);
  const [errors,setErrors]=useState(0);
  const frame=useMemo(()=>metricFrame(field.geometry),[field.geometry]);
  const drone=useDroneTerrain(field.id,run.manifest.geometry,frame,!!run.manifest.geometry,true,false);
  const terrainDefinition=useDroneTerrainSource(frame,drone.dtm,useTerrainSample(frame,!!drone.dtm));
  const number=new Intl.NumberFormat(tr?"tr-TR":"en-GB",{maximumFractionDigits:1});
  const money=currencyFormatter(tr?"tr-TR":"en-GB", {currency:"TRY"});
  const labels={baseline:text("Referans","Reference"),none:text("Sulamasız","Rainfed"),manual:text("Özel plan","Custom plan"),split:text("Bölünmüş plan","Split plan")};
  function title(key) {return key.startsWith("day-") ? dates[Number(key.slice(4))] : labels[key]||key;}
  useEffect(()=>{
    if(!leftMap||!rightMap) return;
    const mirror=()=>rightMap.jumpTo({center:leftMap.getCenter(),zoom:leftMap.getZoom(),pitch:leftMap.getPitch(),bearing:leftMap.getBearing()});
    leftMap.on("move",mirror);
    mirror();
    return ()=>leftMap.off("move",mirror);
  },[leftMap,rightMap]);
  const left=options.find(item=>item.key===leftKey)||options[0];
  const right=options.find(item=>item.key===rightKey)||options[1]||options[0];
  return <section className="scenario-terrain" aria-label={text("3D senaryo karşılaştırması","3D scenario comparison")}>
    <header><div><h3>{text("İki plan, aynı tarla","Two plans, one field")}</h3>
      {run.manifest.synthetic&&<span className="scenario-sample">{text("Sentetik model girdileri","Synthetic model inputs")}</span>}
      <p>{text("Sol haritayı hareket ettir. Sağdaki aynı açıdan takip eder.","Move the left map. The right map follows the same camera.")}</p></div>
      <label>{text("Senaryo günü","Scenario day")} <b>{dates[index]}</b>
        <input type="range" min="0" max={dates.length-1} value={index} onChange={event=>setIndex(Number(event.target.value))}/>
      </label></header>
    {errors>0&&<p role="status">{text("Bir 3D görünüm açılamadı. Plan değerlerini aşağıda okuyabilirsin.","A 3D view could not open. Plan values are available below.")}</p>}
    <div className="scenario-terrain-grid">{[[left,setLeftKey,setLeftMap,true],[right,setRightKey,setRightMap,false]].map(([plan,select,onMapReady,primary])=>{
      const row=plan.traces[0].rows[index];
      const stress=stressed(row);
      const overlay=[{type:"Feature",geometry:field.geometry,properties:{color:stress?"#ff965b":"#5edada"}}];
      const deficitShare=capacityMm>0?Math.min(1,Math.max(0,row.depletionMm/capacityMm)):null;
      return <article key={primary?"A":"B"}><label>{primary?text("Sol plan","Left plan"):text("Sağ plan","Right plan")}
          <select value={plan.key} onChange={event=>select(event.target.value)}>{options.map(item=><option key={item.key} value={item.key}>{title(item.key)}</option>)}</select>
        </label>
        <div className="scenario-terrain-map"><GeospatialMap {...{field,frame,command,onMapReady,terrainDefinition}}
          droneImagery={drone.imagery} mission compact studio interaction={primary} terrain studioOverlay={overlay} onError={()=>setErrors(value=>value+1)}/></div>
        <dl><div><dt>{text("Kök bölgesi su açığı","Root-zone depletion")}</dt><dd>{number.format(row.depletionMm)} mm</dd></div>
          <div><dt>{text("Seçili gün","Selected day")}</dt><dd data-stress={stress}>{stress?text("Model stresi","Modelled stress"):text("Stres yok","No modelled stress")}</dd></div>
          <div><dt>{text("Plan suyu","Plan water")}</dt><dd>{number.format(plan.volumeM3)} m³</dd></div>
          <div><dt>{text("Plan gideri","Plan costs")}</dt><dd>{plan.bill?money.format(plan.bill.totalMinor/100):"—"}</dd></div></dl>
        {deficitShare!==null&&<div className="scenario-root">
          <div className="scenario-root-block" role="img" aria-label={text("Modellenen kök bölgesi su durumu","Modelled root-zone water")} style={{"--root-water":(1-deficitShare)*100+"%"}}/>
          <p>{text("Kök bölgesi modeli","Root-zone model")} · {number.format(soil.rootDepthM*100)} cm<br/>
            {text("Toplam kapasite","Total capacity")} {number.format(capacityMm)} mm</p>
        </div>}
      </article>;
    })}</div>
    <p>{text("Renk, seçili günün parsel geneli model sonucunu gösterir. Kök bölgesi çizimi tek katmanlı model özetidir.","Color represents the field-wide model result for the selected day. The root-zone graphic summarizes the single-layer model.")}</p>
  </section>;
}
