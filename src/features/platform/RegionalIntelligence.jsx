import { Satellite, ClipboardCheck, Sprout, ShieldCheck as PrivacyShield } from "lucide-react";
import {canShowDesktopDemoArchive} from "./desktopDemoArchive.js";
import { useEffect,useState } from "react";
import { api } from "../../api";
import { getLocale } from "../../i18n/locale";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import "./regional-intelligence.css";

const t=(tr,en)=>getLocale()==="tr"?tr:en;
const settings="v1/regional-intelligence/consent";
const endpoint=id=>"v1/fields/"+id+"/regional-intelligence";
const soils={sand:["Kumlu","Sandy"],loam:["Tınlı","Loamy"],clay:["Killi","Clay"]};
const stages={establishment:["Çıkış ve yerleşme","Establishment"],vegetative:["Vejetatif","Vegetative"],
  reproductive:["Üreme dönemi","Reproductive"],late:["Sezon sonu","Late season"]};
const value=(input,labels)=>labels[input]?t(...labels[input]):"—";
const percent=n=>n==null?"—":new Intl.NumberFormat(getLocale(),{style:"percent",maximumFractionDigits:1}).format(n);
const days=n=>n==null?"—":new Intl.NumberFormat(getLocale(),{maximumFractionDigits:1}).format(n);
const message=()=>t("Benzer koşullardaki tarlalarda su stresi doğrulandı. Bu hafta kök bölgesi nemini kontrol et.",
  "Water stress was verified in comparable fields. Check root-zone moisture this week.");

function useRegional(path,revision){
  const [view,setView]=useState(null);
  useEffect(()=>{
    if(!path)return;
    const controller=new AbortController();
    api(path,undefined,"GET",{signal:controller.signal}).then(data=>{
      if(!controller.signal.aborted)setView({path,data});
    }).catch(error=>{
      if(!controller.signal.aborted)setView({path,error:error.message});
    });
    return ()=>controller.abort();
  },[path,revision]);
  return view?.path===path?view:null;
}

export function RegionalEvidence({fieldId,onNavigate,compact=false}){
  const revision=useWorkspaceSync();
  const view=useRegional(fieldId?endpoint(fieldId):null,revision);
  const data=view?.data;
  if(!data?.alert&&(!data?.cluster||compact))return null;
  return <section className="regional-panel" aria-label={t("Bölgesel bulgu","Regional finding")}>
    <h3>{t("Bölgesel bulgu","Regional finding")}</h3>
    {data.alert&&<p><strong>{message()}</strong></p>}
    <p>{t("Bağımsız işletme aralığı","Independent farm band")} · {data.cluster?.businessBand}</p>
    <button type="button" className="secondary" onClick={()=>onNavigate("regional-intelligence",fieldId)}>
      {t("Eşleşme dayanağını aç","Open match evidence")}</button>
  </section>;
}

function Score({report}){
  const states={needs_data:t("Bağımsız sınama verisi bekleniyor","Waiting for independent validation data"),
    suppressed:t("Yayın eşiği geçilmedi","Publication gate not met"),eligible:t("Yayın eşiği geçildi","Publication gate met")};
  return <section className="regional-panel">
    <h2>{t("Uyarı isabeti ve yayın durumu","Alert accuracy and publication")}</h2>
    <p role="status">{report?states[report.state]:t("Değerlendirme için önce uygun parsel kaydı gerekli.","Register an eligible parcel to view evaluation.")}</p>
    {report?.metrics&&<>
      <p>{report.farms} {t("bağımsız çiftlik","independent farms")} · {report.seasons} {t("sezon","seasons")} · {report.pairs} {t("sınama","checks")}</p>
      <div className="regional-table"><table>
        <thead><tr><th>{t("Yöntem","Method")}</th><th>{t("Doğru uyarı","True alert")}</th><th>{t("Yanlış uyarı","False alert")}</th><th>{t("Yanlış alarm oranı","False-positive rate")}</th><th>{t("Ölçümden önce","Before measurement")}</th></tr></thead>
        <tbody>{[["local",t("Parsel geçmişi ve fizik","Parcel data and physics")],["regional",t("Bölgesel sinyal ekli","With regional signal")]].map(([key,label])=>{
          const row=report.metrics[key];
          return <tr key={key}><th scope="row">{label}</th><td>{row.tp}</td><td>{row.fp}</td>
            <td>{percent(row.falseAlarm)}</td><td>{days(row.daysAhead)} {t("gün","days")}</td></tr>;
        })}</tbody>
      </table></div>
      <p>{t("Bölgesel sinyalle ek yakalanan","Additional events detected")} · {report.additionalHits}
        {" · "}{t("Ölçüme kalan ortalama süre","Mean lead to measurement")} {days(report.daysAheadOnAdditionalHits)} {t("gün","days")}</p>
      <p>{t("Her iki yöntemin yakaladığı olaylarda yerel yönteme göre kazanılan süre","Lead over local method for events detected by both")} · {days(report.meanDaysEarlierThanLocal)} {t("gün","days")}</p>
      {report.bySoil.length>0&&<ul>{report.bySoil.map(row=><li key={row.soil}>{value(row.soil,soils)} ·
        {" "}{t("Yerel","Local")} {percent(row.localFalseAlarm)} / {t("Bölgesel","Regional")} {percent(row.regionalFalseAlarm)}</li>)}</ul>}
    </>}
  </section>;
}
function Cluster({data}){
  const cluster=data?.cluster;
  return <section className="regional-panel"><h2>{t("Aktif eşleşen küme","Active matched cohort")}</h2>
    {data?.alert&&<p className="regional-alert" role="status">{message()}</p>}
    {data?.case&&<dl className="regional-facts">
      <div><dt>{t("Ürün ve dönem","Crop and stage")}</dt><dd>{t("Kışlık buğday","Winter wheat")} · {value(data.case.profile.stage,stages)}</dd></div>
      <div><dt>{t("Toprak","Soil")}</dt><dd>{value(data.case.profile.soil,soils)}</dd></div>
      <div><dt>{t("Son hafta yağış, ısı ve sulama","Recent rain, heat and irrigation")}</dt><dd>
        {value(data.case.profile.rain,{dry:["Düşük yağış","Low rain"],moderate:["Orta yağış","Moderate rain"],wet:["Yüksek yağış","High rain"]})} ·{" "}
        {value(data.case.profile.heat,{cool:["Serin","Cool"],mild:["Ilıman","Mild"],warm:["Sıcak","Warm"]})} ·{" "}
        {value(data.case.profile.irrigation,{none:["Kayıtlı sıfır sulama","Recorded zero irrigation"],light:["Düşük sulama","Low irrigation"],substantial:["Yüksek sulama","High irrigation"]})}</dd></div>
    </dl>}
    {cluster?<><p>{t("İşletme sayısı aralığı","Farm count band")} · {cluster.businessBand} · {cluster.window.from} – {cluster.window.until}</p>
      <div className="regional-source-network">{[["satellite","Uydu","Satellite",Satellite],["measurement","Saha ölçümü","Field measurement",Sprout],
        ["engineer","Mühendis doğrulaması","Engineer review",ClipboardCheck]].map(([key,tr,en,Icon])=><article key={key}>
        <Icon size={26}/><span>{t(tr,en)}</span><strong>{cluster.sources[key]||t("Gizlilik eşiği","Privacy threshold")}</strong></article>)}
        <div className="regional-privacy-confirmation"><PrivacyShield size={22}/>{t("Anonim küme · İşletme kimliği paylaşılmaz","Anonymous cohort · No identity sharing")}</div></div></>:
      <div className="regional-private-empty"><PrivacyShield size={35}/><p>{t("Bu parsel için yayımlanabilir eşleşme bulunmuyor.","There is no publishable match for this parcel.")}</p></div>}
  </section>;
}
export default function RegionalIntelligence({fields,location,onNavigate}){
  const options=fields.filter(field=>field.geometry&&(!field.demo || canShowDesktopDemoArchive()));
  const field=options.find(item=>item.id===location.field)??(!location.field?options[0]:null);
  const version=useWorkspaceSync();
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const config=useRegional(settings,version);
  const overview=useRegional(config?.data?.consent.allowed?"v1/regional-intelligence":null,version);
  const model=useRegional(field&&config?.data?.consent.allowed?endpoint(field.id):null,version);
  const data=model?.data,share=config?.data?.consent,manage=config?.data?.manage;
  async function submit(path,body){
    setError("");setBusy(true);
    try {await api(path,body,"POST");}catch(error){setError(error.message);}finally{setBusy(false);}
  }
  return <div className="regional-desk" data-regional-workspace>
    <header className="regional-hero"><div><h1>{t("Bölgesel Tarım Zekâsı","Regional Crop Intelligence")}</h1>
      <p>{t("Benzer tarlalardan gelen doğrulanmış su stresi kanıtını kendi parselin için değerlendir.",
        "Use verified water stress evidence from comparable fields for your parcel.")}</p></div>
      <label>{t("Parsel","Parcel")}<select value={field?.id??""} onChange={event=>onNavigate("regional-intelligence",event.target.value)}>
        {!field&&<option value="">{t("Parsel seç","Select a parcel")}</option>}{options.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label></header>
    <section className="regional-panel">
      <h2>{t("İşletme paylaşım izni","Farm sharing consent")}</h2>
      {!config&&<p role="status">{t("İzin durumu yükleniyor…","Loading consent…")}</p>}
      {share&&<p>{share.allowed?t("Paylaşım açık","Sharing enabled"):t("Paylaşım kapalı","Sharing disabled")}</p>}
      {manage&&share&&(share.allowed?<button type="button" className="secondary" disabled={busy} onClick={()=>submit(settings,{allowed:false,expected:share.version})}>{t("İzni geri çek","Withdraw consent")}</button>:
        <form className="regional-form" onSubmit={event=>{event.preventDefault();void submit(settings,{allowed:true,expected:share.version});}}>
          <label><input required type="checkbox"/> {t("Bu işletmenin onaylı parsel kanıtlarının toplu bölgesel değerlendirmede kullanılmasına izin veriyorum.",
            "I consent to aggregate use of this farm's verified parcel evidence.")}</label>
          <button className="primary" disabled={busy}>{t("Paylaşımı aç","Enable sharing")}</button></form>)}
    </section>
    {(error||config?.error||model?.error)&&<p role="alert">{error||config?.error||model?.error}</p>}
    {share?.allowed&&<section className="regional-panel" aria-label={t("İşletmenin aktif eşleşmeleri","Farm active matches")}>
      <h2>{t("İşletmenin aktif eşleşmeleri","Farm active matches")}</h2>
      {overview?.error?<p role="alert">{overview.error}</p>:overview?.data?.items.length?<ul>{overview.data.items.map(item=>
        <li key={item.field}><button className="text-button" type="button" onClick={()=>onNavigate("regional-intelligence",item.field)}>{item.name}</button>
          {" · "}{item.summary.businessBand} {t("işletme","farms")}{item.alert&&" · "+t("Erken uyarı","Early alert")}</li>)}</ul>:
        <p>{overview?t("Gizlilik eşiğini karşılayan aktif eşleşme yok.","No active match meets the privacy threshold."):
          t("Eşleşmeler yükleniyor…","Loading matches…")}</p>}
      {overview?.data?.truncated&&<p>{t("İlk 200 güncel parsel kaydı tarandı. Ayrıntı için parsel seç.","The first 200 current parcel records were scanned. Select a parcel for details.")}</p>}
    </section>}
    {share?.allowed&&field&&<>
      <div className="regional-two"><Cluster {...{data}}/><Score report={data?.report}/></div>
      {manage&&<section className="regional-panel" key={field.id}>
        <h2>{t("Parsel kanıtı ve saha doğrulaması","Parcel evidence and field review")}</h2>
        <form className="regional-form" onSubmit={event=>{
          event.preventDefault();const record=new FormData(event.currentTarget);
          void submit(endpoint(field.id)+"/enroll",{soil:record.get("soil"),soilSource:record.get("soilSource")});
        }}>
          <label>{t("Toprak sınıfı","Soil class")}<select name="soil" required defaultValue="">
            <option value="">{t("Seç","Select")}</option>{Object.entries(soils).map(([key,label])=><option key={key} value={key}>{t(...label)}</option>)}
          </select></label>
          <label>{t("Toprak sınıfı kaynağı","Soil class source")}<input name="soilSource" required minLength={4} maxLength={160}/></label>
          <button className="primary" disabled={busy}>{t("Güncel pilot hesabını kaydet","Register current pilot assessment")}</button>
        </form>
        {!!data?.pending?.length&&<form className="regional-form" onSubmit={event=>{
          event.preventDefault();const record=new FormData(event.currentTarget);
          void submit(endpoint(field.id)+"/review",{id:record.get("caseId"),reviewer:record.get("reviewer"),note:record.get("note"),accepted:true});
        }}>
          <label>{t("Doğrulanacak kayıt","Assessment to verify")}<select name="caseId">{data.pending.map(item=>
            <option key={item.id} value={item.id}>{new Date(item.enrolledAt).toLocaleString(getLocale())}</option>)}</select></label>
          <label>{t("Doğrulayan ziraat mühendisi","Reviewing agronomist")}<input name="reviewer" required minLength={3} maxLength={120}/></label>
          <label>{t("Saha doğrulama notu","Review note")}<input name="note" required minLength={5} maxLength={1000}/></label>
          <label><input type="checkbox" required/> {t("Eşleşen üç günlük kök bölgesi ölçümünü ve yöntemini kontrol ettim.","I reviewed the matched three-day root-zone measurement and method.")}</label>
          <button className="primary" disabled={busy}>{t("Saha sonucunu doğrula","Verify field outcome")}</button>
        </form>}
        {data?.case?.outcome&&<p>{data.case.outcome.day} · {data.case.outcome.state==="confirmed"?t("Su stresi doğrulandı","Water stress confirmed"):t("Su stresi doğrulanmadı","Water stress cleared")}</p>}
      </section>}
      <section className="regional-panel"><h2>{t("Parselin erken uyarı geçmişi","Parcel early-alert history")}</h2>
        {data?.history?.length?<ul>{data.history.map(row=><li key={row.id}>{row.notice.week} · {
          !row.outcome?t("Saha doğrulaması bekleniyor","Waiting for field review"):
            row.outcome.state==="confirmed"?t("İsabetli uyarı","Confirmed alert"):t("Yanlış uyarı","False alert")}</li>)}</ul>:
          <p>{t("Bu parselde kaydedilmiş bölgesel uyarı yok.","This parcel has no recorded regional alerts.")}</p>}
      </section>
    </>}
  </div>;
}
