import { useState } from "react";
import { api } from "../../../api";
import { Download, Microscope, Sprout } from "lucide-react";
import { Field, Metric, Notice, Panel, SectionDisclosure, Status } from "./forms";
import { dayOffset,dayRange,downloadFile,localDate,money,quantity,query } from "./presentation";
import { useEconomyQuery } from "./useEconomyQuery";

const missing={
  water_evidence_missing_or_revised:"Sulama kaynağı eksik veya farklı sürümde",
  root_measurement_missing:"Aynı gün için tam kök profili eksik",
  daily_water_budget_missing:"Eşleşen günlük su bütçesi eksik",
  incomplete_costs:"Gider kalemleri kısmi",
};
function Observations({ report }) {
  if(!report.applications.length)return <Notice>Bu dönemde incelenebilecek kaydedilmiş sulama yok.</Notice>;
  return <ol className="econ-review-list">
    {report.applications.map(item=><li key={item.application}>
      <div className="econ-row">
        <div><strong>{localDate(item.observedOn)}</strong><p>Plan günü {localDate(item.scheduledOn)}</p></div>
        <Status tone={item.review.eligibleForMatchedError?"green":"amber"}>{item.review.eligibleForMatchedError?"Ölçüm eşleşti":"Veri gerekli"}</Status>
      </div>
      <dl className="econ-metrics econ-metrics-3">
        <Metric label="Doğrulanan brüt uygulama" value={quantity(item.dose?.depthMm,"mm")}/>
        <Metric label="Eşleşen kök ölçümü" value={item.model.root.length}/>
        <Metric label="Tam maliyet" value={money(item.cost.minor)}/>
      </dl>
      {item.review.reasons.length>0&&<ul className="econ-plain-list">{item.review.reasons.map(key=><li key={key}>{missing[key]}</li>)}</ul>}
      {item.model.root.length>0&&<SectionDisclosure label="Ölçüm ve model farkı">
        <ul className="econ-source-list">{item.model.root.map(row=><li key={row.id}>
          <strong>{quantity(row.observedDeficitMm,"mm")} ölçüm · {quantity(row.modelDeficitMm,"mm")} model</strong>
          <small>{quantity(row.modelErrorMm,"mm")} fark · {row.sampleCount} örnek · {quantity(row.rootDepthCm,"cm")} derinlik</small><code>{row.id}</code>
        </li>)}</ul>
      </SectionDisclosure>}
    </li>)}
  </ol>;
}

function TrialDataExport({ endpoint, scope, range, report }) {
  const [state,setState]=useState({loading:false,error:"",saved:""});
  async function download() {
    setState({loading:true,error:"",saved:""});
    try {
      const response=await api(endpoint+"/profile-trials"+query({...scope,...range}));
      const document=response.evidence;
      if(document.review.id!==report.digest) {
        setState({loading:false,error:"Ölçüm sürümleri değişti. İncelemeyi yeniden aç.",saved:""});
        return;
      }
      downloadFile("agromax-model-sinama-"+scope.season+".json",document);
      setState({loading:false,error:"",saved:document.samples.length+" tarihli örnek dışa aktarıldı."});
    } catch(error) {
      setState({loading:false,error:error.message,saved:""});
    }
  }
  return <div className="econ-stack">
    <button className="econ-button" type="button" onClick={download} disabled={state.loading||!report.summary.alignedApplications}>
      <Download size={16}/> Model sınaması örneklerini indir</button>
    {!report.summary.alignedApplications&&<small>Aynı gün ve kök derinliğinde eşleşen bir su uygulaması ve ölçüm gerekli.</small>}
    {state.error&&<Notice variant="error">{state.error}</Notice>}
    {state.saved&&<Notice variant="success">{state.saved}</Notice>}
  </div>;
}

export default function EvidenceReview({ endpoint,scope,today,revision }) {
  const [show,setShow]=useState(false);
  const [range,setRange]=useState(()=>({from:dayOffset(today,-30),through:today}));
  const valid=range.from&&range.through&&range.from<=range.through;
  const data=useEconomyQuery(show&&valid?endpoint+"/profile-review"+query({...scope,...range}):null,revision);
  const report=data.value?.profileReport;
  return <Panel title="Ürün için ölçüm dosyası" subtitle="Gözlenen sulama, gün sonu kök profili ve kaynak sürümlerini aynı örnekte incele."
    icon={Sprout} action={<button className="econ-button" type="button" onClick={()=>setShow(value=>!value)}>
      <Microscope size={16}/>{show?"İncelemeyi kapat":"Kayıtları incele"}</button>}>
    {show&&<>
      <div className="econ-form-grid">
        <Field label="İnceleme başlangıcı"><input type="date" value={range.from} max={range.through}
          onChange={event=>setRange(value=>({...value,from:event.target.value}))}/></Field>
        <Field label="İnceleme sonu"><input type="date" value={range.through} min={range.from}
          onChange={event=>setRange(value=>({...value,through:event.target.value}))}/></Field>
      </div>
      {data.loading&&<p role="status">Ürün gözlemleri alınıyor…</p>}
      {data.error&&<Notice variant="error">{data.error.message}</Notice>}
      {report&&<>
        <dl className="econ-metrics econ-metrics-4">
          <Metric label="Saha uygulaması" value={report.summary.applications} caption={dayRange(report.window.from,report.window.through)}/>
          <Metric label="Modele eşlenen uygulama" value={report.summary.alignedApplications} tone="green"/>
          <Metric label="Tam maliyet kaydı" value={report.summary.monetaryComparisons}/>
          <Metric label="Ürün profili" value={report.profile.label} caption="Kayıt kapsamı"/>
        </dl>
        <Observations {...{report}}/>
        <Notice>Bu paket bir bölge ve sezonu kapsar. Ürün modelini değerlendirmek için bağımsız tarlalardan ve sezonlardan ölçümler gerekir.</Notice>
        <button className="econ-button" type="button" onClick={()=>downloadFile("agromax-urun-verisi-"+scope.season+".json",report)}>
          <Download size={16}/> Ürün ölçüm dosyasını indir</button>
        <TrialDataExport key={report.digest} {...{endpoint,scope,range,report}}/>
      </>}
    </>}
  </Panel>;
}
