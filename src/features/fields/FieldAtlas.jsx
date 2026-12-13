import { translate } from "../../i18n/locale.js";
﻿import { useState } from "react";
import { Search, ArrowUpRight, Plus, MapPinned, Layers3 } from "lucide-react";
import ParcelPreview from "./ParcelPreview";
import { useAreaFormat } from "../../components/PreferenceProvider";

export default function FieldAtlas({ fields, onSelect, onCreate }) {
  const [query,setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("name");
  const area = useAreaFormat();
  const filtered=fields.filter(f => (filter === "all" || (filter === "mapped" ? !!f.geometry : !f.geometry)) && `${f.name} ${f.crop || ""} ${f.location || ""}`.toLocaleLowerCase("tr-TR").includes(query.toLocaleLowerCase("tr-TR"))).sort((a, b) => sort === "area" ? b.area - a.area : a.name.localeCompare(b.name, "tr"));
  return <section className="atlas-workspace" aria-label={translate("Parsel atlası")}>
    <header className="atlas-rail-title"><Layers3 size={20} aria-hidden="true"/><h2>{translate("Parsel atlası")}</h2></header>
    <div className="atlas-search"><label><Search size={18} /><input value={query} onChange={e=>setQuery(e.target.value)} placeholder={translate("Parsel, ürün veya konum ara")} aria-label={translate("Atlas içinde ara")} /></label><span>{filtered.length} / {fields.length}{translate("PARSEL")}</span></div>
    <div className="fw-atlas-controls"><div className="fw-view-tabs" aria-label="Parsel filtresi">{[["all", translate("Tüm parseller")], ["mapped", translate("Sınırı kayıtlı")], ["unmapped", translate("Sınırı eksik")]].map(([id, label]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}</div><label>{translate("Sıralama")}<select aria-label={translate("Parsel sıralaması")} value={sort} onChange={event => setSort(event.target.value)}><option value="name">{translate("Ada göre")}</option><option value="area">{translate("Alana göre")}</option></select></label></div>
    <div className="atlas-grid">
      {filtered.map((f,i)=><button className="atlas-card" key={f.id} onClick={()=>onSelect(f.id)}>
        <div className="atlas-card-visual"><span className="atlas-number">{translate("PARSEL /")}{String(i+1).padStart(2,"0")}</span><ParcelPreview geometry={f.geometry} /><span className="atlas-card-signal"><i /> {f.geometry ? "SINIR KAYITLI" : translate("SINIR BEKLENİYOR")}</span></div>
        <div className="atlas-card-info"><div><span>{f.crop || "Ürün belirtilmedi"}</span><h2>{f.name}</h2></div><ArrowUpRight size={22} /></div>
        <div className="atlas-card-location"><MapPinned size={13} /><span>{f.location || "Konum belirtilmedi"}</span></div>
        <footer><span><Layers3 size={15} /> {area.value(f.area)} {area.unit}</span><span>{translate("Dosyayı aç")}<ArrowUpRight size={14} /></span></footer>
      </button>)}
      {!filtered.length && (query || filter !== "all") && <p className="atlas-no-results" role="status">{translate("Seçimine uygun parsel bulunamadı.")}</p>}
      <button className="atlas-create" onClick={onCreate}><span><Plus size={30} strokeWidth={1} /></span><strong>{translate("Yeni bir alan aç.")}</strong><p>{translate("Tarlanı haritada bul ve")}<br />{translate("parsel atlasına ekle.")}</p><small>{translate("PARSEL ÇİZ")}<ArrowUpRight size={15} /></small></button>
    </div>
  </section>;
}
