import { api } from "../api";
import { workspaceSync } from "./sync-hub";

export const operationCopyKey = "agromax-operations-offline-v1";
export function readOperationCopy() {
  try { return JSON.parse(localStorage.getItem(operationCopyKey) || "null"); }
  catch { return null; }
}
export function clearOperationCopy() {
  localStorage.removeItem(operationCopyKey);
}
const lock = action => navigator.locks ? navigator.locks.request(operationCopyKey, action) : action();
export async function cacheOperation(scope, row, field) {
  if (!navigator.serviceWorker) throw new Error("Bu tarayıcı çevrimdışı çalışma alanını desteklemiyor.");
  await navigator.serviceWorker.register("/agromax-offline-sw.js", {scope:"/"});
  await navigator.serviceWorker.ready;
  if (workspaceSync.scope !== scope.org) throw new Error("İşletme değişti.");
  await lock(() => {
    const previous=readOperationCopy();
    if (previous?.drafts?.length && (previous.user !== scope.user || previous.org !== scope.org))
      throw new Error("Bu cihazda başka bir çalışma alanının eşitlenmemiş sonuçları var.");
    localStorage.setItem(operationCopyKey,JSON.stringify({...scope,row,field,drafts:previous?.drafts ?? []}));
  });
}
let flushing;
export function syncOperationCopy(scope) {
  if (flushing) return flushing;
  flushing = flush(scope).finally(()=>{flushing=undefined;});
  return flushing;
}
async function flush(scope) {
  const saved=readOperationCopy();
  if (!navigator.onLine || saved?.org !== scope.org || saved?.user !== scope.user) return {sent:0,alternate:0};
  let sent=0,alternate=0;
  for (const draft of saved.drafts) {
    if (workspaceSync.scope!==scope.org) break;
    const status=await api("v1/farm-operations",draft);
    await lock(()=>{
      const current=readOperationCopy();
      if (current?.org===scope.org && current?.user===scope.user)
        localStorage.setItem(operationCopyKey,JSON.stringify({...current,drafts:current.drafts.filter(item=>item.mutation!==draft.mutation)}));
    });
    sent++;
    if (status.alternate) alternate++;
  }
  return {sent,alternate};
}
