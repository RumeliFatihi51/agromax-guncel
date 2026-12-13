
import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export default function StudyMap({geometry, points, picking, setPoint, t}) {
  const host = useRef(null);
  const instance = useRef(null);
  const markerLayer = useRef(null);
  const active = useRef({picking,setPoint});
  active.current={picking,setPoint};
  useEffect(()=>{
    if (!geometry || !host.current) return;
    const map=L.map(host.current,{zoomControl:true,scrollWheelZoom:false,keyboard:true,attributionControl:false});
    instance.current=map;
    const boundary=L.geoJSON(geometry,{style:{
      color:"#286052", weight:2, fillColor:"#7dad90", fillOpacity:0.32,
    }}).addTo(map);
    if(boundary.getBounds().isValid())map.fitBounds(boundary.getBounds(),{padding:[26,26],maxZoom:17});
    const layer=L.layerGroup().addTo(map);
    markerLayer.current=layer;
    map.on("click",event=>{
      const {picking:arm,setPoint:select}=active.current;
      if(arm&&select)select(arm,[Number(event.latlng.lng.toFixed(7)),Number(event.latlng.lat.toFixed(7))]);
    });
    const resize = new ResizeObserver(()=>map.invalidateSize());
    resize.observe(host.current);
    return ()=>{
      resize.disconnect();
      instance.current=null;
      markerLayer.current=null;
      map.remove();
    };
  },[geometry]);
  useEffect(()=>{
    const layer=markerLayer.current;
    if(!layer)return;
    layer.clearLayers();
    for(const [key,coords] of Object.entries(points)){
      if(!coords||coords.length!==2||!coords.every(Number.isFinite)||Math.abs(coords[0])>180||Math.abs(coords[1])>90)continue;
      L.circleMarker([coords[1],coords[0]],{
        radius:8,color:"white",weight:2,fillOpacity:1,
        fillColor:key==="reference"?"#296750":"#a24b31",
      }).bindTooltip(key==="reference"?t("Kontrol","Reference"):t("Alternatif","Alternative"))
        .addTo(layer);
    }
  },[geometry,points,t]);
  return <div className="field-study-map-box">
    <div ref={host} className="field-study-map" aria-label={t("Parsel sınırı ve ölçüm noktaları","Parcel boundary and measurement points")}/>
    <p>{picking?t("Seçili ölçüm noktası için parsel içine tıkla. Koordinat alanlarını da kullanabilirsin.",
      "Click inside the parcel for the selected measurement point. You can also enter coordinates."):
      t("Parselin kayıtlı sınırı ve deney noktaları","Saved parcel boundary and experiment sites")}</p>
  </div>;
}
