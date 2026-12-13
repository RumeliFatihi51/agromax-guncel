
import { Activity, ArrowLeft, ArrowUpRight, Droplets, History, Layers3, RefreshCw, Sprout } from "lucide-react";
import { useCropMutation,useCropQuery } from "../crop-intelligence/queries";
import { actionTitle,describeDate,format,reasonLabel,stageLabel,text } from "../crop-intelligence/presentation";
import DecisionMap from "./DecisionMap";
import DecisionScenarios from "./DecisionScenarios";
import DecisionWork from "./DecisionWork";
import "./crop-decision.css";

const checklistPages=[
  ["overview","Özet","Summary"],
  ["intelligence","Bölge ve kanıt","Zone and evidence"],
  ["twin","Senaryolar","Scenarios"],
  ["economics","Ekonomi","Economics"],
  ["tasks","Saha","Fieldwork"],
];
const validityLabel=key=>({
  current:text("Güncel karar","Current decision"),
  refresh_required:text("Güncel verilerle hesap bekleniyor","Awaiting a refreshed calculation"),
  superseded:text("Daha yeni bir karar var","A newer decision is available"),
  boundary_changed:text("Parsel sınırı değişti","Parcel boundary changed"),
  crop_changed:text("Kayıtlı ürün değişti","Recorded crop changed"),
  outside_current_scope:text("Önceki sınır veya sezon","Previous zone boundary or season"),
})[key]??key;

function Evidence({snapshot,sourceChanges,openSource}) {
  return <section className="crop-chain-card">
    <div className="crop-chain-section-title">
      <Layers3 size={21}/>
      <div><h2>{text("Bu kararın dayanakları","Evidence for this decision")}</h2>
        <p>{snapshot.season.label} · {snapshot.season.cultivar} · {stageLabel(snapshot.season.stage)}</p></div>
    </div>
    <dl className="crop-chain-meta">
      <div><dt>{text("Ekim ve sezon sonu","Sowing and season end")}</dt><dd>{describeDate(snapshot.season.start,"long")} – {describeDate(snapshot.season.end,"long")}</dd></div>
      <div><dt>{text("Gelişim takvimi kaynağı","Growth calendar source")}</dt><dd>{snapshot.season.calendarSource}</dd></div>
      <div><dt>{text("Ürün katsayısı (Kc)","Crop coefficient (Kc)")}</dt><dd>{format(snapshot.season.coefficient)}</dd></div>
      <div><dt>{text("Su hesabı yöntemi","Water balance method")}</dt><dd><code>{snapshot.assessment.method}</code></dd></div>
    </dl>
    {sourceChanges&&<details>
      <summary>{text("Önceki karardan bu yana ne değişti?","What changed since the previous decision?")}</summary>
      <p>{actionTitle(sourceChanges.before)} → {actionTitle(sourceChanges.after)}</p>
      <p>{stageLabel(sourceChanges.previousStage)} → {stageLabel(snapshot.season.stage)}</p>
      <ul className="crop-chain-list">
        {[...sourceChanges.added.map(item=>({...item,change:text("Yeni kaynak","New source")})),
          ...sourceChanges.withdrawn.map(item=>({...item,change:text("Önceki sürümde kullanılan kaynak","Source used by the previous version")}))].map(item=>
          <li key={item.id+item.digest}><div><strong>{item.name}</strong><small>{item.change} · {item.observedOn??"—"}</small></div>
            <code title={item.digest}>{item.id.slice(0,12)}</code></li>)}
      </ul>
      <button className="text-button" type="button" onClick={()=>openSource(sourceChanges.previous)}>
        {text("Önceki kararı aç","Open previous decision")} <ArrowUpRight size={15}/>
      </button>
    </details>}
    <details>
      <summary>{text("Ölçüm, toprak ve meteoroloji kayıtları","Observation, soil and weather records")} · {snapshot.sources.length}</summary>
      <ul className="crop-chain-list">
        {snapshot.sources.map((item,index)=><li key={item.id+":"+index}>
          <div><strong>{item.name}</strong><small>{item.observedOn??text("Gün bilgisi yok","Observation day unavailable")} · {item.method}</small></div>
          <code title={item.digest}>{item.id.slice(0,12)}</code>
        </li>)}
      </ul>
    </details>
  </section>;
}

function RootBalance({snapshot}) {
  const root=snapshot.root;
  if(!root)return <section className="crop-chain-card">
    <h2>{text("Eksik saha kaydı","Missing field evidence")}</h2>
    <p>{reasonLabel(snapshot.gap)}</p>
  </section>;
  const quantity=[
    [text("Hesaplanan kök su açığı","Modeled root depletion"),root.depletionMm," mm"],
    [text("Modelin kontrol eşiği","Model check threshold"),root.thresholdMm," mm"],
    [text("Kök profili derinliği","Root profile depth"),root.depthCm," cm"],
  ];
  return <section className="crop-chain-card">
    <div className="crop-chain-section-title"><Droplets size={24}/>
      <div><h2>{text("Kök bölgesinde su durumu","Root-zone water state")}</h2>
        <p>{text("Hesaplanan son gün","Last modeled day")} · {describeDate(root.through,"long")}</p></div>
    </div>
    <dl className="crop-chain-metrics">{quantity.map(([label,value,unit])=><div key={label}>
      <dt>{label}</dt><dd>{value==null?"—":format(value)+unit}</dd>
    </div>)}</dl>
    <p>{text("Son kullanılan kök nemi ölçümü","Latest root moisture observation used")} · {root.observedOn?describeDate(root.observedOn,"long"):"—"}</p>
    {root.measured&&<p>
      {text("Son günün doğrulanabilir saha su açığı","Comparable observed depletion on the last day")} ·
      {" "+format(root.measured.minimumMm)+(root.measured.minimumMm!==root.measured.maximumMm?" – "+format(root.measured.maximumMm):"")+" mm"}
      {" · "+root.measured.samples+" "+text("ölçüm noktası","sampling sites")}
    </p>}
    {root.capacityMm>0&&<meter min={0} max={root.capacityMm} value={Math.min(root.capacityMm,root.depletionMm)}
      aria-label={text("Kullanılabilir su kapasitesine göre su açığı","Water depletion relative to available capacity")}/>}
  </section>;
}

export default function CropDecisionDesk({field,page,id,workspace,onNavigate}) {
  const endpoint="v1/fields/"+field?.id+"/learning/decision-chain/"+id;
  const query=useCropQuery(field?.id&&id?endpoint:null,0,true);
  const {post,working,failure}=useCropMutation();
  const detail=query.data;
  const back=()=>onNavigate(page,field?.id);
  const view=(target,version=id)=>onNavigate(target,field?.id,{metric:"decision-chain",analysis:version});
  if(!field||!detail?.decision)return <section className="crop-chain-card" aria-live="polite">
    <h1>{text("Tarla kararı","Field decision")}</h1>
    <p>{query.error?.message??(query.pending?text("Karar yükleniyor…","Loading decision…"):
      text("Bu tarla için karar erişilebilir değil.","The decision is unavailable for this field."))}</p>
    {query.error&&<button type="button" className="secondary" onClick={query.retry}>{text("Yeniden dene","Retry")}</button>}
    <button type="button" className="text-button" onClick={back}><ArrowLeft size={16}/>{text("Çalışma alanına dön","Back to workspace")}</button>
  </section>;

  const {decision,validity,history}=detail;
  const {snapshot}=decision;
  const offline=!!query.error;
  const current=validity.state==="current"&&!offline;
  const canWrite=workspace.role!=="viewer"&&!offline;
  const showMap=["intelligence","architect","field-studio","fields","satellite"].includes(page);
  const showScenario=["twin","scenarios","economics","finance"].includes(page);
  const showJobs=["tasks","operations"].includes(page);
  async function refresh() {
    const endpoint="v1/fields/"+field.id+"/learning/zone-twins/"+decision.zone+"/assessments";
    const refreshed=await post(endpoint,{boundary:decision.boundary,season:decision.season});
    if(!refreshed)return;
    query.retry();
  }
  return <section className="crop-chain" aria-labelledby="crop-chain-title">
    <header className="crop-chain-hero">
      <button className="text-button" type="button" onClick={back}><ArrowLeft size={16}/>{text("Çalışma alanına dön","Back to workspace")}</button>
      <div className="crop-chain-hero-content">
        <div>
          <p>{field.name} / {snapshot.boundary.name}</p>
          <h1 id="crop-chain-title">{text("Tarla kararı","Field decision")}</h1>
          <p>{snapshot.season.label} · {stageLabel(snapshot.season.stage)} · {describeDate(snapshot.day,"long")}</p>
          <span className="crop-chain-badge">{text("Karar sürümü","Decision version")} {decision.revision} ·
            {" "+(offline?text("Son okunan sürüm","Last viewed version"):validityLabel(validity.state))}</span>
        </div>
        <Sprout size={60} strokeWidth={1.15} aria-hidden="true"/>
      </div>
    </header>
    <div className="crop-chain-content">
      <nav className="crop-chain-nav" aria-label={text("Ortak tarla kararı görünümleri","Shared decision views")}>
        {checklistPages.map(([target,tr,en])=><button key={target} type="button" className="text-button"
          aria-current={page===target?"page":undefined} onClick={()=>view(target)}>{text(tr,en)}</button>)}
        <button className="text-button" type="button" onClick={()=>onNavigate("assistant",field.id,{
          assistantContext:{screen:page,cropDecision:decision.id},
          question:text("Bu karar sürümünü, bağlı senaryoları ve saha sonucunu açıkla.",
            "Explain this decision version, linked scenarios and field outcome."),
        })}>{text("Filiz’e sor","Ask Filiz")} <ArrowUpRight size={15}/></button>
      </nav>
      {offline&&<div className="crop-chain-alert" role="status">
        <p>{text("Bağlantı kesildi. Bu oturumda son okunan sürüm gösteriliyor.","Connection lost. Showing the last version read in this session.")}</p>
        <button type="button" className="secondary" onClick={query.retry}>{text("Bağlantıyı yeniden dene","Retry connection")}</button>
      </div>}
      {!current&&!offline&&<div className="crop-chain-alert">
        <strong>{validityLabel(validity.state)}</strong>
        <p>{text("Bu sürümün dayanakları ve bağlı saha kayıtları saklanıyor.","This version's evidence and linked field records remain available.")}</p>
        {validity.head&&validity.head!==decision.id&&<button className="primary" type="button"
          onClick={()=>view(page,validity.head)}>{text("En yeni kararı aç","Open the latest decision")}</button>}
        {validity.state==="refresh_required"&&canWrite&&<button className="secondary" type="button" disabled={working} onClick={refresh}>
          <RefreshCw size={16}/>{text("Bölge hesabını yenile","Refresh zone assessment")}</button>}
        {failure&&<p role="alert">{failure}</p>}
      </div>}
      <section className="crop-chain-card crop-chain-next">
        <Activity size={25}/>
        <div>
          <h2>{current?actionTitle(snapshot.action):text("Bu sürümdeki karar","Decision at this version")}</h2>
          {!current&&<p>{actionTitle(snapshot.action)}</p>}
          <p>{snapshot.gap?reasonLabel(snapshot.gap):text("Kayıtlı ürün evresi, nem profili ve günlük su bütçesiyle hesaplandı.",
            "Uses the recorded crop stage, moisture profile and daily water balance.")}</p>
        </div>
      </section>
      {showMap&&<DecisionMap parcel={field.geometry} boundary={snapshot.boundary} current={current}/>}
      <RootBalance snapshot={snapshot}/>
      {showScenario&&<DecisionScenarios detail={detail} field={field.id} canWrite={canWrite} connected={!offline}
        reload={query.retry} economics={["economics","finance"].includes(page)}/>}
      {showJobs&&<DecisionWork {...{detail,endpoint,canWrite,onNavigate}} field={field.id} reload={query.retry}/>}
      <Evidence snapshot={snapshot} sourceChanges={detail.sourceChanges} openSource={version=>view(page,version)}/>
      <section className="crop-chain-card">
        <div className="crop-chain-section-title">
          <History size={21}/><h2>{text("Karar geçmişi","Decision history")}</h2>
        </div>
        <ul className="crop-chain-list">{history.map(row=><li key={row.id}>
          <div><strong>v{row.revision} · {actionTitle(row.action)}</strong><small>{describeDate(row.day,"long")}</small></div>
          {row.id!==id&&<button className="text-button" type="button" onClick={()=>view(page,row.id)}>
            {text("Sürümü aç","Open version")} <ArrowUpRight size={15}/>
          </button>}
        </li>)}</ul>
        <button className="secondary" type="button" onClick={()=>onNavigate("intelligence",field.id,
          {metric:"crop-profile",analysis:decision.zone,priorAnalysis:decision.season})}>
          {text("Bölge ve ürün kayıtlarını aç","Open zone and crop records")} <ArrowUpRight size={15}/></button>
      </section>
    </div>
  </section>;
}
