import { useEffect,useMemo,useState } from "react";
import { LocateFixed, MapPin } from "lucide-react";
import { polygons, unproject, metricFrame } from "../../../shared/spatial";
import GeospatialMap from "../spatial/GeospatialMap";
import polygonClipping from "polygon-clipping";
import { api } from "../../api";
import RegionAttribution from "./RegionAttribution";
import RegionMemory from "./RegionMemory";
import PairedSurvey from "./PairedSurvey";
import SpectralContext from "./SpectralContext";

const trNumber=(value, digits=1)=>value.toLocaleString("tr-TR",{maximumFractionDigits:digits});
const coordinate=([longitude,latitude])=>Math.abs(latitude).toFixed(5)+"° "+(latitude<0?"G":"K")+
  ", "+Math.abs(longitude).toFixed(5)+"° "+(longitude<0?"B":"D");
const loadMessages={
  queued:"Uydu katmanları karşılaştırma sırasına alındı.",
  running:"Üç uydu katmanındaki geçerli pikseller karşılaştırılıyor.",
  unavailable:"Kaynak, karşılaştırılabilir bir raster sunmadı.",
  failed:"Uydu katmanları alınamadı.",
  superseded:"Parsel sınırı değişti. Yeni sınır için değerlendirme bekleniyor.",
};
function Plot({geometry,grid,regions,selected,setSelected,clip,spectral}) {
  const frame=useMemo(()=>metricFrame(geometry),[geometry]);
  const features=useMemo(()=>{
    const [west,south,east,north]=grid.bounds;
    const dx=(east-west)/grid.width,dy=(north-south)/grid.height;
    const source=polygons(geometry);
    function footprints(runs,color){
      const geometry=runs.flatMap(([row,first,last])=>{
        const x=west+first*dx,xx=west+(last+1)*dx,y=north-row*dy,yy=y-dy;
        const rectangle=[[x,y],[xx,y],[xx,yy],[x,yy],[x,y]].map(unproject);
        return polygonClipping.intersection([rectangle],source).map(coordinates=>({
          type:"Feature",geometry:{type:"Polygon",coordinates},properties:{color}
        }));
      });
      return geometry;
    }
    return [...regions.flatMap(region=>footprints(region.cellRuns,region.id===selected?"#b85d34":"#e2a764")),
      ...(spectral??[]).flatMap(region=>footprints(region.cooccurringRuns,"#397ca3"))];
  },[geometry,grid,regions,selected,spectral]);
  const markers=regions.map(region=>({id:region.id,coordinate:region.point}));
  const reference=regions.find(region=>region.id===selected)?.comparison?.point;
  const pointMarkers=reference?[...markers,{id:"reference",coordinate:reference}]:markers;
  return <div className="learning-zone-map quality-spatial-map" role="img" aria-label="Kayıtlı parsel sınırı ve gerileme bölgeleri">
    <GeospatialMap field={{id:clip,geometry}} frame={frame} mode="map" terrain={true} studioOverlay={features}
      markers={pointMarkers} selection={regions.find(row=>row.id===selected)?.point}
      onPoint={({marker})=>{if(marker&&marker.id!=="reference")setSelected(marker.id)}}/>
  </div>;
}

function PairedMeasurement({ job,region,fieldId,canWrite,onRefresh }) {
  const [metric,setMetric]=useState("vegetation_cover");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState(null);
  const latest=job.manifest.frames.at(-1).day;
  const lastAllowed=new Date(Date.parse(latest)+14*86400000).toISOString().slice(0,10);
  const today=new Date().toISOString().slice(0,10);
  const records=job.measurements.filter(row=>row.regionId===region.id);
  async function submit(event) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const payload={jobId:job.id,regionId:region.id,day:form.get("day"),metric,
      target:Number(form.get("target")),comparison:Number(form.get("comparison")),method:form.get("method"),
      ...(metric==="soil_moisture" ? {depthCm:Number(form.get("depthCm"))} : {})};
    setBusy(true);
    setMessage(null);
    try {
      await api("v1/fields/"+fieldId+"/learning/spatial-measurements",payload);
      setMessage({text:"Eşli saha ölçümü kaydedildi."});
      onRefresh();
    } catch(error) { setMessage({error:true,text:error.message}); }
    finally { setBusy(false); }
  }
  return <details>
    <summary>Eşli saha ölçümü</summary>
    {records.length ? <ul>{records.map(row=><li key={row.id}>
      {row.day} · {row.metric==="soil_moisture" ? "Hacimsel nem · "+row.payload.depthCm+" cm" : "Bitki örtüsü"} · hedef %{trNumber(row.payload.target,3)} · referans %{trNumber(row.payload.comparison,3)} · fark {trNumber(row.payload.difference,3)} yüzde puan
      <small> · {row.payload.method}</small>
    </li>)}</ul> : <p>Bu çift için saha ölçümü henüz yok.</p>}
    {canWrite && today<=lastAllowed && <form onSubmit={submit}>
      <label>Ölçüm türü<select value={metric} onChange={event=>setMetric(event.target.value)}>
        <option value="vegetation_cover">Bitki örtüsü (%)</option><option value="soil_moisture">Hacimsel toprak nemi (%)</option>
      </select></label>
      <label>Ölçüm tarihi<input name="day" type="date" min={latest} max={today} required defaultValue={today}/></label>
      <label>Hedef nokta (%)<input name="target" type="number" min="0" max="100" step="0.001" required/></label>
      <label>Karşılaştırma noktası (%)<input name="comparison" type="number" min="0" max="100" step="0.001" required/></label>
      {metric==="soil_moisture" && <label>İki nokta için aynı derinlik (cm)<input name="depthCm" type="number" min="0.1" max="250" step="0.1" required/></label>}
      <label>İki noktada kullanılan yöntem veya cihaz<input name="method" minLength={3} maxLength={120} required/></label>
      <button type="submit" disabled={busy}>Ölçümü kaydet</button>
    </form>}
    {canWrite && today>lastAllowed && <p>Bu görüntüye bağlı 14 günlük saha kayıt süresi doldu.</p>}
    {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
  </details>;
}

function ArchiveScan({fieldId,geometryVersion,onRefresh}) {
  const [status,setStatus]=useState(null);
  const [pending,setPending]=useState(false);
  async function scan() {
    setPending(true);setStatus(null);
    try {
      const result=await api("v1/fields/"+fieldId+"/learning/region-archive",{geometry:geometryVersion,limit:4});
      setStatus(result.queued.length ? result.queued.length+" arşiv tarihi kuyruğa alındı. Sonuçlar işlendiğinde bölge geçmişinde görünecek." :
        result.status==="queue_full" ? "Parselin tarama kuyruğu dolu. İşler tamamlandıktan sonra tekrar dene." : "Kuyruğa eklenecek uygun arşiv tarihi bulunamadı.");
      onRefresh();
    } catch(error) {setStatus(error.message);}
    finally {setPending(false);}
  }
  return <div className="learning-changes"><p>Son 90 gündeki kayıtlı Sentinel‑2 gözlemlerini, tarla sınırı ve raster kaynağı uygun olduğunda tarar.</p>
    <button type="button" disabled={pending} onClick={scan}>{pending?"Arşiv kontrol ediliyor…":"Kayıtlı uydu geçmişini tara"}</button>
    {status && <p role="status">{status}</p>}
  </div>;
}

export default function SpatialEvidence({ job,geometry,fieldId,onNavigate,canWrite,onRefresh,priority,geometryVersion,regionalVisit,onSaveZone }) {
  const [selected,setSelected]=useState("");
  const [showSpectral,setShowSpectral]=useState(false);
  const [spatialOpen,setSpatialOpen]=useState(false);
  useEffect(()=>{if (priority && priority.job===job?.id) setSelected(String(priority.id));},[priority,job?.id]);
  const archive=canWrite && geometryVersion && <ArchiveScan {...{fieldId,geometryVersion,onRefresh}}/>;
  if (!job) return <details id="learning-spatial-evidence"><summary><LocateFixed size={17}/> Parsel içi değişim</summary>
    <p>Aynı kaynak ve sınırdan, birbirinden ayrı üç uygun Sentinel‑2 gözlemi oluştuğunda bölgeler hesaplanır.</p>{archive}</details>;
  const result=job.result;
  const region=result?.regions?.find(row=>row.id===selected) ?? result?.regions?.[0];
  const observations=job.manifest.frames;
  return <details id="learning-spatial-evidence" className="learning-spatial" onToggle={event=>setSpatialOpen(event.currentTarget.open)}>
    <summary><LocateFixed size={17}/> Parsel içi değişim{result?.state==="ready" ? " · "+result.totalRegions+" bölge" : ""}</summary>
    <p>{observations.map(frame=>frame.day).join(" · ")} · NDVI · {job.manifest.provider}</p>
    {job.state!=="ready" && <p role="status">{job.reason==="provider_unconfigured" ? "İşçide bu raster sağlayıcısının bağlantısı yapılandırılmamış." : loadMessages[job.state]}</p>}
    {result?.state==="incompatible_grid" && <p>Rasterların çözünürlüğü veya koordinat ağı uyuşmuyor.</p>}
    {result?.state==="insufficient_coverage" && <p>Üç görüntünün ortak geçerli kapsamı %{trNumber(result.commonCoverage*100)} ({result.commonPixels} piksel). Bölge çıkarmak için yetersiz.</p>}
    {result?.state==="ready" && <>
      <p>Ortak geçerli kapsam %{trNumber(result.commonCoverage*100)} · {result.commonPixels} piksel · {result.grid.resolution.map(value=>trNumber(value)).join(" × ")} m</p>
      <p>Son görüntüde, iki önceki tarihe göre azalma görülen pikseller ortak alanın %{trNumber(result.broadDeclineShare*100)}’ini oluşturuyor.</p>
      {region ? <div className="learning-zone-layout">
        {spatialOpen&&<Plot geometry={geometry} grid={result.grid} regions={result.regions}
          selected={region.id} setSelected={setSelected} clip={"learning-zone-"+fieldId}
          spectral={showSpectral&&result.spectral?.state==="ready"?result.spectral.regions:null}/>}
        <div>
          <ol className="learning-zone-list">{result.regions.map((row,i)=><li key={row.id}><button type="button" aria-pressed={row.id===region.id}
            onClick={()=>setSelected(row.id)}>Bölge {i+1} · {trNumber(row.meanChange,3)} NDVI · {row.pixels} piksel</button></li>)}</ol>
          {canWrite&&onSaveZone&&<button type="button" onClick={()=>onSaveZone({job:job.id,region:region.id})}>Bu uydu bölgesinden dijital ikiz aç</button>}
          <p><MapPin size={16}/> İlk kontrol noktası {coordinate(region.point)}</p>
          {region.comparison ? <><p>Karşılaştırma noktası {coordinate(region.comparison.point)} · {trNumber(region.comparison.change,3)} NDVI farkı</p>
            <p>İki noktada örtüyü aynı yöntemle incele. Başlangıç NDVI düzeyleri birbirine yakın.</p>
            <PairedMeasurement key={job.id+"/"+region.id} {...{job,region,fieldId,canWrite,onRefresh}}/>
            <PairedSurvey key={"survey-"+job.id+"/"+region.id} {...{job,region,fieldId,geometryVersion,canWrite,onRefresh}} visit={regionalVisit}/></>
            : <p>Bu bölgeye yakın, başlangıç NDVI düzeyi benzer bir karşılaştırma noktası bulunamadı.</p>}
          <SpectralContext value={result.spectral} area={region} show={showSpectral} setShow={setShowSpectral}/>
          <RegionMemory key={job.id} {...{job,region,fieldId}} onSelect={setSelected}/>
          <RegionAttribution key={job.id+"/"+region.id} {...{job,region,fieldId,onNavigate}}/>
        </div>
      </div> : <p>Parsel genelinden ayrışan bitişik bir gerileme bölgesi saptanmadı.</p>}
      {!region && <><SpectralContext value={result.spectral} show={false} setShow={setShowSpectral}/>
        <RegionMemory key={job.id} {...{job,fieldId}} onSelect={setSelected}/></>}
      <p>Piksel farkı, sahada doğrulanacak bir işarettir. Aynı renkli hücreler tek bölge olarak işaretlenir.</p>
      {result.totalRegions>result.regions.length && <p>En belirgin {result.regions.length} bölge gösteriliyor.</p>}
    </>}
    {archive}
    {job.state==="ready" && <button type="button" className="text-button" onClick={()=>onNavigate("field-insights",fieldId,{analysis:observations.at(-1).analysis})}>Son uydu kaydını aç</button>}
  </details>;
}
