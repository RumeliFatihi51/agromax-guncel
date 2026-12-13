
import { useEffect, useState } from "react";
import { ArrowUpRight, Layers3 } from "lucide-react";
import { api } from "../../../api";

function excludeLabel(key,t) {
  return ({
    report_missing:t("Kaydedilmiş rapor yok","No saved report"),
    report_behind:t("Rapor son ölçümün gerisinde","Report predates the latest observation"),
    report_unverified:t("Raporun özeti doğrulanamadı","Report digest could not be verified"),
    protocol_incomplete:t("Protokol eksik veya inceleme bekliyor","Protocol incomplete or under review"),
    repeated_field_season:t("Aynı parsel ve yılda tekrar","Repeat in the same field and year"),
  })[key]??key;
}

function Distribution({measures,normalizer=1,unit,format,t}) {
  const value=raw=>format.signed(raw==null?null:raw/normalizer,unit);
  return <dl className="field-study-distribution">
    <div><dt>{t("En düşük","Minimum")}</dt><dd>{value(measures.min)}</dd></div>
    <div><dt>{t("İlk çeyrek","First quartile")}</dt><dd>{value(measures.firstQuartile)}</dd></div>
    <div><dt>{t("Ortanca","Median")}</dt><dd>{value(measures.median)}</dd></div>
    <div><dt>{t("Son çeyrek","Third quartile")}</dt><dd>{value(measures.thirdQuartile)}</dd></div>
    <div><dt>{t("En yüksek","Maximum")}</dt><dd>{value(measures.max)}</dd></div>
  </dl>;
}

export default function StudySynthesis({endpoint,t,format,onNavigate}) {
  const [state,setState]=useState({loading:true});
  useEffect(()=>{
    const controller=new AbortController();
    api(endpoint+"/synthesis",undefined,"GET",{signal:controller.signal})
      .then(data=>!controller.signal.aborted&&setState({report:data.report}))
      .catch(error=>!controller.signal.aborted&&setState({error:error.message}));
    return ()=>controller.abort();
  },[endpoint]);
  const report=state.report;
  return <section className="field-study-card">
    <div className="field-study-section-head">
      <div><h2>{t("Parsellerden ne öğrendik?","What have we learned across fields?")}</h2>
        <p>{t("Aynı derinlikte ve aynı yöntemle alınan sonuçları birlikte incele.",
          "Review results collected at the same depth and with the same measurement method.")}</p></div>
      <Layers3 size={28}/>
    </div>
    {state.loading&&<p role="status">{t("İşletmenin deney sonuçları okunuyor…","Reading the farm's study outcomes…")}</p>}
    {state.error&&<p role="alert" className="field-study-alert">{state.error}</p>}
    {report&&<>
      <p>{report.included} / {report.examined} {t("rapor kullanılabilir","eligible reports")} · {format.when(report.asOf)}</p>
      <p>{t("Her parsel bir kez ağırlık alır. Değerler gözlemsel deneylerdeki farkları özetler.",
        "Each field has equal weight. Values describe differences observed in field studies.")}</p>
      {report.truncated&&<p className="field-study-alert">{t("Özet en yeni 180 deneyi kapsıyor.","The summary covers the 180 most recent studies.")}</p>}
      {!report.groups.length&&<p>{t("Koşulları karşılayan saha raporu bekleniyor.","Awaiting eligible field reports.")}</p>}
      {report.groups.map(group=><details key={group.key} open>
        <summary>{group.depth} cm · {group.technique==="calibrated_probe"?t("Kalibre nem sensörü","Calibrated moisture probe"):
          t("Laboratuvar ölçümü","Laboratory sample")}</summary>
        <div className="field-study-subsection">
          <p>{t("Kontrol","Reference")} · {group.referencePractice}</p>
          <p>{t("Alternatif","Alternative")} · {group.alternativePractice}</p>
          <p>{group.totals.fields} {t("parsel","fields")} · {group.totals.seasons} {t("yıl","years")} ·
            {" "+group.totals.provisionallyMet}/{group.totals.trialCount} {t("rapor pilot eşiğini karşıladı","reports met the pilot threshold")}</p>
          {group.state==="limited_sites"&&<p>{t("Parsel sayısı az. Bu özeti saha incelemesi için kullan.",
            "Few sites contributed. Use this summary for field review.")}</p>}
          <h3>{t("Kontrole göre nem farkı","Moisture change versus reference")}</h3>
          <Distribution measures={group.totals.changePp} unit=" pp" {...{format,t}}/>
          <h3>{t("Su kullanım farkı","Difference in water used")}</h3>
          <Distribution measures={group.totals.waterM3} unit=" m³" {...{format,t}}/>
          {group.totals.costMinor.count>0&&<>
            <h3>{t("Gider farkı","Cost difference")}</h3>
            <Distribution measures={group.totals.costMinor} normalizer={100} unit=" ₺" {...{format,t}}/>
          </>}
          <details>
            <summary>{t("Kaynak raporlar","Source reports")}</summary>
            <ul className="field-study-history">{group.reports.map(row=><li key={row.report}>
              <strong>{row.title}</strong>
              <small>{row.trialDay} · {row.field.slice(0,8)} · {row.digest.slice(0,12)}</small>
              <button type="button" className="text-button" onClick={()=>onNavigate("intelligence",row.field,{
                metric:"field-evidence",analysis:row.study,view:row.report,
              })}>{t("Sürümlü raporu aç","Open versioned report")}<ArrowUpRight size={15}/></button>
            </li>)}</ul>
          </details>
        </div>
      </details>)}
      {Object.keys(report.exclusions).length>0&&<details>
        <summary>{t("Hesaba alınmayan kayıtlar","Records left out of the summary")}</summary>
        <ul className="field-study-history">{Object.entries(report.exclusions).map(([key,count])=><li key={key}>
          <strong>{count}</strong> · {excludeLabel(key,t)}
        </li>)}</ul>
      </details>}
    </>}
  </section>;
}
