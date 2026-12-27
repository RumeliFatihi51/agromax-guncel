import {useEffect,useState} from "react";
import {api} from "../../api";
import {lifecyclePages} from "../../../shared/lifecycle.mjs";

const choices=[["water-balance","Su dengesi"],["growth-twin","Bitki gelişimi"],["soil-twin","Toprak sağlığı"],["vision","Görüntü ML"],["solar","Enerji ve sulama"],["microclimate","Mikro-iklim"],["data-cube","Veri küpü"]];
export default function FilizEvidenceFlow({fieldId,onNavigate}){
  const [module,setModule]=useState(choices[0][0]),[result,setResult]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  useEffect(()=>{setResult(null);setError("");setBusy(false)},[fieldId,module]);
  useEffect(()=>{
    if(!fieldId)return;
    const controller=new AbortController();
    setBusy(true);
    const root="v1/fields/"+fieldId;
    api(root+"/ml-status?"+new URLSearchParams({module,phase:"pre"}),undefined,"GET",{signal:controller.signal}).then(meta=>api(root+"/lifecycle-insight",{module,phase:"pre",state:{},sourceDigest:meta.sourceDigest,useGemini:false},"POST",{signal:controller.signal})).then(report=>{if(!controller.signal.aborted)setResult(report)}).catch(cause=>{if(!controller.signal.aborted)setError(cause.message)}).finally(()=>{if(!controller.signal.aborted)setBusy(false)});
    return ()=>controller.abort();
  },[fieldId,module]);
  if(!fieldId)return null;
  const pageFor=key=>Object.entries(lifecyclePages).find(([,v])=>v===key)?.[0]??key;
  return <section className="la-filiz-flow"><header><h3>Kararın dayanak zinciri</h3><label>İncelenen modül<select value={module} onChange={e=>setModule(e.target.value)}>{choices.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label></header>
    {busy?<p role="status">Kaynaklar değerlendiriliyor…</p>:error?<p role="alert">{error}</p>:result?<><ol>{result.reasoningChain.map((node,i)=><li key={node.step}><button type="button" onClick={()=>onNavigate?.(pageFor(module),fieldId)}><b>{i+1}</b><span>{node.claim}</span><small>SHA-256 · {node.basisDigest.slice(0,12)}…</small></button></li>)}</ol><h4>Bağlı sonraki etkiler</h4><div className="la-filiz-impacts">{result.forwardImpacts.map((item,i)=><button key={i} onClick={()=>onNavigate?.(pageFor(item.targetModule),fieldId)}><strong>{item.targetModule} ↗</strong><span>{item.effect}</span><small>{item.horizon} · {item.probabilityBand.meaning}</small></button>)}</div></>:<p>Bu parsel için henüz çıkarım kaydı yok.</p>}</section>;
}
