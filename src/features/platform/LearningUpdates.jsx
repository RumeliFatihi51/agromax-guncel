import { FileSearch } from "lucide-react";

const labels={measurement:"Eşli saha ölçümü",spatial_analysis:"Uydu bölge analizi",research_import:"Araştırma dosyası",water_balance:"Su dengesi hesabı",filiz_review:"Filiz değerlendirme isteği",platform_event:"Karar hafızasından gelen kaynak değişikliği"};
const states={queued:"İşlenmeyi bekliyor",applied:"Değerlendirildi",failed:"İşlem tamamlanamadı",superseded:"Önceki sınır"};
const format=value=>new Date(value).toLocaleString("tr-TR");

export default function LearningUpdates({status,onRun}) {
  if (!status?.results.length) return null;
  return <details className="learning-updates">
    <summary><FileSearch size={17}/> Yeni veriler nasıl işlendi?</summary>
    <p>{status.queued>0?"Bekleyen "+status.queued+" kaynak var.":"Bu sınır için sırada bekleyen kaynak yok."}
      {status.lastApplied&&" Son işlenen kayıt "+format(status.lastApplied)+"."}</p>
    {status.failed>0&&<p>Son 30 günde {status.failed} kaynak işlenemedi. Kaynakları kontrol edebilir ve tarlayı yeniden değerlendirebilirsin.</p>}
    <div className="intel-table-scroll"><table>
      <thead><tr><th scope="col">Kaynak</th><th scope="col">Alınma zamanı</th><th scope="col">Sonuç</th></tr></thead>
      <tbody>{status.results.map(row=><tr key={row.id}><th scope="row">{labels[row.kind]}</th>
        <td>{format(row.receivedAt)}</td>
        <td>{states[row.state]}{row.finishedAt&&" · "+format(row.finishedAt)}
          {row.runId&&<button type="button" className="text-button" onClick={()=>onRun(row.runId)}>Değerlendirmeyi aç</button>}
          {row.state==="failed"&&<small> · {row.attempts} deneme</small>}
        </td>
      </tr>)}</tbody>
    </table></div>
  </details>;
}
