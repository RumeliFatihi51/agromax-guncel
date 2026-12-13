import { useEffect,useState } from "react";
import { GitCompareArrows } from "lucide-react";
import { api } from "../../api";

const date=value=>new Date(value).toLocaleString("tr-TR");
const show=value=>typeof value==="number"?new Intl.NumberFormat("tr-TR",{maximumFractionDigits:3}).format(value):value??"—";
const classNames={notice:"Bilgi",review:"Kontrol et",missing:"Veri gerekli"};
function Signal({row}) {
  return <li className="decision-signal" data-severity={row.severity}>
    <small>{classNames[row.severity]}</small><strong>{row.title}</strong>
    {(row.oldValue!==undefined||row.newValue!==undefined)&&<span>{show(row.oldValue)} → {show(row.newValue)} {row.units??""}</span>}
  </li>;
}
export default function DecisionChange({endpoint,report,history,onReveal}) {
  const [open,setOpen]=useState(false);
  const [selected,setSelected]=useState("");
  const [value,setValue]=useState(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const earlier=history.filter(row=>row.id!==report.id&&(row.issuedAt<report.issuedAt||
    row.issuedAt===report.issuedAt&&row.id<report.id));
  useEffect(()=>{
    if(!open)return;
    const ctrl=new AbortController();
    const url=endpoint+"/decision-changes?report="+report.id+(selected?"&previous="+selected:"");
    setError("");setLoading(true);setValue(null);
    api(url,undefined,"GET",{signal:ctrl.signal}).then(value=>{if(!ctrl.signal.aborted)setValue(value);})
      .catch(error=>{if(!ctrl.signal.aborted)setError(error.message);})
      .finally(()=>{if(!ctrl.signal.aborted)setLoading(false);});
    return ()=>ctrl.abort();
  },[open,selected,endpoint,report.id]);
  if(!earlier.length)return null;
  const comparison=value?.comparison;
  return <details className="decision-change" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><GitCompareArrows size={16}/> İki tarla kararı arasında ne değişti?</summary>
    <label>Önceki karar<select value={selected} onChange={event=>setSelected(event.target.value)} disabled={loading}>
      <option value="">Son ilgili karar</option>
      {earlier.map(row=><option key={row.id} value={row.id}>{date(row.issuedAt)} · {row.title}</option>)}
    </select></label>
    {loading&&<p role="status">Kararlar ve veri sürümleri karşılaştırılıyor…</p>}
    {error&&<p role="alert">{error}</p>}
    {value&&!comparison&&<p>Karşılaştırılabilecek önceki karar bulunamadı.</p>}
    {comparison&&<>
      <div className="decision-change-head">
        {[comparison.previous,comparison.current].map((row,index)=><article key={row.id}>
          <small>{index===0?"Önceki karar":"Seçili karar"} · {date(row.at)}</small>
          <h5>{row.title}</h5><p>{row.reason}</p>
        </article>)}
      </div>
      {comparison.synthetic&&<p>Eğitim verisi içeren karar karşılaştırması.</p>}
      <ul className="decision-change-signals">{comparison.signals.map(row=><Signal key={row.code} row={row}/>)}</ul>
      {!comparison.signals.length&&<p>Bu iki kararda kullanılan kayıt ve karar koşulları benzer.</p>}
      {comparison.rootComparison&&<p>{comparison.rootComparison.depthCm} cm kök bölgesinde
        {" "+comparison.rootComparison.before} – {comparison.rootComparison.after} arası hesaplanan fark {show(comparison.rootComparison.deltaMm)} mm.</p>}
      {!!comparison.sources.added.length&&<details><summary>Hesaba giren yeni veri sürümleri</summary><ul>
        {comparison.sources.added.map(row=><li key={row.id}>{row.source??row.kind} · {row.origin??"Kayıt"} ·
          {" "+row.id.slice(0,8)}{row.availableAt&&" · "+date(row.availableAt)}</li>)}
      </ul></details>}
      {!!comparison.missing.added.length&&<details><summary>Şimdi gereken veriler</summary>
        <ul>{comparison.missing.added.map(item=><li key={item}>{item}</li>)}</ul></details>}
      {!!comparison.forecast.some(row=>row.oldValue!==null||row.newValue!==null)&&<details><summary>Tahmin zamanı ve değer değişimi</summary>
        <div className="intel-table-scroll"><table>
          <thead><tr><th scope="col">Ufuk</th><th scope="col">Önceki tahmin</th><th scope="col">Seçili tahmin</th><th scope="col">Aynı günün farkı</th></tr></thead>
          <tbody>{comparison.forecast.map(row=><tr key={row.horizon}>
            <th scope="row">{row.horizon} gün</th><td>{row.previousTarget??"—"} · {show(row.oldValue)} mm</td>
            <td>{row.currentTarget??"—"} · {show(row.newValue)} mm</td><td>{row.changeMm===null?"—":show(row.changeMm)+" mm"}</td>
          </tr>)}</tbody>
        </table></div>
      </details>}
      <button type="button" className="text-button" onClick={()=>onReveal(comparison.previous.id)}>Önceki kararın arşivini aç</button>
    </>}
  </details>;
}
