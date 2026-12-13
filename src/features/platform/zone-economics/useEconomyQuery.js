import { useCallback,useEffect,useState } from "react";
import { api } from "../../../api";

export function useEconomyQuery(path,tick=0) {
  const [state,setState]=useState({path:"",value:null,error:null,loading:false});
  const [version,setVersion]=useState(0);
  const refresh=useCallback(()=>setVersion(value=>value+1),[]);
  useEffect(()=>{
    if(!path)return;
    const controller=new AbortController();
    setState(previous=>({path,loading:true,error:null,value:previous.path===path?previous.value:null}));
    api(path,undefined,"GET",{signal:controller.signal}).then(value=>{
      if(!controller.signal.aborted)setState({path,value,error:null,loading:false});
    }).catch(error=>{
      if(!controller.signal.aborted)setState(previous=>({
        path,value:previous.path===path?previous.value:null,error,loading:false,
      }));
    });
    return ()=>controller.abort();
  },[path,tick,version]);
  return {value:path&&state.path===path?state.value:null,error:path&&state.path===path?state.error:null,
    loading:Boolean(path)&&(state.path!==path||state.loading),refresh};
}
