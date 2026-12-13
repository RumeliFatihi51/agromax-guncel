import { useEffect,useMemo,useState } from "react";
import { ArrowUpRight,Crosshair } from "lucide-react";
import { api,apiBinary } from "../../api";
import { translate as t } from "../../i18n/locale";
import { changeAtlas,droneSurfaceDifference } from "../../../shared/architect-atlas";
import { terrainSection } from "../../../shared/architect-spatial";
import { ArchitectProfile } from "./ArchitectTools";
import { readHeight } from "./DroneTerrain";
import { colorScale } from "./colors";

const CLASS_COLORS=[[117,119,129],[199,78,51],[210,191,110],[50,171,144]];
const classes=["Veri boşluğu","Kalıcı gerileme","Belirgin örüntü yok","Toparlanma"];
const fmt=(n,d=2)=>Number.isFinite(n)?n.toLocaleString("tr-TR",{maximumFractionDigits:d}):"—";

export function ChangeAtlas({field,geometryVersion,metric,observations,onLayer,onFocus}) {
  const [threshold,setThreshold]=useState("0.03"),[limit,setLimit]=useState(4);
  const [request,setRequest]=useState(null),[output,setOutput]=useState(null),[state,setState]=useState("");
  const latest=observations[0];
  const choices=observations.filter(row=>row.method===latest?.method&&row.provider===latest?.provider&&Number.isFinite(row.metrics?.[metric])).slice(0,limit);
  useEffect(()=>{
    onLayer(output?{raster:output.raster,scale:{min:0,max:3,palette:CLASS_COLORS}}:null);
    return()=>onLayer(null);
  },[output,onLayer]);
  useEffect(()=>{
    if(!request)return;
    const controller=new AbortController();
    (async()=>{
      try{
        const series=[];
        for(const row of request.rows) {
          series.push(await api("records/"+field.id+"/image",{format:"values",date:row.date,layer:request.metric,analysisId:row.id},"POST",{signal:controller.signal}));
        }
        if(controller.signal.aborted)return;
        const result=changeAtlas(series,field.geometry,request.threshold);
        setOutput(result);setState(result?"":"Kaynak ızgaraları aynı çözünürlük ve yöntemle eşleşmedi.");
      }catch(error){if(!controller.signal.aborted)setState(error.message);}
    })();
    return()=>controller.abort();
  },[request,field.id,field.geometry]);
  function submit(event) {
    event.preventDefault();setOutput(null);setState("Uydu hücreleri tarihlere göre okunuyor…");
    setRequest({rows:choices,threshold:Number(threshold),metric,geometryVersion});
  }
  return <div className="architect-extended">
    <p>{t("En az üç eşleşen tarihte hücre bazında değişimi incele.")}</p>
    <form onSubmit={submit}>
      <label>{t("Gözlem sayısı")}<select value={limit} onChange={event=>setLimit(Number(event.target.value))}>{[3,4,5,6].map(n=><option key={n}>{n}</option>)}</select></label>
      <label>{t("İndeks değişim eşiği")}<input required type="number" min="0.001" max="10" step=".001" value={threshold} onChange={event=>setThreshold(event.target.value)}/></label>
      <button className="field-studio-link" disabled={choices.length<3}>{t("Atlası hesapla")}<ArrowUpRight size={15}/></button>
    </form>
    <small>{metric} · {choices.length} {t("uyumlu arşiv tarihi")}</small>
    {state&&<p role="status">{t(state)}</p>}
    {output&&<>
      <p>{output.dates.join(" · ")}</p>
      <dl>{classes.map((name,i)=><div key={name}><dt><i style={{background:"rgb("+CLASS_COLORS[i].join(",")+")"}}/>{t(name)}</dt><dd>{fmt(output.areas[i]/1000)} da</dd></div>)}</dl>
      {output.components.slice(0,4).map((region,i)=><button className="field-studio-link" type="button" key={i} onClick={()=>onFocus(region.coordinate)}>
        {t(classes[region.code])} · {fmt(region.squareMeters/1000)} da<Crosshair size={14}/></button>)}
    </>}
  </div>;
}

export function DroneDifference({field,frame,datasets,onLayer,line,onDraw}) {
  const ready=datasets.filter(item=>item.state==="ready"&&item.layers?.dtm);
  const [a,setA]=useState(""),[b,setB]=useState(""),[request,setRequest]=useState(null),[output,setOutput]=useState(null),[status,setStatus]=useState("");
  const [models,setModels]=useState(null);
  const profile=useMemo(()=>models&&line?terrainSection(frame,{resolution:Math.max(...models.map(model=>model.resolution)),sample:(x,y)=>{
    const [a,b]=models.map(model=>model.sample(x,y));return Number.isFinite(a)&&Number.isFinite(b)?b-a:null;
  }},line):null,[models,frame,line]);
  const before=ready.find(item=>item.id===a),after=ready.find(item=>item.id===b);
  const valid=before&&after&&before.capturedOn<after.capturedOn;
  useEffect(()=>{
    onLayer(output?{raster:output.raster,scale:colorScale(output.raster,null,true)}:null);
    return()=>onLayer(null);
  },[output,onLayer]);
  useEffect(()=>{
    if(!request)return;
    const controller=new AbortController();
    async function sample(dataset) {
      const blob=await apiBinary("v1/fields/"+field.id+"/terrain-datasets/"+dataset.id+"/layers/dtm",{signal:controller.signal});
      const bitmap=await createImageBitmap(blob,{colorSpaceConversion:"none"});
      try{return readHeight(bitmap,dataset.layers.dtm,frame);}finally{bitmap.close();}
    }
    (async()=>{
      try{
        const [first,second]=await Promise.all(request.map(sample));
        if(controller.signal.aborted)return;
        const value=droneSurfaceDifference(field.geometry,first,second);
        setModels(value?[first,second]:null);setOutput(value);setStatus(value?"":"Ortak geçerli yükseklik hücresi yok.");
      }catch(error){if(!controller.signal.aborted)setStatus(error.message);}
    })();
    return()=>controller.abort();
  },[request,field.id,field.geometry,frame]);
  const options=ready.map(row=><option key={row.id} value={row.id}>{row.capturedOn} · {row.source}</option>);
  return <div className="architect-extended">
    <p>{t("İki drone ölçümünün ortak kapsama alanındaki yüzey yüksekliği farkını incele.")}</p>
    <form onSubmit={event=>{event.preventDefault();if(valid){setOutput(null);setModels(null);setStatus("Yükseklik katmanları okunuyor…");setRequest([before,after]);}}}>
      <label>{t("Önceki drone ölçümü")}<select required value={a} onChange={event=>setA(event.target.value)}><option value="">—</option>{options}</select></label>
      <label>{t("Sonraki drone ölçümü")}<select required value={b} onChange={event=>setB(event.target.value)}><option value="">—</option>{options}</select></label>
      <label>{t("İki ölçümün yükseklik referansı ve saha hizalaması aynı.")}<input type="checkbox" required/></label>
      <button className="field-studio-link" disabled={!valid}>{t("Yüzey farkını hesapla")}</button>
    </form>
    {ready.length<2&&<p>{t("İki farklı tarihe ait yükseklik modeli gerekli.")}</p>}
    {status&&<p role="status">{t(status)}</p>}
    {output&&<button className="field-studio-link" onClick={onDraw}>{t("İki tarih arasındaki fark kesitini çiz")}</button>}
    {profile&&<><p>{t("Yükseklik farkı · sonraki eksi önceki")}</p><ArchitectProfile data={profile}/></>}
    {output&&<dl><div><dt>{t("Ortak ölçülen alan")}</dt><dd>{fmt(output.covered/1000)} da</dd></div>
      <div><dt>{t("Alan ağırlıklı yüzey farkı")}</dt><dd>{fmt(output.mean,3)} m</dd></div>
      <div><dt>{t("En düşük ve en yüksek fark")}</dt><dd>{fmt(output.min,3)} / {fmt(output.max,3)} m</dd></div></dl>}
  </div>;
}
