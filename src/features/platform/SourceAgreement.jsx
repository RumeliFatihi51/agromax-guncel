import { Download,Scale } from "lucide-react";

const labels={gross_mm:"Uygulanan sulama",effective_rain_mm:"Etkili yağış",et0_mm:"Referans buharlaşma",
  temperature_c:"Sıcaklık",crop_coefficient:"Bitki katsayısı"};
const descriptions={needs_review:"Bir saha kaydını kontrol et",different_contexts:"Kaynakların ölçüm koşulları farklı",
  partial:"Arşivin bir bölümü incelendi",no_overlap:"Doğrudan karşılaştırılabilen kayıt yok",checked:"İncelenen ortak günler eşik içinde"};
const number=new Intl.NumberFormat("tr-TR",{maximumFractionDigits:2});
const date=value=>value?new Date(value+"T12:00:00Z").toLocaleDateString("tr-TR",{day:"numeric",month:"short",year:"numeric"}):"—";
function download(report) {
  const href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:"application/json"}));
  const link=document.createElement("a");
  link.href=href;
  link.download="agromax-kaynak-karsilastirma-"+report.digest.slice(0,10)+".json";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(href),1000);
}
function SourceValue({entry,units}) {
  const {source,value}=entry;
  return <><strong>{number.format(value)} {units}</strong><small>{source.name} · {source.method}</small>
    <small>{source.origin==="measurement"?"Saha ölçümü":"Sağlayıcı"}
      {source.resolutionMetres&&" · "+number.format(source.resolutionMetres)+" m"}</small></>;
}

export default function SourceAgreement({report,onReview}) {
  if(!report)return null;
  const {totals,next}=report;
  return <details className="pilot-agreement">
    <summary><Scale size={17}/> Aynı günün kayıtları uyuşuyor mu?</summary>
    <div className="pilot-agreement-header" data-state={report.status}>
      <div>
        <h5>{descriptions[report.status]}</h5>
        <p>{date(report.from)} – {date(report.through)} · {totals.compared} ortak günlük değer</p>
      </div>
      <button type="button" onClick={()=>download(report)}><Download size={16}/> Kaynak karşılaştırmasını indir</button>
    </div>
    {next&&<p><strong>{date(next.day)} tarihindeki kayıt farkı.</strong> İki farklı kayıt aynı güne denk geliyor.</p>}
    {next&&onReview&&<button type="button" className="text-button" onClick={()=>onReview(next.kind)}>Kayıt düzeltme ekranını aç</button>}
    <p>Eksik sulama günü {totals.gaps.irrigation} · Eksik gerçekleşen hava günü {totals.gaps.weather}</p>
    {report.truncated&&<p>İnceleme son yüklenen kaynaklarla sınırlı.</p>}
    {!!report.issues.length&&<div className="intel-table-scroll"><table aria-label="Uyuşmayan günlük kaynaklar">
      <thead><tr><th scope="col">Gün ve değişken</th><th scope="col">Düşük kayıt</th><th scope="col">Yüksek kayıt</th><th scope="col">İnceleme</th></tr></thead>
      <tbody>{report.issues.map(row=><tr key={[row.day,row.kind,row.variable].join("/")}>
        <th scope="row">{date(row.day)}<small>{labels[row.variable]}</small></th>
        <td><SourceValue entry={row.low} units={row.units}/></td>
        <td><SourceValue entry={row.high} units={row.units}/></td>
        <td>
          {row.state==="review"?"Saha kaydı kontrolü":"Farklı yöntem veya kaynak"}
          <small>{row.zeroDisagreement?"Bir kayıtta sulama sıfır.":"Fark "+number.format(row.spread)+" "+row.units}</small>
        </td>
      </tr>)}</tbody>
    </table></div>}
  </details>;
}
