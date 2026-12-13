import { useEffect,useState } from "react";
import { ArrowUpRight,ClipboardCheck } from "lucide-react";
import { api } from "../../api";
import SourceAgreement from "./SourceAgreement";

const labels={soil:"Ölçülmüş toprak profili",weather:"Günlük gerçekleşen hava",irrigation:"Günlük uygulanan sulama",
  forecast_weather:"Bugünkü hava tahmini",moisture:"Kök bölgesinin tamamında nem"};
const states={ready:"Hazır",needs_data:"Kayıt gerekli",partial:"Kısmi",stale:"Yeni sürüm gerekli",incompatible:"Girdiler uyumsuz"};
const origins={provider:"Sağlayıcı",measurement:"Saha ölçümü",declaration:"Beyan"};
const date=value=>new Date(value).toLocaleString("tr-TR");
export default function PilotReadiness({endpoint,report,historical,onOpenSource,onReviewSource}) {
  const [open,setOpen]=useState(false);
  const [data,setData]=useState(null);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    setError("");setPending(true);
    const query=new URLSearchParams({season:String(report.season),...(historical&&{report:report.id})});
    api(endpoint+"/readiness?"+query,undefined,"GET",{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted)setData(value.result);})
      .catch(reason=>{if(!controller.signal.aborted)setError(reason.message);})
      .finally(()=>{if(!controller.signal.aborted)setPending(false);});
    return ()=>controller.abort();
  },[open,endpoint,historical,report.season,report.id]);
  return <details className="pilot-readiness" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><ClipboardCheck size={17}/> {historical?"Karar günü hangi veriler hazırdı?":"Bu tarlanın hangi verileri hazır?"}</summary>
    {pending&&<p role="status">Son kaynak sürümleri denetleniyor…</p>}
    {error&&<p role="alert">{error}</p>}
    {data&&<>
      {historical&&<p>Karar anındaki kaynaklar · {date(data.cutoff)}{!data.currentGeometry&&" · Önceki parsel sınırı"}</p>}
      <p>{data.asOf} itibarıyla {data.window.from??"—"} – {data.window.through??"—"} günleri kontrol edildi.</p>
      {data.nextSource&&<p>{historical?"İlk eksik kaynak ":"Önce "}<strong>{labels[data.nextSource].toLocaleLowerCase("tr-TR")}</strong>{historical?".":" kaydını tamamla."}</p>}
      {data.incomplete&&<p>Son 250 kaynak sürümü kullanıldı. Çalışmanın bir parçası arşivde olabilir.</p>}
      <div className="pilot-readiness-grid">
        {data.checklist.map(item=><article key={item.kind} data-state={item.state}>
          <header><h5>{labels[item.kind]}</h5><small>{states[item.state]}</small></header>
          {item.expected>0&&<p>{item.available}/{item.expected} {item.kind==="irrigation"||item.kind==="weather"?"gün":"girdi"}</p>}
          {item.kind==="moisture"&&data.measurements.rootDepthCm!==null&&<p>Kayıtlı kök derinliği {data.measurements.rootDepthCm} cm.</p>}
          {!!item.examples.length&&item.state!=="ready"&&<p>{item.kind==="moisture"?"Son ölçüm ":"Eksik günler "}{item.examples.join(", ")}.</p>}
          {!!item.refs.length&&<details><summary>Kullanılan veri sürümleri</summary><ul>{item.refs.map(node=><li key={node.id}>
            {node.name} · {origins[node.origin]??node.origin} · {date(node.recordedAt)}
          </li>)}</ul></details>}
          {onOpenSource&&item.state!=="ready"&&<button type="button" className="text-button" onClick={()=>onOpenSource(item.kind)}>
            Veriyi tamamla <ArrowUpRight size={14}/>
          </button>}
        </article>)}
      </div>
      <div className="intel-table-scroll"><table aria-label="Tahmin sürelerinin hazırlığı">
        <thead><tr><th scope="col">Süre</th><th scope="col">Hava girdisi</th><th scope="col">Eksik tarih</th></tr></thead>
        <tbody>{data.horizon.map(row=><tr key={row.span}><th scope="row">{row.span} gün</th>
          <td>{row.ready?"Hazır":"Bekleniyor"}</td><td>{row.missing.join(", ")||"—"}</td></tr>)}</tbody>
      </table></div>
      <SourceAgreement report={data.agreement} onReview={onReviewSource}/>
    </>}
  </details>;
}
