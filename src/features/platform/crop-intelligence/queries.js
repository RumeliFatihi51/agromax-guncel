import { useEffect, useState } from "react";
import { api } from "../../../api";
import useWorkspaceSync from "../../../sync/useWorkspaceSync";

export function useCropQuery(path, version = 0, keepOnDisconnect = false) {
  const sync = useWorkspaceSync();
  const [state, setState] = useState({ path: null, data: null, error: null, pending: false });
  const [counter, setCounter] = useState(0);
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    setState(previous => ({ path, data: previous.path === path ? previous.data : null, error: null, pending: true }));
    api(path, undefined, "GET", { signal: abort.signal }).then(data => {
      if (!abort.signal.aborted) setState({ path, data, error: null, pending: false });
    }).catch(error => {
      if(!abort.signal.aborted)setState(previous=>({
        path,data:keepOnDisconnect&&error instanceof TypeError&&previous.path===path?previous.data:null,
        error,pending:false,
      }));
    });
    return () => abort.abort();
  }, [path, version, sync, counter, keepOnDisconnect]);
  const visible = state.path === path ? state : { data: null, error: null, pending: Boolean(path) };
  return { ...visible, retry: () => setCounter(count => count + 1) };
}

export function useCropMutation() {
  const [failure, setFailure] = useState("");
  const [working, setWorking] = useState(false);
  async function post(path, body, after) {
    setWorking(true);
    setFailure("");
    try {
      const value = await api(path, body, "POST");
      after?.(value);
      return value;
    } catch (error) {
      const details = Array.isArray(error.details) ? error.details.slice(0, 2).map(item => item.message).filter(Boolean) : [];
      setFailure(details.length ? details.join(" ") : error.message);
      return null;
    } finally {
      setWorking(false);
    }
  }
  return { post, working, failure, clear: () => setFailure("") };
}
