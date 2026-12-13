import { useState } from "react";
import { translate as t } from "../../i18n/locale";
import { useDroneTerrain } from "./DroneTerrain";
import { useDroneTerrainSource, useTerrainSample } from "./map-terrain";
import GeospatialMap from "./GeospatialMap";
import "./scenario-terrain.css";

const command={type:"mission-overview",instant:true};
export default function FlightTerrain({field,frame,revision,layers,onPoint}) {
  const [error,setError]=useState(false);
  const [terrain,setTerrain]=useState("loading");
  const drone=useDroneTerrain(field.id,revision,frame,!!revision,true,false);
  const terrainDefinition=useDroneTerrainSource(frame,drone.dtm,useTerrainSample(frame,!!drone.dtm));
  return <div className="flight-terrain-map" aria-label={t("3D uçuş rotası önizlemesi")}>
    {error ? <p role="alert">{t("3D görünüm açılamadı. 2D uçuş haritasına dön.")}</p> :
      <GeospatialMap {...{field,frame,command,terrainDefinition}} mission studio terrain
        droneImagery={drone.imagery} studioOverlay={layers.map(({geometry,color})=>({type:"Feature",geometry,properties:{color}}))}
        onTerrainStatus={setTerrain} onError={()=>setError(true)} onPoint={({coordinate})=>onPoint(coordinate)}/>}
    {!error&&<small className="flight-terrain-status">{terrain==="ready"?(terrainDefinition?"Drone DTM + Mapzen":"Mapzen DEM"):
      terrain==="unavailable"?t("Yükseklik alınamadı"):t("Arazi yükleniyor…")}</small>}
  </div>;
}
