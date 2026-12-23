import { spawn, spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { writeFile } from "node:fs/promises";
import { expect,test,request as http } from "@playwright/test";
import { seedSeasonFinance } from "./season-finance-fixture";
import { seedFleet } from "./fleet-fixture";
import { seedCropFixture } from "./crop-intelligence-fixture";
import { discoveryFixtures } from "./discovery-fixture";
import { addDays } from "../commercial/field-learning/water-pilot";

const executable=process.env.AGROMAX_WATER_PILOT_WINDOWS_EXE;
const extendedStartup = () => process.env.AGROMAX_TRADE_WINDOWS==="1" || process.env.AGROMAX_CLEARING_WINDOWS==="1" || process.env.AGROMAX_FLEET_WINDOWS==="1" || process.env.AGROMAX_PHYSICS_WINDOWS==="1" || process.env.AGROMAX_SEASON_FINANCE_BROWSER==="1" || process.env.AGROMAX_LIVE_SCOUT_BROWSER==="1" || process.env.AGROMAX_REGIONAL_BROWSER==="1" || ["AGROMAX_DISCOVERY_BROWSER","AGROMAX_DYNAMIC_TWIN_BROWSER","AGROMAX_ARCHITECT_WINDOWS","AGROMAX_EARTH_BROWSER","AGROMAX_FILIZ_WINDOWS","AGROMAX_SEASON_TWIN_WINDOWS","AGROMAX_DECISION_MEMORY_WINDOWS", "AGROMAX_APPLICATION_WINDOWS","AGROMAX_HYBRID_WINDOWS","AGROMAX_ROI_MRV_WINDOWS","AGROMAX_SCOUT_WINDOWS","AGROMAX_COOPERATIVE_WINDOWS","AGROMAX_CENTERS_BROWSER","AGROMAX_REGIONAL_BROWSER"].some(key=>process.env[key]==="true");
test("installed AgroMax Windows WebEngine opens the pilot inside its native shell",async({baseURL},info)=>{
  test.skip(!executable || info.project.name!=="desktop","Requires the packaged Windows executable.");
  test.setTimeout(extendedStartup()?120000:65000);
  const origin="http://127.0.0.1:5173";
  const debuggerOrigin="http://127.0.0.1:19442";
  const filiz = process.env.AGROMAX_FILIZ_WINDOWS === "true";
  const seasonTwin = process.env.AGROMAX_SEASON_TWIN_WINDOWS === "true";
  const memory = process.env.AGROMAX_DECISION_MEMORY_WINDOWS === "true";
  const discovery = process.env.AGROMAX_DISCOVERY_BROWSER === "true";
  const dynamicTwin = process.env.AGROMAX_DYNAMIC_TWIN_BROWSER === "true";
  const architect=process.env.AGROMAX_ARCHITECT_WINDOWS==="true";
  const operations=process.env.AGROMAX_OPERATIONS_WINDOWS==="true";
  const prescription=process.env.AGROMAX_APPLICATION_WINDOWS==="true";
  const earth=process.env.AGROMAX_EARTH_BROWSER==="true";
  const filizAnalysis = "f".repeat(32);
  const roiMrv=process.env.AGROMAX_ROI_MRV_WINDOWS==="true";
  const hybrid=process.env.AGROMAX_HYBRID_WINDOWS==="true";
  let crop;
  if(process.env.AGROMAX_CROP_BROWSER==="true" || hybrid) {
    const requests=await http.newContext({baseURL,extraHTTPHeaders:{
      Cookie:process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!,Origin:baseURL!,
    }});
    try { crop=await seedCropFixture(requests,"Windows"); }
    finally { await requests.dispose(); }
  }
  if(!crop&&process.env.AGROMAX_ZONE_REASON_BROWSER==="true"){
    const endpoint="/api/v1/fields/"+"8".repeat(32)+"/learning/zone-twins";
    const headers={Cookie:process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!,Origin:baseURL!,"Content-Type":"application/json"};
    async function request(path:string,input?:unknown) {
      const response=await fetch(baseURL+path,{headers,method:input===undefined?"GET":"POST",
        ...(input!==undefined&&{body:JSON.stringify(input)})});
      expect(response.ok,await response.clone().text()).toBe(true);
      return response.json();
    }
    const {fieldRevision}=await request(endpoint);
    const shape={type:"Polygon",coordinates:[[
      [27.5041,41.25108],[27.5048,41.25108],[27.5048,41.25135],[27.5041,41.25135],[27.5041,41.25108],
    ]]};
    const {boundary}=await request(endpoint,{fieldRevision,name:"Windows neden testi",boundary:{type:"drawn",shape}});
    const route=endpoint+"/"+boundary.zone;
    const today=new Date().toISOString().slice(0,10);
    const {season}=await request(route+"/seasons",{boundary:boundary.id,sowing:addDays(today,-4),
      settings:{efficiency:.8,thresholdFraction:.5,baseTemperature:0}});
    const scope={boundary:boundary.id,season:season.id};
    await request(route+"/assessments",scope);
    await request(route+"/reasoning/runs",scope);
  }
  const fleet=process.env.AGROMAX_FLEET_WINDOWS==="1";
  if(fleet){
    const requests=await http.newContext({baseURL,extraHTTPHeaders:{Cookie:process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!,Origin:baseURL!}});
    try{await seedFleet(requests,"Windows");}finally{await requests.dispose();}
  }
  const finance=process.env.AGROMAX_SEASON_FINANCE_BROWSER==="1";
  if(finance){
    const requests=await http.newContext({baseURL,extraHTTPHeaders:{Cookie:process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!,Origin:baseURL!}});
    try{await seedSeasonFinance(requests,"e".repeat(32));}finally{await requests.dispose();}
  }
  const child=spawn(executable!,[],{cwd:dirname(executable!),windowsHide:true,
    env:{...process.env,AGROMAX_DESKTOP_LOCAL:"1",QTWEBENGINE_REMOTE_DEBUGGING:"127.0.0.1:19442",
      QT_FORCE_STDERR_LOGGING:"1"},stdio:"ignore"});
  let socket: WebSocket|undefined;
  try {
    let target: {webSocketDebuggerUrl:string}|undefined;
    await expect.poll(async()=>{
      try {
        const targets=await (await fetch(debuggerOrigin+"/json/list",{signal:AbortSignal.timeout(1500)})).json() as
          {type:string;url:string;webSocketDebuggerUrl:string}[];
        target=targets.find(entry=>entry.type==="page" && entry.url.startsWith(origin));
      } catch {}
      return !!target;
    },{timeout:extendedStartup()?55000:20000}).toBe(true);
    const connection=socket=new WebSocket(target!.webSocketDebuggerUrl);
    await new Promise<void>((resolve,reject)=>{
      connection.addEventListener("open",()=>resolve(),{once:true});
      connection.addEventListener("error",()=>reject(new Error("Native DevTools connection failed")),{once:true});
    });
    let nextId=0;
    const waiting=new Map<number,(response:any)=>void>();
    function send(method:string,params:Record<string,unknown>={}):Promise<any> {
      const id=++nextId;
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{waiting.delete(id);reject(new Error("Native DevTools timed out: "+method));},6000);
        waiting.set(id,message=>{
          clearTimeout(timer);
          if (message.error) reject(new Error(message.error.message));
          else resolve(message.result);
        });
        connection.send(JSON.stringify({id,method,params}));
      });
    }
    connection.addEventListener("message",async event=>{
      const message=JSON.parse(String(event.data));
      if (message.id) {
        const handler=waiting.get(message.id);
        waiting.delete(message.id);
        handler?.(message);
        return;
      }
      if (message.method!=="Fetch.requestPaused") return;
      const {requestId,request}=message.params;
      try {
        // Route only the native shell's loopback requests to the isolated test workspace.
        const url=new URL(request.url);
        const response=await fetch(baseURL+url.pathname+url.search,{signal:AbortSignal.timeout(5000),method:request.method,
          ...(request.postData!==undefined?{body:request.postData}:{}),
          headers:{Cookie:process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!,Origin:baseURL!,
            ...(request.postData!==undefined?{"Content-Type":request.headers["Content-Type"]??"application/json"}:{})}});
        const headers=["content-type","cache-control","content-disposition"].flatMap(name=>{
          const value=response.headers.get(name);
          return value ? [{name,value}] : [];
        });
        await send("Fetch.fulfillRequest",{requestId,responseCode:response.status,responseHeaders:headers,
          body:Buffer.from(await response.arrayBuffer()).toString("base64")});
      } catch {
        await send("Fetch.failRequest",{requestId,errorReason:"Failed"}).catch(()=>{});
      }
    });
    await send("Network.setCacheDisabled",{cacheDisabled:true});
    await send("Network.setBypassServiceWorker",{bypass:true});
    await send("Fetch.enable",{patterns:[{urlPattern:origin+"/*"}]});
    const scout=process.env.AGROMAX_SCOUT_WINDOWS==="true";
    const cooperative=process.env.AGROMAX_COOPERATIVE_WINDOWS==="true";
    const centers=process.env.AGROMAX_CENTERS_BROWSER==="true";
    const regional=process.env.AGROMAX_REGIONAL_BROWSER==="1";
    const liveScout=process.env.AGROMAX_LIVE_SCOUT_BROWSER==="1";
    const physics=process.env.AGROMAX_PHYSICS_WINDOWS==="1";
    const clearing=process.env.AGROMAX_CLEARING_WINDOWS==="1";
    const trade=process.env.AGROMAX_TRADE_WINDOWS==="1";
    const path = trade ? "/?trade-native=1#tasks" : clearing ? "/?clearing-native=1#tasks?field="+"e".repeat(32) : fleet ? "/?fleet-native=1#tasks?field="+"e".repeat(32) : physics ? "/?physics-native=1#twin?field="+"e".repeat(32) : finance ? "/?finance-native=1#twin?field="+"e".repeat(32) : liveScout ? "/?live-scout-native=1#live-scout?field="+"e".repeat(32) : regional ? "/?regional-native=1#regional-intelligence?field="+"e".repeat(32) : centers ? "/?centers-native=1#vision?field="+"e".repeat(32) : cooperative ? "/?cooperative-native=1#cooperative" : scout ? "/?scout-native=1#access" : roiMrv ? "/?roi-native=1#economics?field="+"e".repeat(32) : prescription ? "/?prescription-native=1#prescriptions?field="+"e".repeat(32)
      : earth ? "/?earth-native=1#earth-network?field="+"6a".repeat(16) : operations ? "/?operations-native=1#tasks" : filiz ? "/?filiz-native=1#field-insights?field=" + "e".repeat(32) + "&analysis=" + filizAnalysis
      : architect ? "/?architect-native=1#field-studio?field="+"e".repeat(32)
      : memory ? "/?memory-native=1#intelligence?field="+"e".repeat(32)
      : seasonTwin ? "/?season-native=1#twin?field="+"e".repeat(32)
      : dynamicTwin ? "/?twin-native=1#twin?field="+"3".repeat(32)
      : discovery ? "/?discovery-native=1#intelligence?field=" + discoveryFixtures.desktop
      : crop ? crop.path : "/?water-pilot-native=1#intelligence?field=" + "8".repeat(32);
    if(finance||liveScout||physics||fleet||clearing||trade)await send("Page.addScriptToEvaluateOnNewDocument",{source:"localStorage.setItem('agromax.locale','tr')"});
    await send("Page.navigate",{url:origin+path});
    async function evaluate(expression:string) {
      const response=await send("Runtime.evaluate",{expression,returnByValue:true});
      return response.result.value;
    }
    if(trade && process.env.AGROMAX_TRADE_NATIVE_TOOLBAR==="1"){
      const activate=(label:string)=>{
        const script=`
          Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
          $launcher = ${child.pid}
          $native = Get-CimInstance Win32_Process -Filter "ParentProcessId=$launcher AND Name='AgroMax-QGroundControl.exe'" | Select-Object -First 1
          if (!$native) { exit 2 }
          $window = (Get-Process -Id $native.ProcessId).MainWindowHandle
          if (!$window) { exit 3 }
          $root = [Windows.Automation.AutomationElement]::FromHandle($window)
          $name = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, '${label}')
          $button = $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $name)
          if ($button) {
            $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
            exit 0
          }
          Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class TradeToolbarClick {
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
}
"@
          $scale = [TradeToolbarClick]::GetDpiForWindow($window) / 96
          $x = [int] (${label==="B2B Ticaret Merkezi"?390:100} * $scale)
          $y = [int] (35 * $scale)
          $point = [IntPtr](($y -shl 16) -bor $x)
          if (![TradeToolbarClick]::PostMessage($window,0x0201,[IntPtr]1,$point)) { exit 4 }
          if (![TradeToolbarClick]::PostMessage($window,0x0202,[IntPtr]0,$point)) { exit 4 }
        `;
        return spawnSync("powershell.exe",["-NoProfile","-NonInteractive","-Command",script],{windowsHide:true,timeout:10000}).status;
      };
      await expect.poll(()=>evaluate("Boolean(document.querySelector('.studio-shell'))"),{timeout:20000}).toBe(true);
      await evaluate("location.hash='history'; true");
      await expect.poll(()=>evaluate("location.hash"),{timeout:15000}).toMatch(/^#history(?:\?|$)/);
      await expect.poll(()=>activate("B2B Ticaret Merkezi"),{timeout:40000}).toBe(0);
      await expect.poll(()=>evaluate("location.hash==='#trade' && !!document.querySelector('.trade-overview')"),{timeout:20000}).toBe(true);
      if(process.env.AGROMAX_MARKET_WINDOWS==="1"){
        await evaluate("[...document.querySelectorAll('.trade-tabs button')].find(button=>button.textContent.includes('Pazar ve sözleşmeler')).click();true");
        await expect.poll(()=>evaluate("Boolean(document.querySelector('.market-nav')) && document.querySelector('.trade-market').textContent.includes('Tarımsal ürün kataloğu')"),{timeout:15000}).toBe(true);
        await evaluate("document.querySelector('.market-nav').scrollIntoView({block:'center'}); true");
      }
      if(process.env.AGROMAX_SETTLEMENT_WINDOWS==="1"){
        await evaluate("[...document.querySelectorAll('.trade-tabs button')].find(b=>b.textContent.includes('Ticaret sonrası')).click();true");
        await expect.poll(()=>evaluate("Boolean(document.querySelector('.deal-tabs'))"),{timeout:15000}).toBe(true);
        await evaluate("[...document.querySelectorAll('.deal-tabs button')].find(b=>b.textContent.includes('Bölgesel fiyatlar')).click();true");
        await expect.poll(()=>evaluate("!!document.querySelector('.deal-form select[name=product]')"),{timeout:15000}).toBe(true);
        await evaluate("document.querySelector('.deal-tabs').scrollIntoView({block:'start'});true");
      }
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("b2b-windows.png"),Buffer.from(image.data,"base64"));
      const capture=process.env.AGROMAX_TRADE_CAPTURE_SCRIPT;
      if(capture){
        const native=spawnSync("powershell.exe",["-NoProfile","-NonInteractive","-Command",
          `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${child.pid} AND Name='AgroMax-QGroundControl.exe'").ProcessId`],
          {windowsHide:true,encoding:"utf8"}).stdout.trim();
        spawnSync("powershell.exe",["-NoProfile","-File",capture,"-AppPid",native,"-Output",info.outputPath("b2b-windows-toolbar.png")],{windowsHide:true,timeout:10000});
      }
      await expect.poll(()=>activate("Çalışma alanı"),{timeout:20000}).toBe(0);
      await expect.poll(()=>evaluate("location.hash"),{timeout:15000}).toMatch(/^#history(?:\?|$)/);
      return;
    }
    if(trade){
      const click=`[...document.querySelectorAll("[aria-label='Bölüm sekmeleri'] button")].find(button=>button.textContent.trim()==='B2B Ticaret')`;
      await expect.poll(()=>evaluate("Boolean("+click+")"),{timeout:50000}).toBe(true);
      await evaluate(click+".click();true");
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && Boolean(document.querySelector('.trade-desk input[name=name]'))"),{timeout:20000}).toBe(true);
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("b2b-windows.png"),Buffer.from(image.data,"base64"));
      await evaluate("[...document.querySelectorAll('.trade-tabs button')].find(button=>button.textContent.includes('Güvenlik')).click();true");
      await expect.poll(()=>evaluate("Boolean(document.querySelector('.trade-desk h2')?.textContent.includes('güvenlik kontrolü'))"),{timeout:10000}).toBe(true);
      return;
    }
    if(clearing){
      const tab="[aria-label='Bölüm sekmeleri'] button";
      await expect.poll(()=>evaluate(`[...document.querySelectorAll(${JSON.stringify(tab)})].some(button=>button.textContent.trim()==='Kaynak Takas')`),{timeout:50000}).toBe(true);
      await evaluate(`[...document.querySelectorAll(${JSON.stringify(tab)})].find(button=>button.textContent.trim()==='Kaynak Takas').click(); true`);
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.clearing-desk .clearing-sheet')"),{timeout:20000}).toBe(true);
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("takas-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if(fleet){
      const tab = "[aria-label='Bölüm sekmeleri'] button";
      await expect.poll(()=>evaluate(`[...document.querySelectorAll(${JSON.stringify(tab)})].some(button=>button.textContent.trim()==='Filo İşletim Sistemi')`),{timeout:50000}).toBe(true);
      await evaluate(`[...document.querySelectorAll(${JSON.stringify(tab)})].find(button=>button.textContent.trim()==='Filo İşletim Sistemi').click(); true`);
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.fleet-desk input[name=title]')"),{timeout:25000}).toBe(true);
      await evaluate("const input=document.querySelector('.fleet-desk input[name=title]'); input.value='Windows izole filo provası'; input.form.requestSubmit(); true");
      await expect.poll(()=>evaluate("!!document.querySelector('.fleet-gantt .fleet-bar')"),{timeout:25000}).toBe(true);
      await evaluate("document.querySelector('.fleet-visuals').scrollIntoView({block:'center'}); true");
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("filo-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if(physics){
      const tab = "[aria-label='Bölüm sekmeleri'] button";
      await expect.poll(()=>evaluate(`[...document.querySelectorAll(${JSON.stringify(tab)})].some(button=>button.textContent.trim()==='4D Fizik İkizi')`),{timeout:50000}).toBe(true);
      await evaluate(`[...document.querySelectorAll(${JSON.stringify(tab)})].find(button=>button.textContent.trim()==='4D Fizik İkizi').click(); true`);
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.physics-form')"),{timeout:20000}).toBe(true);
      await evaluate("document.querySelector('.physics-form').requestSubmit(); true");
      await expect.poll(()=>evaluate("document.querySelectorAll('.physics-scene canvas').length"),{timeout:25000}).toBe(2);
      await evaluate("document.querySelector('.physics-pair').scrollIntoView({block:'center'}); true");
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("4d-fizik-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if(finance){
      const tab = "[aria-label='Bölüm sekmeleri'] button";
      await expect.poll(()=>evaluate(`[...document.querySelectorAll(${JSON.stringify(tab)})].some(button=>button.textContent.trim()==='Sezon Simülatörü')`),{timeout:50000}).toBe(true);
      await evaluate(`[...document.querySelectorAll(${JSON.stringify(tab)})].find(button=>button.textContent.trim()==='Sezon Simülatörü').click(); true`);
      await expect.poll(()=>evaluate("document.querySelector('.agromax-subnav [aria-current=page]')?.textContent")).toBe("Sezon Simülatörü");
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.season-finance input[name=permission]')"),{timeout:50000}).toBe(true);
      await evaluate("document.querySelector('.season-finance input[name=permission]').click(); document.querySelector('.season-finance form').requestSubmit(); true");
      await expect.poll(()=>evaluate("!!document.querySelector('.season-hist')"),{timeout:20000}).toBe(true);
      await evaluate("document.querySelector('.season-hist').scrollIntoView({block:'center'}); true");
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("sezon-finans-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if(liveScout){
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.live-scout form input[name=label]')"),{timeout:50000}).toBe(true);
      await evaluate(`(() => {
        const input=document.querySelector('.live-scout form input[name=label]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'İzole Windows keşif provası');
        input.dispatchEvent(new Event('input',{bubbles:true}));
        input.form.requestSubmit();
        return true;
      })()`);
      const step="document.querySelector('.live-scout-status button.primary')";
      await expect.poll(()=>evaluate("!!"+step),{timeout:12000}).toBe(true);
      await evaluate(step+".click();true");
      await expect.poll(()=>evaluate("!!document.querySelector('.scout-map g[role=button]')"),{timeout:12000}).toBe(true);
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("canli-kesif-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if (regional) {
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.regional-alert') && !!document.querySelector('[data-regional-workspace] .text-button')"),{timeout:50000}).toBe(true);
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("regional-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if (centers) {
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.vision-training')"),{timeout:35000}).toBe(true);
      for(const [route,selector] of [
        ["sensors",".sensor-overview"],["calibration",".zone-desk[open]"],["impact",".roi-mrv"],
        ["application-center",".application-grid"],["access",".scout-setup"],["cooperative",".coop-rows"],
        ["assistant",".filiz-data-guidance code"],
      ]){
        await send("Page.navigate",{url:origin+"/?centers-native=1#"+route+"?field="+"e".repeat(32)+(route==="assistant"?"&view=assessment":"")});
        await expect.poll(()=>evaluate("!!document.querySelector("+JSON.stringify(selector)+")"),{timeout:15000}).toBe(true);
      }
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("workspaces-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if (cooperative) {
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.coop-desk .coop-rows') && document.querySelector('.coop-tabs')?.children.length >= 4"),
        {timeout:35000}).toBe(true);
      await evaluate("document.querySelector('.coop-tabs button:nth-child(2)').click();true");
      await expect.poll(()=>evaluate("!!document.querySelector('.coop-desk select') && document.querySelector('.coop-tabs button:nth-child(2)').getAttribute('aria-pressed')==='true'"),
        {timeout:20000}).toBe(true);
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("cooperative-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if (scout) {
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.scout-setup select[name=scout]') && !!window.indexedDB"),
        {timeout:35000}).toBe(true);
      await send("Page.navigate",{url:origin+"/agromax-scout.html"});
      await expect.poll(()=>evaluate("!!document.querySelector('#capture input[type=file]') && typeof window.indexedDB === 'object'"),
        {timeout:25000}).toBe(true);
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("scout-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if (roiMrv) {
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.roi-mrv input[name=price0]')"),
        {timeout:35000}).toBe(true);
      await send("Page.navigate",{url:origin+"/?mrv-native=1#mrv?field="+"e".repeat(32)});
      await expect.poll(()=>evaluate("!!document.querySelector('.roi-mrv input[name=withdrawal]')"),{timeout:25000}).toBe(true);
      await evaluate("document.querySelector('.roi-mrv').scrollIntoView({block:'start'});true");
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("roi-mrv-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if (hybrid) {
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.hybrid-calibration .hybrid-metrics')"),
        {timeout:35000}).toBe(true);
      await evaluate("document.querySelector('.hybrid-calibration').scrollIntoView({block:'start'});true");
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("hibrit-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if (prescription) {
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && Boolean(document.querySelector('.application-desk input[name^=rate-]'))"),
        {timeout:35000}).toBe(true);
      await evaluate("document.querySelector('.application-desk').scrollIntoView({block:'start'});true");
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("recete-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if (earth) {
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && document.querySelectorAll('.earth-peers li').length===4"),{timeout:30000}).toBe(true);
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("phase10-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if (operations) {
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.farm-ops .ops-list, .farm-ops .ops-empty')"),{timeout:30000}).toBe(true);
      await evaluate("document.querySelectorAll('.ops-tabs button')[1].click(); true");
      await expect.poll(()=>evaluate("document.querySelector('.farm-ops .ops-block h2')?.textContent"),{timeout:7000}).toMatch(/Filiz/);
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("phase9-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if (architect) {
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.architect-view-tag')"),
        {timeout:30000}).toBe(true);
      await expect.poll(()=>evaluate("!!document.querySelector('.field-studio-data-controls select')"),{timeout:7000}).toBe(true);
      if(process.env.AGROMAX_REHEARSAL_LOCAL==="1"){
        const field=await evaluate("document.querySelector('.scene-view-actions select').value");
        await send("Page.navigate",{url:origin+"/#flight?field="+field});
        const trigger="Array.from(document.querySelectorAll('.flight-planner .spatial-entry')).find(el=>/3D’de Simüle Et|Rehearse in 3D/.test(el.textContent))";
        await expect.poll(()=>evaluate("Boolean("+trigger+")"),{timeout:16000}).toBe(true);
        await evaluate(trigger+"?.click(); true");
        await expect.poll(()=>evaluate("document.querySelector('.rehearsal header')?.textContent"),{timeout:20000}).toContain("ArduCopter SITL");
        await expect.poll(()=>evaluate("Boolean(document.querySelector('.rehearsal-scene[data-scene-status=ready] canvas'))"),
          {timeout:45000}).toBe(true);
      }
      return;
    }
    if (memory) {
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && Boolean(document.querySelector('.decision-memory[open] .decision-memory-events'))"),{timeout:28000}).toBe(true);
      await evaluate("document.querySelector('.decision-memory').scrollIntoView({block:'start'});true");
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("decision-memory-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if (seasonTwin) {
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && Boolean(document.querySelector('.season-twin .season-twin-head'))"),{timeout:23000}).toBe(true);
      await evaluate("document.querySelector('.season-twin .primary').click();true");
      await expect.poll(()=>evaluate("Boolean(document.querySelector('.season-twin-editor fieldset input'))"),{timeout:7000}).toBe(true);
      await evaluate("document.querySelector('.season-twin-head').scrollIntoView({block:'start'});true");
      const image=await send("Page.captureScreenshot",{format:"png"});
      await writeFile(info.outputPath("season-twin-windows.png"),Buffer.from(image.data,"base64"));
      return;
    }
    if (dynamicTwin) {
      await expect.poll(() => evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.dynamic-context')"),
        { timeout: 25000 }).toBe(true);
      await expect.poll(() => evaluate("document.querySelector('.dynamic-desk h2')?.textContent"), { timeout: 7000 })
        .toMatch(/Dijital tarlanın bugünkü durumu|The field twin today/);
      return;
    }
    if (discovery) {
      await expect.poll(() => evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && document.querySelectorAll('.discovery-hypothesis').length"),
        { timeout: 22000 }).toBe(4);
      await expect.poll(() => evaluate("document.querySelector('.discovery-next h4')?.textContent"), { timeout: 7000 })
        .toMatch(/Uydu haritasında farkın yerini doğrula|Locate the change in the satellite view/);
      return;
    }
    if (filiz) {
      await expect.poll(() => evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && Boolean(document.querySelector('.filiz-companion-trigger'))"),
        { timeout: 22000 }).toBe(true);
      await evaluate("document.querySelector('.filiz-companion-trigger')?.click(); true");
      await expect.poll(() => evaluate("document.querySelector('.filiz-companion-panel')?.textContent"),
        { timeout: 12000 }).toContain("analysis:" + filizAnalysis);
      await send("Page.navigate", { url: origin + "/#assistant?field=" + "e".repeat(32) });
      await expect.poll(() => evaluate("document.querySelector('.filiz-work-desk .filiz-work-grid')?.textContent"),
        { timeout: 15000 }).toMatch(/Tarla Zekâsı|Field intelligence/);
      await evaluate("document.getElementById('filiz-work-desk-title').scrollIntoView({block:'start'}); true");
      const image = await send("Page.captureScreenshot", { format: "png" });
      await writeFile(info.outputPath("filiz-work-desk-windows.png"), Buffer.from(image.data, "base64"));
      return;
    }
    if(crop) {
      await expect.poll(()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.crop-summary-head')"),
        {timeout:22000}).toBe(true);
      await expect.poll(()=>evaluate("document.querySelector('.crop-summary-head h3')?.textContent"),{timeout:5000}).toMatch(/Dane mısır|Grain maize/);
      await expect.poll(()=>evaluate("!!document.querySelector('.crop-coverage')"),{timeout:7000}).toBe(true);
      await evaluate("document.querySelector('.crop-plan button[type=button]')?.click(); true");
      await expect.poll(()=>evaluate("!!document.querySelector('.crop-dose input[type=number]')"),{timeout:5000}).toBe(true);
      await send("Page.navigate",{url:origin+"/#twin?field="+crop.field.id});
      await expect.poll(()=>evaluate("!!document.querySelector('.crop-signal')"),{timeout:7000}).toBe(true);
      return;
    }
    await expect.poll(async()=>evaluate("navigator.userAgent.includes('AgroMaxDesktop/2') && !!document.querySelector('.water-pilot .water-pilot-outlook')"),
      {timeout:22000}).toBe(true);
    await evaluate("Array.from(document.querySelectorAll('.water-pilot summary')).find(el=>el.textContent==='İki sulama planını karşılaştır')?.click(); true");
    await expect.poll(()=>evaluate("!!Array.from(document.querySelectorAll('.water-pilot details[open] tr')).find(el=>el.textContent.includes('Alternatif − kayıtlı'))"),
      {timeout:7000}).toBe(true);
    await evaluate("Array.from(document.querySelectorAll('.water-pilot summary')).find(el=>el.textContent==='Tarihli tarla durumu ve önceki öneriler')?.click(); true");
    await expect.poll(()=>evaluate("Boolean(document.querySelector('.water-pilot details[open] input[type=date]'))"),
      {timeout:7000}).toBe(true);
    await evaluate("document.querySelector('#shared-field-decision > summary')?.click(); true");
    await expect.poll(()=>evaluate("document.querySelector('#shared-field-decision')?.textContent"),{timeout:8000}).toMatch(/Sürüm ve hesap yeniden doğrulandı|Version and calculation reproduced/);
    const date=new Date(Date.now()-3*86400000).toISOString().slice(0,10);
    await evaluate(`(() => {
      const input=document.querySelector('.water-pilot details[open] input[type=date]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(date)});
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    await expect.poll(()=>evaluate("Boolean(document.querySelector('.irrigation-planner summary'))"),{timeout:7000}).toBe(true);
    await evaluate("document.querySelector('.irrigation-planner summary')?.click(); true");
    await expect.poll(()=>evaluate("Boolean(document.querySelector('.irrigation-planner[open] input[name=water]'))"),{timeout:7000}).toBe(true);
    await evaluate("document.querySelector('.zone-desk > summary')?.click(); true");
    await expect.poll(()=>evaluate("Boolean(document.querySelector('.zone-desk[open] .zone-map svg'))"),
      {timeout:8000}).toBe(true);
    await expect.poll(()=>evaluate("Boolean(document.querySelector('.zone-desk .zone-area-summary meter'))"),
      {timeout:8000}).toBe(true);
    if(process.env.AGROMAX_ZONE_REASON_BROWSER==="true"){
      await evaluate("document.querySelector('.reason-board > summary')?.click(); true");
      const boardButton="Array.from(document.querySelectorAll('.reason-board li button')).find(el=>el.textContent.includes('Windows neden testi kaydını aç'))";
      await expect.poll(()=>evaluate("Boolean("+boardButton+")"),{timeout:7000}).toBe(true);
      await evaluate(boardButton+"?.click(); true");
      await expect.poll(()=>evaluate("!!document.querySelector('.reason-desk') && document.querySelector('.reason-desk').textContent.includes('Olası açıklamalar')"),
        {timeout:9000}).toBe(true);
    }
    if(process.env.AGROMAX_ZONE_ECONOMY_BROWSER==="true"){
      const economyButton="Array.from(document.querySelectorAll('.zone-detail-tabs button')).find(el=>el.textContent==='Ekonomi ve takvim')";
      await expect.poll(()=>evaluate("Boolean("+economyButton+" && !"+economyButton+".disabled)"),{timeout:7000}).toBe(true);
      await evaluate(economyButton+"?.click(); true");
      await expect.poll(()=>evaluate("!!document.querySelector('.econ-desk') && document.querySelector('.econ-desk').textContent.includes('Başlangıç için karar paketi')"),
        {timeout:9000}).toBe(true);
      await evaluate("Array.from(document.querySelectorAll('.econ-nav button')).find(el=>el.textContent==='Gider geçmişi')?.click(); true");
      await expect.poll(()=>evaluate("document.querySelector('.econ-desk')?.textContent.includes('Bu dönemde gider tutarı girilmiş saha uygulaması bulunamadı.')"),
        {timeout:9000}).toBe(true);
    }
  } finally {
    socket?.close();
    if (process.platform === "win32" && child.pid && child.exitCode === null)
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide:true });
    else child.kill();
  }
});
