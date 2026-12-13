import { useId, useMemo, useState } from "react";
import ZoneWaterLedger from "./ZoneWaterLedger";
import { ArrowUpRight, CalendarDays, Droplets, FileDown, FlaskConical, Gauge, Layers3 } from "lucide-react";
import {
  clock, dataKindLabels, dayRange, downloadFile, format, gapLabels, localDate, moistureLabels, scopeLabels, titles,
} from "./presentation";

const cells = [
  ["Değerlendirilen gün", value => format(value.totals.evaluated), "gün"],
  ["Uygulanan su", value => format(value.totals.irrigationM3), "m³"],
  ["Hesaplanan stres günü", value => format(value.totals.stressDays), "gün"],
  ["Sıfır sulama kaydı", value => format(value.totals.explicitZero), "gün"],
];

function SourceLabel({ reference }) {
  return <div className="zone-source-label">
    <strong>{reference.name}</strong>
    <span>{scopeLabels[reference.scope]} · {dataKindLabels[reference.dataKind]} · {reference.method}</span>
    {reference.resolution&&<span>{reference.resolution}</span>}
  </div>;
}

export function BlockList({ gaps }) {
  return <ul className="zone-gap-list">
    {gaps.map(row => <li key={row.code+"/"+row.from}>
      <span>{gapLabels[row.code] ?? row.code}</span>
      <small>{dayRange(row.from,row.through)}{row.count>1&&" · "+row.count+" gün"}</small>
    </li>)}
  </ul>;
}

function StatusHero({ result }) {
  const computed=result.computed;
  const good=result.status==="calculated";
  const due=result.nextCheck;
  return <div className="zone-balance-hero" data-state={result.status}>
    <div>
      <span className="zone-kicker"><Droplets size={15}/> Kök bölgesi</span>
      <h4>{titles[result.status]}</h4>
      {computed && <p>{localDate(computed.date)} · {computed.kind==="measurement"?"Başlangıçtaki saha profili":"Model sonucu"}</p>}
      {due&&<p className="zone-hero-next">{gapLabels[due.code]} · {dayRange(due.from,due.through)}</p>}
      {good&&result.bounds?.thresholdMm!==null&&computed&&computed.mm>=result.bounds?.thresholdMm&&
        <p className="zone-hero-next">Hesaplanan açık kayıtlı inceleme eşiğini geçti.</p>}
    </div>
    <div className="zone-volume">
      <strong>{format(computed?.mm)}</strong><span>{computed ? "mm su açığı" : "Su açığı bekleniyor"}</span>
      {result.bounds&&<small>{format(result.bounds.rootDepthCm)} cm kök · {format(result.bounds.capacityMm)} mm kapasite</small>}
    </div>
  </div>;
}

function AnchorReceipt({ result,onSource }) {
  const anchor=result.anchor;
  if(!anchor)return null;
  const support=anchor.survey;
  return <details className="zone-anchor-receipt">
    <summary>Başlangıç nemi ve ölçüm kapsamı</summary>
    <dl className="zone-data-pairs">
      <div><dt>Ölçüm günü</dt><dd>{localDate(anchor.date)}</dd></div>
      <div><dt>Başlangıç açığı</dt><dd>{format(anchor.mm)} mm</dd></div>
      <div><dt>Ölçüm kapsamı</dt><dd>{support?support.count+" nokta":"Bir ölçüm noktası"}</dd></div>
    </dl>
    {support?<p>Örnek noktalardaki açık {format(support.fromMm)}–{format(support.throughMm)} mm. Başlangıç hesabında her noktanın ağırlığı eşit.</p>:
      anchor.point&&<p>Ölçüm konumu {anchor.point.map(value=>format(value,6)).join(" · ")}. Bölge hesabı bu noktayı başlangıç varsayımı olarak kullanıyor.</p>}
    <p className="zone-caption">{anchor.source.name} · {anchor.source.method}</p>
    {onSource&&<button type="button" className="text-button" onClick={()=>onSource(anchor.id)}>Başlangıç kaydını aç</button>}
  </details>;
}

function ForecastCards({ outlook }) {
  return <section aria-label="Bölge su açığı tahmini">
    <div className="zone-section-title"><h5><CalendarDays size={17}/> Önümüzdeki günler</h5></div>
    <div className="zone-forecast-grid">{outlook.map(item => <article key={item.days} data-status={item.status}>
      <header><h6>{item.days} gün</h6><small>{localDate(item.target)}</small></header>
      {item.status==="ready"?<>
        <strong>{format(item.depletionMm)} <small>mm</small></strong>
        <p>ET₀ duyarlılığı {format(item.sensitivityMm[0])}–{format(item.sensitivityMm[1])} mm</p>
        <details><summary>Hava kaynağı</summary>
          <ul>{item.sources.map(reference=><li key={reference.id}><SourceLabel {...{reference}}/></li>)}</ul>
        </details>
      </>:<><strong className="zone-warning">Veri bekleniyor</strong><BlockList gaps={item.gaps}/></>}
    </article>)}</div>
    <p className="zone-caption">Tahminlerde ek sulama 0 mm varsayılır. Aralık, ET₀ değerini %10 azaltıp artırdığımızda hesaplanan sonuçları gösterir.</p>
  </section>;
}

function graphData(result) {
  const points=result.waterDays.map(row=>({date:row.date,value:row.depletionMm}));
  const time=[...new Set(result.dailyAudit.map(row=>row.date))];
  const dates=points.length>0 || result.comparisons.length>0
    ? time.filter(day=>day>=(result.anchor?.date??time[0])) : [];
  return {points,dates,measurements:result.comparisons};
}
function DailyChart({ result }) {
  const fill=useId(), axis=useId();
  const {points,dates,measurements}=useMemo(()=>graphData(result),[result]);
  const [selected,setSelected] = useState("");
  if (!points.length || !dates.length) return <p className="zone-tip">Bir hesap günü tamamlandığında model eğrisi açılır.</p>;
  const dimensions={w:730,h:232,left:48,top:18,plotWidth:664,plotHeight:175};
  const byDate=new Map(dates.map((day,i)=>[day,i]));
  const max=Math.max(10,...points.map(row=>row.value),result.bounds?.thresholdMm??0,...measurements.map(row=>row.mm))*1.1;
  const x=i=>dimensions.left+i*dimensions.plotWidth/Math.max(1,dates.length-1);
  const y=v=>dimensions.top+dimensions.plotHeight-v*dimensions.plotHeight/max;
  const path=points.map((row,i)=>(i===0?"M":"L")+x(byDate.get(row.date))+" "+y(row.value)).join(" ");
  const highlighted=points.find(row=>row.date===selected)??points.at(-1);
  const data=measurements.filter(row=>row.date===highlighted.date);
  const end=dimensions.top+dimensions.plotHeight;
  return <section className="zone-chart" aria-label="Günlük bölge su açığı grafiği">
    <div className="zone-section-title">
      <h5><Gauge size={17}/> Su açığının seyri</h5>
      <label>Grafik günü<select value={highlighted.date} onChange={event=>setSelected(event.target.value)}>
        {points.map(row=><option key={row.date} value={row.date}>{localDate(row.date)}</option>)}
      </select></label>
    </div>
    <svg role="img" aria-labelledby={axis} viewBox={`0 0 ${dimensions.w} ${dimensions.h}`}>
      <title id={axis}>Günlük model açığı ve karşılaştırılabilir saha ölçümleri</title>
      <defs><linearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" stopColor="#367f6a" stopOpacity=".35"/>
        <stop offset="100%" stopColor="#367f6a" stopOpacity=".025"/>
      </linearGradient></defs>
      {[0,.25,.5,.75,1].map(part=><g className="zone-chart-axis" key={part}>
        <line x1={dimensions.left} x2={dimensions.left+dimensions.plotWidth} y1={y(max*part)} y2={y(max*part)}/>
        <text x={dimensions.left-9} y={y(max*part)+3} textAnchor="end">{format(max*part,0)}</text>
      </g>)}
      <text className="zone-chart-title" x="10" y="12">mm</text>
      {result.bounds?.thresholdMm!=null&&<line className="zone-chart-threshold" x1={dimensions.left} x2={dimensions.left+dimensions.plotWidth}
        y1={y(result.bounds.thresholdMm)} y2={y(result.bounds.thresholdMm)}/>}
      {points.length>1&&<path fill={`url(#${fill})`} d={path+" L"+x(byDate.get(points.at(-1).date))+" "+end+
        " L"+x(byDate.get(points[0].date))+" "+end+" Z"}/>}
      <path className="zone-chart-model" d={path}/>
      {measurements.map(row=><circle key={row.id} className="zone-chart-measurement" r="4"
        cx={x(byDate.get(row.date))} cy={y(row.mm)}/>)}
      <line className="zone-chart-guide" y1={dimensions.top} y2={end} x1={x(byDate.get(highlighted.date))} x2={x(byDate.get(highlighted.date))}/>
      <circle className="zone-chart-active" r="4" cx={x(byDate.get(highlighted.date))} cy={y(highlighted.value)}/>
      <text className="zone-chart-title" x={dimensions.left} y="215">{localDate(dates[0])}</text>
      {dates.length>1&&<text className="zone-chart-title" textAnchor="end" x={dimensions.left+dimensions.plotWidth} y="215">{localDate(dates.at(-1))}</text>}
    </svg>
    <div className="zone-chart-legend"><span data-legend="model">Su dengesi</span><span data-legend="measurement">Saha ölçümü</span>
      <span data-legend="threshold">İnceleme eşiği</span></div>
    <p className="zone-caption">{localDate(highlighted.date)} · Model {format(highlighted.value)} mm
      {data.length>0&&" · Saha "+data.map(row=>format(row.mm)+" mm").join(", ")}</p>
  </section>;
}

function SourceTable({ sources, onSource }) {
  if (!sources.length) return <p>Bu hesap için kaynak kaydı bulunmuyor.</p>;
  return <ul className="zone-source-list">
    {sources.map(reference=><li key={reference.id}>
      <SourceLabel {...{reference}}/>
      <small>{localDate(reference.observedOn)} · Sürüm {reference.id.slice(0,8)}</small>
      {onSource&&<button type="button" className="text-button" onClick={()=>onSource(reference.id)}>Kaynağı aç <ArrowUpRight size={13}/></button>}
    </li>)}
  </ul>;
}

function FieldComparisons({ result }) {
  if (!result.moistureEvidence.length) return <p>Henüz bu sezon için saha nemi kaydı yok.</p>;
  return <>
    {result.comparisons.length>0&&<div className="zone-table"><table>
      <thead><tr><th>Gün</th><th>Sahadan su açığı</th><th>Model</th><th>Model − saha</th></tr></thead>
      <tbody>{result.comparisons.map(row=><tr key={row.id}><th scope="row">{localDate(row.date)}</th>
        <td>{format(row.mm)} mm</td><td>{format(row.modelMm)} mm</td><td>{format(row.modelMinusObservedMm)} mm</td>
      </tr>)}</tbody>
    </table></div>}
    <ul className="zone-source-list">{result.moistureEvidence.map(row=><li key={row.id}>
      <strong>{localDate(row.date)} · {row.source.name}</strong>
      <span>{row.state==="context_only"?moistureLabels[row.reason]:row.id===result.anchor?.id?"Başlangıç ölçümü":
        result.comparisons.some(item=>item.id===row.id)?"Modelle eşleşti":"Geçerli ölçüm · aynı güne ait model sonucu bekleniyor"}</span>
    </li>)}</ul>
  </>;
}

function CalendarAudit({ result }) {
  const [filter,setFilter]=useState("all");
  const [page,setPage]=useState(0);
  const days=result.dailyAudit.filter(row=>filter==="all" || (filter==="water"?row.irrigation!=="present":row.weather!=="present"));
  const names={present:"Kayıtlı",missing:"Eksik",conflict:"Uyuşmuyor"};
  const exportRows=()=>downloadFile("agromax-bolge-gunleri.csv",[
    "date,weather,irrigation,applied_mm,explicit_zero,computed,weather_ids,irrigation_ids",
    ...result.dailyAudit.map(row=>[row.date,row.weather,row.irrigation,row.appliedMm??"",row.recordedZero,row.evaluated,
      row.weatherRefs.join("|"),row.irrigationRefs.join("|")].join(",")),
  ].join("\n")+"\n","text/csv;charset=utf-8");
  return <>
    <div className="zone-section-title">
      <label>Günleri filtrele<select value={filter} onChange={event=>{setFilter(event.target.value);setPage(0);}}>
        <option value="all">Tüm günler</option><option value="water">Sulama kaydı eksik veya uyuşmayan</option>
        <option value="weather">Hava kaydı eksik veya uyuşmayan</option>
      </select></label>
      <button type="button" disabled={!result.dailyAudit.length} onClick={exportRows}><FileDown size={16}/> Günlük veriyi indir</button>
    </div>
    {days.length?<div className="zone-table"><table>
      <thead><tr><th>Gün</th><th>Hava</th><th>Sulama</th><th>Uygulama</th><th>Model</th></tr></thead>
      <tbody>{days.slice(page,page+14).map(row=><tr key={row.date}>
        <th scope="row">{localDate(row.date)}</th><td>{names[row.weather]}</td><td>{names[row.irrigation]}</td>
        <td>{row.recordedZero?"0 mm · yapmadım":row.appliedMm!==null?format(row.appliedMm)+" mm":"—"}</td>
        <td>{row.evaluated?"Hesaplandı":"—"}</td>
      </tr>)}</tbody>
    </table></div>:<p>Bu seçimde günlük satır yok.</p>}
    <div className="zone-pagination">
      <button type="button" disabled={page===0} onClick={()=>setPage(value=>Math.max(0,value-14))}>Önceki</button>
      <span>{days.length?dayRange(days[page]?.date,days[Math.min(page+13,days.length-1)]?.date):"—"}</span>
      <button type="button" disabled={page+14>=days.length} onClick={()=>setPage(value=>value+14)}>Sonraki</button>
    </div>
  </>;
}

export default function ZoneBalance({ assessment, stale, editable, busy, onRecalculate, onMeasure, onSource }) {
  if(!assessment)return <p className="zone-tip">Bölgeye bir sezon açıldığında su dengesi ve veri kontrolü burada görünür.</p>;
  const result=assessment.result;
  return <section className="zone-balance" aria-label="Bölgenin su dengesi">
    <div className="zone-section-title">
      <p className="zone-caption"><FlaskConical size={15}/> Araştırma hesabı · {clock(assessment.cutoff)}</p>
      {editable&&<button type="button" disabled={busy} onClick={onRecalculate}>Su dengesini yenile</button>}
    </div>
    {stale&&<p className="zone-tip" role="status">Bu hesap kayıtlı günde geçerli. Güncel değerlendirme için su dengesini yenile.</p>}
    <StatusHero {...{result}}/>
    {result.anchor&&<p className="zone-caption">
      Hesap {localDate(result.anchor.date)} tarihli {result.anchor.source.name} kaydından başlıyor.
      {result.anchor.survey?` ${result.anchor.survey.count} örnek noktanın eşit ağırlıklı ortalaması.`:" Tek noktadan alınmış kök profili."}
      {result.anchorPreference&&" Başlangıç profili bu hesap için seçildi."}
    </p>}
    {editable&&result.nextCheck&&<button type="button" className="zone-action" onClick={()=>onMeasure(result.nextCheck)}>
      Gerekli kaydı ekle <ArrowUpRight size={16}/>
    </button>}
    <div className="zone-water-metrics">{cells.map(([label,read,unit])=><div key={label}>
      <span>{label}</span><strong>{read(result)} <small>{unit}</small></strong>
    </div>)}</div>
    <DailyChart key={assessment.id} {...{result}}/>
    <AnchorReceipt {...{result,onSource}}/>
    <ForecastCards outlook={result.outlook}/>
    <ZoneWaterLedger ledger={result.budget} sources={result.sources} onSource={onSource}/>
    {result.gaps.length>0&&<details><summary><Layers3 size={16}/> Eksik ve uyuşmayan kayıtlar</summary><BlockList gaps={result.gaps}/></details>}
    <details><summary>Saha ölçümü ile model arasındaki fark</summary><FieldComparisons {...{result}}/></details>
    <details><summary>Günlük hesap kapsamı ve sulama çizelgesi</summary><CalendarAudit key={assessment.id} {...{result}}/></details>
    <details><summary>Bu hesabın kaynakları</summary><SourceTable sources={result.sources} {...{onSource}}/></details>
  </section>;
}
