import { useState } from "react";
import { ClipboardList, Crosshair, FileUp, Plus, Trash2 } from "lucide-react";
import { addDays, dayRange, downloadFile, format, kindLabels, localDate, numberField, scopeLabels } from "./presentation";

import CropCalendarFields, { calendarFrom, configuredCoefficient } from "../crop-intelligence/CropCalendarFields";
import { text as cropText } from "../crop-intelligence/presentation";

const schemas = {
  irrigation: "date,gross_mm",
  weather: "date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c",
  forecast: "date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c",
  moisture: "top_cm,bottom_cm,moisture,unit",
};
const forms = [
  ["soil","Toprak profili"],
  ["moisture","Nem ölçümü"],
  ["irrigation","Sulama"],
  ["weather","Hava"],
  ["forecast","Hava tahmini"],
];
const instructions = {
  soil: "Tarla kapasitesi ve solma noktasını aynı yöntemle ölçülmüş yüzde değerleriyle doldur.",
  moisture: "Gün sonu ölçümünü kalınlıklarıyla gir. Kök bölgesinin tamamını kapsayan ölçüm su hesabında kullanılabilir.",
  irrigation: "Sulama yapılmadıysa 0 gir. Boş bir günün durumu bilinmiyor olarak kalır.",
  weather: "Yerel istasyon ölçümü için bölge içindeki istasyon noktasını işaretle. Yağıştan kök bölgesine giren etkin miktarı kullan.",
  forecast: "Sağlayıcının yayın tarihini kaydet. Hesap günü ile sonraki 7 günü kapsayan hava serisi ilgili ufukları açar.",
};

export function SeasonSetup({ detail, busy, onSave }) {
  const {today,boundary,eligible,researchCrop}=detail;
  const [research,setResearch]=useState(!eligible);
  if(!detail.editable)return null;
  if(!eligible&&!researchCrop)return <p className="zone-tip">{cropText("Su dengesi için desteklenen bir ürün gerekli.", "A supported crop is required for water balance.")}</p>;
  return <details className="zone-form-panel" open={!detail.seasons.length ? true : undefined}>
    <summary>Su dengesi için sezon aç</summary>
    <form onSubmit={event=>{
      event.preventDefault();
      const data=new FormData(event.currentTarget);
      return onSave("seasons",{boundary:boundary.id,sowing:data.get("sowing"),settings:settingsFrom(data),
        ...(research&&researchCrop&&{research:calendarFrom(data,researchCrop)})});
    }}>
      <label>Ekim tarihi<input name="sowing" type="date" required max={today} min={addDays(today,-730)}/></label>
      {eligible&&researchCrop&&<label className="zone-check"><input type="checkbox" checked={research} onChange={event=>setResearch(event.target.checked)}/>
        {cropText("Bağımsız ürün araştırması için evre takvimi kullan", "Use a stage calendar for independent crop research")}</label>}
      {research&&researchCrop&&<CropCalendarFields profile={researchCrop}/>}
      <SettingsFields/>
      <button type="submit" disabled={busy}>Bölge sezonunu oluştur</button>
    </form>
  </details>;
}

function SettingsFields({ value }) {
  return <div className="zone-form-grid">
    <label>Sulama verimi (%)<input type="number" name="efficiency" required min="1" max="100" step="0.1"
      defaultValue={value?.efficiency != null ? Number((value.efficiency*100).toFixed(2)) : ""} placeholder="Örn. 80"/></label>
    <label>İnceleme eşiği (% kapasite)<input type="number" name="threshold" required min="1" max="99" step="0.1"
      defaultValue={value?.thresholdFraction != null ? Number((value.thresholdFraction*100).toFixed(2)) : ""} placeholder="Örn. 50"/></label>
    <label>Gelişim baz sıcaklığı (°C)<input type="number" name="temperature" required min="-10" max="20" step="0.1"
      defaultValue={value?.baseTemperature ?? ""} placeholder="Örn. 0"/></label>
  </div>;
}
function settingsFrom(form) {
  return {efficiency:numberField(form,"efficiency")/100,
    thresholdFraction:numberField(form,"threshold")/100,baseTemperature:numberField(form,"temperature"),
    ...(form.get("anchorSource")&&{anchorSource:form.get("anchorSource")})};
}
function ScopeSettings({ detail, save, busy }) {
  return <details>
    <summary>Model ayarları ve gerekçeli değişiklik</summary>
    <p>Bu değerler teknik varsayımdır. Değişiklik yeni bir hesap olarak kaydedilir.</p>
    <form onSubmit={event=>{
      event.preventDefault();
      const data=new FormData(event.currentTarget);
      return save("inputs",{kind:"settings",value:settingsFrom(data),reason:data.get("reason")});
    }}>
      <SettingsFields key={detail.assessment?.id} value={detail.assessment?.result.settings}/>
      <label>Hesabın başlangıç ölçümü<select name="anchorSource" key={detail.assessment?.id}
        defaultValue={detail.assessment?.result.settings?.anchorSource??""}>
        <option value="">İlk uygun kök ölçümü</option>
        {detail.assessment?.result.anchorOptions.map(item=><option key={item.id} value={item.id}>
          {localDate(item.date)} · {item.source} · {format(item.mm)} mm
        </option>)}
      </select></label>
      <small>Arada kapanmamış bir veri boşluğu varsa sonraki tam kök ölçümünden açıkça yeni seri başlatılabilir.</small>
      <label>Değişiklik gerekçesi<input name="reason" required minLength={4} maxLength={240}/></label>
      <button type="submit" disabled={busy}>Ayarları kaydet ve yeniden hesapla</button>
    </form>
  </details>;
}

function PointInput({ position, setPosition, onPick }) {
  const lon=position?.[0]??"", lat=position?.[1]??"";
  return <div className="zone-form-grid zone-position">
    <label>Boylam<input name="longitude" type="number" required min="-180" max="180" step="any" value={lon}
      onChange={event=>setPosition([event.target.value,lat])}/></label>
    <label>Enlem<input name="latitude" type="number" required min="-85" max="85" step="any" value={lat}
      onChange={event=>setPosition([lon,event.target.value])}/></label>
    <button type="button" onClick={onPick}><Crosshair size={16}/> Noktayı haritada seç</button>
  </div>;
}
function DateField({ label, name = "date", detail, forecast = false, initial = "" }) {
  const displayLimit=forecast?addDays(detail.today,7):detail.today;
  const maximum=name==="date"&&detail.season.cropConfiguration?[displayLimit,detail.season.cropConfiguration.calendar.end].sort()[0]:displayLimit;
  const validInitial=initial>=detail.season.sowing&&initial<=maximum?initial:"";
  return <label>{label}<input name={name} type="date" required min={detail.season.sowing}
    max={maximum} defaultValue={validInitial}/></label>;
}
function WeatherFields({ research }) {
  return <div className="zone-form-grid">
    <label>Referans ET₀ (mm)<input name="et0" type="number" required min="0" max="25" step="any"/></label>
    <label>Etkin yağış (mm)<input name="rain" type="number" required min="0" max="350" step="any"/></label>
    {research?<small>{cropText("Kc ürünün kayıtlı evre takviminden hesaplanır.", "The crop calendar supplies Kc.")}</small>:
      <label>Bitki katsayısı (Kc)<input name="kc" type="number" required min="0" max="2" step="any"/></label>}
    <label>Ortalama sıcaklık (°C)<input name="mean" type="number" required min="-50" max="60" step="any"/></label>
  </div>;
}

function ProfileLayers({ rows, setRows }) {
  const append = () => setRows(items => [...items,(items.at(-1)??0)+1]);
  return <fieldset className="zone-layers">
    <legend>Nem profili katmanları</legend>
    {rows.map((key,index)=><div key={key} className="zone-layer">
      <span className="zone-layer-caption">Katman {index+1}</span>
      <div className="zone-form-grid">
        <label>Üst derinlik (cm)<input name={"upper-"+key} type="number" defaultValue={index===0?0:undefined}
          required min="0" max="299.99" step="any"/></label>
        <label>Alt derinlik (cm)<input name={"lower-"+key} type="number" required min="0.01" max="300" step="any"/></label>
        <label>Hacimsel nem (%)<input name={"moisture-"+key} type="number" required min="0" max="100" step="any"/></label>
      </div>
      {rows.length>1&&<button type="button" className="text-button" onClick={()=>setRows(items=>items.filter(id=>id!==key))}>
        <Trash2 size={14}/> Katmanı çıkar
      </button>}
    </div>)}
    <button type="button" onClick={append} disabled={rows.length>=30}><Plus size={16}/> Katman ekle</button>
  </fieldset>;
}

function sourceMeta(form) {
  return {source:form.get("source"),method:form.get("method"),observedOn:form.get("observedOn"),consent:form.get("consent")==="on"};
}
const pointFrom = form => [numberField(form,"longitude"),numberField(form,"latitude")];
function formInput(form,kind,rows,configuration) {
  const date=form.get("date");
  const head={kind,...sourceMeta(form)};
  if(kind==="soil")return {...head,value:{date,point:pointFrom(form),
    fieldCapacity:numberField(form,"capacity")/100,wiltingPoint:numberField(form,"wilting")/100,
    rootDepthCm:numberField(form,"depth")}};
  if(kind==="moisture")return {...head,value:{date,point:pointFrom(form),timing:form.get("timing"),
    layers:rows.map(key=>({topCm:numberField(form,"upper-"+key),bottomCm:numberField(form,"lower-"+key),
      fraction:numberField(form,"moisture-"+key)/100}))}};
  if(kind==="irrigation")return {...head,rows:[{date,grossMm:numberField(form,"water")}]};
  return {...head,...(kind==="weather"&&{point:pointFrom(form)}),
    rows:[{date,et0Mm:numberField(form,"et0"),effectiveRainMm:numberField(form,"rain"),
      cropCoefficient:configuration?configuredCoefficient(configuration,date):numberField(form,"kc"),meanTempC:numberField(form,"mean")}]};
}

function Provenance({ detail, kind }) {
  return <>
    <div className="zone-form-grid">
      <label>Kaynak adı<input name="source" required minLength={3} maxLength={160}/></label>
      <label>Ölçüm veya üretim yöntemi<input name="method" required minLength={3} maxLength={160}/></label>
      <DateField detail={detail} label={kind==="forecast"?"Tahminin yayın tarihi":"Kaynak kayıt tarihi"} name="observedOn"/>
    </div>
    <label className="zone-check"><input type="checkbox" name="consent" required/> Kaynak ve konum bilgilerini kaydetme iznim var.</label>
  </>;
}
function Timing() {
  return <label>Ölçüm zamanı<select name="timing"><option value="day_end">Gün sonu, son sulama ve yağış sonrası</option>
    <option value="other">Gün içinde veya saat bilinmiyor</option></select></label>;
}
function ManualFields({ detail, kind, position, setPosition, onPick, rows, setRows, initial }) {
  const withPoint=["soil","moisture","weather"].includes(kind);
  return <>
    <DateField detail={detail} label="Kayıt günü" forecast={kind==="forecast"} initial={initial}/>
    {withPoint&&<PointInput {...{position,setPosition,onPick}}/>}
    {kind==="soil"&&<div className="zone-form-grid">
      <label>Tarla kapasitesi (%)<input name="capacity" type="number" required min="0.01" max="100" step="any"/></label>
      <label>Solma noktası (%)<input name="wilting" type="number" required min="0" max="99.99" step="any"/></label>
      <label>Kök derinliği (cm)<input name="depth" type="number" required min="10" max="300" step="any"/></label>
    </div>}
    {kind==="moisture"&&<><Timing/><ProfileLayers {...{rows,setRows}}/></>}
    {kind==="irrigation"&&<label>Uygulanan brüt sulama (mm)<input name="water" type="number" required min="0" max="350" step="any"/></label>}
    {["weather","forecast"].includes(kind)&&<WeatherFields research={!!detail.season.cropConfiguration}/>} 
  </>;
}

function LinkWeather({ detail, save, busy }) {
  const [choice,setChoice]=useState("");
  const data=detail.choices.find(row=>row.originalId===choice);
  return <details>
    <summary>Parseldeki hava kaydını bu bölgeye bağla</summary>
    <p>Seçilen sürüm kayda alınır. Ölçüm kendi parseli veya bölgesi ölçeğinde görünür.</p>
    {detail.choices.length===0?<p>Bu parsel ve sezon için bağlanabilir meteoroloji kaydı bulunamadı.</p>:<form onSubmit={event=>{
      event.preventDefault();
      if(data)return save("inputs",{kind:data.kind,dataset:choice});
    }}>
      <label>Parsel hava kaynağı<select required value={choice} onChange={event=>setChoice(event.target.value)}>
        <option value="">Kaynak seç</option>
        {detail.choices.map(row=><option key={row.originalId} value={row.originalId}>{kindLabels[row.kind]} · {row.name} · {localDate(row.observedOn)}</option>)}
      </select></label>
      {data&&<p>{scopeLabels[data.scope]} · {data.method}{data.resolution&&" · "+data.resolution}</p>}
      <button type="submit" disabled={busy||!data}>Kaynağı bağla ve hesapla</button>
    </form>}
  </details>;
}

export default function MeasurementForms({ detail, position, setPosition, onPick, onSave, busy, initialKind, missingDay }) {
  const [kind,setKind]=useState(initialKind??"soil");
  const [mode,setMode]=useState("direct");
  const [rows,setRows]=useState([1]);
  const [preview,setPreview]=useState(null);
  const [failure,setFailure]=useState("");
  const { boundary,season }=detail;
  const save = (command,body) => onSave(command,{...body,boundary:boundary.id,season:season.id});
  const [version,setVersion]=useState(0);
  const readyToUpload=kind in schemas;
  function switchKind(candidate) {
    setKind(candidate);setMode("direct");setRows([1]);setPreview(null);setFailure("");
  }
  function resetReceipt() {
    setRows([1]);setPreview(null);setFailure("");setVersion(value=>value+1);
  }
  async function submit(event) {
    event.preventDefault();
    setFailure("");
    const data=new FormData(event.currentTarget);
    if(mode==="direct") {
      const result=await save("inputs",formInput(data,kind,rows,season.cropConfiguration));
      if(result)resetReceipt();
      return;
    }
    setPreview(null);
    try {
      const upload=data.get("csv");
      if(!upload?.size||upload.size>64000)throw new Error("64 KB veya daha küçük bir CSV dosyası seç.");
      const input={...sourceMeta(data),kind,csv:await upload.text(),
        ...(["weather","moisture"].includes(kind)&&{point:pointFrom(data)}),
        ...(kind==="moisture"&&{sampleDay:data.get("date"),timing:data.get("timing")})};
      const checked=await save("import",input);
      if(checked?.preview)setPreview({checked:checked.preview,input});
    } catch(error) {setFailure(error.message);}
  }
  async function confirm() {
    const result=await save("import",{...preview.input,previewDigest:preview.checked.digest});
    if(result?.receipt)resetReceipt();
  }
  return <section className="zone-entry" aria-label="Bölge ölçümleri">
    <h4><ClipboardList size={18}/> Bölgeye veri ekle</h4>
    <div className="zone-entry-tabs" aria-label="Ölçüm türü">{forms.map(([id,label])=>
      <button key={id} type="button" aria-pressed={id===kind} onClick={()=>switchKind(id)}>{label}</button>)}</div>
    <p>{instructions[kind]}</p>
    {missingDay&&kind===initialKind&&version===0&&<p className="zone-tip">Hesabın beklediği gün {localDate(missingDay)}.</p>}
    {readyToUpload&&<div className="zone-entry-tabs" aria-label="Girdi biçimi">
      <button type="button" aria-pressed={mode==="direct"} onClick={()=>{setMode("direct");setPreview(null);}}>Form</button>
      <button type="button" aria-pressed={mode==="csv"} onClick={()=>{setMode("csv");setPreview(null);}}><FileUp size={15}/> CSV yükle</button>
    </div>}
    <form key={kind+"/"+version+"/"+mode} onSubmit={submit} onChange={()=>{if(preview)setPreview(null);}}>
      {mode==="direct"?<ManualFields {...{detail,kind,position,setPosition,onPick,rows,setRows}}
        initial={kind===initialKind&&version===0?missingDay:""}/>:<>
        {["weather","moisture"].includes(kind)&&<PointInput {...{position,setPosition,onPick}}/>}
        {kind==="moisture"&&<><DateField detail={detail} label="Ölçüm günü"/><Timing/></>}
        <button type="button" className="text-button" onClick={()=>downloadFile("agromax-bolge-"+kind+".csv",schemas[kind]+"\n","text/csv")}>CSV şablonunu indir</button>
        <label>Ölçüm CSV dosyası<input name="csv" type="file" accept=".csv,text/csv" required/></label>
      </>}
      <Provenance {...{detail,kind}}/>
      <button type="submit" disabled={busy}>{mode==="csv"?"Dosyayı kontrol et":kindLabels[kind]+" kaydet"}</button>
    </form>
    {failure&&<p role="alert">{failure}</p>}
    {preview&&<div className="zone-import-review" role="status">
      <p>{preview.checked.count} kayıt · {dayRange(preview.checked.from,preview.checked.to)}</p>
      {preview.checked.notes.map(note=><p key={note}>{note}</p>)}
      <button type="button" disabled={busy} onClick={confirm}>Kontrol edilen dosyayı kaydet</button>
    </div>}
    <LinkWeather {...{detail,save,busy}}/><ScopeSettings {...{detail,save,busy}}/>
  </section>;
}
