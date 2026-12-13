import { useState } from "react";
import { Download, LocateFixed } from "lucide-react";
import { addDays,downloadFile,format } from "./presentation";

const header="site,longitude,latitude,top_cm,bottom_cm,moisture,unit\n";

function SurveyResult({ data,onPoint }) {
  return <div className="zone-import-review">
    <h5>{data.count} tam kök profili</h5>
    <p>Eşit ağırlıklı ortalama {format(data.meanMm)} mm. Ölçülen noktalar {format(data.fromMm)} ile {format(data.throughMm)} mm arasında.</p>
    <p className="zone-caption">Aralık, dosyadaki nokta değerlerinin en küçüğünü ve en büyüğünü gösterir.</p>
    <div className="zone-table"><table aria-label="Nokta sonuçları">
      <thead><tr><th>Nokta</th><th>Su açığı</th><th>Konum</th></tr></thead>
      <tbody>{data.points.map(point=><tr key={point.code}>
        <th scope="row">{point.code}</th><td>{format(point.depletionMm)} mm</td>
        <td><button type="button" className="text-button" onClick={()=>onPoint(point.point)}><LocateFixed size={14}/> Haritada göster</button></td>
      </tr>)}</tbody>
    </table></div>
  </div>;
}

export default function ZoneProfileSurvey({ detail,onSave,busy,onPoint }) {
  const [draft,setDraft]=useState(null);
  const [error,setError]=useState("");
  const [saved,setSaved]=useState(0);
  const [version,setVersion]=useState(0);
  const {boundary,season,today}=detail;
  async function inspect(event) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    setDraft(null);setError("");setSaved(0);
    try {
      const file=form.get("csv");
      if(!file?.size||file.size>64000)throw new Error("64 KB veya daha küçük bir ölçüm CSV dosyası seç.");
      const payload={boundary:boundary.id,season:season.id,date:form.get("sampleDay"),
        source:form.get("source"),method:form.get("method"),protocol:form.get("protocol"),
        permission:form.get("permission")==="on",dayEnd:form.get("dayEnd")==="on",csv:await file.text()};
      const reply=await onSave("profile-survey",payload);
      if(reply?.preview)setDraft({payload,report:reply.preview});
    } catch(error) {setError(error.message);}
  }
  async function publish() {
    const response=await onSave("profile-survey",{...draft.payload,confirm:draft.report.digest});
    if(response?.receipt) {
      setSaved(draft.report.count);setDraft(null);setVersion(value=>value+1);
    }
  }
  return <details className="zone-form-panel">
    <summary>Üç veya daha fazla noktada ölçülen nemi birleştir</summary>
    <p>Aynı gün, ölçüm yöntemi ve katman derinlikleriyle kaydedilen 3–12 noktanın su açığını birlikte incele.</p>
    <form key={version} onSubmit={inspect} onChange={()=>setDraft(null)}>
      <div className="zone-form-grid">
        <label>Ölçüm günü<input name="sampleDay" type="date" required min={season.sowing} max={addDays(today,-1)}/></label>
        <label>Kaynak adı<input name="source" required minLength={3} maxLength={160}/></label>
        <label>Ölçüm yöntemi<input name="method" required minLength={3} maxLength={160}/></label>
      </div>
      <label>Nokta seçim ve ölçüm yöntemi açıklaması<input name="protocol" required minLength={10} maxLength={240}/></label>
      <button type="button" className="text-button" onClick={()=>downloadFile("agromax-cok-noktali-nem.csv",header,"text/csv")}>
        <Download size={16}/> Nokta ve katman şablonunu indir
      </button>
      <label>Çok noktalı nem CSV dosyası<input name="csv" required type="file" accept=".csv,text/csv"/></label>
      <label className="zone-check"><input name="dayEnd" required type="checkbox"/> Tüm noktalar o günün son yağış ve sulamasından sonra ölçüldü.</label>
      <label className="zone-check"><input name="permission" required type="checkbox"/> Bu ölçümleri ve koordinatlarını kaydetme iznim var.</label>
      <button type="submit" disabled={busy}>Noktaları ve katmanları kontrol et</button>
    </form>
    {error&&<p role="alert">{error}</p>}
    {draft&&<>
      <SurveyResult data={draft.report} onPoint={onPoint}/>
      <button type="button" disabled={busy} onClick={publish}>Geçerli profilleri kaydet</button>
    </>}
    {saved>0&&<p role="status">{saved} noktanın ölçümü kaydedildi. Bölgenin hesabı güncellendi.</p>}
  </details>;
}
