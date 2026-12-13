
import { Calculator, GitCompareArrows } from "lucide-react";
import CropScenario from "../crop-intelligence/CropScenario";
import { useCropQuery } from "../crop-intelligence/queries";
import { fieldRoot,format,money,text,describeDate } from "../crop-intelligence/presentation";

function CompareTable({rows}) {
  return <div className="crop-chain-table">
    <table>
      <caption>{text("Bu karara bağlanan kayıtlı senaryolar","Saved scenarios linked to this decision")}</caption>
      <thead>
        <tr>
          <th scope="col">{text("Dönem","Period")}</th>
          <th scope="col">{text("Su A / B","Water A / B")}</th>
          <th scope="col">{text("Gider A / B","Cost A / B")}</th>
          <th scope="col">{text("Stres günü farkı","Difference in stress days")}</th>
          <th scope="col">{text("Kayıt","Record")}</th>
        </tr>
      </thead>
      <tbody>{rows.map(row=><tr key={row.id}>
        <th scope="row">{describeDate(row.firstDay)} – {describeDate(row.lastDay)}</th>
        <td>{format(row.waterA)} / {format(row.waterB)} m³</td>
        <td>{money(row.costA)} / {money(row.costB)}</td>
        <td>{format(row.difference?.stressDays,0)}</td>
        <td><code>{row.id.slice(0,8)}</code></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

export default function DecisionScenarios({detail,field,canWrite,connected,reload,economics}) {
  const {decision,validity,scenarios}=detail;
  const scope={boundary:decision.boundary,season:decision.season};
  const endpoint=fieldRoot(field)+"/"+decision.zone;
  const canCompare=connected&&validity.state==="current"&&!!decision.snapshot.root;
  const query=useCropQuery(canCompare?endpoint+"?"+new URLSearchParams(scope):null);
  const view=query.data?.view;
  const compatible=view?.state==="available"&&view.assessment===decision.snapshot.assessment.id;
  return <section className="crop-chain-card">
    <div className="crop-chain-section-title">
      {economics?<Calculator size={24}/>:<GitCompareArrows size={24}/>}
      <div>
        <h2>{economics?text("Su ve gider karşılaştırması","Water and cost comparison"):text("Karara bağlı sulama senaryoları","Irrigation scenarios for this decision")}</h2>
        <p>{text("Saklanan karşılaştırmalar aynı bölge, sezon ve su hesabına bağlıdır.",
          "Saved comparisons reference the same zone, season and water balance.")}</p>
      </div>
    </div>
    {scenarios.length>0?<CompareTable rows={scenarios}/>:<p>{text("Bu karar sürümü için saklanan senaryo yok.","No scenario has been saved for this decision version.")}</p>}
    {economics&&scenarios.length>0&&<p>{text("Gider hesabı senaryoya girilen su ve hazırlık fiyatlarına dayanır.",
      "Cost estimates use the water and setup rates entered for the scenario.")}</p>}
    {economics&&detail.jobs.some(row=>row.state==="completed")&&<div className="crop-chain-actual">
      <h3>{text("Gerçekleşen ölçüm gideri","Recorded field-check cost")}</h3>
      <ul className="crop-chain-list">{detail.jobs.filter(row=>row.state==="completed").map(row=><li key={row.id}>
        <div><strong>{row.plan.title}</strong><small>{describeDate(row.outcome?.observedOn,"long")}</small></div>
        <strong>{row.outcome?.cost==null?text("Gider girilmedi","Cost unrecorded"):money(Math.round(row.outcome.cost*100))}</strong>
      </li>)}</ul>
    </div>}
    {query.pending&&<p role="status">{text("Bölge hesabı okunuyor…","Loading the water balance…")}</p>}
    {query.error&&<p role="alert" className="crop-chain-alert">{query.error.message}</p>}
    {canCompare&&compatible&&<CropScenario {...{endpoint,scope,view,canWrite}} onSaved={reload}/>}
    {canCompare&&view&&!compatible&&<p className="crop-chain-alert">
      {text("Canlı su hesabı bu karar sürümünden ayrıldı. Güncel kararı açıp tekrar dene.",
        "The live water balance differs from this decision version. Open the current decision and try again.")}
    </p>}
  </section>;
}
