import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {mkdir,writeFile} from "node:fs/promises";
import {dirname,resolve} from "node:path";

const exe=resolve(process.env.AGROMAX_SEED_EXE),base="http://127.0.0.1:5173",debug="http://127.0.0.1:19442";
const output=resolve("data/agromax-postgres17-seed/windows");
await mkdir(output,{recursive:true});
const env={...process.env,QTWEBENGINE_REMOTE_DEBUGGING:"127.0.0.1:19442"};
const child=spawn(exe,[],{cwd:dirname(exe),env,windowsHide:true,stdio:"ignore"});
let socket;
async function until(f,timeout=40000){
  const end=Date.now()+timeout;
  while(Date.now()<end){
    try{const result=await f();if(result)return result;}catch{}
    await new Promise(resolve=>setTimeout(resolve,450));
  }
  throw new Error("Timed out waiting for the Windows workspace");
}
try{
  const target=await until(async()=>{const r=await fetch(debug+"/json/list",{signal:AbortSignal.timeout(1000)});
    return (await r.json()).find(x=>x.type==="page"&&x.url.startsWith(base));},55000);
  socket=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done,fail)=>{socket.addEventListener("open",done,{once:true});socket.addEventListener("error",fail,{once:true});});
  let tick=0;
  const pending=new Map();
  socket.addEventListener("message",e=>{
    const reply=JSON.parse(e.data),settle=pending.get(reply.id);
    if(settle){pending.delete(reply.id);reply.error?settle.reject(new Error(reply.error.message)):settle.resolve(reply.result);}
  });
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++tick;
    pending.set(id,{resolve,reject});
    socket.send(JSON.stringify({id,method,params}));
  });
  const evaluate=async expression=>(await send("Runtime.evaluate",{expression,returnByValue:true})).result.value;
  await send("Page.enable");
  const login=await fetch(base+"/api/login",{method:"POST",headers:{Origin:base,"Content-Type":"application/json"},
    body:JSON.stringify({email:process.env.AGROMAX_SEED_EMAIL,password:process.env.AGROMAX_SEED_PASSWORD})});
  assert.equal(login.status,200,await login.clone().text());
  const cookies=login.headers.getSetCookie().map(value=>value.split(";")[0]);
  for(const pair of cookies){
    const i=pair.indexOf("=");
    await send("Network.setCookie",{name:pair.slice(0,i),value:pair.slice(i+1),url:base});
  }
  await send("Page.addScriptToEvaluateOnNewDocument",{source:"localStorage.setItem('agromax.locale','tr')"});
  const field=process.env.AGROMAX_SEED_FIELD,api="/api/v1/fields/"+field;
  if(process.env.AGROMAX_VERIFY_MAPBOX==="1"){
    await send("Page.navigate",{url:base+"/?mapbox-check=1#fields?field="+field});
    await until(()=>evaluate("[...document.images].some(i=>i.complete&&i.naturalWidth>0&&i.src.startsWith('https://api.mapbox.com/')&&i.src.includes('/tiles/'))"),40000);
    await writeFile(resolve(output,"mapbox-exe.png"),Buffer.from((await send("Page.captureScreenshot",{format:"png"})).data,"base64"));
    console.log("Mapbox satellite tiles rendered in Windows EXE.");
  }else if(process.env.AGROMAX_SEED_DIRECT==="1"){
    await send("Page.navigate",{url:base+"/?sql-lab=1#application-center?field="+field});
    await until(()=>evaluate("document.body.textContent.includes('DEMO · Kök bölgesi sulama planı')"),25000);
    console.log("Seeded Windows session ready.");
    if(child.exitCode===null)await new Promise(resolve=>child.once("exit",resolve));
    process.exitCode=0;
  }else{
  const checks=[
    [api+"/sensors",r=>r.readings.length>=24],
    [api+"/scout",r=>r.items.length===3],
    [api+"/flight-archive",r=>r.flights.length>0],
    [api+"/physics-twin",r=>(r.items??r.runs??r.archive??[]).length>0],
    [api+"/live-scout",r=>r.items.length>0],
    ["/api/v1/trade",r=>r.profile?.verified===true],
    ["/api/v1/market/catalog",r=>r.products.length>=285],
    ["/api/v1/deals/deals",r=>r.deals.some(x=>x.status==="dispute")],
    ["/api/v1/deals/prices?product=ekmeklik-bugday&region=marmara&grade=A",r=>r.price?.premium>0],
  ];
  for(const [path,match] of checks){
    const r=await fetch(base+path,{headers:{Cookie:cookies.join("; ")}});
    const data=await r.json();
    assert.ok(r.ok&&match(data),path+" returned "+r.status+" with keys "+Object.keys(data).join(","));
  }
  const headings=[
    ["fields","Tarlalarım"],["sensors","Canlı Saha Sensörleri"],["vision","Görüntü"],["calibration","Hibrit Kalibrasyon"],
    ["application-center","Reçete"],["impact","MRV"],["access","İnternetsiz Saha"],["cooperative","Kooperatif"],
    ["regional-intelligence","Bölgesel Tarım Zekâsı"],["live-scout","Keşif"],["season-finance","Sezon Simülatörü"],
    ["physics-twin","4D Fizik İkizi"],["fleet","Filo İşletim Sistemi"],["clearing","Bölgesel Kaynak Takas"],["trade","B2B Ticaret Merkezi"],
  ];
  const results=[];
  for(const [route,title] of headings){
    await send("Page.navigate",{url:base+"/?sql-lab=1#"+route+"?field="+field});
    await until(()=>evaluate(`location.hash.startsWith('#'+${JSON.stringify(route)}) && !document.body.textContent.includes('Bu çalışma alanı açılamadı') &&
      [...document.querySelectorAll('h1,h2')].some(h=>h.textContent.toLocaleLowerCase('tr').includes(${JSON.stringify(title.toLocaleLowerCase("tr"))}))`),15000)
      .catch(async e=>{throw new Error(route+": "+e.message+" "+await evaluate("[...document.querySelectorAll('h1,h2')].map(h=>h.textContent).join(', ')"));});
    results.push(route);
    console.log("Windows workspace: "+route);
    if(["vision","sensors","fleet","trade"].includes(route))
      await writeFile(resolve(output,route+".png"),Buffer.from((await send("Page.captureScreenshot",{format:"png"})).data,"base64"));
  }
  await send("Page.navigate",{url:base+"/?sql-lab=1#trade?view=arbitration"});
  await until(()=>evaluate("Boolean(document.querySelector('.deal-tabs'))"),15000)
    .catch(async error=>{throw new Error("Arbitration view: "+error.message+" "+await evaluate("document.querySelector('.trade-desk')?.innerText?.slice(-420)"));});
  await until(()=>evaluate("Boolean(document.querySelector('.deal-queue button'))"));
  await evaluate("document.querySelector('.deal-queue button').click()");
  await until(()=>evaluate("document.querySelector('.deal-detail')?.textContent.includes('Hakem dosyası')"));
  await writeFile(resolve(output,"hakemlik.png"),Buffer.from((await send("Page.captureScreenshot",{format:"png"})).data,"base64"));
  await writeFile(resolve(output,"screens.json"),JSON.stringify({routes:results,checked:checks.map(([path])=>path)},null,2));
  console.log("Windows WebEngine opened "+results.length+" seeded workspaces.");
  if(process.env.AGROMAX_SEED_KEEP_OPEN==="1" && child.exitCode===null){
    await send("Page.navigate",{url:base+"/?sql-lab=1#application-center?field="+field});
    await new Promise(resolve=>child.once("exit",resolve));
  }
  }
}finally{
  if(socket)socket.close();
  if(child.pid)spawnSync("taskkill.exe",["/PID",String(child.pid),"/T","/F"],{windowsHide:true,timeout:12000,stdio:"ignore"});
}
