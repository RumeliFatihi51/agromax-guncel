import { formatTry } from "../../i18n/currency.js";
import {useState,useEffect} from "react";
import {api} from "../../api";
export function usePlans(field,id=""){
 const [data,set]=useState(null);
 useEffect(()=>{
   const ac=new AbortController();
   set(null);
   api("v1/fields/"+field.id+"/application-plans?plan="+encodeURIComponent(id),undefined,"GET",{signal:ac.signal})
    .then(r=>{if(!ac.signal.aborted)set(r)}).catch(e=>{if(!ac.signal.aborted)set({error:e.message})});
   return ()=>ac.abort();
 },[field.id,id]);
 return data;
}
export function SolarBudget({field,id,onNavigate}){
 const data=usePlans(field,id);
 const row=data?.rows?.find(r=>r.current&&r.plan.solar&&(!id||r.id===id)&&["draft","approved"].includes(r.state));
 if(!row)return null;
 const p=row.plan,s=p.solar;
 return <article className="application-result"><h3>Planlanan pompa gideri · {p.day}</h3>
 <p>{p.quantity.toFixed(1)} m³ · Şebeke {s.gridKwh.toFixed(1)} kWh · Standart {formatTry(s.standard)} → Optimize {formatTry(p.costMinor/100)}</p>
 <strong>Diğer giderler sabitken kâr farkı {formatTry(s.standard-p.costMinor/100,true)}</strong>
 <p>Gerçekleşen maliyet ve MRV için uygulama sonucunu ayrıca kaydedin.</p>
 <button type="button" onClick={()=>onNavigate("application-center",field.id,{plan:row.id})}>2A planını incele</button></article>
}
