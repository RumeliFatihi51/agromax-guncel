
import { useEffect, useState } from "react";
import { api } from "../../../api";
import { kindLabel } from "./format";
import BacktestDiagnostics from "../BacktestDiagnostics";
import ModelQueue from "./ModelQueue";

export default function StudyModels({endpoint,t,format,field,today,onNavigate}) {
  const [state,setState]=useState({loading:true});
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    api(endpoint+"/models",undefined,"GET",{signal:controller.signal})
      .then(result=>!controller.signal.aborted&&setState({models:result.models}))
      .catch(error=>!controller.signal.aborted&&setState({error:error.message}));
    return ()=>controller.abort();
  },[endpoint,revision]);
  const evaluation=state.models?.evaluations??[];
  return <section className="field-study-card">
    <h2>{t("Bağımsız model sınaması","Independent model validation")}</h2>
    <p>{t("Fiziksel model, son durumu sabit tutan referans ve öğrenen aday aynı ölçüm günlerindeki hatayla kıyaslanır. Aday gölge modunda kalır.",
      "Compare the physical model, last-observation reference and learning candidate on the same observation dates. The candidate remains in shadow mode.")}</p>
    {state.loading&&<p role="status">{t("Sınamalar okunuyor…","Loading validation runs…")}</p>}
    {state.error&&<p role="alert">{state.error}</p>}
    {!state.loading&&!state.error&&!evaluation.length&&<p>{t("Kayıtlı su modeli sınaması bulunmuyor.","No saved water model validation runs.")}</p>}
    <p>{t("Yeni sınamayı Araştırma’da, su pilotunun model değerlendirme bölümünden başlatabilirsin.",
      "Start a new run in Research, under water pilot model evaluation.")}</p>
    <div className="field-study-actions">
      <button type="button" className="secondary" onClick={()=>onNavigate("terra-brain",field)}>
        {t("Araştırma’yı aç","Open Research")}
      </button>
      <button type="button" className="secondary" onClick={()=>setRevision(value=>value+1)}>
        {t("İş durumunu yenile","Refresh job status")}
      </button>
    </div>
    {state.models?.diagnosticsEnabled&&today&&<ModelQueue {...{field,t,today}} onQueued={()=>setRevision(value=>value+1)}/>}
    <div className="field-study-models">
      {evaluation.map(run=><details key={run.id} open={run===evaluation[0]}>
        <summary>{kindLabel(run.state,t)} · {format.when(run.endedAt)} · {run.id.slice(0,10)}</summary>
        <p>{[run.method,run.synthetic&&kindLabel("fixture",t),run.truncated&&t("Hesap sınırına ulaşıldı","Input search was bounded")].filter(Boolean).join(" · ")}</p>
        {run.evaluations.map(row=><article key={row.horizon} className="field-study-subsection">
          <h3>{row.horizon} {t("gün","days")} · {kindLabel(row.state,t)}</h3>
          <p>{row.fieldSeasons} {t("parsel-sezon","field-seasons")} · {row.testGroups} {t("coğrafi grup","geographic groups")} · {row.testSeasons} {t("sezon","seasons")}</p>
          <p>{t("Eğitim / kalibrasyon / aralık","Training / calibration / interval")} · {row.trainCount} / {row.calibrationCount} / {row.intervalCount}</p>
          <div className="field-study-table">
            <table>
              <caption>{t("Bağımsız testte eşleşen ölçümlerin hatası","Error on matched independent observations")}</caption>
              <thead><tr>
                <th scope="col">{t("Yöntem","Method")}</th>
                <th scope="col">MAE (mm)</th>
                <th scope="col">{t("Yanlılık (mm)","Bias (mm)")}</th>
                <th scope="col">{t("Örnek","Samples")}</th>
              </tr></thead>
              <tbody>{[[t("Fiziksel model","Physical model"),row.physical],[t("Sabit referans","Persistence"),row.persistence],
                [t("Öğrenen aday","Learning candidate"),row.candidate]].map(([title,scores])=><tr key={title}>
                <th scope="row">{title}</th><td>{format.num(scores?.maeMm)}</td>
                <td>{format.signed(scores?.biasMm)}</td><td>{format.num(scores?.count)}</td>
              </tr>)}</tbody>
            </table>
          </div>
          {row.interval&&<p>{t("Nominal aralık ve bağımsız kapsama","Nominal interval and independent coverage")} · {format.num(row.interval.nominal*100," %")} / {format.num(row.interval.independentCoverage==null?null:row.interval.independentCoverage*100," %")}</p>}
          {row.bySeason.length>0&&<details>
            <summary>{t("Sezon ve bölge kırılımı","By season and region")}</summary>
            <ul className="field-study-history">
              {[...row.bySeason.map(item=>({...item,group:item.season})),...row.byGeography.map(item=>({...item,group:item.block}))].map(item=>
                <li key={item.group}><strong>{item.group}</strong> · {t("Fiziksel/aday MAE","Physical/candidate MAE")} {format.num(item.physical.maeMm," mm")} / {format.num(item.candidate?.maeMm," mm")}</li>)}
            </ul>
          </details>}
        </article>)}
        {state.models?.diagnosticsEnabled&&run.evaluations.length>0&&<BacktestDiagnostics
          modelId={run.id} horizons={run.evaluations} onField={id=>onNavigate("intelligence",id)}/>}
      </details>)}
    </div>
  </section>;
}
