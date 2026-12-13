import { GitCompareArrows, ShieldQuestion } from "lucide-react";
import { dayRange } from "../zone-twin/presentation";
import { causes, tiers, verdicts } from "./presentation";
import { SourceButton } from "./ReasonEvidence";

function Shift({ value, sources, protocols, onSource, original }) {
  const firstName=value.referenceIds.map(id=>sources.get(id)?.label).find(Boolean);
  return <li>
    <div className="reason-source-meta"><span>{value.tiers.map(tier=>tiers[tier]).join(" · ")}</span>
      <time>{dayRange(value.from,value.through)}</time></div>
    <strong>{firstName??"Aynı gruptaki gözlemler"}</strong>
    <ul>{value.changes.map(row=><li key={row.key}>
      <span>{causes[row.key]}</span><small>{verdicts[row.before]} → {verdicts[row.after]}</small>
    </li>)}</ul>
    {original!==value.priorityWithout&&<p>Öncelikli ölçüm {value.priorityWithout?
      <strong>{protocols[value.priorityWithout]?.title}</strong>:"önerisi oluşmaz."}</p>}
    <div className="reason-source-links">{value.referenceIds.map(id=><SourceButton key={id} source={sources.get(id)} {...{id}} onClick={onSource}/>)}</div>
  </li>;
}
export default function ReasonDependency({ run, protocols, onSource }) {
  const report=run.result.dependence;
  if(!report?.tested)return null;
  const sources=new Map(run.result.sources.map(row=>[row.id,row]));
  return <details className="reason-panel reason-disclosure reason-dependency">
    <summary><GitCompareArrows size={17}/> Hangi kanıt sonucu değiştiriyor?</summary>
    <p>Bir kanıt grubu geçersiz sayılsa hangi açıklamanın veya ölçüm sırasının değişeceğini gör.</p>
    <div className="reason-dependence-summary">
      <ShieldQuestion size={19}/><strong>{report.shifts.length} etkili grup · {report.tested} denenen grup</strong>
      {report.truncated&&<small>Son {report.tested} grup değerlendirildi. Toplam {report.total} grup var.</small>}
    </div>
    {report.shifts.length>0?<ul>{report.shifts.map(value=><Shift key={value.family}
      {...{value,sources,protocols,onSource}} original={run.result.summary.nextProtocol}/>)}</ul>
      :<p className="reason-note">Denenen gruplar tek tek çıkarıldığında gösterilen açıklamalar ve ilk ölçüm aynı kaldı.</p>}
  </details>;
}
