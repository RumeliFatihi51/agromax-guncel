
import { useEffect, useState } from "react";
import { api } from "../../../api";
import { dateAfter } from "./format";

export default function ModelQueue({field,t,today,onQueued}) {
  const endpoint="v1/fields/"+field+"/learning/pilot/backtests";
  const [open,setOpen]=useState(false);
  const [protocol,setProtocol]=useState(undefined);
  const [problem,setProblem]=useState("");
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    api(endpoint,undefined,"GET",{signal:controller.signal}).then(result=>{
      if(!controller.signal.aborted)setProtocol(result.protocol??null);
    }).catch(error=>{
      if(!controller.signal.aborted)setProblem(error.message);
    });
    return ()=>controller.abort();
  },[endpoint,open]);
  async function submit(event) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    setBusy(true);
    setProblem("");
    try{
      await api(endpoint,{
        cutoff:data.get("cutoff"),
        season:Number(data.get("season")),
        reason:protocol?.reason??data.get("reason"),
        limits:protocol?.limits??{
          minimumGainMm:Number(data.get("minimumGainMm")),
          maximumAbsBiasMm:Number(data.get("maximumAbsBiasMm")),
          maximumIntervalWidthMm:Number(data.get("maximumIntervalWidthMm")),
          minimumCoverage:Number(data.get("minimumCoverage"))/100,
        },
      });
      setOpen(false);
      onQueued();
    }catch(error){
      setProblem(error.message);
    }finally{
      setBusy(false);
    }
  }
  if(!open)return <button type="button" className="secondary" onClick={()=>setOpen(true)}>
    {t("Bağımsız sınama başlat","Start an independent validation")}
  </button>;
  const yesterday=dateAfter(today,-1);
  return <form className="field-study-form is-inline" onSubmit={submit}>
    <h3>{t("Değerlendirme kesimi ve kabul ölçütleri","Evaluation cutoff and acceptance criteria")}</h3>
    {protocol===undefined&&!problem&&<p role="status">{t("Yöntem protokolü okunuyor…","Loading method protocol…")}</p>}
    {protocol&&<p>{t("Bu yöntemin daha önce onaylanan kabul ölçütleri kullanılıyor.","This run uses the method's previously recorded acceptance criteria.")}</p>}
    {protocol!==undefined&&<fieldset disabled={busy}>
      <legend>{t("Sınama ayarları","Validation settings")}</legend>
      <div className="field-study-grid">
        <label>{t("Sınama günü üst sınırı","Last eligible date")}
          <input name="cutoff" type="date" defaultValue={yesterday} max={yesterday} required/>
        </label>
        <label>{t("Koşum sezonu","Run season")}
          <input name="season" type="number" min={1980} max={2100} defaultValue={today.slice(0,4)} required/>
        </label>
      </div>
      <label>{t("Uzman onaylı protokol gerekçesi","Expert-approved protocol rationale")}
        <textarea required name="reason" minLength={12} maxLength={500} rows={3}
          readOnly={!!protocol} defaultValue={protocol?.reason??""}/>
      </label>
      <div className="field-study-grid">
        <label>{t("En az MAE iyileşmesi (mm)","Minimum MAE improvement (mm)")}
          <input name="minimumGainMm" type="number" min={0.1} max={300} step="any" required readOnly={!!protocol} defaultValue={protocol?.limits.minimumGainMm??1}/>
        </label>
        <label>{t("En fazla mutlak yanlılık (mm)","Maximum absolute bias (mm)")}
          <input name="maximumAbsBiasMm" type="number" min={0.1} max={300} step="any" required readOnly={!!protocol} defaultValue={protocol?.limits.maximumAbsBiasMm??2}/>
        </label>
        <label>{t("En fazla tahmin aralığı genişliği (mm)","Maximum prediction interval width (mm)")}
          <input name="maximumIntervalWidthMm" type="number" min={0.1} max={600} step="any" required readOnly={!!protocol} defaultValue={protocol?.limits.maximumIntervalWidthMm??12}/>
        </label>
        <label>{t("En az bağımsız kapsama (%)","Minimum held-out coverage (%)")}
          <input name="minimumCoverage" type="number" min={50} max={100} step="any" required readOnly={!!protocol}
            defaultValue={protocol?protocol.limits.minimumCoverage*100:70}/>
        </label>
      </div>
    </fieldset>}
    {problem&&<p role="alert" className="field-study-alert">{problem}</p>}
    <div className="field-study-actions">
      <button type="submit" className="primary" disabled={busy||protocol===undefined}>{t("Sınamayı kuyruğa al","Queue validation")}</button>
      <button type="button" className="secondary" disabled={busy} onClick={()=>{setOpen(false);setProblem("");}}>{t("Kapat","Close")}</button>
    </div>
  </form>;
}
