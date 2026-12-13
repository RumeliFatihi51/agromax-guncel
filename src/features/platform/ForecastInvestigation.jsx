import { useEffect,useState } from "react";
import { ChartNoAxesCombined,Download } from "lucide-react";
import { api } from "../../api";

const fmt=value=>new Intl.NumberFormat("tr-TR",{maximumFractionDigits:2}).format(value);
const factors={initial:"Başlangıçtaki kök nemi",rain:"Etkili yağış",evaporation:"Havanın buharlaştırma talebi",irrigation:"Planlanan sulama"};
const action={
  initial:"Aynı sınır ve gün için kök bölgesinin tamamında nem ölçümü gir.",
  rain:"Yağış miktarını ve toprağa ulaşan kısmı güncel hava kaydıyla kontrol et.",
  evaporation:"Günlük hava ve ET₀ girdilerini yeni kaynakla doğrula.",
  irrigation:"Takvimdeki uygulamayı sayaç veya saha kaydıyla karşılaştır.",
};
const conditions={above:"Bütün koşullar inceleme eşiğinde veya üzerinde",below:"Bütün koşullar inceleme eşiğinin altında",
  crossing:"Varsayımlar sonucu eşik değerinin iki tarafına taşıyor"};
function Range({name,unit,label,minimum,maximum,lower,upper,busy}) {
  return <fieldset disabled={busy}><legend>{label}</legend>
    <div className="irrigation-settings">
      <label>{label} alt değer ({unit})<input name={name+"-low"} type="number" step="any" min={minimum} max={maximum} defaultValue={lower} required/></label>
      <label>{label} üst değer ({unit})<input name={name+"-high"} type="number" step="any" min={minimum} max={maximum} defaultValue={upper} required/></label>
    </div>
  </fieldset>;
}
function EvidenceGraph({result}) {
  const max=Math.max(1,result.source.capacityMm);
  const percentage=value=>Math.max(0,Math.min(100,value/max*100))+"%";
  return <div className="forecast-evidence-graph" role="table" aria-label="Günlük su açığı aralığı">
    {result.daily.map(day=><div role="row" key={day.day}>
      <span role="rowheader">{day.day}</span>
      <div role="cell" className="forecast-evidence-track" aria-label={fmt(day.min)+" ile "+fmt(day.max)+" mm, arşiv tahmini "+fmt(day.nominal)+" mm"}>
        <i className="forecast-evidence-span" data-state={day.state} style={{left:percentage(day.min),width:percentage(day.max-day.min)}}/>
        <i className="forecast-evidence-marker" style={{left:percentage(day.nominal)}}/>
        <i className="forecast-evidence-threshold" style={{left:percentage(result.source.thresholdMm)}}/>
      </div>
      <span role="cell">{fmt(day.min)}–{fmt(day.max)} mm</span>
    </div>)}
  </div>;
}
function Findings({result,synthetic,measure}) {
  return <div className="forecast-evidence-results">
    <p role="status">{synthetic&&"Sentetik eğitim verisi · "}{result.caseCount} varsayım bileşimi · {conditions[result.summary.state]}.</p>
    <p>Son günün su açığı {fmt(result.summary.min)}–{fmt(result.summary.max)} mm · İnceleme eşiği {fmt(result.source.thresholdMm)} mm.</p>
    <EvidenceGraph result={result}/>
    {result.recommendedEvidence&&<section aria-label="Önerilen ilk kontrol">
      <h5>Önce {factors[result.recommendedEvidence].toLocaleLowerCase("tr-TR")} kaydını kontrol et</h5>
      <p>{action[result.recommendedEvidence]}</p>
      {result.recommendedEvidence==="initial"&&measure&&<button type="button" onClick={measure}>Kök nemi ölçümüne git</button>}
    </section>}
    <details><summary>Her girdinin etkisi</summary>
      <div className="intel-table-scroll"><table>
        <thead><tr><th scope="col">Sabitlenen girdi</th><th scope="col">Aralığın daralması</th><th scope="col">Geriye kalan su açığı</th><th scope="col">Eşik durumu</th></tr></thead>
        <tbody>{result.factors.map(row=><tr key={row.factor}><th scope="row">{factors[row.factor]}</th><td>{fmt(row.spreadReductionMm)} mm</td>
          <td>{fmt(row.fixed.min)}–{fmt(row.fixed.max)} mm</td><td>{conditions[row.fixed.state]}</td></tr>)}</tbody>
      </table></div>
      <p>Her deneyde bir girdi arşivdeki orta senaryoda sabitlenir. Geri kalan varsayımlar kendi aralıklarında değişir.</p>
    </details>
    <details><summary>Arşivdeki tahmin ve uç koşullar</summary>
      <ul>{[["En düşük açık",result.examples.minimum],["Arşivdeki tahmin",result.examples.nominal],["En yüksek açık",result.examples.maximum]].map(([label,row])=>
        <li key={label}>{label} · {fmt(row.finalMm)} mm · {row.stressDays} stres günü<br/>
          <small>Başlangıç farkı {fmt(row.inputs.initial)} mm · Yağış %{fmt(row.inputs.rain)} · ET₀ %{fmt(row.inputs.evaporation)} · Sulama %{fmt(row.inputs.irrigation)}</small>
        </li>)}</ul>
      <p>{result.issueDate} tarihli hava arşivi. Aralık, seçilen varsayımlara verilen model tepkisini gösterir.</p>
    </details>
  </div>;
}

export default function ForecastInvestigation({endpoint,report,canWrite,measure}) {
  const forecast=report.result.forecast;
  const options=report.result.outlook.filter(row=>row.physicalMm!==null);
  const [open,setOpen]=useState(false);
  const [span,setSpan]=useState(options.at(-1)?.horizon??1);
  const [preview,setPreview]=useState(null);
  const [saved,setSaved]=useState(null);
  const [list,setList]=useState([]);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const [refresh,setRefresh]=useState(0);
  const url=endpoint+"/investigations";
  useEffect(()=>{
    if(!open)return;
    const ctl=new AbortController();
    api(url+"?report="+report.id,undefined,"GET",{signal:ctl.signal}).then(value=>{
      if(!ctl.signal.aborted)setList(value.list??[]);
    }).catch(error=>{if(!ctl.signal.aborted)setError(error.message);});
    return()=>ctl.abort();
  },[open,url,report.id,refresh]);
  if(!forecast||!options.length)return null;
  const beginning=forecast.initialMm??report.result.water?.depletionMm??0;
  const capacity=report.result.water?.capacityMm??0;
  const region={lower:Math.ceil(-Math.min(100,beginning)),upper:Math.floor(Math.min(100,Math.max(0,capacity-beginning)))};
  async function run(event) {
    event.preventDefault();
    setError("");setPending(true);setSaved(null);setPreview(null);
    try {
      const form=new FormData(event.currentTarget);
      const pair=name=>[Number(form.get(name+"-low")),Number(form.get(name+"-high"))];
      const input={reportId:report.id,horizon:span,initialOffsetMm:pair("initial"),
        effectiveRainPercent:pair("rain"),etPercent:pair("et"),irrigationPercent:pair("irrigation")};
      setPreview(await api(url,{action:"preview",input}));
    }catch(error){setError(error.message);}
    finally{setPending(false);}
  }
  async function save(event) {
    event.preventDefault();
    const title=new FormData(event.currentTarget).get("title");
    setError("");setPending(true);
    try{
      const output=await api(url,{action:"save",input:preview.result.input,previewDigest:preview.previewDigest,title});
      setSaved({...output.record,result:output.result,manifest:{synthetic:output.synthetic}});
      setPreview(null);setRefresh(n=>n+1);
    }catch(error){setError(error.message);}
    finally{setPending(false);}
  }
  async function read(id,force=false) {
    setError("");setPending(true);
    try{setSaved((await api(url+"/"+id+(force?"?replay=true":""))).record);setPreview(null);}
    catch(error){setError(error.message);}
    finally{setPending(false);}
  }
  return <details className="forecast-investigation" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><ChartNoAxesCombined size={17}/> Tahmini en çok hangi veri değiştiriyor?</summary>
    <p>Nem, yağış ve hava talebi için aralık belirle. Hangi ölçümün belirsizliği daha çok azalttığını incele.</p>
    {canWrite&&<form onSubmit={run} onChange={()=>{setPreview(null);setSaved(null);}}>
      <label>İnceleme süresi<select value={span} onChange={event=>setSpan(Number(event.target.value))} disabled={pending}>
        {options.map(row=><option value={row.horizon} key={row.horizon}>{row.horizon} gün</option>)}
      </select></label>
      <Range name="initial" label="Başlangıç su açığı farkı" unit="mm" minimum={region.lower} maximum={region.upper}
        lower={Math.max(-8,region.lower)} upper={Math.min(8,region.upper)} busy={pending}/>
      <Range name="rain" label="Tahmin yağışının payı" unit="%" minimum={0} maximum={150} lower={60} upper={120} busy={pending}/>
      <Range name="et" label="Tahmin ET₀ payı" unit="%" minimum={70} maximum={130} lower={90} upper={110} busy={pending}/>
      {forecast.irrigation?.some(row=>row.grossMm>0) ? <Range name="irrigation" label="Kayıtlı sulamanın payı" unit="%" minimum={0} maximum={150}
        lower={80} upper={120} busy={pending}/>:<><input type="hidden" name="irrigation-low" value="100"/><input type="hidden" name="irrigation-high" value="100"/></>}
      <button type="submit" disabled={pending}>Ölçüm önceliğini hesapla</button>
    </form>}
    {pending&&<p role="status">Varsayım aralıkları hesaplanıyor…</p>}
    {error&&<p role="alert">{error}</p>}
    {preview&&<>
      <Findings result={preview.result} synthetic={preview.synthetic} measure={measure}/>
      <form onSubmit={save}><label>İnceleme adı<input name="title" minLength={3} maxLength={140} required disabled={pending}/></label>
        <button type="submit" disabled={pending}>İncelemeyi kaydet</button>
      </form>
    </>}
    {saved&&<section aria-label="Kayıtlı varsayım incelemesi">
      <h4>{saved.title}</h4>
      {saved.currentGeometry===false&&<p>Önceki parsel sınırına ait çalışma.</p>}
      <Findings result={saved.result} synthetic={saved.manifest.synthetic} measure={measure}/>
      <button type="button" disabled={pending} onClick={()=>read(saved.id,true)}>Saklanan girdilerle doğrula</button>
      {saved.replayVerified!=null&&<p role="status">{saved.replayVerified?"Saklanan girdilerle aynı sonuç hesaplandı.":"Kaydedilen sonuçla fark bulundu."}</p>}
      <button type="button" onClick={()=>{
        const object=URL.createObjectURL(new Blob([JSON.stringify(saved,null,2)],{type:"application/json"}));
        const link=document.createElement("a");link.href=object;link.download="agromax-varsayim-"+saved.id.slice(0,8)+".json";link.click();
        setTimeout(()=>URL.revokeObjectURL(object),1000);
      }}><Download size={16}/> İncelemeyi indir</button>
    </section>}
    {list.length>0&&<details><summary>Önceki varsayım incelemeleri</summary><ul>
      {list.map(row=><li key={row.id}><button type="button" className="text-button" onClick={()=>read(row.id)} disabled={pending}>{row.title}</button></li>)}
    </ul></details>}
  </details>;
}
