import {canShowDesktopDemoArchive} from "./desktopDemoArchive.js";
import { useEffect, useState } from "react";
import { api } from "../../api";
import { getLocale } from "../../i18n/locale";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import { workspaces } from "../modules";
import VisionDesk from "../architect/VisionDesk";
import SensorDesk from "../architect/SensorDesk";
import LearningPanel from "./LearningPanel";
import {SolarBudget} from "./SolarBudget";
import RoiMrvDesk from "./RoiMrvDesk";
import ApplicationDesk from "./ApplicationDesk";
import FarmOperations from "../tasks/FarmOperations";
import OfflineTools from "./OfflineTools";
import "./workspace-centers.css";

const descriptions={
  vision:["Görüntü yükle, bulguyu haritada düzelt ve her görevin modelini yönet.","Upload imagery, correct map findings and manage models by task."],
  sensors:["Cihazları bağla ve ölçümlerin zaman içinde nasıl değiştiğini izle.","Connect devices and chart readings over time."],
  calibration:["Saha ölçümleriyle fizik referansını ve yerel aday modeli karşılaştır.","Compare the physical reference and local candidate against field measurements."],
  impact:["Kârlılık senaryolarını, gerçekleşen uygulamaları ve su-karbon raporlarını incele.","Review profitability scenarios, completed applications and water and carbon reports."],
  "application-center":["Bölgesel reçeteyi hazırla, onayla ve sahada uygulananı kaydet.","Prepare and approve zone prescriptions, then record what happened in the field."],
  access:["Parsel paketlerini ve cihazda bekleyen saha kayıtlarını yönet.","Manage parcel packs and field records pending on this device."],
};
const say=(tr,en)=>getLocale()==="tr"?tr:en;
const keepView=new Set(["impact","application-center"]);
function AppliedEvidence({field,onNavigate}) {
  const revision=useWorkspaceSync();
  const [rows,setRows]=useState(null),[failure,setFailure]=useState("");
  const locale=getLocale();
  useEffect(()=>{
    const controller=new AbortController();
    api("v1/fields/"+field.id+"/application-plans?locale="+locale,undefined,"GET",{signal:controller.signal})
      .then(data=>{if(!controller.signal.aborted){setRows(data.rows.filter(row=>row.current&&row.state==="completed"));setFailure("");}})
      .catch(error=>{if(!controller.signal.aborted)setFailure(error.message);});
    return ()=>controller.abort();
  },[field.id,locale,revision]);
  return <section className="center-evidence" aria-label={say("Gerçekleşen uygulama kaynakları","Completed application evidence")}>
    <h2>{say("Gerçekleşen uygulama kaynakları","Completed application evidence")}</h2>
    {failure?<p role="alert">{failure}</p>:!rows?<p role="status">{say("Kaynaklar yükleniyor…","Loading evidence…")}</p>:!rows.length?
      <p>{say("Güncel parsel sınırında tamamlanmış reçete bulunmuyor.","There are no completed prescriptions for the current boundary.")}</p>:
      <ul>{rows.slice(0,10).map(row=><li key={row.id}><strong>{row.plan.name}</strong> · {row.outcome?.day ?? row.plan.day}
        {" "}<button type="button" className="text-button" onClick={()=>onNavigate("application-center",field.id,{plan:row.id})}>{say("Kaydı aç","Open record")}</button></li>)}</ul>}
  </section>;
}
export default function WorkspaceCenters({page,location,fields,workspace,user,offline,onNavigate,onFilizVisual}) {
  const scopedFields=fields.filter(field=>(!field.demo || canShowDesktopDemoArchive())&&field.geometry);
  const field=scopedFields.find(row=>row.id===location.field)??(!location.field?scopedFields[0]:null);
  const canWrite=workspace.role!=="viewer";
  const definition=workspaces.find(([id])=>id===page);
  const section=page==="impact"?(location.view==="mrv"?"mrv":"roi"):page==="application-center"?
    (location.view==="operations"?"operations":"plans"):"";
  const tab=(id,tr,en)=><button type="button" className="secondary" aria-pressed={section===id}
    onClick={()=>onNavigate(page,field?.id,{view:id,preserveScroll:true})}>{say(tr,en)}</button>;
  return <div className="work-center" data-work-center={page}>
    <header className="work-center-header">
      <div><h1>{say(definition[1],definition[2])}</h1><p>{say(...descriptions[page])}</p></div>
      {!["access","vision","application-center"].includes(page) && <label>{say("Çalışma alanı parseli","Workspace parcel")}
        <select value={field?.id??""} onChange={event=>onNavigate(page,event.target.value,keepView.has(page)?{view:section}:{})}>
          {!field&&<option value="">{say("Parsel seç","Select a parcel")}</option>}
          {scopedFields.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
    </header>
    {page==="access" ? offline?<OfflineTools {...offline} fields={fields} initialField={location.field}/>:
      <p role="status">{say("Bu oturumda çevrimdışı paket hazırlama yetkisi yok.","This session cannot prepare offline packs.")}</p> :
      !field?<p role="status">{say("Bu işletmede erişebildiğin, sınırı kayıtlı bir parsel seç.","Choose an accessible parcel with a saved boundary in this workspace.")}</p> :
      <div className="work-center-body" key={field.id}>
        <div className="work-center-tabs">
          {page==="impact"&&<>{tab("roi","Bölge kârlılığı","Zone profitability")}{tab("mrv","Su ve karbon MRV","Water and carbon MRV")}</>}
          {page==="application-center"&&<>{tab("plans","Bölgesel reçete","Zone prescriptions")}{tab("operations","Saha operasyonları","Field operations")}</>}
          <button type="button" className="secondary" onClick={()=>onNavigate("assistant",field.id,{view:"assessment"})}>{say("Filiz’in değerlendirmesi","Filiz assessment")}</button>
        </div>
        {page==="vision"&&<VisionDesk {...{field,fields,canWrite}} standalone initialImageId={location.analysis} initialTask={location.metric}/>}
        {page==="sensors"&&<SensorDesk fieldId={field.id} canWrite={["owner","manager"].includes(workspace.role)} standalone/>}
        {page==="calibration"&&<LearningPanel fieldId={field.id} geometry={field.geometry} {...{canWrite,onNavigate,onFilizVisual}}
          cropSelection={location} standalone/>}
        {page==="impact"&&<>
          <SolarBudget key={field.id} field={field} id={location.plan} onNavigate={onNavigate}/>
          <RoiMrvDesk key={section+":"+location.analysis} field={field} mode={section} canWrite={canWrite} initialReport={location.analysis}
            onNavigate={(_,id)=>onNavigate("impact",id,{view:section==="roi"?"mrv":"roi",preserveScroll:true})}/>
          <AppliedEvidence {...{field,onNavigate}}/>
        </>}
        {page==="application-center"&&(section==="plans"?
          <ApplicationDesk {...{field,canWrite,onNavigate}} initialPlan={location.plan} healthCheck={location.view==="health"} branchId={location.view==="war"?location.analysis:""}/> :
          <FarmOperations {...{workspace,onNavigate}} userId={user.id} initialField={field.id}/>)}
      </div>}
  </div>;
}
