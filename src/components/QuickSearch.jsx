import { getLocale, translate } from "../i18n/locale.js";
import { useState, useEffect } from "react";
import { ArrowUpRight, LayoutGrid, MapPinned, Search, X } from "lucide-react";
import { availableModules, workspaceSections } from "../features/modules";
import { desktopGroundControlUrl, isAgroMaxDesktop } from "../features/missions/desktop-ground-control";
import { I } from "./icons";
import useDialogFocus from "./useDialogFocus";

const normalize = value => value.toLocaleLowerCase(getLocale()).normalize("NFD")
  .replace(/\p{Diacritic}/gu, "").replaceAll("ı", "i").replace(/[\s-]+/g, " ").trim();

export default function QuickSearch({ fields, onNavigate, onField, onClose, commercial = false, mode, activeField, onZen }) {
  const [query, setQuery] = useState("");
  const [active,setActive]=useState(0);
  const ref = useDialogFocus(onClose);
  const tr = getLocale() === "tr";
  const needle = normalize(query.trim());
  const modules = availableModules(commercial).filter(([id]) => id !== "trade");
  const groups = workspaceSections.map(({ label, pages }) => ({ label: label[tr ? 0 : 1], ids: pages }));
  const listed = new Set(groups.flatMap(group => group.ids));
  groups.push({ label: tr ? "Genel" : "General", ids: modules.map(([id]) => id).filter(id => !listed.has(id)) });
  const parcels = fields.map(field => ({
    id: field.id, label: field.name, words: field.location || field.crop || "", icon: MapPinned,
    action: () => onField(field),
  }));
  const displayAliases = {
    "field-studio": tr ? "İmza 3D" : "Field 3D",
    satellite: tr ? "Uydu kaynakları" : "Satellite sources",
    "terra-brain": "Terra Brain",
    tasks: tr ? "Saha görevleri" : "Field tasks",
  };
  const options = new Map(modules.map(([id, label, icon]) => [id, {
    id, label: translate(label), words: [id, displayAliases[id]].filter(Boolean).join(" "), icon: I[icon] || I.Sprout,
    action: () => onNavigate(id), href: id === "drone-control" && isAgroMaxDesktop() ? desktopGroundControlUrl : null,
  }]));
  const rows = [
    ...(needle ? [{ label: tr ? "Parseller" : "Parcels", entries: parcels }] : []),
    ...groups.map(group => ({ label: group.label, entries: group.ids.map(id => options.get(id)).filter(Boolean) })),
  ].map(group => ({ ...group, entries: group.entries.filter(item => normalize(item.label + " " + item.words).includes(needle)) }))
    .filter(group => group.entries.length);
  const actions = [
    {id:"ask-filiz",label:query.trim()?"Filiz’e sor: "+query.trim():"Filiz’e sor",icon:Search,action:()=>onNavigate("assistant",activeField,{question:query.trim()})},
    ...(activeField?[{id:"field-report",label:"Parsel raporu / PDF",icon:ArrowUpRight,action:()=>onNavigate("field-insights",activeField)}]:[]),
    ...(onZen?[{id:"zen",label:"Odak modu · F",icon:LayoutGrid,action:onZen}]:[])
  ];
  rows.unshift({label:tr?"İşlemler":"Actions",entries:actions});
  const entries=rows.flatMap(group=>group.entries);
  useEffect(()=>{setActive(0);},[query]);
  function select(item){if(item.href){window.location.href=item.href;}else{item.action();}onClose();}
  function keys(event){
    if(event.key==="ArrowDown"||event.key==="ArrowUp"){
      event.preventDefault();
      const next=(active+(event.key==="ArrowDown"?1:-1)+entries.length)%entries.length;
      setActive(next);
      ref.current?.querySelectorAll(".agromax-directory-item")[next]?.scrollIntoView({block:"nearest"});
    }else if(event.key==="Enter"&&entries[active]){event.preventDefault();select(entries[active]);}
  }
  const title = mode === "catalog" ? (tr ? "Tüm araçlar" : "All tools") : (tr ? "AgroMax’te ara" : "Search AgroMax");
  function entry(item) {
    const Icon = item.icon;
    const children = <><span><Icon size={18} aria-hidden="true"/></span><strong>{item.label}</strong><ArrowUpRight size={15} aria-hidden="true"/></>;
    return item.href
      ? <a key={item.id} data-active={entries[active]?.id===item.id} className="agromax-directory-item" href={item.href} onClick={onClose}>{children}</a>
      : <button key={item.id} type="button" data-active={entries[active]?.id===item.id} className="agromax-directory-item" onClick={() => select(item)}>{children}</button>;
  }
  return <div className="agromax-directory-backdrop" onClick={onClose}>
    <section className="agromax-directory-panel la-command-palette" role="dialog" aria-modal="true" aria-labelledby="agromax-directory-title" ref={ref} onClick={event => event.stopPropagation()}>
      <header><LayoutGrid size={22} aria-hidden="true"/><h2 id="agromax-directory-title">{title}</h2>
        <button type="button" className="agromax-icon-button" onClick={onClose} aria-label={translate("Aramayı kapat")}><X size={20}/></button>
      </header>
      <label className="agromax-directory-search"><Search size={19} aria-hidden="true"/><input type="search" value={query}
        onKeyDown={keys} onChange={event => setQuery(event.target.value)} placeholder={tr ? "Tarla veya araç ara…" : "Find a field or tool…"}
        aria-label={translate("Tarla veya modül ara")}/><kbd>Esc</kbd></label>
      <div className="agromax-directory-results">
        {rows.length ? rows.map(group => <section key={group.label}>
          <h3>{group.label}</h3><div>{group.entries.map(entry)}</div>
        </section>) : <p role="status">{translate("Aramanızla eşleşen bir tarla veya modül bulunamadı.")}</p>}
      </div>
    </section>
  </div>;
}
