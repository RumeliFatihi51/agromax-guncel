
import { useState } from "react";
import { ArrowUpRight, ClipboardCheck, ClipboardPlus, MapPin } from "lucide-react";
import { useCropMutation } from "../crop-intelligence/queries";
import { describeDate, format, moveDay, text } from "../crop-intelligence/presentation";

const stateNames=(key)=>({
  draft:text("Taslak","Draft"),approved:text("Takvimde","Scheduled"),
  completed:text("Tamamlandı","Completed"),cancelled:text("İptal edildi","Cancelled"),
})[key]??key;

export default function DecisionWork({detail,endpoint,field,canWrite,reload,onNavigate}) {
  const [open,setOpen]=useState(false);
  const {post,working,failure}=useCropMutation();
  const {decision,validity,jobs,earlierOpen,latestOutcome}=detail;
  const {snapshot}=decision;
  const wantsCheck=["inspect_water_disagreement","check_soil_moisture","renew_root_measurement"].includes(snapshot.action);
  const latest=snapshot.season.end<moveDay(snapshot.day,7)?snapshot.season.end:moveDay(snapshot.day,7);
  const first=detail.calendarDay>snapshot.day?detail.calendarDay:snapshot.day;
  const allowed=canWrite&&validity.state==="current"&&wantsCheck&&!jobs.length&&!earlierOpen.length&&first<=latest;
  const viewWork=id=>onNavigate("tasks",field,{metric:"memory-operation",analysis:id});
  async function create(event) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const [hours,minutes]=String(form.get("time")).split(":").map(Number);
    const response=await post(endpoint+"/check",{expected:decision.digest,day:form.get("day"),
      start:hours*60+minutes,minutes:Number(form.get("duration")),team:form.get("team")});
    if(response){setOpen(false);reload();}
  }
  return <section className="crop-chain-card">
    <div className="crop-chain-section-title">
      <ClipboardCheck size={22}/>
      <div><h2>{text("Saha kontrolü ve sonuç","Field check and outcome")}</h2>
        <p>{text("Saha ekibi yerinde nemi kontrol eder. Takvim onayı ve gerçekleşen sonuç aynı işe bağlanır.",
          "The field crew checks moisture on site. Schedule approval and the recorded outcome are linked to the same job.")}</p>
      </div>
    </div>
    {!jobs.length&&<p>{text("Bu karar sürümüne bağlı saha işi yok.","No fieldwork is linked to this decision version.")}</p>}
    {latestOutcome&&<div className="crop-chain-actual">
      <h3>{text("Bölgenin son kayıtlı saha sonucu","Latest recorded outcome for the zone")}</h3>
      <p>{latestOutcome.observation}</p>
      <small>{describeDate(latestOutcome.day,"long")} · v{latestOutcome.revision}</small>
      <button type="button" className="text-button" onClick={()=>onNavigate("tasks",field,
        {metric:"decision-chain",analysis:latestOutcome.decision})}>
        {text("Sonucun bağlı olduğu sürümü aç","Open the decision linked to the outcome")} <ArrowUpRight size={15}/>
      </button>
    </div>}
    {earlierOpen.length>0&&<div className="crop-chain-alert" role="status">
      <strong>{text("Önceki kararın açık işleri","Open jobs from an earlier decision")}</strong>
      <p>{text("Açık işi incele. Saha kaydı kendi karar sürümüne bağlı kalır.",
        "Review the open job. It keeps its original decision version.")}</p>
      <ul className="crop-chain-list">{earlierOpen.map(row=><li key={row.id}>
        <div><strong>{row.title}</strong><small>v{row.revision} · {stateNames(row.state)}</small></div>
        <button type="button" className="text-button" onClick={()=>viewWork(row.id)}>{text("Önceki işi aç","Open previous job")} <ArrowUpRight size={15}/></button>
      </li>)}</ul>
    </div>}
    <ul className="crop-chain-list">
      {jobs.map(row=><li key={row.id}>
        <div>
          <strong>{row.plan.title}</strong>
          <small>{describeDate(row.plan.day,"long")} · {row.plan.team} · {stateNames(row.state)}</small>
          {row.outcome&&<div className="crop-chain-outcome">
            <p>{row.outcome.observation}</p>
            <small>{describeDate(row.outcome.observedOn,"long")}
              {row.outcome.moisture!=null?" · "+format(row.outcome.moisture)+" % @ "+format(row.outcome.depthCm)+" cm":""}
            </small>
            <p>{text("Tam kök profili için ölçümleri Araştırma bölgesine ekle.","Add the observations to the research zone for a complete root profile.")}</p>
            <button type="button" className="text-button" onClick={()=>onNavigate("intelligence",field,
              {metric:"crop-profile",analysis:decision.zone,priorAnalysis:decision.season})}>
              <MapPin size={15}/>{text("Bölge ölçümlerini aç","Open zone observations")}
            </button>
          </div>}
        </div>
        <button type="button" className="secondary" onClick={()=>viewWork(row.id)}>{text("Saha işini aç","Open fieldwork")} <ArrowUpRight size={15}/></button>
      </li>)}
    </ul>
    {allowed&&!open&&<div className="crop-chain-actions">
      <button type="button" className="primary" onClick={()=>setOpen(true)}><ClipboardPlus size={17}/>
        {text("Ölçüm işi hazırla","Prepare measurement job")}</button>
    </div>}
    {open&&allowed&&<form className="crop-chain-job-form" onSubmit={create}>
      <h3>{text("Takvim taslağı","Schedule draft")}</h3>
      <div className="crop-chain-form-grid">
        <label>{text("Ölçüm günü","Measurement day")}<input name="day" type="date" min={first} max={latest} defaultValue={first} required/></label>
        <label>{text("Saat","Time")}<input name="time" type="time" min="06:00" max="19:00" defaultValue="08:00" required/></label>
        <label>{text("Süre (dakika)","Duration (minutes)")}<input name="duration" type="number" min={15} max={60} defaultValue={30} required/></label>
        <label>{text("Saha ekibi","Field crew")}<input name="team" minLength={1} maxLength={120} required/></label>
      </div>
      <div className="crop-chain-actions">
        <button type="submit" className="primary" disabled={working}>{text("Saha taslağını kaydet","Save fieldwork draft")}</button>
        <button type="button" className="secondary" disabled={working} onClick={()=>setOpen(false)}>{text("Vazgeç","Cancel")}</button>
      </div>
    </form>}
    {failure&&<p role="alert" className="crop-chain-alert">{failure}</p>}
  </section>;
}
