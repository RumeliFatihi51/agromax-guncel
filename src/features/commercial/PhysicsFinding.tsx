import { useEffect,useState } from "react";
import { api } from "../../api";

type Point={id:string;cell:number;hour:number};
type Finding={title:string;detail:string;fact?:{source:string}};
export default function PhysicsFinding({point,fieldId,locale,back}:{point:Point;fieldId:string;locale:string;back?:()=>void}) {
  const [finding,setFinding]=useState<Finding|null>(null),[error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    const query=new URLSearchParams({screen:"physics-twin",fieldId,locale,physicsRun:point.id,
      physicsCell:String(point.cell),physicsHour:String(point.hour)});
    api("v1/assistant/brief?"+query,undefined,"GET",{signal:controller.signal})
      .then(value=>setFinding(value.findings.find((row:{code:string})=>row.code==="physics-twin-point")??null))
      .catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[point.id,point.cell,point.hour,fieldId,locale]);
  if(error)return <p role="alert">{error}</p>;
  if(!finding)return <p role="status">{locale==="tr"?"4D saha bulgusu okunuyor…":"Reading the 4D field finding…"}</p>;
  return <section className="physics-box" aria-label={finding.title}>
    <h3>{finding.title}</h3><p>{finding.detail}</p>
    {back&&<button className="secondary" type="button" onClick={back}>{locale==="tr"?"Kaynak 4D çalışmasını aç":"Open source 4D run"}</button>}
  </section>;
}
