import { useEffect,useState } from "react";
import { ArrowRight, Download, GitCompareArrows } from "lucide-react";
import { api } from "../../../api";
import { BlockList } from "./ZoneBalance";
import { clock,downloadFile,format,localDate,query,scopeLabels } from "./presentation";

const settingsLabels={efficiency:"Sulama verimi",thresholdFraction:"İnceleme eşiği",baseTemperature:"Baz sıcaklık",anchorSource:"Başlangıç profili"};
const settingsValue=(key,value)=>value==null?"—":key==="baseTemperature"?format(value)+" °C":
  key==="anchorSource"?String(value).slice(0,8):"%"+format(value*100);
function NamedSources({ title, sources }) {
  if(!sources.length)return null;
  return <div>
    <h6>{title}</h6>
    <ul className="zone-source-list">{sources.map(row=><li key={row.id}>
      <strong>{row.name}</strong><span>{scopeLabels[row.scope]} · {localDate(row.observedOn)} · {row.id.slice(0,8)}</span>
    </li>)}</ul>
  </div>;
}
function DayChange({ details }) {
  const labels={present:"Kayıtlı",missing:"Eksik",conflict:"Uyuşmuyor"};
  if(!details.length)return null;
  return <details>
    <summary>Değişen dönem kayıtları</summary>
    <div className="zone-table zone-table-tall"><table aria-label="Değişen meteoroloji ve sulama günleri">
      <thead><tr><th>Gün</th><th>Hava önce</th><th>Hava sonra</th><th>Sulama önce</th><th>Sulama sonra</th></tr></thead>
      <tbody>{details.map(row=><tr key={row.day}>
        <th scope="row">{localDate(row.day)}</th><td>{labels[row.before?.weather]??"—"}</td><td>{labels[row.after?.weather]??"—"}</td>
        <td>{row.before?.appliedMm!=null?format(row.before.appliedMm)+" mm":labels[row.before?.irrigation]??"—"}</td>
        <td>{row.after?.appliedMm!=null?format(row.after.appliedMm)+" mm":labels[row.after?.irrigation]??"—"}</td>
      </tr>)}</tbody>
    </table></div>
  </details>;
}
function CommonDayResults({report}) {
  const most=report.model.mostChanged;
  const {model,data}=report;
  return <>
    <p><strong>{model.common.length}</strong> ortak hesap günü · {model.gained.length} yeni gün · {model.lost.length} kapanan gün.</p>
    {!report.samePhysical&&<p className="zone-tip">Kullanılan toprak kaydı değişti. Aynı günlerin değerleri kendi profilleriyle gösterilir.</p>}
    {!report.sameAnchor&&<p className="zone-tip">Başlangıç ölçümü değişti. Önceki seri kendi başlangıç varsayımıyla saklandı.</p>}
    {most&&<p>En büyük model farkı {localDate(most.day)} tarihinde {format(most.beforeMm)} mm → {format(most.afterMm)} mm.</p>}
    {!!model.common.length&&<details><summary>Aynı günlerdeki su açığı değişimi</summary>
      <div className="zone-table zone-table-tall"><table>
        <thead><tr><th>Gün</th><th>Önceki hesap</th><th>Yeni hesap</th><th>Fark</th></tr></thead>
        <tbody>{model.common.map(row=><tr key={row.day}><th scope="row">{localDate(row.day)}</th>
          <td>{format(row.beforeMm)} mm</td><td>{format(row.afterMm)} mm</td>
          <td>{row.differenceMm===null?"—":format(row.differenceMm)+" mm"}</td></tr>)}</tbody>
      </table></div>
    </details>}
    {!!report.changes.length&&<dl className="zone-data-pairs">{report.changes.map(item=><div key={item.key}>
      <dt>{settingsLabels[item.key]}</dt><dd>{settingsValue(item.key,item.before)} → {settingsValue(item.key,item.after)}</dd>
    </div>)}</dl>}
    <div className="zone-pair"><NamedSources title="Hesaba giren kaynaklar" sources={data.added}/>
      <NamedSources title="Hesaptan çıkan kaynaklar" sources={data.retired}/></div>
    {data.gapsResolved.length>0&&<details><summary>Kapanan veri boşlukları</summary><BlockList gaps={data.gapsResolved}/></details>}
    {data.gapsAdded.length>0&&<details><summary>Yeni veri boşlukları</summary><BlockList gaps={data.gapsAdded}/></details>}
    <DayChange details={data.calendar}/>
  </>;
}

export default function ZoneChange({ endpoint,detail,snapshot,history }) {
  const [open,setOpen]=useState(false);
  const [before,setBefore]=useState("");
  const [state,setState]=useState({loading:false,value:null,error:""});
  const choices=history.filter(item=>item.id!==snapshot.id&&item.cutoff<snapshot.cutoff);
  const selected=choices.some(item=>item.id===before)?before:choices[0]?.id??"";
  useEffect(()=>{
    if(!open||!selected)return;
    const controller=new AbortController();
    setState({loading:true,value:null,error:""});
    const key=query({boundary:detail.boundary.id,season:detail.season.id,before:selected});
    api(endpoint+"/changes/"+snapshot.id+key,undefined,"GET",{signal:controller.signal}).then(value=>{
      if(!controller.signal.aborted)setState({loading:false,value:value.change,error:""});
    }).catch(error=>{
      if(!controller.signal.aborted)setState({loading:false,value:null,error:error.message});
    });
    return ()=>controller.abort();
  },[endpoint,detail.boundary.id,detail.season.id,snapshot.id,open,selected]);
  if(!choices.length)return null;
  const result=state.value;
  return <details className="zone-snapshot-change" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><GitCompareArrows size={17}/> İki hesap arasında ne değişti?</summary>
    <label>Önceki hesap sürümü<select value={selected} onChange={event=>setBefore(event.target.value)}>
      {choices.map(item=><option key={item.id} value={item.id}>{clock(item.cutoff)} · {item.depletionMm??"Ölçüm bekleniyor"}</option>)}
    </select></label>
    {state.loading&&<p role="status">İki hesabın kaynakları karşılaştırılıyor…</p>}
    {state.error&&<p role="alert">{state.error}</p>}
    {result&&<>
      <p className="zone-caption"><span>{clock(result.before.cutoff)}</span> <ArrowRight size={14}/> <span>{clock(result.after.cutoff)}</span></p>
      {result.forecast.some(item=>item.differenceMm!==null)&&<details><summary>Aynı hedef günlerin tahmin farkı</summary>
        <ul className="zone-source-list">{result.forecast.filter(item=>item.differenceMm!==null).map(item=><li key={item.horizon}>
          <strong>{localDate(item.day)} · {item.horizon} gün</strong>
          <span>{format(item.before)} → {format(item.after)} mm · Fark {format(item.differenceMm)} mm</span>
        </li>)}</ul>
      </details>}
      <CommonDayResults report={result}/>
      <button type="button" onClick={()=>downloadFile("agromax-bolge-hesap-farklari.json",result)}><Download size={16}/> Hesap farklarını indir</button>
    </>}
  </details>;
}
