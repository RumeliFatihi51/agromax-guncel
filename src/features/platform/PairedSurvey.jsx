import { useEffect,useState } from "react";
import { ClipboardList,Download } from "lucide-react";
import { api } from "../../api";

const date = day=>new Intl.DateTimeFormat("tr-TR",{dateStyle:"medium",timeZone:"UTC"}).format(new Date(day));
const fmt = value=>new Intl.NumberFormat("tr-TR",{maximumFractionDigits:1}).format(value);
const labels = { accept:"İncelendi ve ölçüme işlendi",reject:"İncelemede reddedildi",pending:"İnceleme bekliyor" };
const messages = {
  wrong_columns:"Sütun adları şablonla eşleşmeli.",
  row_count:"3–32 ölçüm çifti bulunmalı.",
  protocol_mismatch:"Dosyanın yöntemi bu saha kontrolünde kayıtlı yöntemle eşleşmeli.",
  points_too_close:"Sabit kontrol noktaları farklı sayım alanı oluşturmak için birbirine çok yakın.",
  row_format:"Alan biçimi hatalı. Tarih, koordinatlar ve sayıları kontrol et.",
  outside_time_window:"Ölçüm zamanı geçerli ziyaret aralığında olmalı.",
  vegetated_over_inspected:"Bitkiyle örtülü nokta sayısı incelenen sayıyı aşamaz.",
  wrong_site:"Konum, kayıtlı parselde ve doğru kontrol noktasına yakın olmalı.",
  duplicate_sample:"Bu ölçüm noktası ve zamanı zaten kullanılmış.",
  missing_pair:"Bu çiftin hedef veya karşılaştırma sayımı eksik.",
  unbalanced_counts:"Bir çiftte iki noktada eşit sayıda örnek sayılmalı.",
  pairs_required:"İki noktada da ölçülmüş en az üç çift gerekli.",
  multiple_visit_windows:"Bütün sayımlar aynı UTC gününde ve en çok beş saat arayla yapılmalı.",
};
const template = "pair,site,captured_at,longitude,latitude,vegetated,inspected\n";
function download(name,data,type) {
  const url=URL.createObjectURL(new Blob([data],{type}));
  const a=document.createElement("a");
  a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function Summary({ summary,variation }) {
  if (!summary) return null;
  return <div className="paired-survey-summary">
    <dl>
      <div><dt>Hedef örtüsü</dt><dd>%{fmt(summary.target)}</dd></div>
      <div><dt>Karşılaştırma örtüsü</dt><dd>%{fmt(summary.reference)}</dd></div>
      <div><dt>Örtü farkı</dt><dd>{fmt(summary.difference)} yüzde puan</dd></div>
    </dl>
    {variation && <p>Bir ölçüm çifti çıkarıldığında kalan fark {fmt(variation.min)} ile {fmt(variation.max)} yüzde puan arasında.
      {!variation.stableLabel&&" Kontrol eşiğinin hangi tarafında kaldığı değişiyor."}</p>}
  </div>;
}

export default function PairedSurvey({ fieldId,job,region,geometryVersion,visit,canWrite,onRefresh }) {
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [response,setResponse]=useState(null);
  const [selected,setSelected]=useState(null);
  const [list,setList]=useState([]);
  const [notice,setNotice]=useState(null);
  const [refresh,setRefresh]=useState(0);
  const endpoint="v1/fields/"+fieldId+"/learning/region-surveys";
  const jobId=job.id,regionId=region.id;
  const audit=visit?.jobId===jobId && visit.regionId===regionId ? visit : null;
  useEffect(()=>{
    if (!open) return;
    const controller=new AbortController();
    api(endpoint+"?job="+jobId+"&region="+regionId,undefined,"GET",{signal:controller.signal}).then(value=>{
      if (!controller.signal.aborted) setList(value.list??[]);
    }).catch(error=>{if (!controller.signal.aborted) setNotice({error:true,text:error.message});});
    return ()=>controller.abort();
  },[endpoint,jobId,regionId,open,refresh]);

  async function prepare(event) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    setBusy(true);setNotice(null);setResponse(null);
    try {
      const file=data.get("survey");
      if (!file?.size || file.size>40000) throw new Error("40 KB veya daha küçük bir CSV dosyası seç.");
      const input={jobId,regionId,geometry:geometryVersion,csv:await file.text(),metadata:{
        source:data.get("source"),protocol:audit?.protocol??data.get("protocol"),device:data.get("device"),
        visitReference:data.get("reference"),permissionConfirmed:data.get("permission")==="on",
      }};
      const { review }=await api(endpoint,{...input,mode:"check"});
      setResponse({input,review});
    } catch(error) {setNotice({error:true,text:error.message});}
    finally {setBusy(false);}
  }
  async function save() {
    setBusy(true);setNotice(null);
    try {
      await api(endpoint,{...response.input,mode:"save",checkedDigest:response.review.digest});
      setResponse(null);setRefresh(value=>value+1);
      setNotice({text:"Sayım dosyası kaydedildi. Başka bir yetkili kullanıcı inceleyebilir."});
    } catch(error) {setNotice({error:true,text:error.message});}
    finally {setBusy(false);}
  }
  async function show(id) {
    setBusy(true);setNotice(null);
    try {setSelected((await api(endpoint+"/"+id)).report);}
    catch(error) {setNotice({error:true,text:error.message});}
    finally {setBusy(false);}
  }
  async function review(event) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    const decision=data.get("decision");
    setBusy(true);setNotice(null);
    try {
      await api(endpoint+"/"+selected.id+"/decision",{decision,reason:data.get("reason")});
      setSelected((await api(endpoint+"/"+selected.id)).report);
      setRefresh(value=>value+1);
      setNotice({text:labels[decision]+"."});
      onRefresh();
    } catch(error) {setNotice({error:true,text:error.message});}
    finally {setBusy(false);}
  }
  return <details className="paired-survey" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><ClipboardList size={17}/> Saha sayımlarını dosyadan incele</summary>
    <p>Her ölçüm çifti için bir hedef ve bir karşılaştırma satırı yükle. Nokta sayıları, koordinatlar ve ölçüm zamanı birlikte kontrol edilir.</p>
    <button type="button" className="text-button" onClick={()=>download("agromax-saha-sayimi.csv",template,"text/csv;charset=utf-8")}>
      <Download size={15}/> CSV şablonunu indir
    </button>
    {audit && <p>Ölçüm yöntemi <strong>{audit.protocol}</strong> · Ziyaret {date(audit.firstVisit)} – {date(audit.lastVisit)}</p>}
    {canWrite && <form onSubmit={prepare} onChange={()=>{setResponse(null);setNotice(null);}}>
      <label>Saha sayımı CSV dosyası<input name="survey" type="file" accept=".csv,text/csv" required disabled={busy}/></label>
      <label>Kaynak adı<input name="source" minLength={3} maxLength={160} required disabled={busy}/></label>
      {!audit && <label>Yöntem ve sürümü<input name="protocol" minLength={3} maxLength={120} required disabled={busy}/></label>}
      <label>Ölçüm cihazı veya araç<input name="device" minLength={3} maxLength={120} required disabled={busy}/></label>
      <label>Saha kaydı referansı<input name="reference" minLength={3} maxLength={140} required disabled={busy}/></label>
      <label className="water-pilot-consent"><input name="permission" type="checkbox" required disabled={busy}/> Sayım kayıtlarını kullanma iznim var.</label>
      <button type="submit" disabled={busy}>Sayım dosyasını kontrol et</button>
    </form>}
    {response && <>
      <p role="status">{response.review.parsedPairs} eşli sayım · Kayıtlı noktadan en çok {response.review.radiusM} m</p>
      <Summary {...response.review}/>
      {!!response.review.issues.length && <ul className="paired-survey-issues">
        {response.review.issues.map((issue,index)=><li key={issue.code+"/"+index}>Satır {issue.row} · {messages[issue.code]}
          {issue.fields && " ("+issue.fields.join(", ")+")"}</li>)}
      </ul>}
      {response.review.ready && <button type="button" onClick={save} disabled={busy}>Sayımı incelemeye gönder</button>}
    </>}
    {notice && <p role={notice.error?"alert":"status"}>{notice.text}</p>}
    {list.length>0 && <div className="intel-table-scroll"><table>
      <thead><tr><th scope="col">Kayıt</th><th scope="col">Tarih</th><th scope="col">Durum</th></tr></thead>
      <tbody>{list.map(row=><tr key={row.id}>
        <th scope="row"><button type="button" className="text-button" disabled={busy} onClick={()=>show(row.id)}>{row.source}</button></th>
        <td>{date(row.measuredOn)}</td><td>{labels[row.decision??"pending"]}</td>
      </tr>)}</tbody>
    </table></div>}
    {selected && <section aria-label="Saha sayımı inceleme kaydı" className="paired-survey-record">
      <h5>{selected.snapshot.metadata.source}</h5>
      <p>{labels[selected.decision??"pending"]} · {selected.snapshot.metadata.device} · {selected.snapshot.metadata.visitReference}</p>
      <Summary {...selected.snapshot}/>
      {selected.reason && <p>{selected.reason}</p>}
      <button className="text-button" type="button" onClick={()=>download("agromax-sayim-"+selected.id.slice(0,8)+".csv",selected.csv,"text/csv;charset=utf-8")}>
        <Download size={15}/> Kayıtlı dosyayı indir
      </button>
      {selected.canDecide && <form onSubmit={review}>
        <label>İnceleme kararı<select name="decision" required disabled={busy}>
          <option value="">Seç</option><option value="accept">Ölçümü kabul et</option><option value="reject">Kaydı reddet</option>
        </select></label>
        <label>Karar gerekçesi<textarea name="reason" required minLength={12} maxLength={500} disabled={busy}/></label>
        <button type="submit" disabled={busy}>İnceleme kararını kaydet</button>
      </form>}
    </section>}
  </details>;
}
