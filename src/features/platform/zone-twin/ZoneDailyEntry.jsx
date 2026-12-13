import { useState } from "react";
import { CalendarDays, CirclePlus } from "lucide-react";
import { addDays,dayRange,localDate,numberField } from "./presentation";

import { configuredCoefficient } from "../crop-intelligence/CropCalendarFields";

const empty = {water:"",et0:"",rain:"",kc:"",temp:""};
const dayValues = () => ({...empty,selected:false});
const kindLabels={irrigation:"Sulama",weather:"İstasyon verisi"};
const kinds=["irrigation","weather"];
const periods=[3,7,14];
const fields = {
  irrigation:[{key:"water",label:"Brüt sulama (mm)",min:0,max:350}],
  weather:[
    {key:"et0",label:"ET₀ (mm)",min:0,max:25},
    {key:"rain",label:"Etkin yağış (mm)",min:0,max:350},
    {key:"kc",label:"Kc",min:0,max:2},
    {key:"temp",label:"Sıcaklık (°C)",min:-50,max:60},
  ],
};

function recentMissing(detail, kind) {
  const column=kind==="weather"?"weather":"irrigation";
  const gaps=detail.assessment?.result.dailyAudit.filter(row=>row[column]==="missing")??[];
  const start=detail.assessment?.result.anchor?.date;
  return gaps.find(row=>!start||row.date>start)?.date??addDays(detail.today,-7);
}
function rangeDays(from,through,limit) {
  const dates=[];
  for(let day=from;day<=through&&dates.length<limit;day=addDays(day,1))dates.push(day);
  return dates;
}
function statusOf(result,day,kind) {
  const item=result?.dailyAudit.find(row=>row.date===day);
  const value=item?.[kind];
  return value==="conflict"?"Uyuşmuyor":value==="present"?"Kayıt var":"Eksik";
}

function ValueInput({day,item,current,onChange}) {
  return <label className="zone-calendar-value"><span>{item.label}</span>
    <input type="number" min={item.min} max={item.max} step="any" required value={current}
      aria-label={day+" "+item.label} onChange={event=>onChange(item.key,event.target.value)}/>
  </label>;
}
function BatchRows({days,kind,values,update,detail,columns}) {
  return <ul className="zone-calendar-inputs">
    {days.map(day=>{
      const current=values[day]??dayValues();
      const status=statusOf(detail.assessment?.result,day,kind);
      return <li key={day} data-state={status} data-selected={current.selected}>
        <label className="zone-check"><input type="checkbox" aria-label={day+" ekle"} checked={current.selected}
          onChange={event=>update(day,"selected",event.target.checked)}/>
          <strong>{localDate(day)}</strong><small>{status}</small>
        </label>
        {current.selected&&<div className="zone-form-grid">
          {columns.map(item=><ValueInput key={item.key} {...{day,item}} current={current[item.key]} onChange={(key,value)=>update(day,key,value)}/>)}
        </div>}
      </li>;
    })}
  </ul>;
}
function ValueSummary({kind,chosen,values,columns}) {
  const zero=kind==="irrigation"?chosen.filter(day=>values[day].water!==""&&Number(values[day].water)===0).length:0;
  const missing=chosen.filter(day=>columns.some(item=>values[day][item.key]==="")).length;
  return <p className="zone-caption">{chosen.length} gün seçili{zero>0&&" · "+zero+" gün sıfır sulama"}
    {missing>0&&" · "+missing+" günde değer eksik"}</p>;
}

export default function ZoneDailyEntry({detail,onSave,busy,point,setPoint,onPick}) {
  const [kind,setKind]=useState("irrigation");
  const [values,setValues]=useState({});
  const [span,setSpan]=useState(7);
  const [from,setFrom]=useState(()=>[recentMissing(detail,kind),detail.season.sowing].sort().at(-1));
  const [receipt,setReceipt]=useState(0);
  const [revision,setRevision]=useState(0);
  const config=detail.season.cropConfiguration;
  const columns=fields[kind].filter(item=>!config||item.key!=="kc");
  const through=[addDays(detail.today,-1),config?.calendar.end??detail.today].sort()[0];
  const days=rangeDays(from,through,span);
  const checked=days.filter(day=>values[day]?.selected);
  const invalid=checked.some(day=>columns.some(item=>values[day][item.key]===""));
  function update(day,key,value) {
    setValues(rows=>({...rows,[day]:{...(rows[day]??dayValues()),[key]:value}}));
  }
  function chooseKind(value) {
    setFrom([recentMissing(detail,value),detail.season.sowing].sort().at(-1));
    setKind(value);setValues({});setReceipt(0);
  }
  async function publish(event) {
    event.preventDefault();
    if(!checked.length||invalid)return;
    const form=new FormData(event.currentTarget);
    const rows=checked.map(date=>{
      const item=values[date];
      return kind==="irrigation"?{date,grossMm:Number(item.water)}:
        {date,et0Mm:Number(item.et0),effectiveRainMm:Number(item.rain),cropCoefficient:config?configuredCoefficient(config,date):Number(item.kc),meanTempC:Number(item.temp)};
    });
    const result=await onSave("inputs",{kind,rows,boundary:detail.boundary.id,season:detail.season.id,
      source:form.get("source"),method:form.get("method"),observedOn:form.get("observedOn"),consent:form.get("permission")==="on",
      ...(kind==="weather"&&{point:[numberField(form,"lon"),numberField(form,"lat")]})});
    if(result?.receipt) {
      setReceipt(checked.length);setValues({});setRevision(n=>n+1);
    }
  }
  return <details className="zone-form-panel">
    <summary><CalendarDays size={17}/> Birkaç günün kaydını birlikte gir</summary>
    <p>Kaydetmek istediğin tamamlanmış günleri seç. Bir günde sulama yapılmadıysa miktarı açıkça 0 gir.</p>
    <div className="zone-entry-tabs">{kinds.map(item=><button key={item} aria-pressed={item===kind} type="button" onClick={()=>chooseKind(item)}>
      {kindLabels[item]}
    </button>)}</div>
    <div className="zone-form-grid">
      <label>Çizelgenin ilk günü<input type="date" value={from} min={detail.season.sowing} max={through}
        onChange={event=>{if(event.target.value){setFrom(event.target.value);setReceipt(0);}}}/></label>
      <label>Gösterilecek gün<select value={span} onChange={event=>setSpan(Number(event.target.value))}>
        {periods.map(count=><option key={count} value={count}>{count} gün</option>)}
      </select></label>
    </div>
    <p className="zone-caption">{dayRange(days[0],days.at(-1))}</p>
    {days.length>0&&<form onSubmit={publish} key={kind+"/"+revision}>
      <BatchRows {...{days,kind,values,update,detail,columns}}/>
      {kind==="weather"&&<div className="zone-form-grid">
        <label>İstasyon boylamı<input type="number" name="lon" value={point?.[0]??""} required min="-180" max="180" step="any"
          onChange={event=>setPoint([event.target.value,point?.[1]??""])}/></label>
        <label>İstasyon enlemi<input type="number" name="lat" value={point?.[1]??""} required min="-85" max="85" step="any"
          onChange={event=>setPoint([point?.[0]??"",event.target.value])}/></label>
        <button type="button" onClick={onPick}>İstasyonu haritada seç</button>
      </div>}
      <div className="zone-form-grid">
        <label>Çizelge kaynağı<input name="source" minLength={3} maxLength={160} required/></label>
        <label>Günlük ölçüm yöntemi<input name="method" minLength={3} maxLength={160} required/></label>
        <label>Çizelge tarihi<input name="observedOn" type="date" required defaultValue={through}
          min={detail.season.sowing} max={detail.today}/></label>
      </div>
      <label className="zone-check"><input type="checkbox" name="permission" required/> Günlük kaynak kayıtlarını kullanma iznim var.</label>
      <ValueSummary {...{kind,values,columns}} chosen={checked}/>
      <button type="submit" disabled={busy||checked.length===0||invalid}><CirclePlus size={17}/> Seçilen günleri kaydet</button>
    </form>}
    {receipt>0&&<p role="status">{receipt} günün gerçekleşen kaydı bölgeye eklendi.</p>}
  </details>;
}
