import { useState } from "react";
import { ClipboardCheck, MapPin } from "lucide-react";
import { api } from "../../api";

const coordinates = ([lon,lat]) => `${lat.toFixed(5)}°, ${lon.toFixed(5)}°`;
const date = value => new Intl.DateTimeFormat("tr-TR",{dateStyle:"medium",timeZone:"UTC"}).format(new Date(value));

export default function RegionFieldVisit({ visit, fieldId, canWrite, onRefresh, showRegion }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState(null);
  const today = new Date().toISOString().slice(0,10);
  const elapsed = new Date(Date.parse(visit.lastVisit) + 3 * 86400000).toISOString().slice(0,10);
  const available = today >= visit.firstVisit && today <= elapsed && !visit.received && !message?.saved;
  const last = today < visit.lastVisit ? today : visit.lastVisit;
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setMessage(null);
    try {
      await api("v1/fields/" + fieldId + "/learning/spatial-measurements",{
        jobId:visit.jobId, regionId:visit.regionId, method:visit.protocol,
        metric:"vegetation_cover", day:form.get("day"),target:Number(form.get("target")),
        comparison:Number(form.get("comparison")),
      });
      setMessage({ saved:true, text:"Saha ölçümü kaydedildi. Saha kayıt süresi kapanınca sınama raporuna yansıyacak." });
      onRefresh();
    } catch (error) {
      setMessage({ text:error.message });
    } finally {
      setPending(false);
    }
  }
  return <section className="regional-field-visit" aria-label="Eşli saha kontrolü">
    <header><ClipboardCheck size={22}/><div><h4>Eşli saha kontrolü</h4>
      <p>{date(visit.firstVisit)} – {date(visit.lastVisit)}</p></div></header>
    <p>İki noktada da aynı yöntemle bitki örtüsünün kapladığı yüzdesini ölç. Planlanan yöntemi kullanabiliyorsan iki sonucu kaydet.</p>
    <dl><div><dt>Hedef nokta</dt><dd>{coordinates(visit.point)}</dd></div>
      <div><dt>Karşılaştırma noktası</dt><dd>{coordinates(visit.comparison)}</dd></div>
      <div><dt>Ölçüm yöntemi</dt><dd>{visit.protocol}</dd></div></dl>
    {showRegion && <button type="button" className="text-button" onClick={showRegion}><MapPin size={15}/> Bölgeyi haritada aç</button>}
    {visit.received && !message && <p role="status">Bu kontrol için saha ölçümü alındı.</p>}
    {today < visit.firstVisit && <p>Ölçüm girişi {date(visit.firstVisit)} tarihinde açılır.</p>}
    {canWrite && available && <form onSubmit={submit}>
      <label>Ölçüm tarihi<input type="date" name="day" min={visit.firstVisit} max={last} defaultValue={last} required/></label>
      <label>Hedef nokta (%)<input type="number" name="target" min="0" max="100" step=".001" required/></label>
      <label>Karşılaştırma noktası (%)<input type="number" name="comparison" min="0" max="100" step=".001" required/></label>
      <button type="submit" disabled={pending}>{pending?"Kaydediliyor…":"Saha ölçümünü kaydet"}</button>
    </form>}
    {message && <p role={message.saved?"status":"alert"}>{message.text}</p>}
  </section>;
}
