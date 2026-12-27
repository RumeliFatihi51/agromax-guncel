import { formatTry } from "../../i18n/currency.js";
import {useState} from "react";
import {api} from "../../api";

const metrics=[["Uygulanan su","waterM3","m³"],["Hesaplanan maliyet","costMinor","₺"],
  ["Stres","stressDays","gün"],["Son günün kök bölgesi su açığı","depletionMm","mm"]];
const number=(value,digits=1)=>new Intl.NumberFormat("tr-TR",{maximumFractionDigits:digits}).format(value);
const dateAfter=(day,days)=>new Date(Date.parse(day+"T00:00:00Z")+days*86400000).toISOString().slice(0,10);

export default function ForecastScenario({endpoint,report}) {
  const options=report.result.outlook.filter(row=>row.physicalMm!==null);
  const [horizon,setHorizon]=useState(options[0]?.horizon??1);
  const [result,setResult]=useState(null);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const forecast=report.result.forecast;
  if (!forecast || !options.length) return null;
  const days=Array.from({length:horizon},(_,i)=>dateAfter(forecast.issuedOn,i+1));
  async function simulate(event) {
    event.preventDefault();
    const inputs=new FormData(event.currentTarget);
    const irrigation=days.flatMap(date=>{
      const grossMm=Number(inputs.get(date));
      return grossMm>0 ? [{date,grossMm}] : [];
    });
    setPending(true);setError("");setResult(null);
    try {
      const data=await api(endpoint+"/scenarios",{reportId:report.id,horizon,rainPercent:Number(inputs.get("rain")),irrigation});
      setResult(data.scenario);
    } catch(failure) {setError(failure.message);}
    finally {setPending(false);}
  }
  return <details><summary>Tahminde yağış ve sulamayı değiştir</summary>
    <p>{forecast.issuedOn} tarihli koşumun su durumu korunur. Alternatif plandaki değişiklikleri aşağıdan dene.</p>
    <form onSubmit={simulate} onChange={()=>setResult(null)}>
      <label>Karşılaştırma süresi<select value={horizon} disabled={pending} onChange={event=>setHorizon(Number(event.target.value))}>
        {options.map(row=><option key={row.horizon} value={row.horizon}>{row.horizon} gün</option>)}
      </select></label>
      <label>Tahmindeki yağışın gerçekleşen payı (%)<input type="number" name="rain" required min="0" max="150" step="1" defaultValue="100" disabled={pending}/></label>
      <fieldset><legend>Alternatif planda uygulanacak sulama</legend>
        {days.map(date=><label key={date}>{date} · Sulama (mm)<input name={date} type="number" min="0" max="350" step=".1"
          defaultValue={forecast.irrigation?.find(row=>row.date===date)?.grossMm??0} required disabled={pending}/></label>)}
      </fieldset>
      <button type="submit" disabled={pending}>Tahmin planlarını karşılaştır</button>
    </form>
    {pending && <p role="status">Planlar hesaplanıyor…</p>}
    {error && <p role="alert">{error}</p>}
    {result && <>
      <p role="status">{result.synthetic?"Sentetik örnek · ":""}Model karşılaştırması · aynı başlangıç su açığı {number(result.initialMm)} mm.</p>
      {!result.alternative.feasible && <p>Alternatif plan kayıtlı su veya maliyet sınırını aşıyor.</p>}
      <div className="intel-table-scroll"><table>
        <thead><tr><th>Gösterge</th><th>Saklanan tahmin</th><th>Alternatif</th><th>Alternatif − tahmin</th></tr></thead>
        <tbody>{metrics.map(([label,key,unit])=><tr key={key}><th scope="row">{label}</th>
          {[result.baseline,result.alternative,result.difference].map((item,index)=>
            <td key={index}>{key==="costMinor"?formatTry(item[key]/100,index===2):number(item[key])+" "+unit}</td>)}</tr>)}</tbody>
      </table></div>
      <details><summary>İki planın günlük su açığı</summary><div className="intel-table-scroll"><table>
        <thead><tr><th>Tarih</th><th>Tahmin (mm)</th><th>Alternatif (mm)</th><th>Alternatif yağış (mm)</th><th>Alternatif sulama (mm)</th></tr></thead>
        <tbody>{result.alternative.days.map((day,index)=><tr key={day.day}><th scope="row">{day.day}</th>
          <td>{number(result.baseline.days[index].depletionMm)}</td><td>{number(day.depletionMm)}</td>
          <td>{number(day.rainMm)}</td><td>{number(day.irrigationMm)}</td></tr>)}</tbody>
      </table></div></details>
    </>}
  </details>;
}
