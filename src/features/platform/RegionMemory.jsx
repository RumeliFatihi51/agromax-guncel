import { useEffect,useState } from "react";
import { api } from "../../api";
import RegionLineage from "./RegionLineage";

const labels={matched:"Eşleşen gerileme bölgesi",ambiguous:"Bölge ayrımı belirsiz",not_flagged:"Benzer bir gerileme işaretlenmedi",
  signal_improved:"NDVI iki referans tarihe göre yükseldi",unobservable:"Geçerli gözlem yetersiz",incompatible:"Kaynak veya çözünürlük uyumsuz",limited:"Bölge listesi sınırlı"};
const trajectoryLabels={persistent:"Son görüntülerde gerileme sürüyor",recurring:"Aynı yerde gerileme tekrarlıyor",
  new_signal:"Daha önce izlenebilen alanda yeni gerileme",unresolved:"Zamansal seyri belirlemek için veri birikiyor"};
const actions={find_reference:"Karşılaştırma noktası belirle",repeat_matched_measurement:"Aynı yöntemle ölçümü tekrarla",
  check_depth_profile:"Farklı derinliklerde profili kontrol et",check_paired_cover:"İki noktada örtüyü ölç",
  check_paired_moisture:"İki noktada nemi ölç",check_water_distribution:"Su dağılımını sahada kontrol et",
  inspect_non_water_factors:"Sahada diğer etkenleri incele"};
const percent=value=>new Intl.NumberFormat("tr-TR",{style:"percent",maximumFractionDigits:0}).format(value);
export default function RegionMemory({job,region,fieldId,onSelect}) {
  const [open,setOpen]=useState(false);
  const [state,setState]=useState(null);
  const [retry,setRetry]=useState(0);
  const version=job.attribution?.latest?.version;
  useEffect(()=>{
    if (!open) return;
    const controller=new AbortController();
    setState(null);
    api("v1/fields/"+fieldId+"/learning/region-memory/"+job.id,undefined,"GET",{signal:controller.signal})
      .then(value=>{if (!controller.signal.aborted) setState(value);})
      .catch(error=>{if (!controller.signal.aborted) setState({error:error.message});});
    return ()=>controller.abort();
  },[open,job.id,version,fieldId,retry]);
  const report=state?.report;
  const active=report?.regions.find(item=>item.id===region?.id);
  const first=report?.regions[0];
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Bölgenin geçmişi ve kontrol önceliği</summary>
    {!state && open && <p role="status">Uydu ve saha geçmişi eşleştiriliyor…</p>}
    {state?.error && <><p role="alert">{state.error}</p><button type="button" onClick={()=>setRetry(n=>n+1)}>Yeniden dene</button></>}
    {first && <div className="learning-changes">
      <strong>{first.id===region?.id ? "İlk kontrol bu bölgede" : "Önce haritadaki öncelikli bölgeyi kontrol et"}</strong>
      <p>{first.reasonText}</p>
      {first.id!==region?.id && <button type="button" onClick={()=>onSelect(first.id)}>Öncelikli bölgeyi seç</button>}
    </div>}
    {report && !report.checkedDates && !active && <p>Karşılaştırma için daha eski uydu analizi gerekli.</p>}
    {report?.lineage&&<RegionLineage lineage={report.lineage} activeRegion={region?.id} onSelect={onSelect}/>}
    {!!report?.former.length && <><h4>Önceki görüntüde işaretlenen yerler</h4><ul>
      {report.former.map(item=><li key={item.id}>{item.previousDay} · {labels[item.state]} ·
        {" "+item.target.map(value=>Number(value).toFixed(5)).join(", ")}</li>)}
    </ul></>}
    {active && <>
      {active.trajectory && <div className="learning-changes">
        <strong>{trajectoryLabels[active.trajectory.state]}</strong>
        <p>{active.trajectory.comparableDates} aralıklı gözlem · Son 35 günde {active.trajectory.recentMatches} eşleşme</p>
        {active.trajectory.hasGap && <p>Arada gözlenemeyen veya sınırı belirsiz tarihler var.</p>}
        {active.trajectory.sharedReferences>0 && <p>Bazı karşılaştırmalar aynı referans görüntüyü kullanıyor.</p>}
      </div>}
      <p>{active.counts.matched} eşleşen tarih · {active.counts.ambiguous} belirsiz eşleşme · {active.counts.unverified} yetersiz veya uyumsuz görüntü</p>
      {active.fieldAssessment && <p>Saha kaydına göre sonraki adım · {actions[active.fieldAssessment.action]}.</p>}
      {!active.episodes.length ? <p>Bu bölgeyi karşılaştıracak daha eski bir analiz kaydı yok.</p> :
        <ul>{active.episodes.map(item=><li key={item.jobId}>{item.day} · {labels[item.state]}
          {item.state==="matched" && " · "+percent(item.overlap)+" alan örtüşmesi"}
        </li>)}</ul>}
    </>}
  </details>;
}
