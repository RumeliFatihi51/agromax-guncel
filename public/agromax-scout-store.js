export const selectionKey = "agromax-scout-active-v1";
export const shellUrl = "/agromax-scout.html";
const eventName = "agromax-scout-change-v1";
const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(eventName) : null;
const open = () => new Promise((resolve,reject) => {
  const request = indexedDB.open("agromax-scout-v1",1);
  request.onupgradeneeded = () => request.result.createObjectStore("kits");
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const id = scope => JSON.stringify([scope.org,scope.actor,scope.field]);
export function activeKit() {
  try { return JSON.parse(localStorage.getItem(selectionKey)||"null"); }
  catch { return null; }
}
const same = (a,b) => !!a&&!!b&&id(a)===id(b);
export function setActive(scope) {
  if(scope)localStorage.setItem(selectionKey,JSON.stringify(scope));
  else localStorage.removeItem(selectionKey);
  window.dispatchEvent(new Event(eventName));
}
export function watchKits(listener) {
  channel?.addEventListener("message",listener);
  window.addEventListener(eventName,listener);
  window.addEventListener("storage",listener);
  return () => {
    channel?.removeEventListener("message",listener);
    window.removeEventListener(eventName,listener);
    window.removeEventListener("storage",listener);
  };
}
async function transaction(mode,action) {
  const db = await open();
  try {
    return await new Promise((resolve,reject) => {
      const tx=db.transaction("kits",mode);
      let result, problem;
      const store=tx.objectStore("kits");
      const handle=(request,fn=()=>request.result) => {
        request.onsuccess=()=>{
          try { result=fn(); }
          catch(error) { problem=error;tx.abort(); }
        };
      };
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(problem??tx.error??new Error("Saha kopyası yazılamadı."));
      action(store,handle);
    });
  } finally {db.close();}
}
export const readKit=scope=>transaction("readonly",(store,handle)=>handle(store.get(id(scope))));
export async function listKits(actor,org) {
  const rows=await transaction("readonly",(store,handle)=>handle(store.getAll()));
  return rows.filter(row=>row.scope.actor===actor&&row.scope.org===org);
}
async function changeKit(scope,fn) {
  const next=await transaction("readwrite",(store,handle)=>{
    const key=id(scope), request=store.get(key);
    handle(request,()=>{
      const value=fn(request.result);
      if(value===null)store.delete(key);
      else if(value!==undefined)store.put(value,key);
      return value;
    });
  });
  window.dispatchEvent(new Event(eventName));channel?.postMessage({scope});
  return next;
}
export { changeKit as updateKit };
const endpoint=scope=>"/api/v1/fields/"+encodeURIComponent(scope.field)+"/scout";
async function response(scope,url,init={}) {
  return fetch(url,{...init,credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(12000),
    headers:{...(init.headers||{}),"X-Organization-ID":scope.org}});
}
export async function downloadKit(scope, permitted=()=>true) {
  if(!navigator.serviceWorker||!globalThis.indexedDB)throw new Error("Bu cihaz çevrimdışı saha paketini desteklemiyor.");
  await navigator.serviceWorker.register("/agromax-offline-sw.js",{scope:"/"});
  const res=await response(scope,endpoint(scope));
  const pack=await res.json();
  if(!res.ok||pack.scope?.org!==scope.org||pack.scope?.actor!==scope.actor||pack.field?.id!==scope.field)
    throw new Error(pack.error||"Oturum ve saha paketi eşleşmedi.");
  const attachments={};
  const listed=[...pack.items.filter(item=>item.hasPhoto),...(pack.operationPhotos??[])].slice(0,12);
  await Promise.all(listed.map(async item=>{
    try {
      const file=await response(scope,endpoint(scope)+"/"+item.id+"/photo");
      if(file.ok&&file.headers.get("content-type")==="image/jpeg")attachments[item.id]=await file.blob();
    } catch {}
  }));
  const limit=Date.now()+15000;
  while (!(await caches.match(shellUrl))) {
    if(Date.now()>limit)throw new Error("Çevrimdışı ekran henüz yüklenemedi.");
    await new Promise(resolve=>setTimeout(resolve,180));
  }
  if(!permitted())throw new Error("İşletme değişti.");
  await changeKit(scope,old=>({scope,pack,photos:{...Object.fromEntries(listed.flatMap(item=>
    old?.photos?.[item.id]?[[item.id,old.photos[item.id]]]:[])),...attachments},drafts:old?.drafts??[]}));
  if(permitted())setActive(scope);
}
export async function removeKit(scope) {
  await changeKit(scope,row=>{
    if(row?.drafts.length)throw new Error("Bekleyen kayıtları eşitlemeden kopyayı kaldıramazsın.");
    return null;
  });
  if(same(activeKit(),scope))setActive(null);
}
export function jpeg(file) {
  if(!file?.size)return Promise.resolve(undefined);
  if(file.size>20*1024*1024||!file.type.startsWith("image/"))
    return Promise.reject(new Error("20 MB altında bir fotoğraf seç."));
  return new Promise((resolve,reject)=>{
    const url=URL.createObjectURL(file),pic=new Image();
    pic.onerror=()=>{URL.revokeObjectURL(url);reject(new Error("Fotoğraf açılamadı."));};
    pic.onload=()=>{
      URL.revokeObjectURL(url);
      try {
        const scale=Math.min(1,1200/Math.max(pic.width,pic.height));
        const canvas=document.createElement("canvas");
        canvas.width=Math.max(1,Math.round(pic.width*scale));canvas.height=Math.max(1,Math.round(pic.height*scale));
        const ctx=canvas.getContext("2d");
        ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(pic,0,0,canvas.width,canvas.height);
        for(const quality of [.82,.64,.47]) {
          const encoded=canvas.toDataURL("image/jpeg",quality).split(",")[1];
          if(encoded&&encoded.length<=720000) {resolve(encoded);return;}
        }
        throw new Error("Fotoğraf boyut sınırına indirilemedi.");
      } catch(error) {reject(error);}
    };
    pic.src=url;
  });
}
export function appendDraft(scope,entry) {
  return changeKit(scope,row=>{
    if(!row||!same(activeKit(),scope))throw new Error("Etkin saha paketi değişti.");
    if(row.drafts.length>=100)throw new Error("100 bekleyen kayıt sınırına ulaşıldı.");
    const capture={version:row.pack.field.version,geometry:row.pack.field.hash};
    return {...row,drafts:[...row.drafts,{mutation:crypto.randomUUID().replaceAll("-",""),capture,target:capture,entry}]};
  });
}
export function reviewDraft(scope,mutation,field) {
  return changeKit(scope,row=>{
    if(!row||!same(activeKit(),scope))throw new Error("Etkin saha paketi değişti.");
    return {...row,pack:{...row.pack,field},drafts:row.drafts.map(item=>item.mutation===mutation?
      {...item,target:{version:field.version,geometry:field.hash},review:true,problem:null}:item)};
  });
}
const running=new Map();
const remote=typeof BroadcastChannel!=="undefined"?new BroadcastChannel("agromax-invalidations-v1"):null;
export function syncKits(actor,org,allowed=()=>true) {
  if(!navigator.onLine||!allowed())return Promise.resolve(0);
  const key=JSON.stringify([actor,org]);
  if(running.has(key))return running.get(key);
  const promise=flush(actor,org,allowed).finally(()=>running.delete(key));
  running.set(key,promise);
  return promise;
}
async function flush(actor,org,allowed) {
  let sent=0;
  for(const row of await listKits(actor,org)) {
    for(const {problem,...draft} of row.drafts) {
      if(!allowed()||!navigator.onLine)return sent;
      if(problem)continue;
      const {scope}=row;
      let res;
      try {res=await response(scope,endpoint(scope),{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...draft,actor,org})});}
      catch {return sent;}
      const result=await res.json().catch(()=>null);
      if(!result||res.status===401||res.status===403||res.status===429||res.status>=500)return sent;
      if(res.ok&&result.id) {
        await changeKit(scope,latest=>{
          if(!latest||!latest.drafts.some(item=>item.mutation===draft.mutation))return;
          const {photo,...entry}=draft.entry;
          const item={id:result.id,entry,hasPhoto:Boolean(photo),kind:entry.kind,
            capture:draft.capture,accepted:result.accepted};
          const items=[item,...latest.pack.items.filter(row=>row.id!==item.id)].slice(0,60);
          const photos=photo?{...latest.photos,[item.id]:photo}:latest.photos;
          const recent=[...items.filter(row=>row.hasPhoto),...(latest.pack.operationPhotos??[])].slice(0,12);
          return {...latest,pack:{...latest.pack,items},
            photos:Object.fromEntries(recent.flatMap(row=>photos[row.id]?[[row.id,photos[row.id]]]:[])),
            drafts:latest.drafts.filter(item=>item.mutation!==draft.mutation)};
        });
        sent++;remote?.postMessage({type:"agromax.invalidate.v1",scope:org});
      } else if([404,409,422].includes(res.status)) {
        await changeKit(scope,latest=>latest?{...latest,drafts:latest.drafts.map(item=>item.mutation===draft.mutation?
          {...item,problem:{code:result.code,message:result.error,field:result.details?.field}}:item)}:undefined);
      } else return sent;
    }
  }
  return sent;
}
export async function saveQueue(scope) {
  const row=await readKit(scope);
  if(!row?.drafts.length||!same(activeKit(),scope))return;
  const blob=new Blob([JSON.stringify({schema:"agromax-scout-recovery-v1",field:scope.field,drafts:row.drafts},null,2)],{type:"application/json"});
  const href=URL.createObjectURL(blob);
  const link=document.createElement("a");
  link.href=href;link.download="agromax-saha-bekleyen-kayitlar.json";
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(href),1500);
}
