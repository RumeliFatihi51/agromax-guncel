import {useEffect,useState} from "react";
import {BatteryCharging,CalendarClock,Network,RadioTower,ShieldCheck,Sun,TriangleAlert,Wind} from "lucide-react";
import {api} from "../../api";
import {t} from "./TradePassportView";
import "./agronomy-desk.css";
import "./station-mesh.css";

const types={station:["İstasyon","Station"],sensor:["Sensör","Sensor"],relay:["Röle","Relay"],gateway:["Ağ geçidi","Gateway"]};
const phases={queued:["Sırada","Queued"],deferred:["Ertelendi","Deferred"],launch:["Kalkış provası","Launch rehearsal"],
  scout:["Keşif provası","Scout rehearsal"],return:["Geri dönüş provası","Return rehearsal"],landed:["İniş provası","Landing rehearsal"],
  charging:["Şarj provası","Charging rehearsal"],"sync-wait":["Eşitleme bekliyor","Awaiting sync"],completed:["Tamamlandı","Completed"],cancelled:["İptal edildi","Cancelled"]};
const codes={
  weather_lock:["Hava kilidi","Weather lock"],battery_lock:["Düşük istasyon bataryası","Low station battery"],mesh_lock:["Kontrol bağlantısı yetersiz","Control link unavailable"],
  charge_reserve:["Görev ve şarj rezervi yetersiz","Insufficient mission and charging reserve"],operator_alert:["Operatör uyarısı","Operator alert"],
  route_changed:["Alternatif rota devrede","Alternate route active"],mesh_lost:["Kontrol rotası kesildi","Control route lost"],sync_ack:["Simüle eşitleme onayı","Simulated sync receipt"],
  queued_for_sync:["Veri eşitleme kuyruğunda","Data queued for sync"],lid_lock:["Kapak kilidi","Lid interlock"],climate_lock:["Kovan iklim kilidi","Enclosure climate lock"],
  maintenance_lock:["Bakım sırası","Maintenance queue"],asset_lock:["Filo aracı kullanılamıyor","Fleet asset unavailable"],fleet_lock:["Filo planı kilidi","Fleet plan lock"],
  fleet_duration:["Filo planı süreyi aşıyor","Fleet plan exceeds duration"],operator_cancel:["Operatör iptali","Operator cancellation"],window_expired:["Kalkış penceresi kapandı","Launch window ended"],
  rehearsal_dispatch:["Simülasyon başladı","Rehearsal started"],simulated_capture:["Keşif örnekleri","Simulated capture"],scout_finished:["Keşif süresi doldu","Scout window ended"],
  simulated_landing:["Simüle iniş kaydı","Simulated landing logged"],docked:["Kovana dönüş","Back in the dock"],closed_after_return:["Dönüşle kapandı","Closed after return"],
  calendar_expired:["Takvim penceresi kaçırıldı","Calendar window missed"],scope_changed:["Parsel veya erişim değişti","Parcel or access changed"],
};
const label=(map,key)=>t(...(map[key]??[key,key]));
const local=()=>t("tr-TR","en-US");
const metric=(v,precision=1)=>v==null?"—":Number(v).toLocaleString(local(),{maximumFractionDigits:precision});
const stamp=v=>v?new Date(v).toLocaleString(local(),{timeZone:"Europe/Istanbul",dateStyle:"short",timeStyle:"short"})+" TRT":"—";
function Graph({field,config,routes,frame,selected,setSelected}){
  const ids=new Map(config.nodes.map(node=>[node.id,node]));
  const site=config.nodes.find(node=>node.kind==="station");
  const route=routes.find(line=>line.source===selected)??routes.find(line=>line.source===site?.id);
  const offline=frame?.offlineNodes??config.nodes.filter(node=>!node.online||node.battery<=5).map(node=>node.id);
  const polygon=field.geometry.type==="Polygon"?[field.geometry.coordinates]:field.geometry.type==="MultiPolygon"?field.geometry.coordinates:[];
  const all=[...polygon.flat(2),...config.nodes.map(node=>node.point)];
  const minX=Math.min(...all.map(p=>p[0])),maxX=Math.max(...all.map(p=>p[0]));
  const minY=Math.min(...all.map(p=>p[1])),maxY=Math.max(...all.map(p=>p[1]));
  const xy=([x,y])=>[40+(x-minX)/Math.max(.000001,maxX-minX)*560,285-(y-minY)/Math.max(.000001,maxY-minY)*224];
  const path=path=>path?.nodes.map(id=>ids.get(id)).filter(Boolean).map(node=>xy(node.point).join(",")).join(" ");
  const shape=ring=>ring.map((p,i)=>(i?"L":"M")+xy(p).join(" ")).join(" ")+" Z";
  return <section className="ag-card mesh-topology">
    <div className="ag-card-head"><h2>{t("Parsel ağ topolojisi","Parcel network topology")}</h2>
      <label>{t("İzlenen düğüm","Monitored node")}<select value={route?.source??""} onChange={e=>setSelected(e.target.value)}>
        {routes.map(row=><option key={row.source} value={row.source}>{ids.get(row.source)?.name}</option>)}</select></label>
    </div>
    <div className="mesh-map">
      <svg viewBox="0 0 640 328" role="img" aria-label={t("Parsel ve röle rotaları","Parcel and relay routes")}>
        {polygon.map((rings,i)=><path key={i} d={rings.map(shape).join(" ")} fillRule="evenodd" className="mesh-boundary"/>)}
        {config.links.map(row=>{
          const a=ids.get(row.from),b=ids.get(row.to);if(!a||!b)return null;
          const [x1,y1]=xy(a.point),[x2,y2]=xy(b.point);
          return <line key={row.from+row.to} {...{x1,y1,x2,y2}} className="mesh-link" data-offline={offline.includes(a.id)||offline.includes(b.id)}/>;
        })}
        <polyline points={path(route?.backup)} className="mesh-backup"/>
        <polyline points={path(route?.primary)} className="mesh-primary"/>
        {config.nodes.map(node=>{
          const [x,y]=xy(node.point);
          return <g key={node.id} className="mesh-node" data-kind={node.kind} data-offline={offline.includes(node.id)}>
            <circle cx={x} cy={y} r={node.id===route?.source?11:8}/>
            <text x={x} y={y-15} textAnchor="middle">{node.name}</text>
          </g>;
        })}
      </svg>
    </div>
    <div className="mesh-map-key"><span>{t("Yeşil · etkin rota","Green · active route")}</span><span>{t("Mavi kesikli · yedek","Blue dashed · backup")}</span>
      <span>{config.network==="mesh"?t("Özel saha mesh provası","Private field mesh rehearsal"):"LoRaWAN · "+t("tek röle provası","single-relay rehearsal")}</span></div>
    <div className="mesh-route-list">{[["primary",t("Etkin rota","Active route")],["backup",t("Yedek rota","Backup route")]].map(([key,name])=>{
      const row=route?.[key];
      return <div key={key}><strong>{name}</strong><p>{row?row.nodes.map(id=>ids.get(id)?.name).join(" → "):t("Ulaşılabilir rota yok","No available path")}</p>
        {row&&<small>{metric(row.rssi)} dBm · SNR {metric(row.snr)} dB · {metric(row.loss*100)}% {t("kayıp","loss")} · {row.latencyMs} ms</small>}</div>;
    })}</div>
    <details className="ag-details"><summary>{t("Düğüm sağlık tablosu","Node health table")}</summary>
      <div className="ag-table"><table><thead><tr><th>{t("Düğüm","Node")}</th><th>{t("Tür","Type")}</th><th>{t("Pil","Battery")}</th><th>{t("Bağlantı","Link")}</th></tr></thead>
        <tbody>{config.nodes.map(node=><tr key={node.id}><th scope="row">{node.name}</th><td>{label(types,node.kind)}</td><td>{node.battery}%</td>
          <td>{offline.includes(node.id)?t("Çevrimdışı","Offline"):t("Etkin","Online")}</td></tr>)}</tbody></table></div>
    </details>
  </section>;
}
const configuration=[
  ["wind","Rüzgâr · m/s","Wind · m/s",0,80],["windLimit","Rüzgâr kilidi · m/s","Wind limit · m/s",1,30],["battery","Batarya · %","Battery · %",0,100],
  ["reserve","Enerji rezervi · %","Energy reserve · %",5,95],["capacityWh","Depolama · Wh","Storage · Wh",100,90000],
  ["solarW","Panel üretimi · W","Solar production · W",0,15000],["idleW","Sabit tüketim · W","Standby draw · W",1,2500],
  ["chargerW","Şarj gücü · W","Charging power · W",1,5000],["temperature","Kovan sıcaklığı · °C","Enclosure temperature · °C",-60,95],["humidity","Bağıl nem · %","Humidity · %",0,100],
];
function Editor({base,meta,busy,submit}){
  const [config,setConfig]=useState(()=>structuredClone(base));
  const [json,setJson]=useState(null),[error,setError]=useState(""),[task,setTask]=useState("");
  const change=(key,value)=>setConfig(row=>({...row,[key]:value}));
  const schedule=(key,value)=>setConfig(row=>({...row,daily:{...row.daily,[key]:value}}));
  const fleet=meta.assets.filter(row=>row.kind==="survey_drone"&&config.assets.includes(row.id));
  const movePosition=(index,value)=>setConfig(row=>{
    const point=row.position.map((p,i)=>i===index?value:p);
    return {...row,position:point,nodes:row.nodes.map(node=>node.kind==="station"?{...node,point}:node)};
  });
  return <form className="ag-card ag-form" onSubmit={e=>{
    e.preventDefault();setError("");
    let next=config;
    if(json!==null){
      try{
        const topology=JSON.parse(json);
        if(!Array.isArray(topology.nodes)||!Array.isArray(topology.links))throw Error();
        next={...config,nodes:topology.nodes,links:topology.links};
      }catch{setError(t("Topoloji JSON’unda nodes ve links dizileri gerekli.","Topology JSON requires nodes and links arrays."));return;}
    }
    submit(next);
  }}>
    <div className="ag-card-head"><h2>{t("İstasyon yapılandırması","Station configuration")}</h2><span className="ag-chip">{t("Simülasyon girdileri","Rehearsal inputs")}</span></div>
    <div className="ag-form-grid">
      <label>{t("İstasyon adı","Station name")}<input minLength="2" maxLength="80" required value={config.name} onChange={e=>change("name",e.target.value)}/></label>
      <label>{t("Kapak durumu","Lid state")}<select value={config.lid} onChange={e=>change("lid",e.target.value)}>
        <option value="closed">{t("Kapalı","Closed")}</option><option value="open">{t("Açık","Open")}</option><option value="fault">{t("Arıza","Fault")}</option></select></label>
      <label>{t("Ağ türü","Network mode")}<select value={config.network} onChange={e=>change("network",e.target.value)}>
        <option value="mesh">{t("Saha mesh","Field mesh")}</option><option value="lorawan">LoRaWAN</option></select></label>
      {[[t("Boylam","Longitude"),-180,180],[t("Enlem","Latitude"),-85,85]].map(([name,min,max],i)=><label key={name}>{name}
        <input type="number" required step="any" {...{min,max}} value={config.position[i]} onChange={e=>movePosition(i,e.target.valueAsNumber)}/></label>)}
    </div>
    <details className="ag-details"><summary>{t("Güç, kovan sağlığı ve bağlantı","Power, enclosure health and connection")}</summary>
      <div className="ag-form-grid">{configuration.map(([key,tr,en,min,max])=><label key={key}>{t(tr,en)}
        <input type="number" required step="any" {...{min,max}} value={config[key]} onChange={e=>change(key,e.target.valueAsNumber)}/></label>)}</div>
      <fieldset className="ag-options"><legend>{t("Durum ve kilitler","Status and interlocks")}</legend>
        {[["maintenance",t("Bakımda","In maintenance")],["rainLock",t("Yağış kilidi","Rain interlock")],["backhaul",t("Sunucu bağlantısı var","Backhaul online")]]
          .map(([key,name])=><label key={key}><input type="checkbox" checked={config[key]} onChange={e=>change(key,e.target.checked)}/>{name}</label>)}
      </fieldset>
    </details>
    <details className="ag-details"><summary>{t("Düğümler ve bağlantılar · JSON","Nodes and links · JSON")}</summary>
      <label>{t("Topoloji düzenleyici","Topology editor")}<textarea rows={9} spellCheck={false}
        value={json??JSON.stringify({nodes:config.nodes,links:config.links},null,2)} onChange={e=>setJson(e.target.value)}/></label>
    </details>
    <details className="ag-details"><summary>{t("Bakım sırası","Maintenance queue")}</summary>
      <p>{t("Açık bakım kalemi görev provasını bekletir.","An open maintenance item defers the mission rehearsal.")}</p>
      <div className="ag-inline"><label>{t("Bakım kalemi","Maintenance item")}<input value={task} maxLength={80} onChange={e=>setTask(e.target.value)}/></label>
        <button type="button" className="ag-quiet" disabled={task.trim().length<2||(config.service?.length??0)>=24} onClick={()=>{
          change("service",[...(config.service??[]),{id:crypto.randomUUID().replaceAll("-",""),task:task.trim(),state:"queued"}]);setTask("");
        }}>{t("Bakım ekle","Add service item")}</button></div>
      {(config.service??[]).map(row=><label key={row.id}><span>{row.task}</span><span>
        <input type="checkbox" checked={row.state==="done"} onChange={e=>change("service",config.service.map(item=>item.id===row.id?{...item,state:e.target.checked?"done":"queued"}:item))}/>
        {t("Tamamlandı","Completed")}</span></label>)}
    </details>
    <fieldset className="ag-options"><legend>{t("Bağlı 4.2 filo araçları","Linked 4.2 fleet assets")}</legend>
      {meta.assets.length?meta.assets.map(row=><label key={row.id}><input type="checkbox" checked={config.assets.includes(row.id)} onChange={e=>{
        const added=e.target.checked;
        setConfig(old=>({...old,assets:added?[...old.assets,row.id]:old.assets.filter(id=>id!==row.id),
          daily:!added&&old.daily?.asset===row.id?undefined:old.daily}));
      }}/>{row.name}</label>):<small>{t("Bu parsele bağlanabilecek filo kaydı yok.","No fleet assets are available for this parcel.")}</small>}
    </fieldset>
    <fieldset className="ag-options"><legend>{t("Günlük görev takvimi","Daily mission calendar")}</legend>
      <label><input type="checkbox" disabled={!fleet.length} checked={!!config.daily} onChange={e=>change("daily",e.target.checked?{time:"05:30",minutes:22,asset:fleet[0].id}:undefined)}/>
        {t("Günlük prova · Türkiye saati","Daily rehearsal · Türkiye time")}</label></fieldset>
    {config.daily&&<div className="ag-form-grid">
      <label>{t("Kalkış saati · TRT","Launch time · TRT")}<input type="time" required value={config.daily.time} onChange={e=>schedule("time",e.target.value)}/></label>
      <label>{t("Keşif süresi · dk","Scout duration · min")}<input type="number" required min="5" max="90" value={config.daily.minutes} onChange={e=>schedule("minutes",e.target.valueAsNumber)}/></label>
      <label>{t("Keşif aracı","Scout asset")}<select value={config.daily.asset} onChange={e=>schedule("asset",e.target.value)}>
        {fleet.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <label>{t("Bağlı 4.2 planı","Linked 4.2 plan")}<select value={config.daily.fleet??""} onChange={e=>schedule("fleet",e.target.value||undefined)}>
        <option value="">{t("İstasyon takvimi","Station calendar")}</option>{meta.plans.map(row=><option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
    </div>}
    {error&&<p className="ag-error ag-notice" role="alert">{error}</p>}
    <button className="ag-primary" disabled={busy||!meta.canConfigure} type="submit"><ShieldCheck size={17}/>{t("İstasyonu kaydet","Save station")}</button>
  </form>;
}


function Workbench({field,onNavigate}){
  const root="v1/fields/"+field.id+"/station-mesh";
  const [meta,setMeta]=useState(null),[detail,setDetail]=useState(null),[run,setRun]=useState(null),[step,setStep]=useState(0);
  const [select,setSelect]=useState("dock"),[relay,setRelay]=useState(""),[minute,setMinute]=useState(5);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[editing,setEditing]=useState(false);
  useEffect(()=>{
    const controller=new AbortController(),opt={signal:controller.signal};
    async function load(){
      try{
        const catalog=await api(root,undefined,undefined,opt);setMeta(catalog);
        const first=catalog.stations.find(row=>row.geometry===catalog.geometry)??catalog.stations[0];
        if(first){
          const data=await api(root+"/"+first.id,undefined,undefined,opt);setDetail(data);
          if(data.runs[0])setRun(await api(root+"/"+first.id+"/runs/"+data.runs[0].id,undefined,undefined,opt));
        }
      }catch(e){if(!controller.signal.aborted)setError(e.message);}
    }
    load();return ()=>controller.abort();
  },[root]);
  async function work(fn){setBusy(true);setError("");try{await fn();}catch(e){setError(e.details?.[0]?.message??e.message);}finally{setBusy(false);}}
  async function refresh(key){
    const catalog=await api(root);setMeta(catalog);
    const found=key?await api(root+"/"+key):null;setDetail(found);
    setRun(found?.runs[0]?await api(root+"/"+key+"/runs/"+found.runs[0].id):null);setStep(0);
  }
  const station=detail?.station,config=run?.config??station?.config??meta?.template;
  const result=run?.result,frame=result?.frames[Math.min(step,(result?.frames.length??1)-1)];
  const routes=frame?.routes??detail?.routes??meta?.routes??[];
  const canRun=meta?.canRehearse&&detail?.current&&!busy;
  const activeRelay=config?.nodes.find(row=>row.kind==="relay"&&row.id===relay)??config?.nodes.find(row=>row.kind==="relay");
  function launch(changes=[]){
    if(!canRun)return;
    const targetMinute=changes[0]?.minute??0;
    void work(async()=>{
      const latest=await api(root+"/"+station.id+"/rehearse",{geometry:meta.geometry,version:station.version,minutes:station.config.daily?.minutes??22,events:changes});
      setRun(latest);setStep(Math.min(targetMinute,latest.result.frames.length-1));
      setDetail(await api(root+"/"+station.id));
    });
  }
  const simulate=change=>launch([{minute:Number(minute),change}]);
  const submit=config=>work(async()=>{
    const data=await api(root+(station?"/"+station.id:""),{geometry:meta.geometry,config,...(station?{expected:station.version}:{})});
    setEditing(false);await refresh(data.id);
  });
  return <>
    {error&&<p role="alert" className="ag-error ag-notice">{error}</p>}
    {!meta&&!error&&<p role="status">{t("İstasyonlar yükleniyor…","Loading stations…")}</p>}
    {meta&&config&&<>
      <div className="mesh-toolbar">
        <label>{t("İstasyon","Station")}<select value={station?.id??""} disabled={busy} onChange={e=>work(async()=>{
          setEditing(false);await refresh(e.target.value);
        })}><option value="">{t("Yeni istasyon","New station")}</option>{meta.stations.map(row=><option key={row.id} value={row.id}>{row.config.name}</option>)}</select></label>
        {station&&<button type="button" className="ag-quiet" disabled={busy} onClick={()=>work(()=>refresh(station.id))}>{t("Kuyruğu yenile","Refresh queue")}</button>}
        {station&&meta.canConfigure&&<button type="button" className="ag-quiet" onClick={()=>setEditing(value=>!value)}>
          {editing?t("Düzenlemeyi kapat","Close editor"):t("Ayarları düzenle","Edit settings")}</button>}
      </div>
      {station&&!detail.current&&<p className="ag-notice">{t("Parsel sınırı değişti. İstasyon konumunu doğrula ve yeniden kaydet.","Parcel boundary changed. Review the location and save again.")}</p>}
      {(!station||editing)&&meta.canConfigure&&<Editor key={(station?.id??"new")+":"+(station?.version??0)}
        base={station?.config??meta.template} {...{meta,busy,submit}}/>}
      <div className="mesh-stats">
        {[[BatteryCharging,t("İstasyon rezervi","Station reserve"),metric(frame?.battery??config.battery)+"%",t("Alt sınır","Minimum")+" "+config.reserve+"%"],
          [Sun,t("Güneş üretimi","Solar production"),config.solarW+" W",config.capacityWh+" Wh · "+t("depolama","storage")],
          [Wind,t("Hava kilidi","Weather lock"),metric(frame?.wind??config.wind)+" m/s",config.windLimit+" m/s · "+t("eşik","threshold")],
          [RadioTower,t("Kovan sağlığı","Enclosure health"),config.temperature+" °C",config.humidity+"% · "+t("nem","humidity")]].map(([Icon,name,value,note])=>
          <section className="ag-card" key={name}><Icon size={19}/><span>{name}</span><strong>{value}</strong><small>{note}</small></section>)}
      </div>
      <div className="mesh-workbench">
        <Graph {...{field,config,routes,frame}} selected={select} setSelected={setSelect}/>
        <section className="ag-card mesh-controls">
          <div className="ag-card-head"><h2>{t("Görev provası","Mission rehearsal")}</h2></div>
          <p>{t("Olay dakikasını değiştirerek kalkış öncesi kilidi veya keşif sırasındaki geri dönüşü incele.","Change the incident minute to review a preflight interlock or an in-mission return.")}</p>
          <div className="ag-form-grid">
            <label>{t("Olay dakikası","Incident minute")}<input type="number" min="0" max="60" value={minute} onChange={e=>setMinute(e.target.valueAsNumber)}/></label>
            <label>{t("Kopacak röle","Relay to disconnect")}<select value={activeRelay?.id??""} onChange={e=>setRelay(e.target.value)}>
              {config.nodes.filter(row=>row.kind==="relay").map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
          </div>
          <div className="mesh-actions">
            <button type="button" className="ag-primary" disabled={!canRun} onClick={()=>launch()}>{t("Normal görevi simüle et","Simulate normal mission")}</button>
            <button type="button" className="ag-quiet" disabled={!canRun||!activeRelay} onClick={()=>simulate({kind:"node",node:activeRelay.id,online:false})}>{t("Düğüm kopmasını simüle et","Simulate node failure")}</button>
            <button type="button" className="ag-quiet" disabled={!canRun} onClick={()=>simulate({kind:"wind",value:config.windLimit+4})}>{t("Rüzgârı simüle et","Simulate wind")}</button>
            <button type="button" className="ag-quiet" disabled={!canRun} onClick={()=>simulate({kind:"battery",value:Math.max(0,config.reserve-8)})}>{t("Batarya düşüşünü simüle et","Simulate battery drop")}</button>
            <button type="button" className="ag-quiet" disabled={!canRun} onClick={()=>simulate({kind:"node",node:config.nodes.find(row=>row.kind==="station").id,online:false})}>{t("Kontrol bağlantısını kes","Drop control link")}</button>
            <button type="button" className="ag-quiet" disabled={!canRun} onClick={()=>launch([{minute:0,change:{kind:"backhaul",online:false}},
              {minute:75,change:{kind:"backhaul",online:true}}])}>{t("İnternet kesintisi ve dönüşü","Backhaul loss and recovery")}</button>
            <button type="button" className="ag-quiet" disabled={!canRun} onClick={()=>simulate({kind:"cancel"})}>{t("Operatör iptalini simüle et","Simulate operator cancellation")}</button>
          </div>
          {result&&<label className="ag-range"><strong>{label(phases,frame.phase)} · {frame.minute} {t("dk","min")}</strong>
            <input type="range" min="0" max={result.frames.length-1} value={step} aria-label={t("Prova zaman çizelgesi","Rehearsal timeline")} onChange={e=>setStep(Number(e.target.value))}/></label>}
        </section>
      </div>
      <section className="ag-card">
        <div className="ag-card-head"><h2><CalendarClock size={19}/> {t("Takvim ve görev kuyruğu","Calendar and mission queue")}</h2>
          <span className="ag-chip">{station?.nextAt?stamp(station.nextAt):t("Günlük takvim kapalı","Daily schedule disabled")}</span>
        </div>
        <div className="mesh-route-list">
          <div><strong>{t("Kovan ve bakım","Dock and service")}</strong><p>{config.lid==="closed"?t("Kapak kapalı","Lid closed"):config.lid==="open"?t("Kapak açık","Lid open"):t("Kapak arızası","Lid fault")}
            {" · "}{config.maintenance?t("Bakımda","Maintenance"):t("Bakım kilidi pasif","No maintenance lock")}</p>
            <small>{config.chargerW} W · {result?.chargeRemainingMinutes||0} {t("dk bekleyen şarj","min charging remaining")}</small>
            {(config.service??[]).length>0&&<ul>{config.service.map(row=><li key={row.id}>{row.task} · {row.state==="done"?t("Tamamlandı","Completed"):t("Bekliyor","Pending")}</li>)}</ul>}</div>
          <div><strong>{t("Çevrimdışı eşitleme","Offline sync")}</strong>
            <p>{t("2D’de alınmış kayıt","Records received by 2D")} {meta.sync.count} · {stamp(meta.sync.latest)}</p>
            {result&&<small>{result.queuedOffline?t("Prova paketi bağlantı bekliyor.","The rehearsal packet awaits a connection."):
              t("Prova kuyruğunda bekleyen paket yok.","No packet waiting in the rehearsal queue.")}</small>}</div>
        </div>
        <div className="mesh-handoffs">
          {[[t("4.2 Filo planları","4.2 Fleet plans"),"fleet",{}],[t("3.2 Canlı Keşif","3.2 Live Scout"),"live-scout",run?.record?.scoutId?{view:run.record.scoutId}:{}],
            [t("2D İnternetsiz Saha","2D Offline Fieldwork"),"access",{}]].map(([name,page,options])=><button type="button" key={page}
              className="ag-quiet" onClick={()=>onNavigate(page,field.id,options)}>{name}</button>)}
        </div>
        {detail?.runs.length>0&&<label>{t("Prova arşivi","Rehearsal archive")}<select value={run?.record?.id??""} disabled={busy} onChange={e=>{
          const id=e.target.value;
          if(id)void work(async()=>{setRun(await api(root+"/"+station.id+"/runs/"+id));setStep(0);});
        }}><option value="">{t("Prova seç","Select rehearsal")}</option>{detail.runs.map(row=><option key={row.id} value={row.id}>
          {stamp(row.slot??row.createdAt)} · {label(phases,row.summary.phase)} · {row.mode==="calendar"?t("Takvim","Calendar"):t("Manuel","Manual")}</option>)}</select></label>}
        {run?.telemetry&&<p className="ag-note">{t("Dondurulmuş istasyon girdileri","Frozen station inputs")} · {stamp(run.telemetry.observedAt)}
          {run.fleet?" · 4.2 "+run.fleet.slice(0,8):""}</p>}
        {result&&<div className="mesh-history">
          <ol>{result.timeline.map((row,i)=><li key={i}><strong>{row.minute} {t("dk","min")} · {label(phases,row.phase)}</strong><span>{label(codes,row.code)}</span></li>)}</ol>
          <section aria-label={t("Operatör uyarıları ve ağ olayları","Operator alerts and network events")}>
            {result.actions.map((row,i)=><div className="mesh-event" key={i}><TriangleAlert size={16}/><span>{row.minute} {t("dk","min")} · {label(codes,row.code)}
              {row.detail&&row.detail!=="rehearsal"?" · "+label(codes,row.detail):""}</span></div>)}
          </section>
        </div>}
      </section>
    </>}
  </>;
}
export default function StationMesh({fields,location,onNavigate}){
  const parcels=fields.filter(row=>row.geometry),field=parcels.find(row=>row.id===location.field)??parcels[0];
  return <div className="ag-desk station-mesh">
    <header className="ag-header">
      <div><span className="ag-header-icon"><Network size={21}/>{t("Saha · Simülasyon","Fieldwork · Rehearsal")}</span>
        <h1>{t("Saha Mesh & İstasyon Kontrolü","Field Mesh & Station Control")}</h1>
        <p>{t("Kovan sağlığını, yedek ağ yollarını ve günlük keşif provası takvimini aynı parselde yönet.",
          "Manage dock health, redundant network paths and daily scout rehearsals on the same parcel.")}</p>
      </div>
      <label>{t("Parsel","Parcel")}<select value={field?.id??""} onChange={e=>onNavigate("station-mesh",e.target.value)}>
        {!field&&<option value="">{t("Parsel seç","Select parcel")}</option>}{parcels.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
    </header>
    <div className="ag-proof"><span className="ag-chip">{t("Yalnızca yazılım provası","Software rehearsal only")}</span>
      {t("Fiziksel kovan, telsiz ve LoRaWAN saha kabulü açık.","Physical dock, radio and LoRaWAN acceptance remains open.")}</div>
    {field?<Workbench key={field.id} {...{field,onNavigate}}/>:<p>{t("Sınırı kayıtlı bir parsel seç.","Select a parcel with a saved boundary.")}</p>}
  </div>;
}

