import { getLocale, translate } from "../../i18n/locale.js";
import { ChevronRight, Layers3, MapPinned } from "lucide-react";
import { useMemo, useState } from "react";
import { containsPoint } from "../../../shared/spatial";
import SpatialWorkbench from "./SpatialWorkbench";

export default function PrescriptionViewer({ records, ...props }) {
  const [recordId, setRecordId] = useState("");
  const [zoneId, setZoneId] = useState("");
  const current = records.filter(record => record.payload.zones?.length &&
    record.fieldSnapshot.geometryHash === props.context.geometryHash);
  const record = current.find(item => item.id === recordId) || current[0];
  const zones = useMemo(() => record?.payload.zones.map((zone, index) => ({
    ...zone, id: record.id + ":" + index, contains: coordinate => containsPoint(zone.geometry, coordinate),
  })) || [], [record]);
  const unit = record?.payload.unit === "m3/ha" ? "m³/ha" : record?.payload.unit;
  const active = zones.find(zone => zone.id === zoneId);
  const tr = getLocale() === "tr";
  const number = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 3 });
  return <div className="spatial-prescriptions">
    <aside className="prescription-zone-panel">
      <header><span><Layers3 size={20} aria-hidden="true"/></span>
        <div><h2>{tr ? "Yönetim bölgeleri" : "Management zones"}</h2><p>{props.field.name}</p></div></header>
      <label>{translate("Bölge planı")}<select value={record?.id || ""} disabled={!current.length} onChange={event => {
        setRecordId(event.target.value); setZoneId("");
      }}>
        {!current.length && <option value="">{translate("Kayıtlı bölge planı yok")}</option>}
        {current.map(item => <option key={item.id} value={item.id}>{item.name}{translate("· v")}{item.version}</option>)}
      </select></label>
      {record ? <div className="prescription-zone-list" role="group" aria-label={tr ? "Yönetim bölgesi seç" : "Choose a management zone"}>
        <button type="button" aria-pressed={!active} onClick={() => setZoneId("")}>
          <Layers3 size={16} aria-hidden="true"/><span>{translate("Bütün bölgeler")}</span><strong>{zones.length}</strong>
        </button>
        {zones.map(zone => <button key={zone.id} type="button" aria-pressed={active?.id === zone.id} onClick={() => setZoneId(zone.id)}>
          <MapPinned size={16} aria-hidden="true"/><span>{zone.name}<small>{number.format(zone.rate)} {unit}</small></span>
          <ChevronRight size={16} aria-hidden="true"/>
        </button>)}
      </div> : <div className="prescription-zone-empty"><MapPinned size={25} aria-hidden="true"/>
        <p>{tr ? "Bir taslağa bölge GeoJSON’u eklediğinde bölgeler ve uygulama oranları burada görünür."
          : "Add a zone GeoJSON to a draft to see its zones and application rates here."}</p></div>}
    </aside>
    <SpatialWorkbench {...props} zones={zones} activeZone={active?.id} onZone={setZoneId}
      markerText={active ? active.name + " · " + active.rate.toLocaleString("tr-TR") + " " + unit + " · Kullanıcı taslağı"
        : zones.length ? zones.length + " kayıtlı bölge · Bir bölge seçerek uygulama oranını inceleyin."
        : translate("Bu sınır için yönetim bölgesi yok. Bir reçete taslağına bölge GeoJSON’u ekleyin.")} />
  </div>;
}
