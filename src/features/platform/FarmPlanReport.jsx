import { currencyFormatter } from "../../i18n/currency.js";
import { ArrowDownToLine, ArrowUpRight, CalendarDays, Droplets, Landmark, ListChecks } from "lucide-react";
import { strategyLabel } from "./FarmPlanComposer";

const issueLabels={
  daily_water:["Günlük su kotası aşılıyor","Daily water quota exceeded"],
  period_water:["Kalan dönem su kotası aşılıyor","Remaining period water quota exceeded"],
  daily_labor:["Günlük ekip süresi yetersiz","Daily crew time exceeded"],
  cash_gap:["Ödeme gününde nakit yetersiz","Cash is short on the payment date"],
  budget:["Toplam bütçe aşılıyor","Total budget exceeded"],
  cash_unknown:["Ödeme veya tahsilat tutarı eksik","A payment or receipt amount is missing"],
  expense_unknown:["Bir gider tutarı eksik","An expense amount is missing"],
  harvest_estimate_missing:["Marj hesabı için hasat varsayımı eksik","Harvest estimate is required for margin ranking"],
  water_unknown:["Su miktarı eksik","Water volume is missing"],
  schedule_incomplete:["Saha takvimi eksik","Fieldwork schedule is incomplete"],
  source_changed:["Sezon koşumunun kaynakları güncellenmiş","Season run sources have changed"],
  boundary_changed:["Parsel sınırı değişmiş","Parcel boundary has changed"],
  sample_source:["Örnek kayıt operasyon için uygun değil","Sample data cannot be used for fieldwork"],
  work_start_passed:["İşin başlangıç saati geçmiş","Work start time has passed"],
  untimed_irrigation:["Sulama için ekip ve saat gerekli","Irrigation needs a crew and time slot"],
  work_slot_outside_dispatch_window:["İş başlangıcı Saha saatleri dışında","Work starts outside fieldwork hours"],
  approved_work_change:["Bu seçim onaylı saha işini değiştiriyor","This choice would change approved fieldwork"],
  resource_unavailable:["Ekip veya ekipman uygun değil","Crew or equipment is unavailable"],
  shared_resource_conflict:["Parseller aynı kaynağı aynı saatte kullanıyor","Parcels share the same resource at the same time"],
  booked_resource_conflict:["Onaylı bir rezervasyonla çakışıyor","Conflicts with an approved booking"],
  booking_duplicate:["Aynı iş için birden fazla rezervasyon var","Multiple reservations exist for the same job"],
  no_future_work:["Kalan dönemde tarihlenmiş iş yok","No dated work remains in the period"],
  season_finished:["Sezon tamamlanmış","Season has ended"],
  water_schedule_mismatch:["Sulama takvimi doğrulanmış modele uymuyor","Irrigation schedule differs from the verified model"],
};
export const issueText=(value,tr)=>issueLabels[value]?.[tr?0:1]??String(value).replaceAll("_"," ");
const opStates={draft:["Taslak","Draft"],approved:["Onaylı","Approved"],cancelled:["İptal","Cancelled"],
  completed:["Tamamlandı","Completed"],retired:["Arşivde","Archived"]};
const stateText=(value,tr)=>opStates[value]?.[tr?0:1]??value;
const hour=value=>String(Math.floor(Number(value)/60)).padStart(2,"0")+":"+String(Number(value)%60).padStart(2,"0");
function exportPlan(plan) {
  const href=URL.createObjectURL(new Blob([JSON.stringify(plan,null,2)+"\n"],{type:"application/json"}));
  const link=document.createElement("a");
  link.href=href;
  link.download="agromax-isletme-plani-"+plan.id.slice(0,12)+".json";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(href),1000);
}
export function farmFormat(tr) {
  const simple=new Intl.NumberFormat(tr?"tr-TR":"en-GB",{maximumFractionDigits:3});
  const currency=currencyFormatter(tr?"tr-TR":"en-GB", {currency:"TRY"});
  return {
    water:value=>value==null?"—":simple.format(value/1000)+" m³",
    cash:value=>value==null?"—":currency.format(value/100),
  };
}

function Blockers({issues,tr,fieldName}) {
  if(!issues.length)return null;
  const grouped=new Map();
  for(const issue of issues){
    const key=[issue.code,issue.day,issue.field,issue.work].join("/");
    if(!grouped.has(key))grouped.set(key,issue);
  }
  return <ul className="farm-plan-blockers">
    {[...grouped].slice(0,16).map(([key,row])=><li key={key}><strong>{issueText(row.code,tr)}</strong>
      {[row.field&&fieldName(row.field),row.day,row.work].filter(Boolean).length>0&&
        <span>{[row.field&&fieldName(row.field),row.day,row.work].filter(Boolean).join(" · ")}</span>}</li>)}
  </ul>;
}

function ResourceChart({selected,caps,t,format}) {
  if(!selected.days.length)return null;
  const visible=selected.days.slice(0,18);
  const denominator=Math.max(1,caps.dailyLitres,...visible.map(day=>day.waterLitres??0));
  return <div className="farm-water-chart">
    <div className="farm-plan-section-header"><h3>{t("Günlük su yükü","Daily water load")}</h3><small>{t("Kota","Quota")} {format.water(caps.dailyLitres)}</small></div>
    {visible.map(day=><div className="farm-water-row" key={day.day}>
      <span>{day.day}</span><div className="farm-water-track">
        <i style={{width:(day.waterLitres??0)/denominator*100+"%"}} data-exceeded={day.waterLitres>caps.dailyLitres}/>
        <span style={{left:caps.dailyLitres/denominator*100+"%"}}/>
      </div><strong>{format.water(day.waterLitres)}</strong>
    </div>)}
    {selected.days.length>visible.length&&<small>{t("Diğer günler indirilen planda yer alıyor.","Remaining dates are included in the downloaded plan.")}</small>}
  </div>;
}

export default function FarmPlanReport({plan,selectedKey,onSelect,onCheck,onApprove,onRetire,onReplan,
  onNavigate,canManage,busy,check,relief,onRelief,tr}) {
  const t=(a,b)=>tr?a:b;
  const format=farmFormat(tr);
  const {result}=plan;
  const fieldName=id=>plan.fields.find(field=>field.id===id)?.title??id;
  const selected=result.exploration.candidates.find(item=>item.key===(plan.approval?.candidate??selectedKey??result.recommended));
  const shown=selected??result.stressed;
  const current=result.baseline;
  const reference=new Map(current.assignments.map(item=>[item.field,item]));
  const ordered=[...selected?.assignments??[]].sort((a,b)=>
    Number(reference.get(a.field)?.index===a.index)-Number(reference.get(b.field)?.index===b.index)||
    fieldName(a.field).localeCompare(fieldName(b.field),tr?"tr":"en"));
  const diff=(a,b)=>a==null||b==null?null:b-a;
  const compare= [
    {icon:Droplets,label:t("Kalan dönemde kullanılacak su","Water used in the remaining period"),before:current.totalWaterLitres,after:shown.totalWaterLitres,fmt:format.water},
    {icon:Landmark,label:t("Toplam plan bütçesi","Total plan budget"),before:current.totalCostMinor,after:shown.totalCostMinor,fmt:format.cash},
    {icon:CalendarDays,label:t("Ödemeler için gereken açılış nakdi","Opening cash needed for payments"),before:current.cash.requiredOpeningMinor,after:shown.cash.requiredOpeningMinor,fmt:format.cash},
  ];
  const onField=(page,row)=>onNavigate(page,row.field,{metric:"season-twin",analysis:row.run});
  return <div className="farm-plan-report">
    <div className="farm-plan-section-header">
      <div><h3>{plan.title}</h3><p>{plan.fields.length} {t("parsel","parcels")} · {t("Su kotası düşüşü","Water quota cut")} %{plan.input.reduction}
        {" · "+t("Kaynak günü","Source date")} {plan.today}</p></div>
      <div className="farm-plan-actions">
        <button className="text-button" type="button" onClick={()=>exportPlan(plan)}><ArrowDownToLine size={16}/>{t("Planı indir","Download plan")}</button>
        <button className="secondary" type="button" disabled={busy} onClick={onCheck}>{t("Güncel durumu denetle","Check current conditions")}</button>
        {onReplan&&<button className="text-button" type="button" onClick={onReplan}>{t("Bu planla yeni inceleme","Start a new review from this plan")}</button>}
      </div>
    </div>
    {check&&<div className="farm-plan-alert" role="status">
      <strong>{({
        feasible:t("Seçenek güncel kısıtları karşılıyor.","The choice meets current constraints."),
        outdated:t("Kaynaklar değişti. Onaydan önce hesap yenilenmeli.","Sources changed. Recalculate before approval."),
        blocked:t("Güncel veride açık engeller var.","Current conditions contain blockers."),
        no_candidate:t("Onaylanabilir birleşim bulunmadı.","No combination is available for approval."),
        retired:t("Bu plan arşivde.","This plan is archived."),
      })[check.state]}</strong>
      <Blockers issues={check.issues} {...{tr,fieldName}}/>
    </div>}
    <div className="farm-plan-metrics">
      {compare.map(({icon:Icon,label,before,after,fmt})=><article key={label}><Icon size={19}/><span>{label}</span>
        <strong>{fmt(after)}</strong><small>{t("Mevcut","Current")} {fmt(before)} · {t("Fark","Change")} {fmt(diff(before,after))}</small>
      </article>)}
    </div>
    <div className="farm-plan-section-header">
      <div><h3>{t("Kota düşünce mevcut plan","Current plan under the reduced quota")}</h3>
        <p>{result.stressed.feasible?t("Mevcut plan sınırlar içinde kalıyor.","The current plan stays within the limits."):
          t("Mevcut planın önündeki engeller","Constraints blocking the current plan")}</p></div>
      <span className="farm-plan-chip">{format.water(result.baselineCaps.dailyLitres)} → {format.water(result.crisisCaps.dailyLitres)}</span>
    </div>
    <Blockers issues={result.stressed.issues} {...{tr,fieldName}}/>
    <div className="farm-plan-section-header">
      <div><h3>{t("Uygulanabilir seçenekler","Feasible alternatives")}</h3>
        <p>{result.exploration.nodes} {t("arama adımı","search steps")} · {result.exploration.feasible} {t("uygun birleşim bulundu","feasible combinations found")}</p>
      </div>
      {!!plan.approval&&<span className="farm-plan-chip">{stateText(plan.state,tr)}</span>}
    </div>
    {plan.approval?.replaces&&<p>{t("Önceki plan arşivlendi. Kapanan eski taslak","Previous plan archived. Old drafts closed")} {plan.approval.replaces.closedDrafts.length}
      {" · "+t("Korunan rezervasyon","Retained bookings")+" "+plan.approval.reused.length}</p>}
    {result.exploration.truncated&&<p className="farm-plan-alert">{t("Arama hesap sınırında durdu. Uygun bulunan seçenekler doğrulandı ve taranmayan birleşimler var.",
      "The search reached its computation limit. Displayed choices passed the checks and some combinations remain unexplored.")}</p>}
    {!selected&&<p className="farm-plan-alert">{t("Mevcut girdilerle uygun birleşim bulunmadı. Kısıtları ve aşağıdaki eşikleri incele.",
      "No feasible combination was found with these inputs. Review the constraints and thresholds below.")}</p>}
    {!selected&&<div className="farm-plan-actions">
      <button className="secondary" type="button" disabled={busy} onClick={onRelief}>{t("Hangi sınır değişirse plan mümkün olur?","Which limit needs to change?")}</button>
    </div>}
    {relief&&<section className="farm-plan-detail">
      <h3>{t("Tek kısıtı gevşetme","Relaxing one constraint at a time")}</h3>
      <p>{t("Diğer sınırlar sabit tutulur. Sonuç kayıtlı seçeneklerin kapsamına bağlıdır.","Other limits stay fixed. Results cover the saved choices.")}</p>
      <div className="farm-plan-grid-table">{relief.rows.map(row=>{
        const labels={
          dailyLitres:[t("Günlük su kotası","Daily water quota"),format.water],
          seasonLitres:[t("Kalan dönem su kotası","Remaining water quota"),format.water],
          workMinutes:[t("Günlük ekip süresi","Daily crew time"),value=>value+" "+t("dk","min")],
          budgetMinor:[t("Toplam bütçe","Total budget"),format.cash],
          openingMinor:[t("Açılış nakdi","Opening cash"),format.cash],
        };
        const [label,formatter]=labels[row.axis];
        return <article key={row.axis}><strong>{label}</strong>
          <p>{row.required===null?t("Bu eksende yeterli bir değişiklik bulunmadı.","No sufficient change was found on this axis."):
            t("Gereken ek kaynak","Additional amount needed")+" "+formatter(row.extra)}</p>
          {!row.exact&&<small>{t("Arama kısmi. Daha düşük bir eşik olabilir.","Partial search. A lower threshold may exist.")}</small>}
          {!!row.blockers.length&&<small>{row.blockers.map(code=>issueText(code,tr)).join(" · ")}</small>}
        </article>;
      })}</div>
    </section>}
    {result.exploration.candidates.length>0&&<div className="farm-plan-alternatives">
      {(plan.approval?result.exploration.candidates.filter(item=>item.key===plan.approval.candidate):result.exploration.candidates).map((item,index)=>
        <button type="button" key={item.key} className="farm-plan-choice" aria-pressed={selected?.key===item.key} onClick={()=>onSelect(item.key)}>
          <strong>{item.key===result.recommended?t("Öne çıkan seçenek","Leading choice"):t("Seçenek","Option")+" "+(index+1)}</strong>
          <span>{format.water(item.totalWaterLitres)} · {format.cash(item.totalCostMinor)}</span>
          <small>{item.newWork.length} {t("yeni iş","new jobs")} · {item.reused.length} {t("korunan rezervasyon","bookings retained")}</small>
        </button>)}
    </div>}
    <ResourceChart selected={shown} caps={result.crisisCaps} {...{t,format}}/>
    {selected&&<>
      <details className="farm-plan-detail" open><summary><ListChecks size={17}/>{t("Parsel kararları ve değişen işler","Parcel choices and affected work")}</summary>
        <div className="farm-plan-grid-table">
          {ordered.map(item=>{
            const before=reference.get(item.field);
            const work=selected.newWork.filter(row=>row.field===item.field);
            return <article key={item.field}>
              <div><strong>{fieldName(item.field)}</strong><span>{strategyLabel(item.strategy,tr)}</span></div>
              <p>{before?.index!==item.index?before?.title+" → ":""}{item.title}</p>
              {!!work.length&&<small>{work.map(row=>row.day+" "+hour(row.start)+" · "+row.title).join(" / ")}</small>}
              <button type="button" className="text-button" onClick={()=>onField("twin",item)}>{t("Koşumu aç","Open run")}<ArrowUpRight size={14}/></button>
            </article>;
          })}
        </div>
      </details>
      {selected.key===result.recommended&&result.delta&&<details className="farm-plan-detail">
        <summary>{t("Kaldırılan ve eklenen iş kalemleri","Removed and added work")} · {result.delta.removed.length+result.delta.added.length}</summary>
        <div className="farm-plan-two-col">{[result.delta.removed,result.delta.added].map((list,index)=><div key={index}>
          <strong>{index?t("Eklenen işler","Added work"):t("Kaldırılan plan işleri","Removed plan work")}</strong>
          {list.slice(0,40).map(row=><p key={[row.field,row.option,row.activity].join("/")}>{fieldName(row.field)} · {row.title} · {row.day} {hour(row.start)}</p>)}
          {list.length>40&&<small>{t("Tam liste indirilen planda.","Full list in the downloaded plan.")}</small>}
        </div>)}</div>
      </details>}
    </>}
    <details className="farm-plan-detail"><summary>{t("Kısmi uygulama, bekleme ve yedek plan eşikleri","Thresholds for partial, wait and fallback choices")}</summary>
      <p>{t("Diğer parseller öne çıkan birleşimde sabitken bir parselde seçeneği değiştirmenin gerektirdiği suyu ve nakdi gösterir.",
        "Shows the water and cash needed to change one parcel while keeping the rest on the leading combination.")}</p>
      {!result.recommended&&<p>{t("Uygun birleşim oluşmadığı için diğer parseller mevcut planlarında sabit tutuldu.","With no feasible combination found, other parcels stay on their current plans for this comparison.")}</p>}
      <div className="farm-plan-grid-table">{result.thresholds.map(row=><article key={row.field+":"+row.index}>
        <div><strong>{fieldName(row.field)}</strong><span>{strategyLabel(row.strategy,tr)}</span></div>
        <p>{t("Günlük kota gereği","Daily quota needed")} {format.water(row.dailyRequiredLitres)} · {t("Nakit","Cash")} {format.cash(row.openingRequiredMinor)}</p>
        {row.nextWork&&<small>{t("İlk kayıtlı iş","First scheduled work")} {row.nextWork.replace("T"," ")}</small>}
        {!!row.blockers.length&&<small>{row.blockers.map(item=>issueText(item,tr)).join(" · ")}</small>}
      </article>)}</div>
    </details>
    <details className="farm-plan-detail"><summary>{t("Tarihli nakit akışı ve hesap varsayımları","Dated cash flow and assumptions")}</summary>
      <p>{t("Hasat geliri kayıtlı orta senaryodan gelir. Aynı günkü ödemeler, varsayılan tahsilattan önce karşılanır.",
        "Harvest income uses the saved middle estimate. Same-day payments are funded before assumed receipts.")}</p>
      <p>{t("Beklenen hasat marjı","Estimated harvest margin")} {format.cash(shown.estimatedMarginMinor)}</p>
      {shown.cash.days.slice(0,30).map(row=><p key={row.day}>{row.day} · {t("Ödeme","Payment")} {format.cash(row.outflow)}
        {" · "+t("Tahsilat","Receipt")+" "+format.cash(row.inflow)+" · "+t("Gün sonu","Closing")+" "+format.cash(row.closingMinor)}</p>)}
    </details>
    {plan.operations.length>0&&<details className="farm-plan-detail" open><summary>{t("Saha’ya bağlanan işler","Linked fieldwork")} · {plan.operations.length}</summary>
      <div className="farm-plan-grid-table">{plan.operations.map(row=><article key={row.id}>
        <div><strong>{row.title}</strong><span>{stateText(row.state,tr)}</span></div>
        <p>{fieldName(row.field)} · {row.day} {hour(row.start)}</p>
        <button type="button" className="text-button" onClick={()=>onNavigate("tasks",row.field,{metric:"memory-operation",analysis:row.id})}>
          {t("Saha işini aç","Open fieldwork")}<ArrowUpRight size={14}/></button>
      </article>)}</div>
    </details>}
    {canManage&&plan.state==="draft"&&selected&&<button className="primary" type="button" disabled={busy} onClick={()=>onApprove(selected.key)}>
      {t("Seçeneği onayla ve Saha taslaklarını aç","Approve choice and create fieldwork drafts")}</button>}
    {canManage&&plan.state==="approved"&&<button className="secondary" type="button" disabled={busy} onClick={onRetire}>
      {t("Açık işler tamamlandıysa planı arşivle","Archive the plan after open jobs are settled")}</button>}
    {plan.state==="approved"&&<details className="farm-plan-detail">
      <summary>{t("Bu planı sahada değerlendir","Evaluate this plan in the field")}</summary>
      <div className="farm-plan-actions">{plan.fields.map(field=><button type="button" key={field.id} className="secondary"
        onClick={()=>onNavigate("economics",field.id,{metric:"field-evidence",priorAnalysis:plan.id})}>{field.title}</button>)}</div>
    </details>}
  </div>;
}
