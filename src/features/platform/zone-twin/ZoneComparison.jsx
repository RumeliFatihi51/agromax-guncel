import { useEffect,useState } from "react";
import { Columns2, Download } from "lucide-react";
import { api } from "../../../api";
import { dayRange,downloadFile,format,gapLabels,localDate,query } from "./presentation";

const limits={
  calculate_both:"İki bölge için de kayıtlı hesap gerekiyor.",
  different_parcel_boundaries:"Hesaplar farklı parsel sınırlarına ait.",
  different_seasons:"Hesapların ekim tarihi veya ürün profili farklı.",
  no_common_days:"İki bölgede de hesaplanmış ortak gün bulunamadı.",
};
const status={archived:"Arşiv sınırı",empty:"Hesap bekleniyor",calculated:"Hesaplandı",partial:"Kısmi",needs_data:"Veri gerekli"};
const scopeState={calculated:"Hesaplandı",gap:"Veri veya başlangıç ölçümü gerekli",outside:"Çalışma aralığı dışında"};
const formatMm = value => value==null?"—":format(value)+" mm";

function ComparisonItems({ report, onOpen }) {
  return <div className="zone-pair">
    {["left","right"].map(side=>{
      const item=report[side];
      return <article key={side} data-state={item.title}>
        <span>{status[item.title] ?? item.title}</span>
        <h5>{item.name}</h5>
        <p>{format(item.areaM2/1000,2)} da · {item.asOf?localDate(item.asOf):"Kayıt yok"}</p>
        {!item.current&&item.asOf&&<p>Son hesap eski bir tarihe ait.</p>}
        {item.rootDepthCm!=null&&<span>{format(item.rootDepthCm)} cm kök profili</span>}
        {item.asOfGap&&<p>{gapLabels[item.asOfGap.code]} · {dayRange(item.asOfGap.from,item.asOfGap.through)}</p>}
        <button type="button" className="text-button" onClick={()=>onOpen(item.zone,item.boundary)}>{item.name} kaydını aç</button>
      </article>;
    })}
  </div>;
}

function DailyComparison({ report }) {
  const data=report.daily;
  if(!data?.days.length)return null;
  const {left,right}=report;
  const limit=Math.max(1,...data.days.flatMap(row=>[row.leftMm,row.rightMm]));
  const recent=data.days.slice(-10);
  return <section aria-label="Aynı günlerde su açığı karşılaştırması">
    <h5>İki bölgede de hesaplanan günler</h5>
    <p>{dayRange(data.from,data.through)} · {data.days.length} ortak gün</p>
    {!report.comparableRootDepth&&<p className="zone-tip">Kök derinlikleri farklı. Her bölgenin açığı kendi profilinde hesaplandı.</p>}
    <div className="zone-table"><table>
      <thead><tr><th>Ölçüt</th><th>{left.name}</th><th>{right.name}</th></tr></thead>
      <tbody>
        <tr><th scope="row">Son ortak gün su açığı</th><td>{formatMm(data.last.leftMm)}</td><td>{formatMm(data.last.rightMm)}</td></tr>
        <tr><th scope="row">Uygulanan su</th><td>{formatMm(data.applied.leftMm)}</td><td>{formatMm(data.applied.rightMm)}</td></tr>
        <tr><th scope="row">Uygulama hacmi</th><td>{format(data.applied.leftM3)} m³</td><td>{format(data.applied.rightM3)} m³</td></tr>
        <tr><th scope="row">Stresli gün</th><td>{data.stress.leftDays}</td><td>{data.stress.rightDays}</td></tr>
      </tbody>
    </table></div>
    <details>
      <summary>Ortak günlerin dağılımı</summary>
      <ol className="zone-comparison-bars">
        {recent.map(row=><li key={row.date}>
          <time>{localDate(row.date)}</time>
          <div><meter min="0" max={limit} value={row.leftMm} aria-label={left.name}/><span>{formatMm(row.leftMm)}</span></div>
          <div><meter min="0" max={limit} value={row.rightMm} aria-label={right.name}/><span>{formatMm(row.rightMm)}</span></div>
        </li>)}
      </ol>
    </details>
  </section>;
}
function ForecastComparison({ report }) {
  if(!report.forecasts.length || !report.forecasts.some(item=>item.comparable))return null;
  return <details>
    <summary>Aynı yayın günündeki tahminler</summary>
    <div className="zone-table"><table>
      <thead><tr><th>Ufuk</th><th>{report.left.name}</th><th>{report.right.name}</th><th>Fark</th></tr></thead>
      <tbody>{report.forecasts.filter(row=>row.comparable).map(row=><tr key={row.horizon}>
        <th scope="row">{row.horizon} gün</th><td>{formatMm(row.leftMm)}</td>
        <td>{formatMm(row.rightMm)}</td><td>{formatMm(row.differenceMm)}</td>
      </tr>)}</tbody>
    </table></div>
  </details>;
}
function CoverageDifferences({ report }) {
  if(!report.coverage.length)return null;
  return <details><summary>Hesaba ortak girmeyen günler</summary>
    <p>En yeni {report.coverage.length} gün gösteriliyor.</p>
    <div className="zone-table zone-table-tall"><table>
      <thead><tr><th>Gün</th><th>{report.left.name}</th><th>{report.right.name}</th></tr></thead>
      <tbody>{report.coverage.map(row=><tr key={row.date}><th scope="row">{localDate(row.date)}</th>
        {["left","right"].map(side=><td key={side}>{scopeState[row[side]]}
          {row[side+"Reasons"].map(code=><small key={code} className="zone-scene-signal">{gapLabels[code]}</small>)}</td>)}
      </tr>)}</tbody>
    </table></div>
  </details>;
}

export default function ZoneComparison({ endpoint,zones,selected,onOpen,revision }) {
  const [open,setOpen]=useState(false);
  const [left,setLeft]=useState("");
  const [right,setRight]=useState("");
  const [report,setReport]=useState(null);
  const [error,setError]=useState("");
  const [pending,setPending]=useState(false);
  const first=zones.some(area=>area.zone===left)?left:zones.find(area=>area.zone===selected)?.zone??zones[0]?.zone;
  const second=zones.some(area=>area.zone===right&&area.zone!==first)?right:zones.find(area=>area.zone!==first)?.zone;
  useEffect(()=>{
    if(!open||!first||!second)return;
    const request=new AbortController();
    setReport(null);setPending(true);setError("");
    api(endpoint+"/compare"+query({left:first,right:second}),undefined,"GET",{signal:request.signal}).then(value=>{
      if(!request.signal.aborted)setReport(value.report);
    }).catch(error=>{if(!request.signal.aborted)setError(error.message);})
      .finally(()=>{if(!request.signal.aborted)setPending(false);});
    return ()=>request.abort();
  },[endpoint,first,second,open,revision]);
  if(zones.length<2)return null;
  function selector(label,id,onChange,other) {
    return <label>{label}<select aria-label={label} value={id} onChange={event=>onChange(event.target.value)}>
      {zones.map(zone=><option key={zone.zone} value={zone.zone} disabled={zone.zone===other}>{zone.name}</option>)}
    </select></label>;
  }
  return <details className="zone-comparison" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><Columns2 size={17}/> İki bölgeyi yan yana incele</summary>
    <div className="zone-form-grid">{selector("Birinci bölge",first,setLeft,second)}{selector("İkinci bölge",second,setRight,first)}</div>
    {pending&&<p role="status">Ortak hesap günleri aranıyor…</p>}
    {error&&<p role="alert">{error}</p>}
    {report&&<>
      <ComparisonItems {...{report,onOpen}}/>
      {report.limitation&&<p className="zone-tip">{limits[report.limitation]}</p>}
      <DailyComparison {...{report}}/>
      <ForecastComparison {...{report}}/>
      <CoverageDifferences {...{report}}/>
      <button type="button" onClick={()=>downloadFile("agromax-bolge-karsilastirmasi.json",report)}>
        <Download size={16}/> Karşılaştırmayı indir
      </button>
    </>}
  </details>;
}
