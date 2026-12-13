import { useState } from "react";
import { api } from "../../api";
import { usePilotJob } from "./usePilotJob";

const kinds=[
  {id:"soil",label:"Toprak profili",origin:"measurement",columns:"field_capacity,wilting_point,root_depth_m,initial_depletion_mm,unit"},
  {id:"weather",label:"Günlük meteoroloji",origin:"provider",columns:"date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c"},
  {id:"irrigation",label:"Gerçekleşen sulama",origin:"measurement",columns:"date,gross_mm"},
  {id:"moisture",label:"Kök nemi profilleri",origin:"measurement",columns:"date,top_cm,bottom_cm,moisture,unit"},
  {id:"forecast_weather",label:"Arşivlenmiş hava tahmini",origin:"provider",columns:"date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c"},
];
const depthWarnings={missing_depth:"Derinlik boşluğu",overlapping_layers:"Çakışan katmanlar",
  beyond_root_zone:"Kök bölgesini aşan ölçüm",incomplete_profile:"Eksik kök profili"};
const dateNow=()=>new Date().toISOString().slice(0,10);

export default function StudyIntake({ endpoint,report,onSaved }) {
  const [selected,setSelected]=useState(["soil","weather","irrigation"]);
  const [checked,setChecked]=useState(null);
  const [job,setJob]=useState(null);
  const [failure,setFailure]=useState("");
  const [busy,setBusy]=useState(false);
  usePilotJob(job,setJob,onSaved);
  const review=checked?.review;
  const quality=review?.quality;
  const working=busy||["queued","running"].includes(job?.state);
  async function inspect(event) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    setBusy(true);setChecked(null);setFailure("");setJob(null);
    try {
      const sources=selected.map(kind=>({kind,file:form.get(kind+"-file"),
        source:form.get(kind+"-source"),measurementMethod:form.get(kind+"-method"),
        origin:form.get(kind+"-origin"),observedOn:form.get(kind+"-day"),permissionConfirmed:true}));
      if (sources.reduce((total,item)=>total+item.file.size,0)>160000)
        throw new Error("Toplam CSV boyutu 160 KB’ı geçmemeli.");
      const files=await Promise.all(sources.map(async ({file,...source})=>({...source,label:file.name,csv:await file.text()})));
      const request={season:report.season,geometryVersion:report.geometry,files};
      const value=await api(endpoint+"/intake",{...request,mode:"check"});
      setChecked({request,review:value.review});
    } catch(error) {setFailure(error.message);}
    finally {setBusy(false);}
  }
  async function save() {
    setBusy(true);setFailure("");
    try {
      const value=await api(endpoint+"/intake",{...checked.request,mode:"save",checkedDigest:review.digest});
      setJob(value.job);
      if (value.job.state==="succeeded") await onSaved();
    } catch(error) {setFailure(error.message);}
    finally {setBusy(false);}
  }
  function toggle(id) {
    setSelected(values=>values.includes(id)?values.filter(value=>value!==id):[...values,id]);
    setChecked(null);
  }
  return <details><summary>Saha verilerini toplu kontrol et</summary>
    <p>Bu paket seçili parselin {report.season}/{report.season+1} sezonuna ve güncel sınırına bağlanır.</p>
    <form onSubmit={inspect} onChange={()=>setChecked(null)}>
      {kinds.map(kind=><fieldset key={kind.id}>
        <legend>{kind.label}</legend>
        <label className="water-pilot-consent"><input type="checkbox" checked={selected.includes(kind.id)} onChange={()=>toggle(kind.id)} disabled={working}/> Pakete ekle</label>
        {selected.includes(kind.id) && <>
          <small>CSV sütunları · {kind.columns.replaceAll(",",", ")}</small>
          <label>{kind.label} CSV dosyası<input name={kind.id+"-file"} type="file" accept=".csv,text/csv" required disabled={working}/></label>
          <label>Kaynak adı<input name={kind.id+"-source"} required maxLength={160} disabled={working}/></label>
          <label>Ölçüm veya üretim yöntemi<input name={kind.id+"-method"} required maxLength={160} disabled={working}/></label>
          <label>Kaynağın tarihi<input name={kind.id+"-day"} type="date" required max={dateNow()} disabled={working}/></label>
          <label>Kaynak türü<select name={kind.id+"-origin"} defaultValue={kind.origin} disabled={working}>
            <option value="measurement">Ölçüm</option><option value="provider">Sağlayıcı</option><option value="declaration">Beyan</option>
          </select></label>
        </>}
      </fieldset>)}
      <label className="water-pilot-consent"><input type="checkbox" required/> Dosyalardaki verileri kullanma iznim var.</label>
      <button type="submit" disabled={working||!selected.length}>Dosyaları kontrol et</button>
    </form>
    {failure && <p role="alert">{failure}</p>}
    {review && <>
      <h4>Dosya ve veri kapsamı</h4>
      <ul>{review.files.map(file=><li key={file.kind}>
        <strong>{file.label}</strong> · {file.state==="accepted"?file.count+" geçerli satır":file.error}
        {file.details?.errors && <ul>{file.details.errors.map(({row,reason})=><li key={row}>Satır {row} · {reason}</li>)}</ul>}
        {file.details?.expected && <p>Beklenen sütunlar · {file.details.expected.join(", ")}</p>}
      </li>)}</ul>
      <p>{quality.balanced ? "Paket su dengesi için eksiksiz günlük girdi içeriyor." : "Bu paket tek başına su dengesi başlatmak için gerekli girdileri tamamlamıyor."}</p>
      {quality.sourcesNeedingMeasurements.length>0 && <p>Saha ölçümü gereken dosyalar · {quality.sourcesNeedingMeasurements.map(id=>kinds.find(kind=>kind.id===id)?.label).join(", ")}</p>}
      <p>{quality.weatherDays} hava günü · {quality.irrigationZeroDays} kayıtlı sıfır sulama günü.</p>
      {quality.weatherGaps.length>0 && <p>Hava verisi eksik günler · {quality.weatherGaps.join(", ")}</p>}
      {quality.missingIrrigation.length>0 && <p>Sulama kaydı olmayan günler · {quality.missingIrrigation.join(", ")}</p>}
      {quality.irrigationOutsideWeather.length>0 && <p>Hava kapsamı dışında sulama · {quality.irrigationOutsideWeather.join(", ")}</p>}
      {!!quality.profiles.length && <ul>{quality.profiles.map(profile=><li key={profile.date}>
        {profile.date} · {profile.depthCm} cm · {profile.problem ? depthWarnings[profile.problem] : "Tam profil"}</li>)}</ul>}
      <p>Hava dosyasının kapsadığı ufuklar · {quality.forecast.filter(row=>row.complete).map(row=>row.horizon+" gün").join(", ") || "Hazır ufuk yok"}</p>
      <button type="button" disabled={working||!review.ready||job?.state==="succeeded"} onClick={save}>Kontrol edilen paketi kaydet</button>
    </>}
    {working && <p role="status">Paket işleniyor…</p>}
    {job?.error && <p role="alert">{job.error.message}</p>}
    {job?.state==="succeeded" && <p role="status">Paket kaydedildi · {job.result?.datasets?.length??review?.files.length} veri sürümü.</p>}
  </details>;
}
