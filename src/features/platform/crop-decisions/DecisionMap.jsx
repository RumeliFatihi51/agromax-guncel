
import { useEffect,useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { text } from "../crop-intelligence/presentation";

export default function DecisionMap({parcel,boundary,current}) {
  const container=useRef(null);
  useEffect(()=>{
    if(!container.current || !boundary.shape)return;
    const map=L.map(container.current,{scrollWheelZoom:false,attributionControl:false});
    if(parcel&&current)L.geoJSON(parcel,{style:{color:"#667b72",weight:1.5,fillOpacity:.08}}).addTo(map);
    const label=document.createElement("span");
    label.textContent=boundary.name;
    const area=L.geoJSON(boundary.shape,{style:{color:"#236a5f",weight:2.5,fillColor:"#8dc5a5",fillOpacity:.43}})
      .bindTooltip(label).addTo(map);
    if(area.getBounds().isValid())map.fitBounds(area.getBounds(),{padding:[29,29],maxZoom:18});
    const observer=new ResizeObserver(()=>map.invalidateSize());
    observer.observe(container.current);
    return ()=>{observer.disconnect();map.remove();};
  },[parcel,boundary,current]);
  return <figure className="crop-chain-map-wrap">
    <div className="crop-chain-map" ref={container} aria-label={text("Karar bölgesinin kayıtlı sınırı","Saved decision zone boundary")}/>
    <figcaption>{boundary.name} · {text("Bölge sınırı","Zone boundary")} v{boundary.version}
      {current&&parcel?" · "+text("Dış çizgi parsel sınırını gösterir.","Outer outline shows the parcel boundary."):""}</figcaption>
  </figure>;
}
