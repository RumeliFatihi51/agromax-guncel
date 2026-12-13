
import { useState } from "react";
import { Download, FileCheck2, Upload } from "lucide-react";
import { armKeys, kindLabel, roundKeys } from "./format";

const columns="area,phase,date,longitude,latitude,depth_cm,technique,device,reading_pct";
function template(protocol) {
  const rows=armKeys.flatMap(arm=>roundKeys.flatMap(round=>{
    const day=round==="baseline"?protocol.baselineDay:protocol.followupDay;
    const [lon,lat]=protocol[arm].point;
    const prefix=[arm,round,day,lon,lat,protocol.depthCm,protocol.technique,"",""].join(",");
    return Array.from({length:protocol.replicates},()=>prefix);
  }));
  const uri=URL.createObjectURL(new Blob([[columns,...rows].join("\n")],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");
  link.href=uri;
  link.download="agromax-saha-olcumleri.csv";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(uri),5000);
}

function reason(code,t) {
  return ({
    column_count:t("Sütun sayısı uyuşmuyor","Wrong column count"),
    invalid_column:t("Bu sütun değeri geçersiz","Invalid column value"),
    conflicting_group:t("Aynı ölçüm grubu için çelişen bilgiler","Conflicting details for the same measurement group"),
    reading_count:t("Protokoldeki tekrar sayısı tamamlanmadı","Required replicate count was not met"),
    existing_group:t("Bu grup kayıtlı. Ölçüm defterinden düzelt.","This group exists. Correct it from the observation ledger."),
    invalid_group:t("Ölçüm grubu geçersiz","Invalid measurement group"),
    protocol_mismatch:t("Ölçüm protokole uymuyor","Measurement does not match the protocol"),
  })[code]??code;
}

export default function StudyImport({protocol,command,t,busy}) {
  const [file,setFile]=useState(null);
  const [checked,setChecked]=useState(null);
  const [permission,setPermission]=useState(false);
  const [localError,setLocalError]=useState("");
  const [saved,setSaved]=useState(false);

  async function select(event) {
    const selected=event.target.files?.[0];
    setChecked(null);
    setFile(null);
    setSaved(false);
    setLocalError("");
    if(!selected)return;
    if(selected.size>32000){
      setLocalError(t("Dosya 32 KB sınırını aşıyor.","File exceeds the 32 KB limit."));
      return;
    }
    try{
      setFile({name:selected.name,content:await selected.text()});
    }catch{
      setLocalError(t("Dosya okunamadı.","The file could not be read."));
    }
  }
  async function preview(event) {
    event.preventDefault();
    if(!file||!permission)return;
    const result=await command("sample-import",{
      mode:"preview",csv:file.content,checkedDigest:null,permissionConfirmed:true,
    });
    if(result?.preview)setChecked(result.preview);
  }
  async function commit() {
    if(!checked?.ready||!permission||!file)return;
    const response=await command("sample-import",{
      mode:"save",csv:file.content,checkedDigest:checked.digest,permissionConfirmed:true,
    });
    if(response?.study){
      setSaved(true);
      setFile(null);
      setChecked(null);
    }
  }
  return <details className="field-study-subsection">
    <summary>{t("Ölçüm dosyasını içe aktar","Import a measurement file")}</summary>
    <p>{t("Şablonu doldur. Her satır tek ölçümü temsil eder. Yalnızca ölçtüğün grupları bırak.",
      "Fill the template with one reading per row. Keep only the groups you measured.")}</p>
    <p>{t("Aktarım, kayıtlı ölçümlerin üzerine yazmaz. Düzeltmeleri Ölçüm Defteri’nden yapabilirsin.",
      "Imports preserve existing observations. Apply corrections from the measurement ledger.")}</p>
    <button type="button" className="text-button" onClick={()=>template(protocol)}><Download size={16}/>{t("Boş CSV şablonunu indir","Download blank CSV template")}</button>
    <form className="field-study-form is-inline" onSubmit={preview}>
      <fieldset disabled={busy}>
        <legend>{t("Dosya ve kullanım izni","File and usage permission")}</legend>
        <label>{t("Ölçüm dosyası","Measurement file")}
          <input type="file" accept=".csv,text/csv" onChange={select}/>
        </label>
        {file&&<p>{file.name}</p>}
        <label className="field-study-check">
          <input type="checkbox" checked={permission} onChange={event=>setPermission(event.target.checked)} required/>
          {t("Bu ölçümleri sisteme kaydetme yetkim var.","I have permission to save these observations.")}
        </label>
      </fieldset>
      {localError&&<p role="alert" className="field-study-alert">{localError}</p>}
      <div className="field-study-actions">
        <button type="submit" className="secondary" disabled={busy||!file||!permission}>
          <FileCheck2 size={16}/>{t("Dosyayı denetle","Check file")}
        </button>
        {checked?.ready&&<button type="button" className="primary" disabled={busy||!permission} onClick={commit}>
          <Upload size={16}/>{t("Denetlenen ölçümleri kaydet","Save checked observations")}
        </button>}
      </div>
      {saved&&<p role="status">{t("Ölçüm defteri güncellendi.","The measurement ledger was updated.")}</p>}
    </form>
    {checked&&<>
      <p>{checked.groups.length} {t("ölçüm grubu","measurement groups")}</p>
      {checked.groups.length>0&&<ul className="field-study-history">{checked.groups.map(({input,rows})=>
        <li key={input.arm+":"+input.round}>
          <strong>{kindLabel(input.arm,t)} · {kindLabel(input.round,t)}</strong>
          <p>{input.day} · {input.depthCm} cm · {input.readingsPct.length} {t("tekrar","readings")}</p>
          <small>{t("Satırlar","Rows")} {rows.join(", ")}</small>
        </li>)}</ul>}
      {checked.problems.length>0&&<ul className="field-study-limits">
        {checked.problems.map((item,index)=><li className="field-study-alert" key={index}>
          <strong>{t("Satırlar","Rows")} {item.rows.join(", ")}</strong> · {reason(item.code,t)}{item.cell?" · "+item.cell:""}
        </li>)}
      </ul>}
    </>}
  </details>;
}
