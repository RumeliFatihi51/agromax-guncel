import { Layers } from "lucide-react";

const fmt=(value,digits=3)=>typeof value==="number"?
  new Intl.NumberFormat("tr-TR",{maximumFractionDigits:digits}).format(value):"—";
const zoneStates={
  local_joint_decline:"Örtü ve nem göstergesi aynı bölgede geriliyor",
  parcel_wide:"Nem göstergesindeki değişim parsel geneline yayılıyor",
  cover_only:"Örtü gerilemesine eşlik eden belirgin NDMI düşüşü görülmedi",
  mixed:"Aynı bölgede farklı sinyaller var",
  insufficient:"Bu bölgede iki katmanın ortak kapsamı yetersiz",
};
const ranges={below:"−0,15’in altında",decline:"−0,15 ile −0,05",stable:"−0,05 ile +0,05",increase:"+0,05 ve üstü"};

export default function SpectralContext({value,area,show,setShow}) {
  if(!value)return null;
  if(value.state!=="ready")return <p className="learning-meta">Bu tarihlerde NDVI ve NDMI için ortak, geçerli piksel alanı bulunamadı.</p>;
  const zone=value.regions.find(row=>row.id===area?.id);
  const rows=zone?.distribution??value.distribution;
  const total=rows.reduce((sum,row)=>sum+row.count,0);
  return <section className="spectral-context" aria-label="Örtü ve nem göstergelerinin ortak görünümü">
    <h5><Layers size={17}/> Örtü ve nem göstergeleri</h5>
    <p>Aynı üç görüntüde ortak kapsama %{fmt(value.coverage*100,1)} · {value.validCells} hücre ·
      İki indeksin birlikte gerilediği alan %{fmt(value.jointShare*100,1)}.</p>
    {zone&&<>
      <p><strong>{zoneStates[zone.state]}</strong></p>
      <dl><div><dt>Bölgedeki NDMI farkı</dt><dd>{fmt(zone.ndmiMedian)}</dd></div>
        <div><dt>Referans noktasıyla fark</dt><dd>{fmt(zone.controlDifference)}</dd></div>
        <div><dt>Ortak hücre</dt><dd>{zone.validCells}/{zone.zoneCells}</dd></div>
      </dl>
      {zone.controlCells<3&&<p>Yakın karşılaştırma alanının piksel sayısı düşük.</p>}
      {!!value.regions.some(row=>row.cooccurringRuns.length)&&<button type="button" aria-pressed={show} onClick={()=>setShow(!show)}>
        {show?"Ortak gerileme katmanını kapat":"Ortak gerilemeyi haritada göster"}
      </button>}
    </>}
    {total>0&&<details><summary>NDMI farkının dağılımı</summary>
      <ul className="spectral-distribution">{rows.map(row=><li key={row.id}>
        <span>{ranges[row.id]}</span><meter min={0} max={total} value={row.count} aria-label={ranges[row.id]}/>
        <strong>{row.count} hücre</strong>
      </li>)}</ul>
    </details>}
    <p className="learning-meta">NDMI yansımadaki değişimi gösterir. Yerinde nem ölçümüyle birlikte değerlendirilir.</p>
  </section>;
}
