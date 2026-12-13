import { useState } from "react";
import { Droplet, Download } from "lucide-react";
import { dayRange,downloadFile,format,localDate,scopeLabels } from "./presentation";

const incoming = [
  ["effectiveRainMm","Etkin yağış"],
  ["netIrrigationMm","Köke ulaşan sulama"],
];
const outgoing = [
  ["actualEtMm","Bitki ve toprak su tüketimi"],
  ["drainageMm","Kök bölgesi altına sızan su"],
];
const detailFields = [
  ["openingStorageMm","Günün başındaki su"], ...incoming, ...outgoing,
  ["closingStorageMm","Günün sonundaki su"],
  ["grossIrrigationMm","Uygulanan brüt su"],["irrigationLossMm","Sulama verimi kaybı"],
  ["etShortfallMm","Karşılanamayan su talebi"],
];
const isCounted = (row,key) => row && typeof row[key]==="number";
const mm = value => format(value,2)+" mm";

function RowsFlow({ title,className,fields,totals }) {
  return <article className={"zone-flow-card "+className}>
    <h6>{title}</h6>
    <dl>{fields.map(([key,label])=><div key={key}>
      <dt>{label}</dt><dd>{mm(totals[key])}</dd>
    </div>)}</dl>
  </article>;
}
function LedgerSources({ active, catalog, onSource }) {
  const groups = [["weather","Hava"],["irrigation","Sulama"],["soil","Toprak"],["start","Başlangıç nemi"]];
  return <div className="zone-budget-sources">
    <h6>Bu günün kaynakları</h6>
    <ul className="zone-source-list">{groups.map(([kind,label])=>{
      const saved=active.refs[kind];
      const keys=Array.isArray(saved)?saved:[saved];
      return <li key={kind}><strong>{label}</strong>
        {keys.map(id=>{
          const item=catalog.get(id);
          return <div className="zone-section-title" key={id}><span>{item?.name??id.slice(0,8)}
            {item?.scope&&" · "+scopeLabels[item.scope]}</span>
            {onSource&&item&&<button type="button" className="text-button" onClick={()=>onSource(id)}>Kaydı aç</button>}
          </div>;
        })}
      </li>;
    })}</ul>
  </div>;
}

function exportDays(ledger) {
  const labels=["date",...detailFields.map(([code])=>code),"et0Mm","cropCoefficient","meanTempC",
    "appliedWaterM3","differenceMm","conserved","weatherIds","irrigationIds","soilId","startId"];
  const rows=ledger.rows.map(row=>[
    row.date,...detailFields.map(([code])=>row[code]),row.et0Mm,row.cropCoefficient,row.meanTempC,
    row.appliedWaterM3,row.differenceMm,row.conserved,row.refs.weather.join("|"),row.refs.irrigation.join("|"),row.refs.soil,row.refs.start,
  ].join(","));
  downloadFile("agromax-bolge-su-butcesi.csv",[labels.join(","),...rows].join("\n")+"\n","text/csv;charset=utf-8");
}
export default function ZoneWaterLedger({ ledger,sources,onSource }) {
  const [selected,setSelected]=useState("");
  if(!ledger?.rows.length)return null;
  const {total,rows}=ledger;
  const active=rows.find(row=>row.date===selected)??rows.at(-1);
  const catalog=new Map(sources.map(item=>[item.id,item]));
  return <details className="zone-water-ledger">
    <summary><Droplet size={17}/> Suyun günlük hesabını incele</summary>
    <div className="zone-section-title"><h5>{dayRange(ledger.from,ledger.through)}</h5>
      <button type="button" onClick={()=>exportDays(ledger)}><Download size={16}/> Su bütçesini indir</button></div>
    <div className="zone-pair">
      <RowsFlow title="Köke giren su" className="zone-flow-in" fields={incoming} totals={total}/>
      <RowsFlow title="Kökten çıkan su" className="zone-flow-out" fields={outgoing} totals={total}/>
    </div>
    <p>Kök bölgesinde depolanan su {mm(total.openingStorageMm)} → {mm(total.closingStorageMm)}.
      {" "}Toplam brüt uygulama {format(total.appliedWaterM3,2)} m³.</p>
    <p className="zone-caption">{ledger.verified?
      "Günlük giriş, çıkış ve depodaki değişim tutarlı.":"Bu serinin su kütlesi dengesi yeniden incelenmeli."}</p>
    <details><summary>Bir günün su hesabını aç</summary>
      <label>Su bütçesi günü<select value={active.date} onChange={event=>setSelected(event.target.value)}>
        {rows.map(row=><option key={row.date} value={row.date}>{localDate(row.date)}</option>)}
      </select></label>
      <dl className="zone-data-pairs">{detailFields.filter(([key])=>isCounted(active,key)).map(([key,label])=><div key={key}>
        <dt>{label}</dt><dd>{mm(active[key])}</dd>
      </div>)}</dl>
      <p className="zone-caption">ET₀ {mm(active.et0Mm)} · Kc {format(active.cropCoefficient,3)} · {format(active.meanTempC)} °C</p>
      {active.recordedZero&&<p>Bu gün sulama yapılmadığı kayıtlı.</p>}
      <LedgerSources {...{active,catalog,onSource}}/>
    </details>
  </details>;
}
