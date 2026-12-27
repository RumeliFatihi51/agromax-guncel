import { useEffect, useId, useRef, useState } from "react";
import { UploadCloud, FileCheck2, FileImage, FileSpreadsheet } from "lucide-react";
import { getLocale } from "../../i18n/locale";
import "./file-intake.css";

export default function FileIntake({ label, hint, kind="data", className="", name, accept, required, disabled, onChange }) {
  const id=useId(),input=useRef(null);
  const [file,setFile]=useState(null),[drag,setDrag]=useState(false);
  const tr=getLocale()==="tr";
  useEffect(()=>{
    const form=input.current?.form;
    const reset=()=>{setFile(null);setDrag(false)};
    form?.addEventListener("reset",reset);
    return ()=>form?.removeEventListener("reset",reset);
  },[]);
  const Icon=file?FileCheck2:kind==="image"?FileImage:FileSpreadsheet;
  function choose(event){
    setFile(event.target.files?.[0]??null);
    onChange?.(event);
  }
  function drop(event){
    event.preventDefault();setDrag(false);
    if(disabled||!event.dataTransfer.files.length)return;
    const transfer=new DataTransfer();
    transfer.items.add(event.dataTransfer.files[0]);
    input.current.files=transfer.files;
    input.current.dispatchEvent(new Event("change",{bubbles:true}));
  }
  return <label className={"ag-file-intake "+className} htmlFor={id} data-drag={drag} data-file={!!file}
    onDragOver={event=>{event.preventDefault();if(!disabled)setDrag(true)}} onDragLeave={()=>setDrag(false)} onDrop={drop}>
    <span className="ag-file-icon"><Icon size={28} strokeWidth={1.5}/></span>
    <span className="ag-file-copy"><strong>{label}</strong><span>{file?file.name:hint}</span>
      {file&&<small>{new Intl.NumberFormat(tr?"tr-TR":"en-GB",{maximumFractionDigits:1}).format(file.size/1024)} KB</small>}</span>
    <span className="ag-file-action"><UploadCloud size={16}/>{file?(tr?"Değiştir":"Change"):(tr?"Dosya seç":"Choose file")}</span>
    <input ref={input} id={id} aria-label={label} type="file" {...{name,accept,required,disabled}} onChange={choose}/>
  </label>;
}
