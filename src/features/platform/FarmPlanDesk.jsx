import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Droplets, Layers3, Plus, Sprout } from "lucide-react";
import { api } from "../../api";
import { getLocale } from "../../i18n/locale";
import FarmPlanComposer from "./FarmPlanComposer";
import FarmPlanReport from "./FarmPlanReport";
import "./farm-plan.css";

const endpoint="v1/farm-planning";
const translateState={
  draft:["Taslak","Draft"],approved:["Etkin plan","Active plan"],retired:["Arşivde","Archived"],
};

export default function FarmPlanDesk({fields,fieldId,routeId,page,workspace,onNavigate}) {
  const tr=getLocale()==="tr";
  const t=(a,b)=>tr?a:b;
  const [library,setLibrary]=useState(null);
  const [plan,setPlan]=useState(null);
  const [selectedKey,setSelectedKey]=useState(null);
  const [compose,setCompose]=useState(false);
  const [reference,setReference]=useState(null);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [check,setCheck]=useState(null);
  const [relief,setRelief]=useState(null);
  const [confirmation,setConfirmation]=useState(null);
  const [error,setError]=useState("");
  const [enabled,setEnabled]=useState(true);
  const [reload,setReload]=useState(0);
  const approveMutation=useRef(null);
  const canWrite=workspace.role!=="viewer";
  const canManage=["owner","manager"].includes(workspace.role);
  const available=fields.filter(row=>row.geometry&&!row.demo);
  const current=library?.find(item=>item.state==="approved"&&item.id!==plan?.id);
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError("");setConfirmation(null);
    Promise.all([
      api(endpoint,undefined,"GET",{signal:controller.signal}),
      routeId?api(endpoint+"/"+routeId,undefined,"GET",{signal:controller.signal}):null,
    ]).then(([list,detail])=>{
      if(controller.signal.aborted)return;
      setLibrary(list.plans??[]);
      setEnabled(list.enabled!==false);
      if(detail?.plan)setPlan(detail.plan);
    }).catch(problem=>{if(!controller.signal.aborted)setError(problem.message);})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[routeId,workspace.id,reload]);
  const anchor=plan?.fields[0]?.id??fieldId;
  const open=(page,id,field=anchor)=>onNavigate(page,field,{metric:"farm-portfolio",...(id&&{analysis:id})});
  function saved(row){
    setCompose(false);
    open(page,row.id,row.fields[0].id);
  }
  async function run(action){
    if(!plan||busy)return;
    setBusy(true);setError("");
    try{
      const path=endpoint+"/"+plan.id+"/"+action;
      if(action==="relief")setRelief(await api(path));
      else if(action==="check"){
        const proposed=selectedKey??plan.approval?.candidate??plan.result.recommended;
        setCheck(await api(path+(proposed?"?candidate="+encodeURIComponent(proposed):"")));
      }
      else {
        const candidate=confirmation?.candidate;
        const replace=confirmation?.replace;
        const intent=String(candidate)+":"+String(replace?.approval);
        if(action==="approve"&&approveMutation.current?.intent!==intent)
          approveMutation.current={intent,id:crypto.randomUUID().replaceAll("-","")};
        const response=await api(path,{expected:plan.digest,...action==="approve"&&{candidate,
          mutation:approveMutation.current.id,...replace&&{replace}}});
        setPlan(response.plan);setReload(value=>value+1);setCheck(null);setConfirmation(null);
      }
    }catch(problem){setError(problem.message);}
    finally{setBusy(false);}
  }
  return <section className="farm-plan" aria-labelledby="farm-plan-heading">
    <header className="farm-plan-hero">
      <div>
        <button className="farm-plan-back text-button" type="button" onClick={()=>onNavigate(page,fieldId)}><ArrowLeft size={17}/>
          {page==="tasks"?t("Saha’ya dön","Back to Fieldwork"):page==="economics"?t("Ekonomi’ye dön","Back to Economics"):t("Dijital İkiz’e dön","Back to Digital Twin")}</button>
        <h1 id="farm-plan-heading">{t("İşletme Planı","Farm Plan")}</h1>
        <p>{t("Parsellerin seçeneklerini aynı su kotası, ekip takvimi ve bütçe altında karşılaştır.",
          "Compare parcel choices against one water quota, crew calendar and budget.")}</p>
      </div>
      <div className="farm-plan-emblem" aria-hidden="true"><Layers3 size={66} strokeWidth={1.15}/><Droplets size={28}/></div>
    </header>
    <nav className="farm-plan-nav" aria-label={t("Planın göründüğü çalışma alanları","Workspaces sharing this plan")}>
      {[["twin","Dijital İkiz","Digital Twin"],["economics","Ekonomi","Economics"],["tasks","Saha","Fieldwork"]].map(([target,left,right])=>
        <button key={target} className="text-button" type="button" aria-current={page===target?"page":undefined}
          onClick={()=>open(target,plan?.id??routeId)}>{t(left,right)}</button>)}
      {plan&&anchor&&<button className="text-button" type="button"
        onClick={()=>onNavigate("assistant",anchor,{assistantContext:{screen:page,farmPortfolio:plan.id},
          question:t("İşletme planının kısıtlarını ve seçilen seçeneğin sonuçlarını açıkla.","Explain the constraints and the selected farm plan.")})}>
        {t("Filiz’e sor","Ask Filiz")}<ArrowUpRight size={15}/></button>}
    </nav>
    <div className="farm-plan-content">
      {error&&<p className="farm-plan-alert" role="alert">{error}</p>}
      {loading&&<p role="status">{t("İşletme planları okunuyor…","Loading farm plans…")}</p>}
      {!enabled&&<p className="farm-plan-alert">{t("İşletme planlaması bu çalışma alanında kapalı.","Farm planning is disabled in this workspace.")}</p>}
      {enabled&&(!plan||compose)&&(!compose?<div className="farm-plan-library">
        <div className="farm-plan-section-header"><div><h2>{t("Kayıtlı planlar","Saved plans")}</h2>
          {!library?.length&&!loading&&<p>{t("Bu işletmede kayıtlı plan yok.","This workspace has no saved farm plans.")}</p>}</div>
          {canWrite&&<button className="primary" type="button" onClick={()=>{setReference(null);setCompose(true);}}><Plus size={18}/>{t("Yeni işletme planı","New farm plan")}</button>}
        </div>
        {library?.map(item=><article key={item.id}><Sprout size={20}/><div><strong>{item.title}</strong>
          <p>{item.parcels} {t("parsel","parcels")} · %{item.reduction} {t("kota düşüşü","quota cut")}</p></div>
          <span className="farm-plan-chip">{translateState[item.state]?.[tr?0:1]}</span>
          <button className="text-button" type="button" onClick={()=>open(page,item.id)}>{t("Planı aç","Open plan")}<ArrowUpRight size={15}/></button>
        </article>)}
      </div>:<FarmPlanComposer fields={available} {...{tr}} activeField={fieldId} initial={reference} onSaved={saved} onCancel={()=>setCompose(false)}/>)}
      {!compose&&plan&&<FarmPlanReport {...{plan,selectedKey,canManage,busy,check,relief,tr,onNavigate}}
        onSelect={key=>{setSelectedKey(key);setCheck(null);setConfirmation(null);}}
        onCheck={()=>run("check")}
        onRelief={()=>run("relief")}
        onApprove={candidate=>setConfirmation({action:"approve",candidate,...current&&{replace:{id:current.id,approval:current.approvalDigest}}})}
        onRetire={()=>setConfirmation({action:"retire"})}
        onReplan={canWrite?()=>{setReference(plan.input);setCompose(true);}:undefined}/>}
      {confirmation&&!compose&&<div className="farm-plan-alert" role="status">
        <p>{confirmation.action==="approve"?
          t("Bu seçenek işletmenin onaylı sürümü olarak kaydedilecek. Saha işleri taslak açılır ve takvim onayı Saha’dan verilir.",
            "This choice becomes the approved farm plan. Fieldwork opens as drafts and scheduling is approved separately in Fieldwork."):
          t("Arşivleme, işletmenin yeni bir planı onaylamasına izin verir.","Archiving allows the farm to approve a new plan.")}</p>
        {confirmation.replace&&<p>{t("Önceki plan arşivlenir. Açık taslakları iptal edilir, onaylı ve gerçekleşen işler korunur.",
          "The previous plan is archived. Its open drafts are cancelled and approved or completed jobs are preserved.")}</p>}
        <div className="farm-plan-actions">
          <button type="button" className="primary" disabled={busy} onClick={()=>run(confirmation.action)}>
            {confirmation.action==="approve"?t("Plan onayını doğrula","Confirm plan approval"):t("Arşivlemeyi doğrula","Confirm archival")}</button>
          <button className="text-button" type="button" disabled={busy} onClick={()=>setConfirmation(null)}>{t("Vazgeç","Cancel")}</button>
        </div>
      </div>}
    </div>
  </section>;
}
