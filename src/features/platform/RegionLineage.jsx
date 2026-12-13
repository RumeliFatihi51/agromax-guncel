import { useState } from "react";
import { Download,GanttChart } from "lucide-react";

const trackStatus={active:"Son görüntüde işaretli",unconfirmed:"Durum belirsiz",possibly_improved:"Önceki alanda artış sinyali",
  not_flagged:"Sonraki görüntüde işaretlenmedi",split:"Sonraki görüntüde bölündü",merged:"Başka bölgeyle birleşti",ambiguous:"Bölge bağlantısı belirsiz"};
const links={continued:"Örtüşen bölge",reappeared:"Aradan sonra yeniden işaretlendi",split:"Ayrılan bölge",merged:"Birleşen bölgeler",ambiguous:"Zayıf veya çoklu örtüşme"};
const confidence={visible:"Ortak geçerli alan",clouded:"Yetersiz veya aralıklı görüntü",different_source:"Farklı kaynak veya yöntem",limited:"Görünen bölge listesi kısmi"};
const formats={local_joint_decline:"NDVI ve NDMI birlikte geriledi",parcel_wide:"Parsel genelinde NDMI değişimi",
  mixed:"Farklı indeks sinyalleri",cover_only:"Örtü gerilemesi",insufficient:"Ortak kapsama az"};
const num=new Intl.NumberFormat("tr-TR",{maximumFractionDigits:3});
const loc=point=>point.map(item=>item.toFixed(5)).join(", ");
export default function RegionLineage({lineage,activeRegion,onSelect}) {
  const [selected,setSelected]=useState("");
  if(!lineage?.tracks.length)return null;
  const active=lineage.currentRegions.find(item=>item.id===activeRegion);
  const track=lineage.tracks.find(item=>item.id===selected)??lineage.tracks.find(item=>item.id===active?.track)??lineage.tracks[0];
  const involved=new Set(track.samples.map(item=>item.key));
  const edges=lineage.links.filter(item=>involved.has(item.from)||involved.has(item.to));
  const recent=track.samples.at(-1);
  const noImages=lineage.available.filter(row=>!row.ready);
  function download() {
    const url=URL.createObjectURL(new Blob([JSON.stringify(lineage,null,2)],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="agromax-bolge-zaman-"+lineage.currentJob.slice(0,8)+".json";a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <details className="region-lineage">
    <summary><GanttChart size={16}/> Bu bölge zamanla nasıl değişti?</summary>
    <p>Önceki görüntülerde aynı alanın örtüşmesi, görünür hücreleri ve ayrılma ya da birleşme işaretleri.</p>
    <label>Bölge geçmişi<select value={track.id} onChange={event=>setSelected(event.target.value)}>
      {lineage.tracks.map(row=><option value={row.id} key={row.id}>{row.first} – {row.last} ·
        {" "+row.samples.length} görüntü · {trackStatus[row.status]}</option>)}
    </select></label>
    <div className="region-lineage-summary">
      <strong>{trackStatus[track.status]}</strong>
      <span>{confidence[track.confidence]} · {track.gapCount} gözlem aralığı · {track.related.length} bağlantılı bölge</span>
      {recent?.jobId===lineage.currentJob&&recent.regionId!==activeRegion&&<button type="button" onClick={()=>onSelect(recent.regionId)}>Son görüntüde seç</button>}
    </div>
    <ul className="region-lineage-days">
      {track.samples.map(item=><li key={item.key}>
        <time dateTime={item.day}>{item.day}</time>
        <span>{num.format(item.meanNdviChange)} NDVI farkı · {item.pixels} hücre · {loc(item.point)}</span>
        {item.spectral&&<small>{formats[item.spectral]}</small>}
      </li>)}
    </ul>
    {!!edges.length&&<details><summary>Örtüşme ve bölge ayrımı</summary><ul>
      {edges.map(edge=><li key={edge.from+"/"+edge.to}>{edge.day} · {links[edge.relation]} ·
        {" %"+num.format(edge.iou*100)} kesişim/birleşim oranı</li>)}
    </ul></details>}
    {!!noImages.length&&<p>{noImages.length} tarihte ortak alan belirlenemedi. Bu tarihler bölge durumunun yorumlanmasında boşluk olarak kalır.</p>}
    <button type="button" className="text-button" onClick={download}><Download size={16}/> Bölge zaman çizelgesini indir</button>
  </details>;
}
