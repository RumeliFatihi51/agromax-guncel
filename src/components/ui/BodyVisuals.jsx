import {useEffect} from "react";

const colors=["#16816d","#c78a32","#467ca3","#965d84","#819747","#657779"];
export function Sparkline({values,label,format=String}){
  const usable=values.filter(Number.isFinite);
  if(!usable.length)return null;
  const min=Math.min(...usable),max=Math.max(...usable),span=Math.max(max-min,0.001);
  const x=i=>6+i*148/Math.max(values.length-1,1);
  const y=v=>37-(v-min)/span*30;
  const path=values.reduce((d,v,i)=>Number.isFinite(v)?d+(Number.isFinite(values[i-1])?" L":" M")+x(i)+" "+y(v):d,"");
  return <figure className="la-spark"><svg viewBox="0 0 160 44" role="img" aria-label={label}><path d="M6 39H154" stroke="#d8e4df" fill="none"/><path d={path} stroke="#16816d" strokeWidth="2.5" fill="none" strokeLinecap="round"/>{values.map((v,i)=>Number.isFinite(v)&&<circle key={i} cx={x(i)} cy={y(v)} r="2" fill="#16816d"><title>{format(v)}</title></circle>)}</svg><figcaption>{label} · {format(usable.at(-1))}</figcaption></figure>;
}
export function Donut({items,label}){
  const valid=items.filter(item=>Number.isFinite(item.value)&&item.value>0);
  const sum=valid.reduce((s,item)=>s+item.value,0);
  if(!sum)return <p className="la-empty">Kaynak ağırlığı henüz hesaplanmadı.</p>;
  let offset=0;
  return <figure className="la-donut"><svg viewBox="0 0 140 140" role="img" aria-label={label}><circle cx="70" cy="70" r="51" fill="none" stroke="#e4ede8" strokeWidth="17"/>{valid.map((item,i)=>{
    const part=item.value/sum*100,position=offset;offset+=part;
    return <circle key={item.label} cx="70" cy="70" r="51" pathLength="100" strokeDasharray={part+" "+(100-part)} strokeDashoffset={-position} transform="rotate(-90 70 70)" fill="none" stroke={colors[i%colors.length]} strokeWidth="17"><title>{item.label} · %{part.toFixed(1)}</title></circle>;
  })}<text x="70" y="70" textAnchor="middle" className="la-donut-total">{valid.length}</text><text x="70" y="86" textAnchor="middle" className="la-donut-caption">kaynak</text></svg><figcaption>{valid.map((item,i)=><div key={item.label}><i style={{background:colors[i%colors.length]}}/><span>{item.label}</span><strong>%{(item.value/sum*100).toLocaleString("tr-TR",{maximumFractionDigits:1})}</strong></div>)}</figcaption></figure>;
}
export function Waterfall({start,end,label,format=String}){
  if(!Number.isFinite(start)||!Number.isFinite(end))return null;
  const max=Math.max(start,end,0),min=Math.min(start,end,0),scale=Math.max(max-min,1);
  const y=v=>114-(v-min)/scale*92;
  const rows=[{label:"Standart",a:0,b:start,color:"#526e7d"},{label:"Değişim",a:start,b:end,color:end<=start?"#16816d":"#c78a32"},{label:"Optimize",a:0,b:end,color:"#12464b"}];
  return <figure className="la-waterfall"><figcaption>{label}</figcaption><svg viewBox="0 0 330 150" role="img" aria-label={label}><path d={"M18 "+y(0)+"H312"} stroke="#a8bab6"/>{rows.map((row,i)=><g key={row.label}><rect x={32+i*103} y={Math.min(y(row.a),y(row.b))} width="60" height={Math.max(1,Math.abs(y(row.a)-y(row.b)))} fill={row.color} rx="3"/><text x={62+i*103} y={Math.max(10,Math.min(y(row.a),y(row.b))-5)} textAnchor="middle">{format(row.b-row.a)}</text><text x={62+i*103} y="141" textAnchor="middle">{row.label}</text>{i<2&&<path stroke="#9baea8" strokeDasharray="4 3" d={"M"+(92+i*103)+" "+y(row.b)+"h43"}/>}</g>)}</svg></figure>;
}
export function usePlaybackKeys({enabled=true,toggle,seek,current,min=0,max}){
  useEffect(()=>{
    if(!enabled)return;
    function press(event){
      if(event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey||event.target.closest?.("input,textarea,select,button,a,[contenteditable=true],[role=dialog]")||document.querySelector("[aria-modal=true]"))return;
      if(event.code==="Space"&&toggle){event.preventDefault();toggle();}
      if(event.key==="ArrowLeft"||event.key==="ArrowRight"){event.preventDefault();seek(Math.max(min,Math.min(max,current+(event.key==="ArrowRight"?1:-1))));}
    }
    document.addEventListener("keydown",press);
    return ()=>document.removeEventListener("keydown",press);
  },[enabled,toggle,seek,current,min,max]);
}
export function Gauge({value,max=100,label,format=String}){
  if(!Number.isFinite(value)||!Number.isFinite(max)||max<=0)return null;
  const part=Math.max(0,Math.min(1,value/max));
  return <figure className="la-gauge"><svg viewBox="0 0 132 78" role="img" aria-label={label}><path d="M12 66A54 54 0 0 1 120 66" stroke="#dce9e2" strokeWidth="9" fill="none" pathLength="100" strokeLinecap="round"/><path d="M12 66A54 54 0 0 1 120 66" stroke="#16816d" strokeWidth="9" fill="none" pathLength="100" strokeDasharray={100*part+" "+100*(1-part)} strokeLinecap="round"/><text x="66" y="59" textAnchor="middle">{format(value)}</text></svg><figcaption>{label}</figcaption></figure>;
}
