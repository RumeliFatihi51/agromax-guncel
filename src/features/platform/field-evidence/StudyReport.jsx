
import { Download, FileCheck2, TrendingUp } from "lucide-react";
import { downloadReport, kindLabel } from "./format";
import StudyRootIntake from "./StudyRootIntake";
import ReportChanges from "./ReportChanges";

function Metric({title,value,description}) {
  return <article className="field-study-metric">
    <span>{title}</span>
    <strong>{value}</strong>
    {description&&<small>{description}</small>}
  </article>;
}

function PlanActuals({value,t,format,onNavigate,field}) {
  if(!value)return null;
  const water=(n)=>format.num(n==null?null:n/1000," m³");
  const cash=(n)=>format.num(n==null?null:n/100," ₺");
  return <section className="field-study-subsection">
    <h3>{t("İşletme planı ve gerçekleşen işler","Farm plan and actual work")}</h3>
    <p>{value.through} · {value.pendingFuture} {t("ileri tarihli iş","future jobs")}</p>
    <div className="field-study-metrics">
      <Metric title={t("Planlanan su","Planned water")} value={water(value.waterTargetLitres)}/>
      <Metric title={t("Gerçekleşen su","Actual water")} value={water(value.waterActualLitres)}
        description={t("Fark","Difference")+" "+format.signed(value.waterDeltaLitres==null?null:value.waterDeltaLitres/1000," m³")}/>
      <Metric title={t("Planlanan iş gideri","Planned work cost")} value={cash(value.costTargetMinor)}/>
      <Metric title={t("Gerçekleşen gider","Actual work cost")} value={cash(value.costActualMinor)}
        description={t("Fark","Difference")+" "+format.signed(value.costDeltaMinor==null?null:value.costDeltaMinor/100," ₺")}/>
    </div>
    {value.rows.length>0&&<div className="field-study-table">
      <table>
        <caption>{t("Bu tarihe kadar planlanan işler","Work due by the report date")}</caption>
        <thead><tr>
          {[t("İş","Work"),t("Durum","Status"),t("Su · plan / saha","Water · plan / actual"),t("Gider · plan / saha","Cost · plan / actual")].map(label=><th key={label} scope="col">{label}</th>)}
        </tr></thead>
        <tbody>{value.rows.map(row=><tr key={row.activity}>
          <th scope="row">
            <span>{row.day}</span>
            {row.operation?<button type="button" className="text-button"
              onClick={()=>onNavigate("tasks",field,{metric:"memory-operation",analysis:row.operation})}>{row.title}</button>:row.title}
          </th>
          <td>{kindLabel(row.state,t)}{row.observedOn&&<small>{row.observedOn}</small>}</td>
          <td>{water(row.plannedLitres)} / {water(row.actualLitres)}</td>
          <td>{cash(row.plannedMinor)} / {cash(row.actualMinor)}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>;
}

function Forecast({result,t,format}) {
  return <section className="field-study-subsection">
    <h3>{t("Su tahmini ve kök bölgesi ölçümü","Water forecast and root-zone observation")}</h3>
    <p>{kindLabel(result.state,t)}</p>
    {result.state==="needs_root_profile_and_irrigation_log"&&<p>
      {t("Tahmin hatası için Terra Brain’e aynı tarihlerdeki tam kök profili ve gerçekleşen sulama kayıtlarını yükle.",
        "Import the complete root profile and actual irrigation log for the same dates into Terra Brain to score the forecast.")}
    </p>}
    {result.matches.length>0&&<>
      <div className="field-study-metrics">
        <Metric title={t("Ortalama mutlak hata","Mean absolute error")} value={format.num(result.meanAbsoluteErrorMm," mm")}/>
        <Metric title={t("Eşleşen ölçüm","Matched observations")} value={format.num(result.matches.length)} description={result.method}/>
      </div>
      <div className="field-study-table">
        <table>
          <caption>{t("Kayıtlı tahmin ve eşleşen ölçümler","Saved forecast and matching observations")}</caption>
          <thead><tr>
            {[t("Gün","Day"),t("Tahmin","Forecast"),t("Ölçüm","Measured"),t("İşaretli hata","Signed error")].map(label=><th key={label} scope="col">{label}</th>)}
          </tr></thead>
          <tbody>{result.matches.map(row=><tr key={row.day}>
            <th scope="row">{row.day}</th>
            <td>{format.num(row.predictedMm," mm")}</td>
            <td>{format.num(row.observedMm," mm")}</td>
            <td>{format.signed(row.errorMm," mm")}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </>}
    {result.readiness?.length>0&&<details>
      <summary>{t("Günlük eşleşme ve kaynak durumu","Daily matching and source status")}</summary>
      <ul className="field-study-history">
        {result.readiness.map(row=><li key={row.day}>
          <strong>{row.day}</strong> · {kindLabel(row.state,t)}
          {row.measurement&&<small>{t("Nem profili","Moisture profile")} · {row.measurement}</small>}
          {row.irrigation&&<small>{t("Sulama günlüğü","Irrigation log")} · {row.irrigation}</small>}
          {row.mismatches.map(item=><small key={item.day}>{item.day} · {t("Plan / saha","Plan / field")} · {format.num(item.plannedMm," mm")} / {format.num(item.actualMm," mm")}</small>)}
        </li>)}
      </ul>
    </details>}
  </section>;
}

function DiscoveryReview({current,source,t}) {
  if(!source)return null;
  const language=t(0,1);
  return <section className="field-study-subsection">
    <h3>{t("Discovery kanıtı nasıl değişti?","How did the Discovery evidence change?")}</h3>
    <ul className="field-study-history">
      {(current?.hypotheses??source.hypotheses).map(row=>{
        const before=row.before??row.status;
        const after=row.after??row.status;
        return <li key={row.key}>
          <strong>{row.title[language]}</strong>
          <p>{before===after?kindLabel(after,t):kindLabel(before,t)+" → "+kindLabel(after,t)}</p>
          {source.hypotheses.find(item=>item.key===row.key)?.evidence.length>0&&
            <small>{t("İlk değerlendirmedeki kanıt sayısı","Evidence in the first review")} {source.hypotheses.find(item=>item.key===row.key).evidence.length}</small>}
          {row.addedEvidence?.map(item=><p key={item.source}>{item.text[language]}</p>)}
        </li>;
      })}
    </ul>
    {current?.blockers?.length>0&&<ul className="field-study-limits">
      {current.blockers.map(key=><li key={key}>{kindLabel(key,t)}</li>)}
    </ul>}
    {current?.nextChecks?.length>0&&<p>{current.nextChecks[0].instruction[language]}</p>}
  </section>;
}

export default function StudyReport({detail,t,format,canWrite,busy,command,onNavigate,field,page,onOpenReport}) {
  const {study,report}=detail;
  const write=canWrite&&detail.current&&study.state==="active";
  const visible=report?.data?.experiment??detail.experiment;
  return <section className="field-study-card">
    <div className="field-study-section-head">
      <div><h2>{t("Karşılaştırma ve kanıt","Comparison and evidence")}</h2>
        <p>{report?format.when(report.at):t("Değerlendirme güncel ölçümlerden hazırlanır. Rapor kaydedilince bu sonuç sürümlenir.","The comparison uses current measurements. Saving a report preserves this version.")}</p></div>
      <TrendingUp size={25}/>
    </div>
    {report&&!detail.reportIsCurrent&&<p className="field-study-alert">
      {t("Bu rapordan sonra deney kayıtları değişti. Yeni sürüm oluşturabilirsin.","Study records changed after this report. You can save a new version.")}
    </p>}
    <div className="field-study-metrics">
      <Metric title={t("Kontrole göre nem değişimi","Moisture change versus reference")} value={format.signed(visible.changePp," pp")}/>
      <Metric title={t("Alternatifin su farkı","Alternative water difference")} value={format.signed(visible.waterM3," m³")}/>
      <Metric title={t("Alternatifin gider farkı","Alternative cost difference")} value={format.signed(visible.costMinor==null?null:visible.costMinor/100," ₺")}/>
    </div>
    <p className="field-study-status">{kindLabel(visible.state,t)}</p>
    <ul className="field-study-limits">{visible.limitations.map(key=><li key={key}>{kindLabel(key,t)}</li>)}</ul>
    {report&&<>
      <DiscoveryReview current={report.data.discovery} source={study.source.discovery} t={t}/>
      <PlanActuals value={report.data.planVsActual} {...{t,format,onNavigate,field}}/>
      <Forecast result={report.data.forecast} {...{t,format}}/>
    </>}
    {write&&study.source.forecast&&<StudyRootIntake {...{study,field,t}} today={detail.today} onReady={()=>command("report",{})}/>}
    <ReportChanges comparison={detail.comparison} {...{t,format,onOpenReport}}/>
    <div className="field-study-actions">
      {write&&<button className="primary" type="button" disabled={busy} onClick={()=>command("report",{})}>
        <FileCheck2 size={17}/>{report?t("Güncel bir rapor oluştur","Save a fresh report"):t("İlk raporu kaydet","Save first report")}
      </button>}
      {report&&<button type="button" className="secondary" onClick={()=>downloadReport(study,report)}><Download size={17}/>{t("Kanıt raporunu indir","Download evidence report")}</button>}
      {report&&<button type="button" className="text-button" onClick={()=>onNavigate("assistant",field,{
        assistantContext:{screen:page,fieldStudy:study.id,fieldStudyReport:report.id},
        question:t("Bu deneyin raporunu açıkla. Sonuç, belirsizlik ve eksik kanıt nedir?","Explain this study report, its outcome, uncertainty and missing evidence."),
      })}>{t("Filiz’e sor","Ask Filiz")}</button>}
    </div>
    {detail.reports.length>0&&<details>
      <summary>{t("Rapor sürümleri","Report versions")} · {detail.reports.length}</summary>
      <ul className="field-study-history">
        {detail.reports.map(row=><li key={row.id}>
          <button type="button" className="text-button" onClick={()=>onOpenReport(row.id)}>
            {format.when(row.receivedAt)} · {kindLabel(row.state,t)}
          </button>
          <small>{row.digest.slice(0,16)}</small>
        </li>)}
      </ul>
    </details>}
  </section>;
}
