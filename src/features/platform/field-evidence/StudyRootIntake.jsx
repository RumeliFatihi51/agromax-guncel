
import { useEffect, useRef, useState } from "react";
import { Database, Plus } from "lucide-react";
import { api } from "../../../api";
import { usePilotJob } from "../usePilotJob";
import { kindLabel, uid } from "./format";

function LayerInputs({layers,setLayers,forecast,t}) {
  return <>
    {layers.map((layer,index)=><fieldset key={layer}>
      <legend>{t("Toprak katmanı","Soil layer")} {index+1}</legend>
      <div className="field-study-grid">
        <label>{t("Üst sınır (cm)","Top depth (cm)")}
          <input type="number" name={"top-"+layer} min={0} max={300} step="any" defaultValue={index===0?0:undefined} required/>
        </label>
        <label>{t("Alt sınır (cm)","Bottom depth (cm)")}
          <input type="number" name={"bottom-"+layer} min={0.01} max={300} step="any"
            defaultValue={index===0?forecast.rootDepthCm:undefined} required/>
        </label>
        <label>{t("Hacimsel nem (%)","Volumetric moisture (%)")}
          <input type="number" name={"moisture-"+layer} min={0} max={100} step="any" required/>
        </label>
      </div>
    </fieldset>)}
    <div className="field-study-actions">
      <button type="button" className="secondary" disabled={layers.length>=12}
        onClick={()=>setLayers(items=>[...items,uid()])}><Plus size={16}/>{t("Katman ekle","Add layer")}</button>
      {layers.length>1&&<button type="button" className="text-button" onClick={()=>setLayers(items=>items.slice(0,-1))}>
        {t("Son katmanı çıkar","Remove last layer")}
      </button>}
    </div>
  </>;
}

function makeLayers(data,layers,rootDepth) {
  const rows=layers.map(id=>({
    top:Number(data.get("top-"+id)),
    bottom:Number(data.get("bottom-"+id)),
    moisture:Number(data.get("moisture-"+id)),
  })).sort((a,b)=>a.top-b.top);
  const near=(a,b)=>Math.abs(a-b)<1e-6;
  if(!near(rows[0].top,0)||rows.some((row,index)=>row.top>=row.bottom||index>0&&!near(rows[index-1].bottom,row.top))||
      rows.at(-1).bottom<rootDepth-1e-6)return null;
  return rows;
}

export default function StudyRootIntake({study,today,t,field,onReady}) {
  const forecast=study.source.forecast;
  const choices=forecast.validDays.filter(day=>day<today);
  const [day,setDay]=useState(choices[0]??"");
  const [layers,setLayers]=useState(["surface"]);
  const [profile,setProfile]=useState(null);
  const [log,setLog]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [pendingReport,setPendingReport]=useState(false);
  const intents=useRef({profile:null,log:null});
  const saved=useRef(false);
  const days=(forecast.bridgeDay?[forecast.bridgeDay]:[]).concat(choices.filter(item=>item<=day));
  usePilotJob(profile,setProfile);
  usePilotJob(log,setLog);
  const processing=[profile,log].some(job=>["queued","running"].includes(job?.state));

  useEffect(()=>{
    if(profile?.state!=="succeeded"||log?.state!=="succeeded"||saved.current)return;
    saved.current=true;
    setPendingReport(true);
    Promise.resolve(onReady()).finally(()=>setPendingReport(false));
  },[profile?.state,log?.state,onReady]);

  async function record(kind,metadata,key) {
    const signature=JSON.stringify(metadata);
    if(intents.current[key]?.signature!==signature)intents.current[key]={signature,id:uid()};
    const result=await api("v1/terra-brain/fields/"+field+"/imports",metadata,"POST",
      {headers:{"Idempotency-Key":intents.current[key].id}});
    return result.job;
  }
  async function submit(event) {
    event.preventDefault();
    setError("");
    const data=new FormData(event.currentTarget);
    const soil=makeLayers(data,layers,forecast.rootDepthCm);
    if(!soil){
      setError(t("Katmanlar yüzeyden başlamalı, boşluksuz devam etmeli ve kök derinliğini kapsamalı.",
        "Layers must start at the surface, be contiguous and cover the full root depth."));
      return;
    }
    const base={
      schemaVersion:1,season:forecast.season,geometryVersion:study.geometry,observedOn:day,
      permissionConfirmed:true,origin:"measurement",
    };
    const soilPayload={...base,kind:"moisture",source:data.get("profileSource"),measurementMethod:data.get("profileMethod"),
      csv:["date,top_cm,bottom_cm,moisture,unit",...soil.map(row=>[day,row.top,row.bottom,row.moisture,"%"].join(","))].join("\n")};
    const logPayload={...base,kind:"irrigation",source:data.get("waterSource"),measurementMethod:data.get("waterMethod"),
      csv:["date,gross_mm",...days.map(date=>date+","+data.get("water-"+date))].join("\n")};
    setBusy(true);
    setProfile(null);
    setLog(null);
    saved.current=false;
    try{
      const results=await Promise.allSettled([record("moisture",soilPayload,"profile"),record("irrigation",logPayload,"log")]);
      if(results[0].status==="fulfilled")setProfile(results[0].value);
      if(results[1].status==="fulfilled")setLog(results[1].value);
      const errors=results.filter(row=>row.status==="rejected");
      if(errors.length)setError(errors.map(row=>row.reason.message).join(" "));
    }finally{
      setBusy(false);
    }
  }

  return <details className="field-study-subsection">
    <summary>{t("Kök profili ve günlük sulamayı bağla","Link root profile and daily irrigation")}</summary>
    {!choices.length?<p>{t("İlk tahmin günü tamamlanınca saha ölçümü eklenebilir.","Field measurements can be added after the first forecast day closes.")}</p>:
      <form className="field-study-form is-inline" onSubmit={submit}>
        <h3>{t("Parsel ölçeğindeki ölçümleri kaydet","Record parcel-scale observations")}</h3>
        <p>{t("Nokta deneyi ölçümleri ayrı kalır. Bu form parselin kök profilini ve aynı günlerdeki ölçülmüş brüt sulamayı kaydeder.",
          "Point-study readings stay separate. This form records a parcel root profile and measured gross irrigation for the same dates.")}</p>
        <fieldset disabled={busy||processing||pendingReport}>
          <legend>{t("Tahmin günü ve kök profili","Forecast day and root profile")}</legend>
          <div className="field-study-grid">
            <label>{t("Tamamlanmış tahmin günü","Completed forecast day")}
              <select value={day} onChange={event=>setDay(event.target.value)}>
                {choices.map(date=><option key={date} value={date}>{date}</option>)}
              </select>
            </label>
            <label>{t("Profil kaynağı","Profile source")}<input name="profileSource" required maxLength={160}/></label>
            <label>{t("Profil cihazı veya yöntemi","Profile instrument or method")}<input name="profileMethod" required maxLength={160}/></label>
          </div>
          <p>{t("Kök derinliği","Root depth")} · {forecast.rootDepthCm} cm</p>
          <LayerInputs {...{layers,setLayers,forecast,t}}/>
        </fieldset>
        <fieldset disabled={busy||processing||pendingReport}>
          <legend>{t("Gerçekleşen brüt sulama","Actual gross irrigation")}</legend>
          <p>{t("Ölçülen sıfır için 0 yaz. Bir günün kaydı yoksa önce sulama günlüğünü tamamla.",
            "Enter 0 for a measured zero. Complete the irrigation log if a day is missing.")}</p>
          <div className="field-study-grid">
            <label>{t("Sulama kaynağı","Irrigation source")}<input name="waterSource" required maxLength={160}/></label>
            <label>{t("Sulama ölçüm yöntemi","Irrigation measurement method")}<input name="waterMethod" required maxLength={160}/></label>
            {days.map(date=><label key={date}>{date} (mm)
              <input name={"water-"+date} type="number" min={0} max={350} step="any" required/>
            </label>)}
          </div>
          <label className="field-study-check"><input type="checkbox" required name="permission"/>
            {t("Saha kayıtlarını kullanmaya yetkim var.","I have permission to use these field records.")}
          </label>
        </fieldset>
        <button type="submit" className="primary" disabled={busy||processing||pendingReport}>
          <Database size={16}/>{t("Girdileri kaydet ve raporu yenile","Save inputs and refresh report")}
        </button>
        {error&&<p role="alert" className="field-study-alert">{error}</p>}
        <ul className="field-study-history">
          {[[profile,t("Kök profili","Root profile")],[log,t("Sulama günlüğü","Irrigation log")]].filter(([job])=>job).map(([job,label])=>
            <li key={label}><strong>{label}</strong> · {kindLabel(job.state,t)}{job.error&&<p role="alert">{job.error.message}</p>}</li>)}
        </ul>
        {pendingReport&&<p role="status">{t("Tahmin yeniden eşleştiriliyor…","Matching the forecast…")}</p>}
      </form>}
  </details>;
}
