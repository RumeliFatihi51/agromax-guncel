import { ArrowUpRight, Layers3, Mountain, ScanLine, Droplets, History, Route } from "lucide-react";
import { getLocale } from "../../i18n/locale.js";
import "./spatial-entry.css";

const entries = {
  relief: [Mountain, "Tarlayı 3D aç", "Open field in 3D", "Uydu katmanını arazi üzerinde incele.", "Inspect satellite layers across the terrain."],
  timeline: [History, "3D zaman karşılaştırması", "3D time comparison", "Seçili iki tarihi aynı kamera açısından karşılaştır.", "Compare the selected dates from the same camera angle."],
  drainage: [Droplets, "3D su akışı ve drenaj", "3D runoff and drainage", "Eğim, akış yönleri ve potansiyel birikim noktaları.", "Slopes, flow paths and potential collection points."],
  findings: [ScanLine, "Bulguyu 3D haritada aç", "Inspect finding in 3D", "Hedef alanı ve saha kontrol konumunu gör.", "Locate the target area and its field check."],
  scenario: [Layers3, "Sulama planlarını 3D karşılaştır", "Compare irrigation plans in 3D", "Aynı tarlada planları gün gün izle.", "Step through both plans on the same field."],
  costs: [Layers3, "Maliyeti 3D haritada gör", "View costs on the 3D map", "Seçili planda suyu, stresi ve toplam gideri karşılaştır.", "Compare water, stress and total cost for the selected plan."],
  "zone-cost": [Layers3, "Bölge planını 3D incele", "Inspect the zone plan in 3D", "Seçili bölgenin sulama ve gider hesabını aç.", "Open the selected zone’s water and cost calculation."],
  terrain: [Route, "3D araziyi incele", "Inspect terrain in 3D", "Araziyi, drone katmanlarını ve parsel sınırını gör.", "Inspect terrain, drone layers and the field boundary."],
};
/** @param {{ field?: any, fieldId?: string, view?: string, onNavigate?: Function, selection?: object, onOpen?: Function, inline?: boolean, active?: boolean, labels?: string[] }} props */
export default function SpatialEntry({ field, fieldId, view = "relief", onNavigate, selection, onOpen, inline = false, active, labels }) {
  const tr = getLocale() === "tr";
  const [Icon, titleTr, titleEn, textTr, textEn] = entries[view] || entries.relief;
  if (!onOpen && (!onNavigate || !(fieldId || field?.geometry))) return null;
  return <button className="spatial-entry" data-inline={inline || undefined} type="button" aria-pressed={active}
    onClick={() => onOpen ? onOpen() : onNavigate("field-studio", fieldId || field.id, { ...selection, view })}>
    <span className="spatial-entry-icon"><Icon size={20} aria-hidden="true"/></span>
    <span><strong>{labels?.[tr ? 0 : 1] ?? (tr ? titleTr : titleEn)}</strong>
      {!inline && <small>{tr ? textTr : textEn}</small>}</span>
    <ArrowUpRight size={17} aria-hidden="true"/>
  </button>;
}
