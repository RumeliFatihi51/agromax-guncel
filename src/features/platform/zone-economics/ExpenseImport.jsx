import { useRef,useState } from "react";
import { Download, FileCheck2, Upload } from "lucide-react";
import { Field, Notice, Panel, Selector, Status } from "./forms";
import { downloadFile,localDate,money,requestToken } from "./presentation";

const header="scheduled_date;category;amount_try;proof;reference";
const labels="water, energy, labor, setup, other";
const proofLabels="invoice, meter, field_log, declared";
function template(rows) {
  return "\ufeff"+header+"\r\n"+rows.filter(row=>row.actual?.outcome==="performed")
    .map(row=>[row.slot.date,"water","","invoice",""].join(";")).join("\r\n")+"\r\n";
}

function Preview({ value, onApply, busy }) {
  return <div className="econ-import-preview">
    <div className="econ-row">
      <div><strong>{value.parsedRows} masraf satırı · {value.targets.length} saha kaydı</strong>
        <p>Dosyanın etkisi, uygulandı olarak kaydedilen satırlarla sınırlı.</p></div>
      <Status tone={value.canConfirm?"green":"amber"}>{value.canConfirm?"Onaya hazır":"Düzeltme gerekli"}</Status>
    </div>
    {value.issues.length>0&&<ul className="econ-plain-list">{value.issues.map((row,i)=><li key={row.row+"/"+i}>
      {row.row}. satır · {row.message}
    </li>)}</ul>}
    {value.targets.length>0&&<div className="econ-table-scroll" tabIndex={0} role="region" aria-label="Masraf önizleme tablosu">
      <table><thead><tr><th scope="col">Plan günü</th><th scope="col">Kayıtlı gider</th><th scope="col">Dosyadan sonra</th><th scope="col">Kapsam</th></tr></thead>
        <tbody>{value.targets.map(row=><tr key={row.slot}>
          <th scope="row">{localDate(row.scheduled)}</th><td>{money(row.current.known?row.current.statedMinor:null)}</td>
          <td>{money(row.proposed.known?row.proposed.statedMinor:null)}</td>
          <td>{row.unchanged?"Değişmeyecek":row.proposed.accounting==="complete"?"Tam":"Kısmi"}</td>
        </tr>)}</tbody></table>
    </div>}
    {value.canConfirm&&<button className="econ-button primary" type="button" disabled={busy} onClick={onApply}><FileCheck2 size={17}/> Dosyayı onayla</button>}
  </div>;
}

export default function ExpenseImport({ rows,onCommand,busy }) {
  const [open,setOpen]=useState(false);
  const [mode,setMode]=useState("append");
  const [accounting,setAccounting]=useState("partial");
  const [permission,setPermission]=useState(false);
  const [csv,setCsv]=useState("");
  const [reason,setReason]=useState("");
  const [file,setFile]=useState("");
  const [error,setError]=useState("");
  const [preview,setPreview]=useState(null);
  const ref=useRef(null);
  async function readFile(event) {
    setError("");setPreview(null);
    const picked=event.target.files?.[0];
    if(!picked){setCsv("");setFile("");return;}
    if(picked.size>64000){setError("Dosya en fazla 64 KB olabilir.");setCsv("");setFile("");return;}
    try{setCsv(await picked.text());setFile(picked.name);}
    catch{setError("Dosya okunamadı.");setCsv("");setFile("");}
  }
  async function review(event) {
    event.preventDefault();
    const request={csv,reason,mode,accounting,permission,request:requestToken()};
    ref.current=request;
    setPreview(null);
    const result=await onCommand(request,false);
    if(result?.preview)setPreview(result.preview);
  }
  async function apply() {
    if(!preview?.canConfirm||!ref.current)return;
    const response=await onCommand({...ref.current,confirm:preview.digest},true);
    if(response?.applied){setPreview(null);setOpen(false);}
  }
  const clear=setter=>value=>{setter(value);setPreview(null);};
  return <Panel title="Masrafları toplu yükle" subtitle="Daha önce uygulandı olarak kapatılan günler için fatura ve saha defteri kalemlerini ekle."
    icon={Upload} action={<button className="econ-button" type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>
      {open?"Formu kapat":"Masraf dosyası aç"}</button>}>
    {open&&<form className="econ-editor" onSubmit={review}>
      <div className="econ-row">
        <p>Uygulama günleri şablona eklenir. Her masrafı ayrı satırda gir.</p>
        <button className="econ-button" type="button" onClick={()=>downloadFile("agromax-masraf-sablonu.csv",template(rows),"text/csv")}>
          <Download size={16}/> CSV şablonu</button>
      </div>
      <details className="econ-disclosure"><summary>Geçerli sütunlar ve değerler</summary>
        <div><code>{header}</code><small>Maliyet türleri · {labels}</small><small>Belge türleri · {proofLabels}</small></div>
      </details>
      <Field label="Masraf dosyası" hint={file||"CSV · en fazla 120 satır ve 64 KB"}>
        <input type="file" accept=".csv,text/csv,text/plain" onChange={readFile} required/>
      </Field>
      <div className="econ-form-grid">
        <Selector label="Kayıt yöntemi" value={mode} onChange={clear(setMode)} options={[
          {value:"append",label:"Yeni kalemleri mevcut giderlere ekle"},{value:"replace_list",label:"Dosyadaki günlerin gider listesini yenile"},
        ]}/>
        <Selector label="Kapsam işareti" value={accounting} onChange={clear(setAccounting)} options={[
          {value:"partial",label:"Kısmi masraf dosyası"},{value:"by_coverage",label:"Dört temel kalem varsa tam maliyet"},
        ]}/>
      </div>
      <Field label="Dosya yükleme gerekçesi">
        <input value={reason} required minLength={5} maxLength={250} onChange={event=>clear(setReason)(event.target.value)}/>
      </Field>
      <label className="econ-check"><input type="checkbox" required checked={permission}
        onChange={event=>clear(setPermission)(event.target.checked)}/> Dosyadaki maliyet kayıtlarını kullanma iznim var.</label>
      {error&&<Notice variant="error">{error}</Notice>}
      <div className="econ-actions"><button type="submit" className="econ-button" disabled={busy||!csv}>Satırları kontrol et</button></div>
    </form>}
    {open&&preview&&<Preview value={preview} onApply={apply} {...{busy}}/>}
  </Panel>;
}
