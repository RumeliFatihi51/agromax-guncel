import ChoiceRail from "../../components/ui/ChoiceRail";
import { currencyFormatter } from "../../i18n/currency.js";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { api, apiBinary } from "../../api";
import { getLocale } from "../../i18n/locale";
import { containsPoint } from "../../../shared/spatial";
import "./application-desk.css";

const ParcelMap=lazy(()=>import("../fields/ParcelMap"));
const types={
  irrigation:["Sulama","Irrigation"], nutrition:["Gübreleme","Nutrition"],
  protection:["Bitki koruma","Crop protection"], scouting:["Saha kontrolü","Field scouting"],
};
const states={draft:["Taslak","Draft"],approved:["Onaylandı","Approved"],completed:["Tamamlandı","Completed"],cancelled:["İptal","Cancelled"]};
const colors=["#317fbc","#31a775","#d8842b","#8c67bd"];
const value=(form,key)=>form.get(key)===""||form.get(key)==null?null:Number(form.get(key));
const riskLabels={approvedTargetPolygons:"Onaylı hedef bölgeler",laboratoryEc:"Toprak elektriksel iletkenliği",mineralN:"Mineral azot",phosphorus:"Fosfor",potassium:"Potasyum",criticalMemory:"Kritik evre stres hafızası",matchedYieldDownside:"Eşleşen verim düşüşü"};
const riskNumber=s=>Number.isFinite(s.value)?s.value.toLocaleString(getLocale()==="tr"?"tr-TR":"en-GB",{maximumFractionDigits:3}):"—";
const money=(form,key)=>{const amount=value(form,key);return amount===null?null:Math.round(amount*100);};
const id=()=>crypto.randomUUID().replaceAll("-","");

export default function ApplicationDesk({field,canWrite,onNavigate,compact=false,healthCheck=false,branchId="",initialPlan=""}) {
  const locale=getLocale();
  const t=(tr,en)=>locale==="en"?en:tr;
  const l=pair=>t(...pair);
  const amount=(n,unit="")=>n==null?"—":new Intl.NumberFormat(locale,{maximumFractionDigits:4}).format(n)+(unit?" "+unit:"");
  const price=(n,currency)=>n==null?"—":currencyFormatter(locale, {currency}).format(n/100);
  const path=`v1/fields/${field.id}/application-plans`;
  const [data,setData]=useState(null),[failure,setFailure]=useState(""),[busy,setBusy]=useState(false);
  const [revision,refresh]=useState(0),[selected,setSelected]=useState(initialPlan);
  const [kind,setKind]=useState(healthCheck?"scouting":"irrigation"),[choice,setChoice]=useState(["parcel"]),[editing,setEditing]=useState(null);
  const [history,setHistory]=useState(null);
  const [branch,setBranch]=useState(null);
  useEffect(()=>{
    if(!branchId||!/^[a-f0-9]{32}$/.test(branchId))return;
    const controller=new AbortController();
    api("v1/fields/"+field.id+"/war-room/"+branchId,undefined,"GET",{signal:controller.signal}).then(r=>{
      if(!controller.signal.aborted)setBranch({date:r.q.date,mm:r.branch.frames[r.index].mm,hash:r.digest.slice(0,10)});
    }).catch(e=>{if(!controller.signal.aborted)setFailure(e.message)});
    return ()=>controller.abort();
  },[branchId,field.id]);
  const pending=useRef(new Map());
  const planReview=useRef(null);
  useEffect(()=>{
    const controller=new AbortController();
    api(path+"?"+new URLSearchParams({locale,plan:initialPlan}),undefined,"GET",{signal:controller.signal}).then(result=>{
      if(!controller.signal.aborted)setData(result);
    }).catch(error=>{if(!controller.signal.aborted)setFailure(error.message);});
    return ()=>controller.abort();
  },[path,locale,revision,initialPlan]);
  useEffect(()=>{if(initialPlan)setSelected(initialPlan);},[initialPlan]);
  const selectedRow=data?.rows.find(row=>row.id===selected)??data?.rows[0];
  const zones=editing?.plan.origin==="manual-barrier"?editing.plan.zones.map(item=>item.region):data?.zones??[];
  useEffect(()=>{
    if(!initialPlan||selectedRow?.id!==initialPlan)return;
    const frame=requestAnimationFrame(()=>planReview.current?.scrollIntoView({block:"start"}));
    return ()=>cancelAnimationFrame(frame);
  },[initialPlan,selectedRow?.id]);
  const candidates=choice.map(key=>zones.find(zone=>zone.id===key)).filter(Boolean);
  function select(zone) {
    setChoice(current=>current.includes(zone)?current:zone==="parcel"?["parcel"]:[...current.filter(key=>key!=="parcel"),zone]);
  }
  async function send(command,done) {
    if(busy)return;
    const key=JSON.stringify(command);
    const mutation=pending.current.get(key)??id();
    pending.current.set(key,mutation);
    setBusy(true);
    setFailure("");
    try {
      const {row}=await api(path,{...command,mutation},"POST");
      pending.current.delete(key);
      setSelected(row.id);
      setHistory(null);
      done?.();
    } catch(error) {
      if(error.status && error.status<500)pending.current.delete(key);
      setFailure(error.message);
    } finally {
      setBusy(false);
      refresh(n=>n+1);
    }
  }
  function saveDraft(event) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const plan={name:form.get("name"),kind,day:form.get("day"),currency:form.get("currency"),
      zones:candidates.map(zone=>({zone:zone.id,activity:form.get("activity-"+zone.id),reference:form.get("ref-"+zone.id),
        ...(kind==="protection"&&value(form,"waiting-"+zone.id)!=null?{waitingDays:value(form,"waiting-"+zone.id)}:{}),evidenceDay:form.get("date-"+zone.id)||null,rate:value(form,"rate-"+zone.id),costMinor:money(form,"cost-"+zone.id)}))};
    void send(editing?{action:"edit",id:editing.id,version:editing.version,plan}:{action:"create",geometry:data.geometry,plan},()=>{setEditing(null);setChoice(["parcel"]);});
  }
  function command(event,action,row) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const details=action==="approve"?{reviewer:form.get("reviewer"),confirmation:form.has("confirm")}:
      action==="cancel"?{reason:form.get("reason")}:
      {day:form.get("observed"),zones:row.plan.zones.map(({zone,region})=>{
        const disposition=form.get("status-"+zone);
        return {zone,disposition,areaHa:disposition==="done"?region.areaM2/10000:disposition==="skipped"?0:value(form,"area-"+zone),
          amount:value(form,"amount-"+zone),costMinor:money(form,"actual-cost-"+zone),note:form.get("note-"+zone),
          observation:form.get("observation-"+zone)||undefined};
      })};
    void send({action,id:row.id,version:row.version,...details});
  }
  async function download(row,format="geojson") {
    try {
      const result=await apiBinary(path+"/"+row.id+"/report?format="+format);
      const link=document.createElement("a");
      link.href=URL.createObjectURL(result);
      link.download="agromax-"+format+"-"+row.id+(format==="geojson"?".geojson":".zip");
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    } catch(error) {setFailure(error.message);}
  }
  const rate=kind==="irrigation"?"mm":kind==="nutrition"?"kg/ha":null;
  const row=selectedRow;
  const alternatives=row&&data.rows.filter(item=>item.plan.kind===row.plan.kind&&item.plan.currency===row.plan.currency&&
    item.geometry===row.geometry&&item.state!=="cancelled");
  return <section className="application-desk" aria-label={t("Bölgesel uygulama planları","Zone application plans")}>
    <header><h2>{t("Bölgesel uygulama planları","Zone application plans")}</h2><button type="button" className="secondary" onClick={()=>refresh(n=>n+1)}>{t("Yenile","Refresh")}</button></header>
    {failure&&<p role="alert">{failure}</p>}
    {!data&&!failure&&<p role="status">{t("Parsel planları yükleniyor…","Loading parcel plans…")}</p>}
    {data&&<>
      {data.riskReview&&<details open={data.riskReview.reviewRequired}><summary>Görüntü, toprak ve gelişim · reçete kontrolü</summary><div className="application-risk-grid">{data.riskReview.signals.map(s=><article key={s.metric} className="application-risk-item"><small>{riskLabels[s.metric]??"Kaynak göstergesi"}</small><strong>{riskNumber(s)} <em>{s.unit}</em></strong><span>{s.verified?"Onaylı saha kaydı":"İnceleme gerekli"}</span><p>{s.note}</p></article>)}</div>{data.riskReview.unknown.map(s=><p key={s}>Eksik: {s}</p>)}<p>Mevcut doz ve onay kuralları uygulanır.</p></details>}
      {!compact&&<div className="application-grid">
        <div>
          <Suspense fallback={<p role="status">{t("Bölge haritası açılıyor…","Opening zone map…")}</p>}>
            <ParcelMap geometry={field.geometry} height={250} compact projectLayers={zones.slice(1).map((zone,index)=>({
              name:zone.name,geometry:zone.geometry,color:choice.includes(zone.id)?colors[index%colors.length]:"#737d84",
            }))} onMapPoint={canWrite?point=>{
              const target=zones.slice(1).find(zone=>containsPoint(zone.geometry,point));
              if(target)select(target.id);
            }:undefined}/>
          </Suspense>
          <p>{data.evidence.summary} {data.evidence.next}</p>
          <details><summary>{t("Parsel kaynakları","Parcel evidence")}</summary>
            <p>{t("Ortak değerlendirme","Shared assessment")} · {data.evidence.revision.slice(0,12)}
              {data.evidence.water&&" · "+amount(data.evidence.water.deficitMm,"mm")}</p>
            {data.waterByZone.filter(report=>report.depletion!=null).map(report=><p key={report.boundary}>
              {zones.find(zone=>zone.id===report.boundary)?.name} · {report.computedDay||report.asOf} · {amount(report.depletion,"mm")}
              {" · "}{report.fresh?t("Güncel model","Current model"):t("Arşiv modeli","Archived model")}
            </p>)}
            {data.labs.map(lab=><p key={lab.id}>{lab.day} · {lab.laboratory} · {lab.reference}</p>)}
            {onNavigate&&<button type="button" className="secondary" onClick={()=>onNavigate("terra-brain",field.id)}>
              {t("Araştırma kayıtlarını aç","Open research records")}
            </button>}
          </details>
        </div>
        {canWrite&&<form key={editing?.id??branch?.hash??"new"} onSubmit={saveDraft}>
          {branch&&!editing&&<p>4D simülasyon taslağı · {branch.date} · {branch.mm} mm · Tarihi ve dozu sahada doğrulayın. Otomatik uygulama yapılmaz.</p>}
          <h3>{editing?t("Taslağı düzenle","Edit draft"):t("Yeni uygulama planı","New application plan")}</h3>
          <ChoiceRail label={t("İş türü","Work type")} value={kind} onChange={setKind}
            options={Object.entries(types).filter(([id])=>editing?.plan.origin!=="manual-barrier"||id==="protection").map(([id,labels])=>({id,label:l(labels)}))}/>

          <label>{t("Plan adı","Plan name")}<input name="name" minLength={3} maxLength={100} required defaultValue={editing?.plan.name??(branch?"4D sulama · "+branch.date:healthCheck?"Bitki sağlığı saha kontrolü":undefined)}/></label>
          <div className="application-pair"><label>{t("Plan günü","Scheduled date")}<input name="day" type="date" min={data.today} required defaultValue={editing?.plan.day??(branch?.date>=data.today?branch.date:data.today)}/></label>
          <label>{t("Para birimi","Currency")}<select name="currency" defaultValue={editing?.plan.currency??"TRY"}>
            {["TRY","EUR","USD"].map(currency=><option key={currency}>{currency}</option>)}</select></label></div>
          {editing?.plan.origin!=="manual-barrier"&&<div className="application-pair"><select aria-label={t("Bölge seç","Select zone")} value="" onChange={event=>select(event.target.value)}>
            <option value="">{t("Bölge ekle","Add zone")}</option>{zones.map(zone=><option key={zone.id} value={zone.id}>{zone.name}</option>)}</select>
            {zones.length===1&&onNavigate&&<button type="button" className="secondary" onClick={()=>onNavigate("intelligence",field.id)}>
              {t("Yönetim bölgelerini aç","Open management zones")}</button>}</div>}
          {candidates.map(zone=>{
            const saved=editing?.plan.zones.find(item=>item.zone===zone.id);
            const suggested=kind==="irrigation"?data.suggestions?.[zone.id]:null;
            return <fieldset key={zone.id+":"+kind} aria-labelledby={"application-zone-"+zone.id}>
              <div id={"application-zone-"+zone.id} className="application-zone-caption">{zone.name} · {amount(zone.areaM2/10000,"ha")}</div>
              {choice.length>1&&<button type="button" className="secondary" onClick={()=>setChoice(current=>current.filter(key=>key!==zone.id))}>{t("Bölgeyi çıkar","Remove zone")}</button>}
              <label>{t("Uygulanacak iş veya saha kontrolü","Work or field check")}<input name={"activity-"+zone.id} required minLength={4} maxLength={500} defaultValue={saved?.activity}/></label>
              {kind==="protection"&&<label>{t("Etiketteki hasat öncesi bekleme süresi (gün) · bilinmiyorsa boş bırakın","Pre-harvest interval on label (days) · leave blank if unknown")}<input type="number" min="0" max="3650" step="1" name={"waiting-"+zone.id} defaultValue={saved?.waitingDays??""}/></label>}
              <label>{t("Ölçüm, analiz veya uzman kaydının referansı","Measurement, report or specialist reference")}
                <input name={"ref-"+zone.id} maxLength={240} defaultValue={saved?.reference??(suggested?"zone-assessment:"+suggested.assessment:"")}/></label>
              <div className="application-pair">
                <label>{t("Kaynak tarihi","Source date")}<input name={"date-"+zone.id} type="date" max={data.today} defaultValue={saved?.evidenceDay??suggested?.day}/></label>
                {rate&&<label>{t("Planlanan oran","Planned rate")} ({rate})<input name={"rate-"+zone.id} type="number" min="0" step="any" defaultValue={saved?.rate??(!editing&&kind==="irrigation"&&zone.id==="parcel"?branch?.mm:undefined)??suggested?.rate}/></label>}
                <label>{t("Planlanan bölge maliyeti","Planned zone cost")}<input name={"cost-"+zone.id} type="number" min="0" step=".01" defaultValue={saved?.costMinor==null?"":saved.costMinor/100}/></label>
              </div>
              {suggested?<small>{t("Düzenlenebilir model önerisi","Editable model suggestion")} · {amount(suggested.rate,"mm")} ·
                {" "}{t("Açık / eşik","Deficit / threshold")} {amount(suggested.deficit)}/{amount(suggested.threshold,"mm")}</small>:
                rate&&<small>{kind==="irrigation"?t("Güncel ve eksiksiz bölge su hesabı gerekli.","A complete current zone water balance is required."):
                  t("Oran için doğrulanmış gübreleme kaynağını ve uzman değerini gir.","Enter a validated nutrition reference and the reviewed rate.")}</small>}
            </fieldset>;
          })}
          <button type="submit" className="primary" disabled={busy||!candidates.length}>{t("Taslağı kaydet","Save draft")}</button>
          {editing&&<button type="button" className="secondary" onClick={()=>{setEditing(null);setChoice(["parcel"]);}}>{t("Düzenlemeyi kapat","Close editing")}</button>}
        </form>}
      </div>}
      {compact&&onNavigate&&<button type="button" className="secondary" onClick={()=>onNavigate("prescriptions",field.id)}>{t("Yeni plan hazırla","Prepare a new plan")}</button>}
      {data.rows.length>0&&<label>{t("Kayıtlı plan","Saved plan")}<select value={row.id} onChange={event=>{setSelected(event.target.value);setHistory(null);}}>
        {data.rows.map(item=><option key={item.id} value={item.id}>{item.plan.name} · {l(types[item.plan.kind])} · {l(states[item.state])}</option>)}
      </select></label>}
      {alternatives?.length>1&&<details><summary>{t("Plan seçeneklerini karşılaştır","Compare plan options")}</summary>
        <div className="px-table-wrap"><table><thead><tr><th>{t("Plan","Plan")}</th><th>{t("Alan","Area")}</th>
          <th>{t("Miktar","Quantity")}</th><th>{t("Maliyet","Cost")}</th></tr></thead><tbody>
          {alternatives.map(item=><tr key={item.id}><th scope="row">{item.plan.name}</th><td>{amount(item.plan.areaHa,"ha")}</td>
            <td>{amount(item.plan.quantity,item.plan.unit)}</td><td>{price(item.plan.costMinor,item.plan.currency)}</td></tr>)}
        </tbody></table></div></details>}
      {row&&<article ref={planReview} className="application-result" key={row.id+":"+row.version}>
        <h3>{row.plan.name} · {l(states[row.state])}</h3>
        {!row.current&&<p>{t("Önceki parsel sınırının planı","Plan for an earlier parcel boundary")}</p>}
        <p>{row.plan.day} · {amount(row.plan.areaHa,"ha")} · {amount(row.plan.quantity,row.plan.unit)} · {price(row.plan.costMinor,row.plan.currency)}</p>
        {row.plan.solar&&<details open><summary>Pompa takvimi · saha doğrulaması gerekli</summary>
          <p>{row.plan.solar.hours.map(i=>"Gün "+(1+Math.floor(i/24))+" / "+String(i%24).padStart(2,"0")+":00").join(" · ")}</p>
          <small>Her çalışma 1 saat. Tarih, oran veya maliyet değişirse takvim bağlantısı kaldırılır.</small>
          <button type="button" onClick={()=>onNavigate("impact",field.id,{plan:row.id})}>2C maliyet kıyası</button></details>}
        {row.plan.origin==="manual-barrier"&&<div className="application-barrier-review">
          <p>{row.state==="draft"?t("Operatör onayı bekliyor","Awaiting operator approval"):t("Elle çizilen bariyer şeridi","Manually drawn barrier strip")}</p>
          {row.current&&<Suspense fallback={<p>{t("Harita yükleniyor…","Loading map…")}</p>}>
            <ParcelMap geometry={field.geometry} height={275} compact
              projectLayers={row.plan.zones.map(({region})=>({geometry:region.geometry,name:region.name,color:"#d28119"}))}/>
          </Suspense>}
        </div>}
        <ul>{row.plan.zones.map(item=><li key={item.zone}><strong>{item.region.name}</strong> · {item.activity} · {amount(item.quantity,row.plan.unit)} · {price(item.costMinor,row.plan.currency)}
          {item.waitingDays!=null&&<small>Bekleme · {item.waitingDays} gün</small>}{item.reference&&<small>{item.evidenceDay} · {item.reference}</small>}</li>)}</ul>
        {row.issues.length>0&&<ul>{row.issues.map(issue=><li key={issue}>{issue}</li>)}</ul>}
        {row.state==="draft"&&row.current&&canWrite&&!compact&&<button type="button" className="secondary" onClick={()=>{
          setEditing(row);setChoice(row.plan.zones.map(item=>item.zone));setKind(row.plan.kind);
        }}>{t("Taslağı düzenle","Edit draft")}</button>}
        {row.state==="draft"&&row.current&&canWrite&&data.canApprove&&<form onSubmit={event=>command(event,"approve",row)}>
          <label>{t("İnceleyen kişi veya yetkili uzman","Reviewer or qualified specialist")}<input name="reviewer" required minLength={3} maxLength={240}/></label>
          <label className="application-check workflow-confirm"><input type="checkbox" name="confirm" required/>
            {t("Bölgeleri ve dayanakları inceledim. Bu planı saha uygulaması için onaylıyorum.","I reviewed the zones and sources and approve this plan for field work.")}</label>
          <button type="submit" className="primary" disabled={busy||row.issues.length>0}>{t("Planı onayla","Approve plan")}</button>
        </form>}
        {row.current&&row.state==="approved"&&canWrite&&onNavigate&&row.plan.kind==="nutrition"&&row.plan.currency==="TRY"&&row.plan.quantity>0&&
          <button type="button" className="secondary" onClick={()=>onNavigate("trade",field.id,{view:"procurement",plan:row.id})}>
            {t("2A reçetesinden tedarik ihalesi aç","Start procurement RFQ from prescription")}
          </button>}
        {row.current&&row.state==="approved"&&canWrite&&<form onSubmit={event=>command(event,"complete",row)}>
          <h4>{t("Gerçekleşen uygulama","Actual field work")}</h4>
          <label>{t("Gerçekleşme tarihi","Work date")}<input name="observed" type="date" min={row.plan.day} max={data.today} defaultValue={data.today} required/></label>
          {row.plan.zones.map(({zone,region})=><fieldset key={zone} aria-label={region.name}><div className="application-zone-caption">{region.name}</div>
            <div className="application-pair">
              <label>{t("Bölge sonucu","Zone result")}<select name={"status-"+zone}><option value="done">{t("Tamamlandı","Done")}</option>
              <option value="partial">{t("Kısmi","Partial")}</option><option value="skipped">{t("Uygulanmadı","Skipped")}</option></select></label>
              <label>{t("Kısmi alan (ha)","Partial area (ha)")}<input type="number" name={"area-"+zone} step="any" min="0" max={region.areaM2/10000}/></label>
              {row.plan.unit&&<label>{t("Gerçek miktar","Actual quantity")} ({row.plan.unit})<input type="number" step="any" min="0" name={"amount-"+zone}/></label>}
              <label>{t("Gerçek maliyet","Actual cost")}<input type="number" step=".01" min="0" name={"actual-cost-"+zone}/></label>
            </div>
            <label>{t("Saha bulgusu veya uygulama notu","Field finding or work note")}<input name={"note-"+zone} required minLength={4} maxLength={600}/></label>
            {data.notes.length>0&&<label>{t("Bağlı saha gözlemi","Linked field observation")}<select name={"observation-"+zone}>
              <option value="">{t("Gözlem seç","Choose observation")}</option>
              {data.notes.map(note=><option key={note.id} value={note.id}>{note.name} · {note.day} · v{note.version}</option>)}
            </select></label>}
          </fieldset>)}
          <button type="submit" className="primary" disabled={busy}>{t("Gerçekleşmeyi kaydet","Record actual work")}</button>
        </form>}
        {row.outcome&&<>
          <h4>{t("Plan ve gerçekleşen farkı","Plan versus actual")}</h4>
          <p>{t("Alan farkı","Area difference")} {amount(row.outcome.areaDeltaHa,"ha")} · {t("Miktar farkı","Quantity difference")} {amount(row.outcome.amountDelta,row.plan.unit)} · {t("Maliyet farkı","Cost difference")} {price(row.outcome.costDeltaMinor,row.plan.currency)}</p>
          <ul>{row.outcome.zones.map((result,index)=><li key={result.zone}>
            <strong>{row.plan.zones.find(item=>item.zone===result.zone)?.region.name??index+1}</strong>
            {" · "}{amount(result.areaHa,"ha")} · {amount(result.amount,row.plan.unit)} · {price(result.costMinor,row.plan.currency)}
            <small>{result.note}</small>{result.linked&&<small>{result.linked.name} · {result.linked.day} · v{result.linked.version}</small>}</li>)}</ul>
        </>}
        {canWrite&&["draft","approved"].includes(row.state)&&<details><summary>{t("Planı iptal et","Cancel plan")}</summary>
          <form onSubmit={event=>command(event,"cancel",row)}><label>{t("İptal nedeni","Cancellation reason")}<input name="reason" minLength={4} maxLength={240} required/></label>
            <button className="secondary" disabled={busy}>{t("İptali kaydet","Save cancellation")}</button></form></details>}
        <div className="application-pair">
          <button type="button" className="secondary" onClick={async()=>{
            try {setHistory((await api(path+"/"+row.id)).events);}
            catch(error){setFailure(error.message);}
          }}>{t("Plan geçmişi","Plan history")}</button>
          {row.plan.approval&&<button type="button" className="secondary" onClick={()=>void download(row)}>{t("İnceleme raporunu indir","Download review report")}</button>}
          {row.state==="approved"&&row.current&&row.plan.rateUnit&&row.plan.day>=data.today&&
            <><button type="button" className="secondary" onClick={()=>void download(row,"shapefile")}>Shapefile ZIP</button>
            <button type="button" className="secondary" onClick={()=>void download(row,"isoxml")}>ISOXML ZIP</button></>}
        </div>
        {history&&<ol>{history.map(event=><li key={event.version}>v{event.version} · {event.action} · {new Date(event.created_at).toLocaleString(locale)}</li>)}</ol>}
      </article>}
    </>}
  </section>;
}
