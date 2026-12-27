import { translate } from "../../i18n/locale.js";
import { useEffect, useState } from "react";
import { Layers3, Satellite } from "lucide-react";
import { fetchAnalysisImage } from "../../api";
import ParcelMap from "./ParcelMap";

export function sceneDatesFor(analysis) {
  return [...new Set((analysis?.scenes || [])
    .map((scene) => scene.properties?.datetime?.slice(0, 10))
    .filter(Boolean))].sort().reverse();
}

export function sceneDay(day) {
  return new Intl.DateTimeFormat("tr-TR", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  }).format(new Date(day));
}

export default function SatelliteScene({ field, analysis, archiveId, dates, day, onDay, layer, onLayer, layers, compact = true }) {
  const [request, setRequest] = useState(null);
  const [rendered, setRendered] = useState(null);
  const [compare,setCompare]=useState(false),[position,setPosition]=useState(50),[secondDate,setSecondDate]=useState(""),[secondLayer,setSecondLayer]=useState(""),[second,setSecond]=useState(null),[compareError,setCompareError]=useState("");
  const alternateDate=secondDate&&dates.includes(secondDate)?secondDate:dates.find(value=>value!==day)??day;
  const alternateLayer=secondLayer&&layers.some(item=>item.id===secondLayer)?secondLayer:layer;
  const [retry, setRetry] = useState(0);
  const hasGeometry = Boolean(field.geometry);
  const analysisId = archiveId || analysis?.historyId;
  const sceneKey = JSON.stringify([field.id, analysisId, analysis?.fetchedAt]);
  const requestKey = JSON.stringify([sceneKey, day, layer, retry]);
  const image = rendered?.sceneKey === sceneKey && hasGeometry ? rendered.image : null;
  const state = request?.key === requestKey ? request : null;
  const busy = Boolean(day && hasGeometry && !state);

  useEffect(() => {
    if (!day || !hasGeometry) return;
    const controller = new AbortController();
    setRequest(null);
    fetchAnalysisImage(field.id, { date: day, layer, analysisId, signal: controller.signal })
      .then((nextImage) => {
        if (controller.signal.aborted) {
          URL.revokeObjectURL(nextImage.url);
          return;
        }
        setRendered({ sceneKey, image: nextImage });
        setRequest({ key: requestKey });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setRequest({ key: requestKey, error: error.message });
      });
    return () => controller.abort();
  }, [field.id, hasGeometry, analysisId, day, layer, requestKey, sceneKey]);

  useEffect(() => () => {
    if (rendered) URL.revokeObjectURL(rendered.image.url);
  }, [rendered]);

  useEffect(()=>{
    if(!compare||!alternateDate||!hasGeometry)return;
    const controller=new AbortController();let url;
    setSecond(null);setCompareError("");
    fetchAnalysisImage(field.id,{date:alternateDate,layer:alternateLayer,analysisId,signal:controller.signal}).then(result=>{
      url=result.url;if(controller.signal.aborted){URL.revokeObjectURL(url);return;}setSecond(result);
    }).catch(error=>{if(!controller.signal.aborted)setCompareError(error.message);});
    return ()=>{controller.abort();if(url)URL.revokeObjectURL(url);};
  },[compare,alternateDate,alternateLayer,field.id,analysisId,hasGeometry]);
  const aligned=compare&&second&&image&&second.bounds.length===image.bounds.length&&second.bounds.every((v,i)=>Math.abs(v-image.bounds[i])<1e-8);
  const legend = image?.legend;
  const coverage = image?.totalPixels > 0 ? 100 * image.validPixels / image.totalPixels : null;

  return (
    <section className="satellite-scene" aria-label={translate("Uydu gözlem haritası")}>
      <header className="satellite-scene-head">
        <span className="satellite-scene-icon"><Satellite size={19} aria-hidden="true" /></span>
        <div>
          <span className="eyebrow">{translate("UYDU GÖZLEMİ")}</span>
          <h2>{translate("Parselin uydu görünümü")}</h2>
        </div>
        <label><Layers3 size={16} aria-hidden="true" /><span className="sr-only">{translate("Uydu görüntü katmanı")}</span>
          <select aria-label={translate("Uydu görüntü katmanı")} value={layer} onChange={(event) => onLayer(event.target.value)}>
            {layers.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
      </header>
      {hasGeometry ? (
        <ParcelMap pinNorth key={field.id} geometry={field.geometry} image={image} comparisonImage={aligned?second:null} comparisonPosition={position}
          height="clamp(285px, 45vh, 480px)" animateImagery compact={compact} />
      ) : <div className="empty">{translate("Bu kayıtta haritada gösterilecek parsel sınırı yok.")}</div>}
      <div className="satellite-scene-meta" aria-live="polite">
        <div>
          <strong>{image ? `${image.layer} · ${sceneDay(image.date)}` : translate("Uydu altlığı · kayıtlı parsel sınırı")}</strong>
          <p>{image ? `${analysis.source || "Sentinel-2 L2A"}${coverage != null ? ` · %${coverage.toLocaleString("tr-TR", { maximumFractionDigits: 1 })} geçerli piksel` : ""}` :
            dates.length ? translate("Katalogdaki çekimi seçin.") : translate("Katalogda bu analiz için görüntü tarihi yok.")}</p>
        </div>
        {legend && (
          <div className="satellite-scene-legend" title={legend.method}>
            {Array.isArray(legend.colors) && legend.colors.length > 1 && <span aria-hidden="true"
              style={{ backgroundImage: `linear-gradient(90deg,${legend.colors.join(",")})` }} />}
            <small>{legend.min.toLocaleString("tr-TR")} – {legend.max.toLocaleString("tr-TR")} {legend.unit}</small>
          </div>
        )}
        {busy && <small role="status">{layer} · {sceneDay(day)}{translate("görüntüsü alınıyor…")}</small>}
        {state?.error && <div className="satellite-scene-error">
          <p role="alert">{state.error}</p>
          <button className="text-button" onClick={() => setRetry((value) => value + 1)}>{translate("Katmanı yeniden dene")}</button>
        </div>}
      </div>
      {dates.length>0&&hasGeometry&&<div className="la-raster-tools"><button className="secondary" type="button" aria-pressed={compare} onClick={()=>setCompare(v=>!v)}>Görüntü perdesi</button>{compare&&<><label>Sol katman<select value={alternateLayer} onChange={e=>setSecondLayer(e.target.value)}>{layers.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label><label>Sol tarih<select value={alternateDate} onChange={e=>setSecondDate(e.target.value)}>{dates.map(value=><option key={value}>{value}</option>)}</select></label>{aligned?<label>Perde · %{position}<input type="range" min="0" max="100" aria-label="Görüntü karşılaştırma perdesi" value={position} onChange={e=>setPosition(+e.target.value)}/></label>:<p role="status">{compareError||(!second||!image?"İkinci görüntü hazırlanıyor…":"Görseller aynı coğrafi sınırda değil. Perde uygulanamadı.")}</p>}</>}</div>}
      {dates.length>0&&<div className="la-filmstrip" aria-label="Uydu çekimleri">{dates.map(value=>{
        const scene=analysis?.scenes?.find(item=>item.properties?.datetime?.slice(0,10)===value);const cloud=scene?.properties?.["eo:cloud_cover"];
        return <button type="button" aria-pressed={value===day} key={value} onClick={()=>onDay(value)}>{sceneDay(value)}<small>{Number.isFinite(cloud)?"Bulut %"+cloud.toLocaleString("tr-TR",{maximumFractionDigits:1}):"Bulut bilgisi yok"}</small></button>;
      })}</div>}
      {dates.length > 0 && <div className="satellite-scene-dates">
        <label><span>{translate("Çekim tarihi")}</span>
          <select value={day || ""} onChange={(event) => onDay(event.target.value)}>
            {dates.map((date) => <option value={date} key={date}>{sceneDay(date)}</option>)}
          </select>
        </label>
        <span>{dates.length}{translate("katalog tarihi")}</span>
      </div>}
    </section>
  );
}
