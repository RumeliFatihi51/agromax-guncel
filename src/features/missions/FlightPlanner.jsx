import { translate } from "../../i18n/locale.js";
import SceneHeaderMedia from "../cinema/SceneHeaderMedia";
import { lazy, Suspense, useMemo, useState } from "react";
import SpatialEntry from "../spatial/SpatialEntry";
import { containsPoint, metricFrame } from "../../../shared/spatial";
import { mergeMissionRecords } from "../../../shared/mission-evidence";
import ParcelMap from "../fields/ParcelMap";
import QgcPlanPanel from "./QgcPlanPanel";
import FlightArchive from "./FlightArchive";
import "./flight-planner.css";

const FlightRehearsal=lazy(()=>import("./FlightRehearsal"));
const FlightTerrain=lazy(()=>import("../spatial/FlightTerrain"));
export default function FlightPlanner({ field, fields, onField, context, records, canWrite, onNavigate }) {
  const [show3d,setShow3d]=useState(false);
  const [rehearsal,setRehearsal]=useState(false);
  const frame = useMemo(() => metricFrame(field.geometry), [field.geometry]);
  const [home, setHome] = useState(null);
  const [preview, setPreview] = useState(null);
  const [notice, setNotice] = useState("");
  const [added, setAdded] = useState([]);
  const allRecords = useMemo(() => mergeMissionRecords(records, added), [records, added]);
  const layers = useMemo(() => {
    const point = preview?.payload.home || home;
    return [
      ...(point ? [{ name: translate("Kalkış ve dönüş"), color: "#a84623",
        geometry: { type: "Point", coordinates: point } }] : []),
      ...(preview?.geometry ? [{ name:translate("Gözlem alanı"),color:"#59d8b6",geometry:preview.geometry }] : []),
      ...(preview ? [{ name: translate("Tarama rotası"), color: "#e9bf4b",
        geometry: { type: "LineString", coordinates: preview.flight.route } }] : []),
    ];
  }, [home, preview]);

  function selectHome(point) {
    if (!containsPoint(field.geometry, point)) {
      setNotice(translate("Kalkış için seçili parselin içinde bir noktaya dokun."));
      return;
    }
    setHome(point);
    setNotice(translate("Kalkış noktası seçildi. Koordinatlar plana otomatik işlendi."));
  }
  return <div className="flight-planner">
    <header>
      <div><p>{translate("DRONE · GÖREV HAZIRLIĞI")}</p><h1>{translate("Uçuş planı")}</h1>
        <p>{translate("Tarlanı seç, kalkış yerini haritada işaretle ve QGroundControl planını indir.")}</p></div>
      <label>{translate("Parsel seç")}<select aria-label={translate("Parsel seç")} value={field.id} onChange={event => onField(event.target.value)}>
        {fields.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <SceneHeaderMedia />
    </header>
    <div className="spatial-entry-row">
      <SpatialEntry view="terrain" active={rehearsal} onOpen={()=>setRehearsal(value=>!value)} labels={rehearsal?["Uçuş provasını kapat","Close flight rehearsal"]:["3D’de Simüle Et","Rehearse in 3D"]}/>
      <SpatialEntry view="terrain" active={show3d} onOpen={()=>setShow3d(value=>!value)} labels={show3d?["2D uçuş haritasına dön","Return to the 2D flight map"]:["Uçuş rotasını 3D aç","Open flight route in 3D"]}/>
      <SpatialEntry field={field} view="terrain" onNavigate={onNavigate} labels={["Drone görüntülerini İmza 3D’de aç","Open drone imagery in the 3D studio"]}/>
    </div>
    {rehearsal&&<Suspense fallback={<p role="status">{translate("Uçuş provası açılıyor…")}</p>}><FlightRehearsal {...{field,preview,canWrite}} revision={context.geometryHash}/></Suspense>}
    <section className="flight-desktop-app" aria-label={translate("AgroMax QGroundControl masaüstü")}>
      <img src="/brand/agromax-icon-32.png" width="32" height="32" alt="" />
      <div><strong>{translate("AgroMax Masaüstü")}</strong>
        <p>{translate("AgroMax ve QGroundControl’e aynı uygulama penceresinden eriş.")}</p>
        <details><summary>{translate("Windows kurulumu ve plan açma")}</summary>
          <p>{translate("Windows uygulamasında kayıtlı planın yanındaki «Drone Kontrol’de incele» düğmesiyle planı aynı pencerede açabilirsin.")}</p>
          <a href="https://github.com/RumeliFatihi51/agromax-platform-upgrade/releases"
            target="_blank" rel="noreferrer">{translate("Windows uygulamasını indir")}</a>
        </details>
      </div>
    </section>
    <div className="flight-planner-layout">
      <section className="flight-planner-map" aria-label={translate("Uçuş planı haritası")}>
        {show3d?<Suspense fallback={<p role="status">{translate("3D arazi yükleniyor…")}</p>}>
          <FlightTerrain {...{field,frame,layers}} revision={context.geometryHash} onPoint={selectHome}/>
        </Suspense>:<ParcelMap fields={[field]} activeFieldId={field.id} height="clamp(400px, 72vh, 850px)"
          onMapPoint={selectHome} projectLayers={layers} />}
        <div className="flight-planner-map-note">
          <strong>{preview ? translate("Tarama rotası hazır") : home ? translate("Kalkış noktası seçildi") : translate("Haritada kalkış noktasını seç")}</strong>
          <p>{translate("Enlem ve boylam seçtiğin noktadan otomatik alınır.")}</p>
          {!home && containsPoint(field.geometry, frame.center) &&
            <button className="secondary" onClick={() => selectHome(frame.center)}>{translate("Parsel merkezini başlangıç seç")}</button>}
          {notice && <p role="status">{notice}</p>}
        </div>
      </section>
      <aside className="flight-planner-settings" aria-label={translate("Uçuş planı ayarları")}>
        <QgcPlanPanel field={field} geometryHash={context.geometryHash} active records={allRecords}
          points={[]} canWrite={canWrite} onRecords={items => setAdded(current => mergeMissionRecords(current, items))}
          homePoint={home} onPreview={setPreview} />
      </aside>
    </div>
    <FlightArchive field={field} revision={context.geometryHash} canWrite={canWrite}/>
  </div>;
}
