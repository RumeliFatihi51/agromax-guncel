import { useState } from "react";
import { CheckSquare, GitCompareArrows } from "lucide-react";
import { dayRange,format,kindLabels,localDate } from "./presentation";

const fieldSpecs={
  irrigation:[["grossMm","Brüt sulama","mm",0,350]],
  weather:[
    ["et0Mm","ET₀","mm",0,25],["effectiveRainMm","Etkin yağış","mm",0,350],
    ["cropCoefficient","Bitki katsayısı","",0,2],["meanTempC","Sıcaklık","°C",-50,60],
  ],
  moisture:[["fraction","Hacimsel nem","%",0,100,100]],
  soil:[
    ["fieldCapacity","Tarla kapasitesi","%",.01,100,100],
    ["wiltingPoint","Solma noktası","%",0,99.99,100],
    ["rootDepthCm","Kök derinliği","cm",10,300],
  ],
};
const specsFor=kind=>kind==="forecast"?fieldSpecs.weather:fieldSpecs[kind];
function originalValues(record) {
  const {input}=record;
  return input.irrigation??input.weather??input.moisture?.layers??(input.soil?[input.soil]:[]);
}
function formatDay(row) {
  return row.date?localDate(row.date):row.topCm!=null?format(row.topCm)+"–"+format(row.bottomCm)+" cm":"";
}
function formatted(value,factor) {return value==null?"":String(Number((value*factor).toFixed(7)));}
function UpdateLine({row,index,fields,values,onUpdate}) {
  return <tr>
    <th scope="row">{formatDay(row)}</th>
    {fields.map(([key,name,unit,min,max,factor=1])=><td key={key}>
      <label className="zone-correction-value">
        <span className="zone-caption">Önceki {formatted(row[key],factor)} {unit}</span>
        <input required aria-label={name+" "+formatDay(row)} type="number" min={min} max={max} step="any"
          value={values[index]?.[key]??formatted(row[key],factor)} onChange={event=>onUpdate(index,key,event.target.value)}/>
      </label>
    </td>)}
  </tr>;
}

function withValues(row,i,fields,values) {
  const data={...row};
  for(const [key,,, , ,factor=1] of fields) {
    if(values[i]?.[key]!==undefined)data[key]=Number(values[i][key])/factor;
  }
  return data;
}
function UpdatePreview({changes,rows,fields}) {
  return <section className="zone-import-review" aria-label="Düzeltme farkları">
    <h6><GitCompareArrows size={16}/> {changes.length} değer değişecek</h6>
    <ul className="zone-source-list">{changes.map(({key,index,before,after,factor,unit})=><li key={key+"/"+index}>
      <strong>{formatDay(rows[index])} · {fields.find(item=>item[0]===key)[1]}</strong>
      <span>{format(before*factor,5)} → {format(after*factor,5)} {unit}</span>
    </li>)}</ul>
  </section>;
}

export default function ZoneSourceCorrection({record,detail,onSave,busy,onCancel}) {
  const [values,setValues]=useState({});
  const [page,setPage]=useState(0);
  const [staged,setStaged]=useState(null);
  const original=originalValues(record);
  const fields=specsFor(record.kind);
  const pageSize=original.length>20?12:20;
  const dateSpan=[original[0]?.date,original.at(-1)?.date];
  if(!fields||!original.length)return null;
  const empty=Object.values(values).some(row=>Object.values(row).some(value=>value===""));
  const updated=original.map((row,i)=>withValues(row,i,fields,values));
  const changes=updated.flatMap((row,index)=>fields.flatMap(([key,,unit,,,factor=1])=>row[key]===original[index][key]?[]:
    [{key,index,before:original[index][key],after:row[key],factor,unit}]));
  function edit(index,key,value) {
    setStaged(null);
    setValues(previous=>({...previous,[index]:{...previous[index],[key]:value}}));
  }
  function prepare(event) {
    event.preventDefault();
    if(empty||!changes.length)return;
    const form=new FormData(event.currentTarget);
    const point=record.input.stationPoint;
    const input=record.kind==="moisture"?{value:{...record.input.moisture,layers:updated}}:
      record.kind==="soil"?{value:updated[0]}:{rows:updated,...(point&&{point})};
    setStaged({...input,kind:record.kind,replaces:record.id,boundary:detail.boundary.id,season:detail.season.id,
      source:record.evidence.name,method:record.evidence.method,observedOn:record.evidence.observedOn,
      consent:form.get("consent")==="on",revisionReason:form.get("reason")});
  }
  async function save() {
    if(!staged)return;
    const answer=await onSave("inputs",staged);
    if(answer?.receipt)onCancel();
  }
  return <section className="zone-correction-rules" aria-label="Kaynak değerlerini düzelt">
    <div className="zone-section-title"><h5>{kindLabels[record.kind]} değerlerini düzelt</h5>
      <button className="text-button" type="button" onClick={onCancel}>Düzenlemeyi kapat</button></div>
    <p>{record.evidence.name} · {dayRange(...dateSpan)} · Önceki kayıt ve hesaplar arşivde duracak.</p>
    <form onSubmit={prepare} onChange={()=>{if(staged)setStaged(null);}}>
      <div className="zone-table zone-table-tall"><table>
        <thead><tr><th>Gün veya katman</th>{fields.map(([key,name,unit])=><th key={key}>{name} {unit}</th>)}</tr></thead>
        <tbody>{original.slice(page,page+pageSize).map((row,i)=><UpdateLine key={page+i} {...{row,fields,values}}
          index={page+i} onUpdate={edit}/>)}</tbody>
      </table></div>
      {original.length>pageSize&&<div className="zone-pagination">
        <button type="button" disabled={page===0} onClick={()=>setPage(Math.max(0,page-pageSize))}>Önceki kayıtlar</button>
        <span>{page+1}–{Math.min(page+pageSize,original.length)} / {original.length}</span>
        <button type="button" disabled={page+pageSize>=original.length} onClick={()=>setPage(page+pageSize)}>Sonraki kayıtlar</button>
      </div>}
      <label>Değerleri düzeltme gerekçesi<input name="reason" required minLength={4} maxLength={240}/></label>
      <label className="zone-check"><input name="consent" type="checkbox" required/> Düzeltilen ölçüm verisini kullanma iznim var.</label>
      <button type="submit" disabled={busy||empty||!changes.length}>Değişen değerleri önizle</button>
    </form>
    {staged&&<>
      <UpdatePreview {...{changes,fields}} rows={original}/>
      <button type="button" disabled={busy} onClick={save}><CheckSquare size={16}/> Yeni sürümü kaydet ve hesapla</button>
    </>}
  </section>;
}
