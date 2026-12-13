import { useState } from "react";
import { ArrowUpRight, ChevronDown, Layers3, Radio, Satellite, Waves } from "lucide-react";
import { translate } from "../../i18n/locale.js";

const states = {
  configured: "Yapılandırılmış", unconfigured: "Bağlantı gerekli", planned: "Adaptör hazırlığı",
  open_layer: "Açık harita katmanı", catalog: "Katalog erişimi",
};

export default function SatelliteSourcesDesk({ sources, onOpen, onConnections }) {
  const [expanded, setExpanded] = useState("");
  return <section className="satellite-sourcebook" aria-labelledby="satellite-sourcebook-title">
    <header className="satellite-section-heading">
      <h2 id="satellite-sourcebook-title">{translate("Kullanılan uydular")}</h2>
      <button className="text-button" onClick={onConnections}>{translate("Veri bağlantıları")} ↗</button>
    </header>
    <div className="satellite-sourcebook-list">{sources.map(source => {
      const kind = /sentinel1|nisar/.test(source.id) ? "radar" : /smap|gpm/.test(source.id) ? "water" :
        /landsat|ecostress|viirs|modis/.test(source.id) ? "thermal" : "optical";
      const Icon = { radar: Radio, water: Waves, thermal: Layers3, optical: Satellite }[kind];
      return <article key={source.id} data-kind={kind}>
        <button className="satellite-sourcebook-row" aria-expanded={expanded === source.id}
          aria-controls={"satellite-source-" + source.id} onClick={() => setExpanded(expanded === source.id ? "" : source.id)}>
          <span className="satellite-source-art" aria-hidden="true"><Icon size={30} strokeWidth={1.2} /></span>
          <strong>{source.name}</strong>
          <span className="satellite-source-detail">{source.detail}</span>
          <span className="satellite-source-state" data-state={source.state}>{translate(states[source.state] || source.state)}</span>
          <ChevronDown size={18} />
        </button>
        <div id={"satellite-source-" + source.id} hidden={expanded !== source.id} className="satellite-source-expanded">
          <p>{source.detail}</p>
          <div>{source.docs && <a href={source.docs} target="_blank" rel="noreferrer">{translate("Resmî kaynak")}<ArrowUpRight size={15} /></a>}
            {source.nasaProduct && onOpen && <button onClick={() => onOpen(source.nasaProduct)}>{translate("Gözlemleri incele")}<ArrowUpRight size={15} /></button>}
          </div>
        </div>
      </article>;
    })}</div>
    {!sources.length && <p>{translate("Uydu kaynağı bilgisi alınamadı.")}</p>}
  </section>;
}
