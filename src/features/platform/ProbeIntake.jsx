import { useEffect,useState } from "react";
import { Download, MapPin, Radio, Plus } from "lucide-react";
import { api } from "../../api";
import { usePilotJob } from "./usePilotJob";

const columns="probe,captured_at,top_cm,bottom_cm,moisture,unit,status\n";
const states={queued:"Sırada",running:"İşleniyor",succeeded:"Ölçümler kaydedildi",failed:"İşlem tamamlanamadı",canceled:"İptal edildi"};
const explain={
  duplicate_stratum:"Aynı bölge kodu iki kez kullanılmış.",
  duplicate_probe:"Aynı prob kodu iki kez kullanılmış.",
  area_share_total:"Ölçüm bölgelerinin toplam alan payı %100 olmalı.",
  window_duration:"Günlük ölçüm penceresi en fazla dört saat olmalı.",
  unknown_stratum:"Prob için geçerli bir ölçüm bölgesi seç.",
  calibration_dates:"Kalibrasyon bitişi, başlangıç gününden önce.",
  probe_outside:"Prob kayıtlı parsel sınırının dışında.",
  same_probe_site:"Birden çok prob aynı konuma kaydedilmiş.",
  stratum_without_probe:"Ölçüm bölgesinde kayıtlı prob bulunmuyor.",
  wrong_headers:"CSV sütunları şablonla eşleşmiyor.",
  row_count:"CSV en çok 2.500 okuma içerebilir.",
  measured_soil_required:"Bu hesap için ölçülmüş toprak profili gerekli.",
  bad_columns:"Bir veya daha fazla sütun geçersiz.",
  unknown_probe:"CSV’deki prob kodu cihaz listesinde bulunmuyor.",
  invalid_depth_or_unit:"Derinlik ya da nem birimi geçersiz.",
  outside_season_or_future:"Ölçüm gelecekte veya seçili sezon dışında.",
  duplicate_reading:"Aynı probun zamanı ve derinliği tekrar girilmiş.",
  expired_calibration:"Ölçüm sırasında kalibrasyon süresi dolmuş.",
  outside_measurement_window:"Okuma seçilen saat aralığının dışında.",
  offline:"Cihaz ölçüm sırasında çevrim dışı.",
  suspect:"Sağlayıcı bu ölçümü şüpheli olarak işaretlemiş.",
  missing_probe:"Bu gün için prob kaydı eksik.",
  depth_gap_or_overlap:"Probun derinlik katmanları birbirine bitişik olmalı.",
  few_repeats:"Bir katman için en az 15 dakika arayla iki okuma gerekli.",
  partial_profile:"Okumalar kök derinliğinin tamamını kapsamıyor.",
  incompatible_depths:"Probların katman sınırları birbirinden farklı.",
  changing_in_window:"Pencere içinde nem belirgin değişiyor.",
};
const tr=new Intl.NumberFormat("tr-TR",{maximumFractionDigits:2});
const stamp=()=>new Date().toISOString().slice(0,10);
const defaultProbes=[{key:1,zone:1},{key:2,zone:2}];
const defaultZones=[1,2];
function download(name,content,type) {
  const url=URL.createObjectURL(new Blob([content],{type}));
  const a=document.createElement("a");a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function text(data,key) {return String(data.get(key)??"").trim();}
function numeric(data,key) {return Number(data.get(key));}

function Problems({ title,issues,total }) {
  if (!issues.length) return null;
  return <details>
    <summary>{title} · {total??issues.length}</summary>
    <ul>{issues.map((item,index)=><li key={item.code+"/"+index}>
      {item.row&&"Satır "+item.row+" · "}{item.day&&item.day+" · "}{item.probe&&item.probe+" · "}
      {explain[item.code]??item.code}{item.detail&&" ("+item.detail+")"}
    </li>)}</ul>
  </details>;
}
function ProbeReview({review}) {
  return <div className="probe-review" aria-live="polite">
    <p><strong>{review.usableDays} gün kullanıma hazır</strong> · {review.readings} işlenen okuma · {tr.format(review.rootCm)} cm kayıtlı kök derinliği</p>
    <Problems title="Dosyada düzeltilecek yerler" issues={review.issues} total={review.issueCount}/>
    <Problems title="Hesaba alınmayan okumalar" issues={review.exclusions} total={review.excludedCount}/>
    {!!review.days.length&&<div className="intel-table-scroll"><table>
      <thead><tr><th scope="col">Gün</th><th scope="col">Prob</th><th scope="col">Profil</th><th scope="col">Ölçüm aralığı genişliği</th></tr></thead>
      <tbody>{review.days.map(row=><tr key={row.day}><th scope="row">{row.day}</th><td>{row.probes}</td>
        <td>{row.supported?"Tam profil":[...row.issues,...row.warnings].map(item=>explain[item.code]??item.code).join(" ")}</td>
        <td>{row.boundMm===null?"—":tr.format(row.boundMm)+" mm"}</td></tr>)}</tbody>
    </table></div>}
  </div>;
}
export default function ProbeIntake({endpoint,report,onSaved}) {
  const url=endpoint+"/probe-intake";
  const [open,setOpen]=useState(false);
  const [configuration,setConfiguration]=useState(null);
  const [probes,setProbes]=useState(defaultProbes);
  const [zones,setZones]=useState(defaultZones);
  const [job,setJob]=useState(null);
  const [document,setDocument]=useState(null);
  const [result,setResult]=useState(null);
  const [pending,setPending]=useState(false);
  const [problem,setProblem]=useState("");
  const [updated,setUpdated]=useState(0);
  usePilotJob(job,setJob,async()=>{
    setUpdated(n=>n+1);
    await onSaved();
  });
  useEffect(()=>{
    if (!open) return;
    const ctl=new AbortController();
    api(url+"?season="+report.season,undefined,"GET",{signal:ctl.signal}).then(value=>{
      if (!ctl.signal.aborted) setConfiguration(value);
    }).catch(error=>{if (!ctl.signal.aborted) setProblem(error.message);});
    return ()=>ctl.abort();
  },[open,updated,url,report.season]);
  const busy=pending||["queued","running"].includes(job?.state);
  async function inspect(event) {
    event.preventDefault();
    setProblem("");setResult(null);setPending(true);
    try {
      const form=new FormData(event.currentTarget);
      const file=form.get("observations");
      if (!file?.size||file.size>160000) throw new Error("160 KB veya daha küçük bir CSV dosyası seç.");
      const input={season:report.season,soilId:form.get("soil"),geometryVersion:report.geometry,
        source:text(form,"source"),measurementMethod:text(form,"method"),sitePlan:text(form,"sitePlan"),
        windowStartHourUtc:numeric(form,"start"),windowEndHourUtc:numeric(form,"end"),
        permissionConfirmed:form.get("consent")==="on",csv:await file.text(),
        strata:zones.map(key=>({id:"area-"+key,name:text(form,"zone-"+key),areaPercent:numeric(form,"area-"+key)})),
        probes:probes.map(({key,zone})=>({id:text(form,"id-"+key),stratum:"area-"+zone,
          longitude:numeric(form,"longitude-"+key),latitude:numeric(form,"latitude-"+key),
          calibrationId:text(form,"calibration-"+key),validFrom:text(form,"from-"+key),validThrough:text(form,"through-"+key),
          accuracyPp:numeric(form,"accuracy-"+key)})),
      };
      const value=await api(url,{...input,mode:"check"});
      setResult({input,review:value.review});
    } catch(error) {setProblem(error.message);}
    finally {setPending(false);}
  }
  async function save() {
    setProblem("");setPending(true);
    try {
      const value=await api(url,{...result.input,mode:"save",checkedDigest:result.review.digest});
      setJob(value.job);
      setResult(null);
      if(value.job.state==="succeeded"){setUpdated(n=>n+1);await onSaved();}
    } catch(error){setProblem(error.message);}
    finally{setPending(false);}
  }
  async function openReport(id) {
    setProblem("");setPending(true);
    try {setDocument((await api(url+"/"+id)).job);}
    catch(error){setProblem(error.message);}
    finally{setPending(false);}
  }
  const moreZone=()=>{setResult(null);setZones(items=>[...items,(items.at(-1)??0)+1]);};
  const moreProbe=()=>{setResult(null);setProbes(items=>[...items,{key:(items.at(-1)?.key??0)+1,zone:zones[0]}]);};
  return <details className="probe-intake" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><Radio size={17}/> Prob kayıtlarından kök profili oluştur</summary>
    <p>Ölçüm bölgelerini, probların konumlarını ve kalibrasyon kayıtlarını gir. AgroMax, aynı derinlik ve saatteki ölçümleri alan payına göre birleştirir.</p>
    {configuration&&!configuration.soils.length&&<p>Önce seçilen sezon için ölçülmüş bir toprak profili yükle.</p>}
    {configuration?.soils.length>0&&<form onSubmit={inspect} onChange={()=>setResult(null)}>
      <label>Referans toprak profili<select name="soil" required disabled={busy}>
        {configuration.soils.map(row=><option key={row.id} value={row.id}>{row.source} · {row.day} · {tr.format(row.rootCm)} cm</option>)}
      </select></label>
      <div className="irrigation-settings">
        <label>Veri kaynağı<input name="source" minLength={3} maxLength={160} required disabled={busy}/></label>
        <label>Ölçüm yöntemi<input name="method" minLength={3} maxLength={120} required disabled={busy}/></label>
      </div>
      <label>Yerleşim planı referansı<input name="sitePlan" minLength={8} maxLength={160} required disabled={busy} placeholder="Örnek: 3 Nisan yerleşim krokisi"/></label>
      <details><summary><MapPin size={16}/> Ölçüm bölgeleri ve prob konumları</summary>
        {zones.map((key,index)=><fieldset key={key} disabled={busy}>
          <legend>Ölçüm bölgesi {index+1}</legend>
          <div className="irrigation-settings">
            <label>Bölge adı<input name={"zone-"+key} minLength={3} maxLength={80} defaultValue={index===0?"Birinci bölge":index===1?"İkinci bölge":""} required/></label>
            <label>Alan payı (%)<input name={"area-"+key} type="number" min=".01" max="100" step="any" defaultValue={index<2?50:""} required/></label>
          </div>
        </fieldset>)}
        <button type="button" disabled={busy||zones.length>=6} onClick={moreZone}><Plus size={16}/> Ölçüm bölgesi ekle</button>
        {zones.length>2&&<button type="button" disabled={busy||probes.some(item=>item.zone===zones.at(-1))} onClick={()=>{setResult(null);setZones(items=>items.slice(0,-1));}}>Son bölgeyi kaldır</button>}
        {probes.map(({key,zone},index)=><fieldset key={key} disabled={busy}>
          <legend>Prob {index+1}</legend>
          <div className="irrigation-settings">
            <label>CSV’deki prob kodu<input name={"id-"+key} defaultValue={"prob-"+key} required pattern="[a-zA-Z0-9_\-]{1,36}"/></label>
            <label>Ölçüm bölgesi<select value={zone} onChange={event=>setProbes(items=>items.map(item=>item.key===key?{...item,zone:Number(event.target.value)}:item))}>
              {zones.map((item,position)=><option key={item} value={item}>Bölge {position+1}</option>)}
            </select></label>
            <label>Boylam<input type="number" name={"longitude-"+key} min="-180" max="180" step="any" required/></label>
            <label>Enlem<input type="number" name={"latitude-"+key} min="-85" max="85" step="any" required/></label>
            <label>Kalibrasyon kaydı<input name={"calibration-"+key} minLength={3} maxLength={96} required/></label>
            <label>Doğruluk (yüzde puan)<input type="number" name={"accuracy-"+key} min=".01" max="15" step="any" required/></label>
            <label>Kalibrasyon başlangıcı<input type="date" name={"from-"+key} max={stamp()} required/></label>
            <label>Geçerlilik sonu<input type="date" name={"through-"+key} required/></label>
          </div>
        </fieldset>)}
        <button type="button" disabled={busy||probes.length>=12} onClick={moreProbe}><Plus size={16}/> Prob ekle</button>
        {probes.length>2&&<button type="button" disabled={busy} onClick={()=>{setResult(null);setProbes(items=>items.slice(0,-1));}}>Son probu kaldır</button>}
      </details>
      <div className="irrigation-settings">
        <label>Günlük başlangıç saati (UTC)<input name="start" type="number" min="0" max="22" defaultValue="16" required disabled={busy}/></label>
        <label>Günlük bitiş saati (UTC)<input name="end" type="number" min="1" max="24" defaultValue="19" required disabled={busy}/></label>
      </div>
      <button type="button" className="text-button" onClick={()=>download("agromax-prob-okumalari.csv",columns,"text/csv;charset=utf-8")}><Download size={15}/> Prob şablonunu indir</button>
      <label>Prob okumaları CSV dosyası<input name="observations" type="file" accept=".csv,text/csv" required disabled={busy}/></label>
      <label className="water-pilot-consent"><input name="consent" type="checkbox" required disabled={busy}/> Dosyayı ve cihaz konumlarını kullanma iznim var.</label>
      <button type="submit" disabled={busy} onClick={event=>{
        // Expose any required coordinate fields before the browser focuses an invalid input.
        const form=event.currentTarget.form;
        form.querySelectorAll("details").forEach(item=>{if(item.querySelector(":invalid")) item.open=true;});
      }}>Probları ve katmanları kontrol et</button>
    </form>}
    {problem&&<p role="alert">{problem}</p>}
    {result&&<><ProbeReview review={result.review}/>
      {result.review.ready&&<button type="button" onClick={save} disabled={busy}>Uygun ölçümleri kaydet</button>}
    </>}
    {job&&<p role="status">{states[job.state]}{job.error?.message&&" · "+job.error.message}</p>}
    {configuration?.jobs?.length>0&&<details><summary>Önceki prob çalışmaları</summary>
      <ul>{configuration.jobs.map(item=><li key={item.id}><button type="button" className="text-button" disabled={busy} onClick={()=>openReport(item.id)}>
        {item.source} · {new Date(item.createdAt).toLocaleDateString("tr-TR")} · {states[item.state]}
      </button></li>)}</ul>
    </details>}
    {document?.archive&&<section aria-label="Prob çalışmasının kayıtlı girdileri">
      <p>{document.archive.context.source} · {states[document.state]} · {tr.format(document.archive.soil.rootCm)} cm</p>
      {document.result?.quality&&<ProbeReview review={document.result.quality}/>}
      <button type="button" onClick={()=>download("agromax-prob-"+document.id.slice(0,8)+".json",JSON.stringify(document,null,2),"application/json")}>
        <Download size={16}/> Ham okumaları ve yöntem kaydını indir
      </button>
    </section>}
  </details>;
}
