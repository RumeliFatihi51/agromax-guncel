import {useState} from "react";
import {getLocale} from "../../i18n/locale";

const t=(tr,en)=>getLocale()==="tr"?tr:en;
const titles={inspect:["Saha kontrolü","Inspection"],water:["Sulama","Irrigation"],protect:["Bitki koruma","Crop protection planning"]};
export const operationLabel=id=>t(...titles[id]);
const reasons={
  water:["Su bütçesi yetersiz","Water budget exceeded"],liquid:["Sıvı bütçesi yetersiz","Liquid budget exceeded"],
  energy:["Enerji rezerviyle görev yapılamıyor","Task exceeds energy after reserve"],weather:["Yeterli güvenli hava penceresi yok","No matching weather window"],
  load:["Tank veya akış kapasitesi yetersiz","Insufficient tank or flow capacity"],asset:["Uygun ve erişilebilir araç yok","No accessible compatible vehicle"],
  deadline:["Son tarihe sığmıyor","Does not fit before the deadline"],search:["Arama sınırında uygulanabilir plan bulunamadı","No feasible plan found within the search limit"],
};
const fmt=(n,maximumFractionDigits=2)=>new Intl.NumberFormat(getLocale(),{maximumFractionDigits}).format(n);
const clock=(start,minute)=>new Intl.DateTimeFormat(getLocale(),{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Europe/Istanbul"}).format(new Date(Date.parse(start)+minute*60000));
const color={inspect:"#488caa",water:"#4a8c71",protect:"#b4804c"};
const intersects=(a,b)=>a[0]<=b[2]&&b[0]<=a[2]&&a[1]<=b[3]&&b[1]<=a[3];

function PlanMap({targets,selected,onSelect}){
  const groups=targets.map(target=>({target,polys:target.shape.type==="Polygon"?[target.shape.coordinates]:target.shape.coordinates}));
  const [w,s,e,n]=targets.reduce((b,target)=>[Math.min(b[0],target.bounds[0]),Math.min(b[1],target.bounds[1]),
    Math.max(b[2],target.bounds[2]),Math.max(b[3],target.bounds[3])],[Infinity,Infinity,-Infinity,-Infinity]);
  const centerLat=(s+n)/2;
  const xScale=Math.cos(centerLat*Math.PI/180);
  const scale=Math.min(500/((e-w)*xScale||1),250/(n-s||1));
  const point=([x,y])=>[270+(x-(w+e)/2)*scale*xScale,145+((s+n)/2-y)*scale];
  return <svg className="fleet-map" viewBox="0 0 540 290" role="img" aria-label={t("Görev alanları ve ayrım sınırları","Task areas and separation envelopes")}>
    <defs><pattern id="fleet-map-grid" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M22 0H0V22" fill="none" stroke="#709d8a45"/></pattern></defs>
    <rect width="540" height="290" fill="#183438"/><rect width="540" height="290" fill="url(#fleet-map-grid)"/>
    {groups.map(({target,polys},i)=>{
      const active=target.id===selected, b=target.bounds;
      const [x,y]=point([b[0],b[3]]),[right,bottom]=point([b[2],b[1]]);
      const path=polys.flatMap(p=>p.map(r=>r.map((xy,j)=>(j?"L":"M")+point(xy).join(" ")).join(" ")+" Z")).join(" ");
      const [cx,cy]=target.point?point(target.point):[(x+right)/2,(y+bottom)/2];
      return <g key={target.id} onClick={()=>onSelect(target.id)}>
        {active&&<rect x={x} y={y} width={right-x} height={bottom-y} fill="#a3c6b11a" stroke="#f4d39c" strokeDasharray="5 4"/>}
        <path d={path} fill={color[target.operation]} fillOpacity={active?.86:.47} stroke={active?"#fff6db":"#abd1bf"} strokeWidth={active?2:1} fillRule="evenodd"/>
        <circle cx={cx} cy={cy} r={10} fill={active?"#fff6db":"#c0ddce"}/>
        <text x={cx} y={cy+4} textAnchor="middle" fill="#193838" fontSize="11" fontWeight="750">{i+1}</text>
        <title>{target.name}</title>
      </g>;
    })}
  </svg>;
}
function PlanGantt({record,active,onSelect}){
  const {manifest,result}=record,{minutes,start}=manifest.intent;
  return <section className="fleet-sheet fleet-gantt">
    <h3>{t("Araç ve zaman çizelgesi","Vehicle timeline")}</h3>
    <div className="fleet-axis">{[0,.25,.5,.75,1].map((x,i)=><span key={i}>{fmt(x*minutes,0)} dk</span>)}</div>
    {manifest.assets.map(asset=>{
      const slots=result.segments.filter(s=>s.asset===asset.id);
      return <div className="fleet-lane" key={asset.id}>
        <strong>{asset.name}</strong>
        <div aria-label={asset.name}>
          {slots.map((s,i)=><button className={s.target===active?"fleet-bar selected":"fleet-bar"} type="button" key={i}
            title={s.state+" · "+clock(start,s.from)+" – "+clock(start,s.to)}
            aria-label={asset.name+" · "+(i+1)+" · "+clock(start,s.from)} onClick={()=>onSelect(s.target)}
            style={{left:100*s.serviceFrom/minutes+"%",width:100*(s.to-s.serviceFrom)/minutes+"%",background:color[manifest.targets.find(t=>t.id===s.target).operation]}}>
            <i style={{width:100*((s.serviceTo-s.serviceFrom)+(s.workFrom-s.from))/Math.max(1,s.to-s.serviceFrom)+"%"}}/>{s.state==="scheduled"?"":s.state==="finished"?"✓":"½"}
          </button>)}
        </div>
      </div>;
    })}
    <p>{t("Çizgili bölüm dolum ve gidiş süresini, düz bölüm çalışma ve dönüş süresini gösterir.","Hatching shows service and outbound travel. Solid bars show work and return.")}</p>
  </section>;
}
export default function FleetTimeline({record,onExport,onRecipe}){
  const {manifest,result}=record, [selected,setSelected]=useState(manifest.targets[0]?.id);
  const target=manifest.targets.find(t=>t.id===selected)??manifest.targets[0];
  const shared=manifest.targets.filter(other=>other.id!==target.id&&intersects(other.bounds,target.bounds));
  const sums=result.segments.reduce((a,s)=>[a[0]+s.water,a[1]+s.liquid],[0,0]);
  return <section className="fleet-output" aria-label={t("Derlenen filo planı","Compiled fleet plan")}>
    <header className="fleet-sheet fleet-summary">
      <div><h2>{manifest.intent.title}</h2><p>{clock(manifest.intent.start,0)} → {clock(manifest.intent.start,manifest.intent.minutes)} · {t("Türkiye saati","Türkiye time")}</p></div>
      <div><span className="fleet-state" data-blocked={result.state==="blocked"}>{result.state==="scheduled"?t("Prova planı hazır","Rehearsal plan ready"):t("Niyet engellendi","Intent blocked")}</span>
        <p>{fmt(sums[0])} / {fmt(manifest.intent.waterM3)} m³ · {fmt(sums[1])} / {fmt(manifest.intent.liquidL)} L</p></div>
      {result.state==="scheduled"&&<button type="button" className="secondary" onClick={onExport}>{t("Görev planını indir","Download task plan")}</button>}
    </header>
    {result.blocking.length>0&&<section className="fleet-sheet fleet-blocks" role="status">
      <h3>{t("Planı engelleyen kısıtlar","Blocking constraints")}</h3>
      <ul>{result.blocking.map((b,i)=><li key={i}>{manifest.targets.find(x=>x.id===b.target)?.name??t("Tüm niyet","Entire intent")} · {t(...reasons[b.code])}
        {b.required!=null&&" · "+fmt(b.required)+" / "+fmt(b.available)+" "+(b.code==="water"?"m³":"L")}</li>)}</ul>
    </section>}
    <div className="fleet-visuals">
      <section className="fleet-sheet"><h3>{t("Görev ve çakışma haritası","Task and conflict map")}</h3>
        <PlanMap targets={manifest.targets} selected={target.id} onSelect={setSelected}/>
        <label>{t("Hedef","Target")}<select value={target.id} onChange={event=>setSelected(event.target.value)}>{manifest.targets.map((x,i)=>
          <option value={x.id} key={x.id}>{i+1} · {x.name}</option>)}</select></label>
        <p>{operationLabel(target.operation)} · {fmt(target.areaHa,4)} ha · {t("Kalan","Remaining")} %{fmt((result.remainder.find(r=>r.target===target.id)?.fraction??0)*100,1)}</p>
        <p>{t("Kesik çizgi ayrım zarfını gösterir. Hareketli araçlar ortak geçiş süresini sırayla kullanır.",
          "Dashed lines show the separation envelope. Mobile vehicles use the shared transit window one at a time.")}</p>
        {shared.length>0&&<p>{t("Sıraya alınan ortak alanlar","Shared areas scheduled in sequence")} · {shared.map(row=>row.name).join(", ")}</p>}
        {target.source==="recipe"&&<button type="button" className="secondary" onClick={()=>onRecipe(target)}>{t("Onaylı reçeteyi dışa aktar","Export approved prescription")}</button>}
      </section>
      <PlanGantt record={record} active={target.id} onSelect={setSelected}/>
    </div>
    {result.segments.length>0&&<details className="fleet-sheet"><summary>{t("Görev, dolum ve enerji dökümü","Tasks, replenishment and energy")}</summary>
      <div className="fleet-scroll"><table><thead><tr>{[t("Araç","Vehicle"),t("Hedef","Target"),t("Dolum aralığı","Service window"),t("Saha işi","Field work"),"m³","L",t("Enerji","Energy"),t("Durum","State")].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{result.segments.map((s,i)=>{
          const asset=manifest.assets.find(a=>a.id===s.asset);
          const label=s.state==="finished"?t("Tamamlandı","Finished"):s.state==="partial"?t("Kısmi","Partial"):t("Planlandı","Scheduled");
          return <tr key={i}><td>{asset.name}</td><td>{manifest.targets.find(t=>t.id===s.target).name}</td><td>{s.serviceFrom}–{s.serviceTo} dk</td>
            <td>{s.workFrom}–{s.workTo} dk</td><td>{fmt(s.water)}</td><td>{fmt(s.liquid)}</td><td>{fmt(s.energy)} {asset.energyUnit}</td><td>{label}</td></tr>;
        })}</tbody></table></div>
    </details>}
    <details className="fleet-sheet"><summary>{t("Sürüm ve olay geçmişi","Versions and event history")}</summary>
      <p className="fleet-digest">{record.resultDigest}</p>
      {result.events.map((event,i)=><p key={i}>{i+1} · {clock(manifest.intent.start,event.at)} · {event.kind==="failure"?t("Arıza","Failure"):
        event.kind==="battery"?t("Enerji düşüşü","Energy drop"):t("Hava değişimi","Weather change")}</p>)}
    </details>
  </section>;
}
