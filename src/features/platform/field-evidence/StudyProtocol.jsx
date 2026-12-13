
import { useMemo, useState } from "react";
import { MapPin, Save } from "lucide-react";
import StudyMap from "./StudyMap";
import { armKeys, dateAfter, kindLabel, uid } from "./format";

const blankPoint = ["",""];
const parsePoint = parts => parts.every(part=>part!==""&&Number.isFinite(Number(part)))?parts.map(Number):null;

export default function StudyProtocol({options,field,t,onSave,onCancel,busy,prefill}) {
  const selected = options.findings.find(row=>row.id===prefill.discovery);
  const [finding,setFinding]=useState(selected?.id??"");
  const [portfolio,setPortfolio]=useState(()=>options.plans.some(row=>row.id===prefill.portfolio)?prefill.portfolio:"");
  const [forecast,setForecast]=useState("");
  const [points,setPoints]=useState({
    reference:selected?.points?.reference?.map(String)??blankPoint,
    alternative:selected?.points?.alternative?.map(String)??blankPoint,
  });
  const [picking,setPicking]=useState("reference");
  const [localError,setLocalError]=useState("");
  const mapPoints=useMemo(()=>Object.fromEntries(armKeys.map(arm=>[arm,parsePoint(points[arm])])),[points]);
  function updateFinding(value) {
    setFinding(value);
    const sites=options.findings.find(row=>row.id===value)?.points;
    if(sites)setPoints(current=>({
      reference:sites.reference?.map(String)??current.reference,
      alternative:sites.alternative?.map(String)??current.alternative,
    }));
  }
  function setPoint(arm,coords) {
    setPoints(current=>({...current,[arm]:coords.map(String)}));
  }
  function submit(event) {
    event.preventDefault();
    setLocalError("");
    const form=new FormData(event.currentTarget);
    if(!finding&&!portfolio){
      setLocalError(t("Bir Discovery bulgusu veya onaylı işletme planı seç.","Select a Discovery finding or an approved farm plan."));
      return;
    }
    if(!mapPoints.reference||!mapPoints.alternative){
      setLocalError(t("Parselde iki ölçüm noktası seç.","Select two sampling sites inside the parcel."));
      return;
    }
    onSave({
      mutation:uid(),geometry:options.geometry,title:form.get("title"),
      discovery:finding||null,portfolio:portfolio||null,
      ...(forecast&&{forecast:{run:forecast.split("/")[0],option:forecast.split("/")[1]}}),
      question:form.get("question"),baselineDay:form.get("baselineDay"),
      interventionDay:form.get("interventionDay"),followupDay:form.get("followupDay"),
      depthCm:Number(form.get("depthCm")), technique:form.get("technique"),
      replicates:Number(form.get("replicates")),minGainPp:Number(form.get("minGainPp")),
      maxWaterExtraM3:Number(form.get("maxWaterExtraM3")),
      reference:{point:mapPoints.reference,practice:form.get("reference")},
      alternative:{point:mapPoints.alternative,practice:form.get("alternative")},
    });
  }
  return <form onSubmit={submit} className="field-study-form">
    <div className="field-study-section-head">
      <h2>{t("Yeni saha protokolü","New field protocol")}</h2>
    </div>
    <fieldset disabled={busy}>
      <legend>{t("Araştırma sorusu ve kaynaklar","Research question and sources")}</legend>
      <div className="field-study-grid">
        <label>{t("Deney adı","Study title")}<input required name="title" minLength={3} maxLength={120}/></label>
        <label>{t("Discovery bulgusu","Discovery finding")}
          <select value={finding} onChange={event=>updateFinding(event.target.value)}>
            <option value="">{t("Bulgu seç","Select finding")}</option>
            {options.findings.map(row=><option key={row.id} value={row.id}>
              {row.day} · {row.control?.title?.[t(0,1)]??row.status}
            </option>)}
          </select>
        </label>
        <label>{t("Onaylı işletme planı","Approved farm plan")}
          <select value={portfolio} onChange={event=>{setPortfolio(event.target.value);setForecast("");}}>
            <option value="">{t("Plan seç","Select plan")}</option>
            {options.plans.map(row=><option key={row.id} value={row.id}>{row.title}</option>)}
          </select>
        </label>
        {!portfolio&&options.forecastChoices.length>0&&<label>{t("Bağlanacak su tahmini","Water forecast to link")}
          <select value={forecast} onChange={event=>setForecast(event.target.value)}>
            <option value="">{t("Tahmin seç","Select forecast")}</option>
            {options.forecastChoices.map(run=><optgroup key={run.run} label={run.issued+" · "+run.run.slice(0,8)}>
              {run.options.map(choice=><option key={choice.key} value={run.run+"/"+choice.key}>
                {choice.key} · {choice.volumeM3} m³
              </option>)}
            </optgroup>)}
          </select>
        </label>}
      </div>
      <label>{t("Hangi soruyu saha ölçümüyle sınayacaksın?","What question will the field measurements address?")}
        <textarea required name="question" minLength={8} maxLength={500} rows={2}/>
      </label>
    </fieldset>
    <fieldset disabled={busy}>
      <legend>{t("Kontrol ve alternatif alan","Reference and alternative sites")}</legend>
      <div className="field-study-site-grid">
        {armKeys.map(arm=><article key={arm} className={"field-study-site is-"+arm}>
          <h3>{kindLabel(arm,t)}</h3>
          <label>{t("Bu noktada uygulanacak yöntem","Practice at this site")}
            <textarea required name={arm} minLength={3} maxLength={500} rows={2}/>
          </label>
          <div className="field-study-coordinates">
            {[t("Boylam","Longitude"),t("Enlem","Latitude")].map((label,index)=><label key={label}>
              {label}
              <input required type="number" min={index?-90:-180} max={index?90:180} step="any"
                value={points[arm][index]} onChange={event=>{
                  const value=event.target.value;
                  setPoints(current=>({...current,[arm]:points[arm].map((x,i)=>i===index?value:x)}));
                }}/>
            </label>)}
          </div>
          <button className="secondary" type="button" aria-pressed={picking===arm} onClick={()=>setPicking(arm)}>
            <MapPin size={16}/>{t("Haritada bu noktayı seç","Pick this site on the map")}
          </button>
        </article>)}
      </div>
      <StudyMap geometry={field.geometry} points={mapPoints} {...{picking,setPoint,t}}/>
    </fieldset>
    <fieldset disabled={busy}>
      <legend>{t("Takvim ve ölçüm koşulları","Calendar and sampling conditions")}</legend>
      <div className="field-study-grid">
        <label>{t("Başlangıç günü","Baseline day")}<input name="baselineDay" type="date" required min={options.today} defaultValue={options.today}/></label>
        <label>{t("Uygulama günü","Intervention day")}<input name="interventionDay" type="date" required min={dateAfter(options.today,1)} defaultValue={dateAfter(options.today,1)}/></label>
        <label>{t("İzleme günü","Follow-up day")}<input name="followupDay" type="date" required min={dateAfter(options.today,2)} defaultValue={dateAfter(options.today,3)}/></label>
        <label>{t("Ölçüm derinliği (cm)","Sampling depth (cm)")}<input name="depthCm" type="number" required min={5} max={200} defaultValue={30}/></label>
        <label>{t("Ölçüm yöntemi","Measurement method")}
          <select name="technique">
            <option value="calibrated_probe">{t("Kalibre nem sensörü","Calibrated moisture probe")}</option>
            <option value="laboratory_gravimetric_converted">{t("Hacimsel neme dönüştürülmüş laboratuvar ölçümü","Gravimetric laboratory sample converted to volumetric")}</option>
          </select>
        </label>
        <label>{t("Nokta başına tekrar","Replicates per site")}<input name="replicates" type="number" required min={2} max={8} defaultValue={3}/></label>
      </div>
    </fieldset>
    <fieldset disabled={busy}>
      <legend>{t("Önceden belirlenen karşılaştırma eşiği","Predefined comparison threshold")}</legend>
      <div className="field-study-grid">
        <label>{t("En az iyileşme (yüzde puanı)","Minimum improvement (percentage points)") }
          <input type="number" name="minGainPp" required min={0.5} max={25} step="any" defaultValue={2}/>
        </label>
        <label>{t("En fazla ek su (m³)","Maximum additional water (m³)")}
          <input type="number" name="maxWaterExtraM3" required min={0} max={100000} step="0.001" defaultValue={0}/>
        </label>
      </div>
    </fieldset>
    {localError&&<p role="alert" className="field-study-alert">{localError}</p>}
    <div className="field-study-actions">
      <button type="submit" className="primary" disabled={busy}><Save size={16}/>{t("Protokolü kaydet","Save protocol")}</button>
      <button type="button" className="secondary" disabled={busy} onClick={onCancel}>{t("Vazgeç","Cancel")}</button>
    </div>
  </form>;
}
