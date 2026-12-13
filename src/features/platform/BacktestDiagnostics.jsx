import { useEffect,useState } from "react";
import { Activity,Download } from "lucide-react";
import { api } from "../../api";

const number=value=>typeof value==="number"?new Intl.NumberFormat("tr-TR",{maximumFractionDigits:2}).format(value):"—";
const splits={test:"Bağımsız son test",training:"Eğitim",calibration:"Katsayı ve model ayarı",interval:"Aralık hesabı"};
const filters={all:"Tüm vakalar",better:"Hatası azalan",worse:"Hatası artan",unsupported:"Model kapsamı dışında",outside_interval:"Model aralığının dışında"};
const groups={lower_deficit:"Düşük başlangıç açığı",mid_deficit:"Orta başlangıç açığı",higher_deficit:"Yüksek başlangıç açığı",unknown:"Başlangıç girdisi arşivde yok"};
const bands=["−15’in altında","−15 – −5","−5 – 0","0 – 5","5 – 15","+15 ve üstü"];
const confidence=value=>typeof value==="number"?"%"+number(value*100):"—";

function Distribution({rows}) {
  const biggest=Math.max(1,...rows.flatMap(row=>[row.physical,row.candidate]));
  return <figure className="backtest-distribution" aria-label="Tahmin hatası dağılımı">
    <figcaption>Hata dağılımı · Hesaplanan su açığı eksi ölçüm (mm)</figcaption>
    <ul>{rows.map((row,index)=><li key={bands[index]}>
      <span>{bands[index]}</span>
      <div><meter max={biggest} value={row.physical} aria-label={bands[index]+" FAO‑56 "+row.physical+" kayıt"}/><small>{row.physical}</small></div>
      <div><meter className="candidate-meter" max={biggest} value={row.candidate} aria-label={bands[index]+" aday "+row.candidate+" kayıt"}/><small>{row.candidate}</small></div>
    </li>)}</ul>
    <p><span>Yeşil · FAO‑56</span><span>Mavi · Aday model</span></p>
  </figure>;
}
function Details({item}) {
  return <details>
    <summary>Kaynaklar</summary>
    <p>Tahmin {item.issue} · Ölçüm kaydı {new Date(item.availableAt).toLocaleString("tr-TR")}</p>
    <p>Tarla {item.field} · Coğrafi grup {item.group} · {groups[item.agronomicBand]}.</p>
    <ul>
      <li>Tahmin raporu · {item.reportId}</li>
      <li>Tam kök profili · {item.sources.profile}</li>
      <li>Gerçekleşen sulama · {item.sources.irrigation}</li>
    </ul>
  </details>;
}
const initial={split:"test",horizon:1,variant:"et_multiplier",filter:"all",season:""};

export default function BacktestDiagnostics({modelId,horizons,onField}) {
  const [open,setOpen]=useState(false);
  const [filtersState,setFilters]=useState(initial);
  const [after,setAfter]=useState("");
  const [data,setData]=useState(null);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const availableHorizons=horizons?.map(row=>row.horizon)??[1,3,7];
  const selectedHorizon=availableHorizons.includes(filtersState.horizon)?filtersState.horizon:availableHorizons[0];
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    const query=new URLSearchParams({...filtersState,horizon:String(selectedHorizon),limit:"20",...(after&&{after})});
    if(!filtersState.season)query.delete("season");
    setPending(true);setError("");
    api("v1/field-learning/water-validation/"+modelId+"?"+query,undefined,"GET",{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted)setData(value.report);})
      .catch(reason=>{if(!controller.signal.aborted)setError(reason.message);})
      .finally(()=>{if(!controller.signal.aborted)setPending(false);});
    return ()=>controller.abort();
  },[modelId,open,filtersState,selectedHorizon,after]);
  function change(name,value) {
    setAfter("");
    setFilters(previous=>({...previous,[name]:value,...(["split","horizon"].includes(name)&&{season:""})}));
  }
  function download() {
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="agromax-sinama-"+modelId.slice(0,8)+".json";a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <details className="backtest-diagnostics" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><Activity size={16}/> Modelin kazandığı ve zorlandığı vakalar</summary>
    <div className="irrigation-settings">
      <label>Sınama grubu<select value={filtersState.split} onChange={event=>change("split",event.target.value)}>
        {Object.entries(splits).map(([id,name])=><option value={id} key={id}>{name}</option>)}
      </select></label>
      <label>Tahmin ufku<select value={availableHorizons.includes(filtersState.horizon)?filtersState.horizon:availableHorizons[0]}
        onChange={event=>change("horizon",Number(event.target.value))}>
        {availableHorizons.map(value=><option value={value} key={value}>{value} gün</option>)}
      </select></label>
      <label>Karşılaştırılan aday<select value={filtersState.variant} onChange={event=>change("variant",event.target.value)}>
        <option value="et_multiplier">ET₀ katsayısı</option><option value="adaptive_residual">Koşula göre düzeltme</option>
      </select></label>
      <label>Vaka sonucu<select value={filtersState.filter} onChange={event=>change("filter",event.target.value)}>
        {Object.entries(filters).map(([id,name])=><option value={id} key={id}>{name}</option>)}
      </select></label>
      <label>Test sezonu<select value={filtersState.season} onChange={event=>change("season",event.target.value)}>
        <option value="">Tümü</option>{data?.seasons.map(value=><option value={value} key={value}>{value}/{value+1}</option>)}
      </select></label>
    </div>
    {pending&&<p role="status">Ayrılmış saha vakaları okunuyor…</p>}
    {error&&<p role="alert">{error}</p>}
    {data&&<div className="backtest-diagnostics-result" aria-busy={pending}>
      {data.synthetic&&<p>İzole eğitim kaydı.</p>}
      {data.split!=="test"&&<p>Bu veriler adayın ayarında kullanıldı. Bağımsız test sonucu ayrı bölümde.</p>}
      <p>{data.summary.cases} test kaydı · {data.summary.fields} parsel · {data.summary.candidate.count} aday karşılaştırması.
        {data.summary.covered!==null&&" Aralık kapsaması "+confidence(data.summary.covered)+"."}</p>
      {data.summary.cases>0&&<Distribution rows={data.histogram}/>}
      {!!data.strata.length&&<details><summary>Başlangıç su açığına göre sonuç</summary>
        <div className="intel-table-scroll"><table>
          <thead><tr><th scope="col">Başlangıç grubu</th><th scope="col">Vaka</th><th scope="col">FAO‑56 hatası</th><th scope="col">Aday hatası</th></tr></thead>
          <tbody>{data.strata.map(row=><tr key={row.name}><th scope="row">{groups[row.name]}</th><td>{row.cases}</td>
            <td>{number(row.physical.mae)} mm</td><td>{number(row.candidate.mae)} mm</td></tr>)}</tbody>
        </table></div>
      </details>}
      {data.cases.length?<div className="intel-table-scroll"><table>
        <thead><tr><th scope="col">Ölçüm günü</th><th scope="col">Saha (mm)</th><th scope="col">FAO‑56 (mm)</th><th scope="col">Aday (mm)</th>
          <th scope="col">Hata farkı (mm)</th><th scope="col">Kayıtlar</th></tr></thead>
        <tbody>{data.cases.map(item=><tr key={item.reportId}>
          <th scope="row">{item.target}</th><td>{number(item.observed)}</td><td>{number(item.physics)}</td>
          <td>{number(item.candidate)}</td><td>{number(item.gain)}</td><td><Details item={item}/>
            {onField&&/^[a-f0-9]{32}$/.test(item.field)&&<button type="button" className="text-button" onClick={()=>onField(item.field)}>Parseli aç</button>}
          </td>
        </tr>)}</tbody>
      </table></div>:<p>Bu seçimde eşleşen saha vakası bulunmuyor.</p>}
      <div className="regional-model-actions">
        {after&&<button type="button" onClick={()=>setAfter("")} disabled={pending}>İlk vakalara dön</button>}
        {data.next&&<button type="button" onClick={()=>setAfter(data.next.day+"/"+data.next.reportId)} disabled={pending}>Daha eski vakalar</button>}
        <button type="button" disabled={pending} onClick={download}><Download size={16}/> Gösterilen vakaları indir</button>
      </div>
    </div>}
  </details>;
}
