import { useEffect, useState } from "react";
import { api } from "../../api";

const names={
  local_water_disparity:"Hedef noktanın daha kuru olması",
  canopy_difference:"Sahada daha seyrek bitki örtüsü",
  general_phenology:"Parsel genelinde mevsimsel seyir",
  measurement_disagreement:"Saha ölçümleri arasında uyuşmazlık",
};
const statuses={supported:"Destekleniyor",weakened:"Zayıfladı",unresolved:"Belirsiz",conflicting:"Çelişkili"};
const actions={
  find_reference:"Önce benzer başlangıç örtüsüne sahip karşılaştırma noktası belirle.",
  repeat_matched_measurement:"Çelişen ölçümü aynı derinlikte ve aynı yöntemle iki noktada tekrarla.",
  check_depth_profile:"Nem farkı derinlikle yön değiştiriyor. Aynı cihazla iki noktada aynı derinlik dizisini tekrar ölç.",
  check_paired_cover:"Önce iki noktada örtü oranını karşılaştır.",
  check_paired_moisture:"İki noktada aynı derinlikte toprak nemi ölç.",
  check_water_distribution:"Sulama dağılımını, hatları ve toprak farkını sahada incele.",
  inspect_non_water_factors:"Örtü farkını sahada tekrar kontrol et. Yüzey, bitki gelişimi ve gözle görülür hasarı kaydet.",
};
const scaleStates={
  parcel_stress_local_wetter:"Model parsel genelinde stres gösteriyor, hedefteki eşli saha ölçümü daha ıslak. Ölçek farkı nedeniyle iki kanıt ayrı değerlendiriliyor.",
  parcel_calm_local_drier:"Model parsel genelinde belirgin stres göstermiyor, hedefteki eşli ölçüm daha kuru. Yerel farklılık parsel ortalamasında görünmeyebilir.",
};
const fmt=value=>Number(value).toLocaleString("tr-TR",{maximumFractionDigits:2});

export default function RegionAttribution({ job,region,fieldId,onNavigate }) {
  const [version,setVersion]=useState("");
  const [historical,setHistorical]=useState(null);
  const latest=job.attribution?.latest;
  useEffect(()=>{
    if (!version || !latest || String(latest.version)===version) return;
    const controller=new AbortController();
    api("v1/fields/"+fieldId+"/learning/attributions/"+job.id+"/"+version,undefined,"GET",{signal:controller.signal})
      .then(data=>{if (!controller.signal.aborted) setHistorical({version,report:data.report});})
      .catch(error=>{if (!controller.signal.aborted) setHistorical({version,error:error.message});});
    return ()=>controller.abort();
  },[fieldId,job.id,latest?.version,version]);
  if (!latest) return null;
  const archived=version!=="" && version!==String(latest.version);
  const versionResult=historical?.version===version ? historical : null;
  const report=archived ? versionResult?.report : latest;
  const analysis=report?.result.regions.find(item=>item.id===region.id);
  const changes=report?.changes.filter(item=>item.region===region.id) ?? [];
  const water=report?.result.waterContext;
  return <details className="learning-attribution">
    <summary>Kanıtlar ve karar değişiklikleri</summary>
    <label>Kanıt sürümü<select value={version} onChange={event=>setVersion(event.target.value)}>
      <option value="">Güncel · v{latest.version}</option>
      {job.attribution.history.filter(row=>row.version!==latest.version).map(row=><option key={row.id} value={row.version}>v{row.version} · {new Date(row.createdAt).toLocaleString("tr-TR")}</option>)}
    </select></label>
    {archived && !report && <p role={versionResult?.error?"alert":"status"}>{versionResult?.error ?? "Önceki sürüm yükleniyor…"}</p>}
    {analysis && <>
      <p><strong>Sıradaki saha kontrolü</strong> · {actions[analysis.action]}</p>
      <ul className="learning-hypotheses">{analysis.hypotheses.map(item=><li key={item.code}>
        <strong>{names[item.code]}</strong> <span data-evidence={item.state}>{statuses[item.state]}</span>
        <small> · {item.sources.length} kaynak kaydı</small>
      </li>)}</ul>
      {analysis.groups.length>0 && <div className="intel-table-scroll"><table>
        <thead><tr><th scope="col">Eşli ölçüm</th><th scope="col">Yöntem</th><th scope="col">Fark</th><th scope="col">Ölçüm günü</th></tr></thead>
        <tbody>{analysis.groups.map(group=><tr key={group.sources[0]}>
          <th scope="row">{group.metric==="soil_moisture" ? "Nem · "+group.depthCm+" cm" : "Bitki örtüsü"}</th>
          <td>{group.method}</td><td>{fmt(group.medianDifference)} yüzde puan</td><td>{group.visits}</td>
        </tr>)}</tbody>
      </table></div>}
      {water ? <p>FAO‑56 pilot modeli · parsel geneli · {water.windowEnd} tarihinde biten {water.windowDays} günde {water.stressDays} stres günü · {fmt(water.depletionMm)} mm su açığı.
        <button type="button" className="text-button" onClick={()=>onNavigate("terra-brain",fieldId,{analysis:water.id})}>Kaynak koşumu aç</button>
      </p> : <p>Aynı parsel sürümünde, sulama günleri kayıtlı uygun bir su dengesi koşumu bulunamadı.</p>}
      {analysis.crossScale && <p>{scaleStates[analysis.crossScale]}</p>}
      {report.result.truncated && <p>Bu sürüm veri sınırı nedeniyle kısmi saha kayıtlarını içeriyor.</p>}
      {changes.length>0 && <div className="learning-changes"><p><strong>Güncellenen değerlendirme</strong></p><ul>{changes.map(item=><li key={item.code}>
        {names[item.code]} · {statuses[item.from]} → {statuses[item.to]}{item.newSources.length>0 && " · "+item.newSources.length+" yeni kaynak"}
        {item.contextChanged && " · Bağlam güncellendi"}
      </li>)}</ul></div>}
      <p className="learning-meta">Bölge değerlendirmesi · {report.result.anchor} · {report.result.method} · v{report.version}</p>
    </>}
  </details>;
}
