import { useEffect,useState } from "react";
import { api } from "../../api";

const variants={et_multiplier:"ET₀ katsayısı",adaptive_residual:"Koşula göre hata düzeltmesi"};
const eligible=(item,variant)=>item.horizons.filter(row=>variant==="adaptive_residual"?row.adaptive?.status==="review_ready":row.status==="review_ready");
const actions={activate:"Gölgeye alındı",rollback:"Önceki sürüme dönüldü",pause:"Gölge sınaması duraklatıldı"};
const number=value=>Number.isFinite(value)?new Intl.NumberFormat("tr-TR",{maximumFractionDigits:2}).format(value):"—";
export default function ShadowModels({endpoint,onChange}) {
  const url=endpoint+"/models";
  const [open,setOpen]=useState(false);
  const [registry,setRegistry]=useState(null);
  const [pending,setPending]=useState(false);
  const [failure,setFailure]=useState("");
  const [message,setMessage]=useState("");
  const [intent,setIntent]=useState("activate");
  const [variant,setVariant]=useState("et_multiplier");
  async function load() {
    try {setRegistry(await api(url));}
    catch(error) {setFailure(error.message);}
  }
  useEffect(()=>{if (open) void load();},[url,open]);
  async function submit(event) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    const action=data.get("action");
    const body={revision:registry.revision,action,reason:data.get("reason"),
      ...(action!=="pause" && {jobId:data.get("jobId"),variant})};
    setPending(true);setFailure("");setMessage("");
    try {
      const value=await api(url,body);
      setRegistry(value);
      setMessage(actions[action]);
      await onChange();
    } catch(error) {setFailure(error.message);}
    finally {setPending(false);}
  }
  const active=registry?.current;
  const previouslySelected=new Set(registry?.history.filter(item=>(item.variant??"et_multiplier")===variant).map(item=>item.jobId));
  const choices=registry?.candidates.filter(item=>eligible(item,variant).length>0&&(intent!=="rollback" ||
    previouslySelected.has(item.id) && (item.id!==active?.jobId||active.variant!==variant)))??[];
  const adaptiveAvailable=registry?.candidates.some(item=>eligible(item,"adaptive_residual").length>0);
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Su modeli sürümleri ve geri dönüş</summary>
    <p>Aday model gölge sınamasında aynı sahayı takip eder. Çiftçiye gösterilen ana öneri mevcut yöntemle çalışır.</p>
    {failure && <p role="alert">{failure} <button type="button" onClick={load}>Güncel kaydı aç</button></p>}
    {message && <p role="status">{message}</p>}
    {registry && <>
      <p><strong>{active?.action==="pause" ? "Gölge sınaması duraklatıldı" : active?.jobId ?
        "Seçili model "+active.jobId.slice(0,8) : "Otomatik gölge seçimi"}</strong> · Karar sürümü {registry.revision}</p>
      {active?.variant==="adaptive_residual" && <p>Etkin gölge yöntemi · Koşula göre hata düzeltmesi</p>}
      {(!registry.candidates.length) && <p>Bağımsız sınamayı geçen bir aday bulunduğunda burada seçilebilir.</p>}
      {(registry.candidates.length>0 || active?.jobId) && <form onSubmit={submit}>
        <label>Model işlemi<select name="action" value={intent} onChange={event=>setIntent(event.target.value)}>
          <option value="activate">Bir adayı gölgeye al</option>
          <option value="rollback">Önceki adaya dön</option>
          <option value="pause">Gölge sınamasını duraklat</option>
        </select></label>
        {intent!=="pause" && adaptiveAvailable && <label>Aday yöntemi<select value={variant} onChange={event=>setVariant(event.target.value)}>
          {Object.entries(variants).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select></label>}
        {intent!=="pause" && <label>Model sürümü<select key={intent+"/"+variant} name="jobId" required defaultValue="">
          <option value="">Sürümü seç</option>{choices.map(item=><option value={item.id} key={item.id}>
            {item.id.slice(0,8)} · {new Date(item.endedAt).toLocaleDateString("tr-TR")} · {eligible(item,variant).map(row=>row.horizon).join(", ")} gün
          </option>)}
        </select></label>}
        <label>Karar gerekçesi<textarea name="reason" required minLength={12} maxLength={500}/></label>
        <button type="submit" disabled={pending || intent!=="pause" && !choices.length}>Model kararını kaydet</button>
      </form>}
      {active?.jobId && (registry.performance.length ? <div className="intel-table-scroll"><table>
        <thead><tr><th>Ufuk</th><th>Eşleşme</th><th>Parsel</th><th>Mevcut hata (mm)</th><th>Aday hata (mm)</th><th>Aday yanlılığı (mm)</th><th>Saha izlemesi</th></tr></thead>
        <tbody>{registry.performance.map(row=><tr key={row.horizon}><th scope="row">{row.horizon} gün</th><td>{row.matches}</td>
          <td>{row.fields}</td><td>{number(row.physicalMaeMm)}</td><td>{number(row.candidateMaeMm)}</td><td>{number(row.candidateBiasMm)}</td>
          <td>{{collecting:"Veri birikiyor",watching:"İzleniyor",review:"Kötüleşme incelemesi gerekli"}[row.monitoringStatus]}</td>
        </tr>)}</tbody>
      </table></div> : <p>Seçili sürüm için eşleşen yeni saha ölçümü bekleniyor.</p>)}
      {!!registry.history.length && <details><summary>Model karar geçmişi</summary><ol>
        {registry.history.map(item=><li key={item.id}>{new Date(item.createdAt).toLocaleString("tr-TR")} · {actions[item.action]}{item.jobId && " · "+variants[item.variant??"et_multiplier"]} · {item.reason}</li>)}
      </ol></details>}
    </>}
  </details>;
}
