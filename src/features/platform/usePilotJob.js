import { useEffect } from "react";
import { api } from "../../api";

export function usePilotJob(job, setJob, settle) {
  useEffect(() => {
    if (!job || !["queued","running"].includes(job.state)) return;
    const controller=new AbortController();
    const handle=setTimeout(async()=>{
      try {
        const current=(await api("v1/terra-brain/jobs/"+job.id,undefined,"GET",{signal:controller.signal})).job;
        setJob(current);
        if (current.state==="succeeded") settle?.();
      } catch(error) {
        if (!controller.signal.aborted) setJob({...job,state:"failed",error:{message:error.message}});
      }
    },1600);
    return () => {clearTimeout(handle);controller.abort();};
  },[job,setJob,settle]);
}
