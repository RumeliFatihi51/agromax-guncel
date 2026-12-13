import { ChartNoAxesCombined } from "lucide-react";
import { Notice, SectionDisclosure } from "./forms";
import { categories, format, money, proof, signed } from "./presentation";

const units={
  litres:value=>format(value/1000,3)+" m³",
  watt_hours:value=>format(value/1000,3)+" kWh",
  person_minutes:value=>format(value/60,2)+" kişi-sa",
  visit:value=>format(value,0)+" ziyaret",
};
const showQuantity=(value,kind)=>Number.isFinite(value)&&units[kind]?units[kind](value):"—";
export default function ExpenseAnalysis({ report }) {
  if(!report?.matched)return null;
  return <SectionDisclosure label="Gider farkının kaynakları" caption={report.matched+" eşleşen kalem"}>
    <div className="econ-inline-note"><ChartNoAxesCombined size={17}/>
      <p>Ölçülen tüketim veya süreyi plan tarifesiyle fiyatlandır. Kalan farkı kayıtlı ücret değişimi olarak incele.</p>
    </div>
    <div className="econ-table-scroll" tabIndex={0} role="region" aria-label="Gider farkı tablosu">
      <table><thead><tr>{["Kalem","Planlanan gider","Kayıtlı gider","Ölçülen miktar","Kullanım farkı","Ücret ve belge farkı"].map(value=>
        <th scope="col" key={value}>{value}</th>)}</tr></thead>
        <tbody>{report.details.filter(row=>row.actualMinor!==null||row.plannedMinor>0).map(row=>
          <tr key={row.kind}>
            <th scope="row">{categories[row.kind][0]}{row.proof.length>0&&<small>{row.proof.map(kind=>proof[kind]).join(", ")}</small>}</th>
            <td>{money(row.plannedMinor)}</td><td>{money(row.actualMinor)}</td>
            <td>{showQuantity(row.actualQuantity,row.basis)}</td>
            <td>{signed(row.quantityImpactMinor,money)}</td><td>{signed(row.recordedPriceImpactMinor,money)}</td>
          </tr>)}</tbody></table>
    </div>
    {report.missingUsage.length>0&&<Notice variant="warning">
      {report.missingUsage.map(key=>categories[key][0]).join(", ")} için ölçülen miktar eksik. Kullanım ile ücret farkı henüz ayrılamıyor.
    </Notice>}
    {report.statedOnly.length>0&&<small>Yalnız işletme beyanı bulunan kalemler · {report.statedOnly.map(key=>categories[key][0]).join(", ")}</small>}
    <strong>{report.complete?"Toplam gider farkı":"Eşleşen kalemlerde gider farkı"} · {signed(report.allocatedDeltaMinor,money)}</strong>
  </SectionDisclosure>;
}
