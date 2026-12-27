import {expect,test} from "@playwright/test";
import {seedFleetGallery} from "./fleet-fixture";
import {mkdir,writeFile,readFile} from "node:fs/promises";

const routes=["vision","intelligence","calibration","terra-brain","contradictions","application-center","fleet","clearing","cooperative","access","active-ai","macro","regional-intelligence","origins","platform","plant-studio","history","mrv","notifications","tasks"];
const focus:Record<string,string>={vision:".vision-workbench",intelligence:".discovery-desk",calibration:".field-learning-panel",macro:".mc-layout","application-center":".application-desk",fleet:".fleet-inventory",clearing:".clearing-activity",cooperative:".coop-triage-dashboard",access:".offline-tools","active-ai":".la-priority",origins:".or-grid",platform:".feature-atlas","plant-studio":".plant-scan",history:".history-ledger",tasks:".farm-ops"};
const scenes=["health-watch","physics-twin","war-room","data-cube","microclimate","station-mesh","live-scout"];
const field="e".repeat(32);
test("workbench controls and workspaces fit at production widths",async({page,baseURL},info)=>{
  test.setTimeout(300000);
  const mode=info.project.name,root=process.env.AGROMAX_QUALITY_EVIDENCE??info.outputPath("quality");
  await mkdir(root+"/"+mode,{recursive:true});
  await page.setViewportSize(mode==="mobile"?{width:390,height:844}:{width:1440,height:900});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  if(process.env.AGROMAX_CENTERS_BROWSER==="true"){
    const inventory=await page.request.get("/api/v1/fleet");
    if(inventory.ok()&&!(await inventory.json()).assets.length)await seedFleetGallery(page.request,field);
    const clearing=await page.request.get("/api/v1/clearing");
    if(clearing.ok()){
      const config=await clearing.json();
      if(!config.share.allowed)expect((await page.request.post("/api/v1/clearing/consent",{data:{allowed:true,expected:config.share.version}})).ok()).toBe(true);
      if(!config.entries.length){
        const from=new Date(Date.now()+8*3600000).toISOString(),to=new Date(Date.now()+52*3600000).toISOString();
        expect((await page.request.post("/api/v1/clearing/entries",{data:{kind:"silo",side:"offer",resource:"izole-depo-prova",from,to,amount:1200,field}})).ok()).toBe(true);
      }
    }
  }
  const issues:any[]=[],results:any[]=[];
  let active="";
  page.on("pageerror",error=>issues.push({route:active,error:error.message}));
  const selected=process.env.AGROMAX_QUALITY_ROUTES?.split(",")??routes;
  for(const route of [...routes,...scenes].filter(r=>selected.includes(r))){
    active=route;
    try{
      await page.goto("/#"+route+"?field="+(route==="intelligence"&&process.env.AGROMAX_DISCOVERY_BROWSER==="true"?(mode==="mobile"?"5":"4").repeat(32):field),{waitUntil:"domcontentloaded",timeout:40000});
      await expect(page.locator(".studio-page-"+route)).toBeVisible({timeout:15000});
      await expect(page.locator(".studio-module-loading:visible,.studio-skeleton:visible")).toHaveCount(0,{timeout:20000});
      await page.waitForFunction(()=>{
        const main=document.querySelector("#main-content");
        if(!main)return false;
        return ![...main.querySelectorAll("p,[role=status]")].some(el=>el.getClientRects().length&&/^(yükleniyor|loading)|(?:yükleniyor|açılıyor|hazırlanıyor|birleştiriliyor|okunuyor|kontrol ediliyor|hesaplanıyor)[.…]*$/i.test((el.textContent??"").trim())&&!el.closest("details:not([open]),.parcel-map"));
      },{},{timeout:30000});
      if(scenes.includes(route)){
        const calculate:Record<string,string>={"physics-twin":"İki planı çalıştır","microclimate":"Mikro-iklimi hesapla","data-cube":"Küpü hesapla"};
        const terrain=page.locator(".photoreal-terrain").first();
        if(!await terrain.isVisible()){
          if(calculate[route])await page.getByRole("button",{name:calculate[route],exact:true}).click();
          if(route==="station-mesh"){
            await page.getByLabel("İstasyon adı").fill("Görsel QA · "+mode);
            await page.getByRole("button",{name:"İstasyonu kaydet"}).click();
          }
          if(route==="live-scout"){
            await page.getByLabel("Oturum adı").fill("Görsel QA keşif · "+mode);
            await page.getByRole("button",{name:"Oturum aç"}).click();
          }
        }
        await expect(terrain).toHaveAttribute("data-scene-state","ready",{timeout:30000});
        await expect(page.locator(".photoreal-terrain-footer select")).toHaveCount(0);
        if(route==="live-scout"){
          await expect(page.locator(".scout-safety-checks li")).toHaveCount(4);
          const next=page.getByRole("button",{name:"Bir sonraki prova verisini al",exact:true});
          if(await next.isVisible()&&await page.locator(".scout-findings li").count()===0){
            await next.click();
            await page.getByRole("button",{name:"Bulgu 1",exact:true}).click();
            await expect(page.locator(".scout-safety-checks li[data-passed=true]")).not.toHaveCount(0);
          }
        }
      }
      if(route==="tasks"||route==="terra-brain"){
        const compact=page.locator(".filiz-data-compact");
        await expect(compact).toBeVisible();
        await expect(compact.locator("code:visible")).toHaveCount(0);
        await compact.getByRole("button",{name:"İncele",exact:true}).click();
        await expect(compact.getByRole("button",{name:"Kapat",exact:true})).toHaveAttribute("aria-expanded","true");
        await compact.getByRole("button",{name:"Kapat",exact:true}).click();
      }
      if(route==="active-ai"){
        await expect(page.getByRole("group",{name:"Öneri kaynağı"})).toBeVisible();
        const urgent=page.getByRole("button",{name:"Yüksek öncelik",exact:true});
        await urgent.click();
        await expect(urgent).toHaveAttribute("aria-pressed","true");
        await urgent.click();
      }
      if(route==="plant-studio"){
        await page.evaluate(()=>window.scrollTo({top:0,behavior:"instant"}));
        const image=page.locator(".plant-observation-station img").first();
        await expect(image).toHaveCSS("object-fit","contain");
        const frame=page.locator(".plant-observation-station .plant-film");
        await expect(frame).toBeInViewport({ratio:.99});
      }
      if(route==="fleet"&&process.env.AGROMAX_CENTERS_BROWSER==="true"){
        await expect(page.locator(".fleet-vehicle-card")).toHaveCount(5);
      }
      if(route==="vision"){
        await expect(page.locator(".vision-task-choice")).toHaveCount(8);
        await expect(page.locator(".vision-upload-form .ag-file-intake")).toBeVisible();
        await page.locator(".vision-task-choice").nth(1).click();
        await expect(page.locator(".vision-task-choice").nth(1)).toHaveAttribute("aria-pressed","true");
      }
      if(route==="intelligence"){
        await expect(page.locator(".discovery-desk")).toBeVisible();
        await expect(page.locator("#discovery-heading")).toHaveCSS("color","rgb(25, 63, 52)");
      }
      if(route==="clearing"){
        const header=page.locator(".clearing-hero");
        await expect(header.locator("select")).toBeVisible();
        const title=await header.locator("h1").boundingBox(),selector=await header.locator("select").boundingBox();
        if(title&&selector)expect(title.x+title.width<=selector.x||selector.x+selector.width<=title.x||title.y+title.height<=selector.y||selector.y+selector.height<=title.y).toBeTruthy();
      }
      if(route==="macro"){
        const volume=page.locator(".mc-volume-control input").first();
        await expect(volume).toHaveValue("30.000.000");
        await volume.click();
        await volume.fill("25.500.000");
        await volume.blur();
        await expect(volume).toHaveValue("25.500.000");
        await page.getByRole("button",{name:"Prova",exact:true}).click();
        await expect(page.locator(".mc-tag")).toContainText("PROVA");
        await expect(page.locator(".mc-band")).toHaveCount(4);
      }
      if(route==="notifications"){
        await expect(page.locator("#main-content")).not.toContainText("analysis_completed");
        const progress=page.locator(".notification-progress");
        if(await progress.count())expect(await progress.innerText()).not.toMatch(/\d+okunmamış/);
      }
      if(route==="contradictions"){
        const labels=page.locator(".px-checks article div > small:first-child");
        await expect(labels.first()).toBeVisible();
        for(const label of await labels.all()){
          const hasSpace=await label.evaluate(node=>node.nextSibling?.nodeType===Node.TEXT_NODE&&
            /\s/.test(node.nextSibling.textContent??"")&&node.nextElementSibling?.tagName==="STRONG");
          expect(hasSpace).toBe(true);
        }
      }
      if(route==="application-center"){
        await expect(page.locator("#main-content")).not.toContainText("criticalMemory:");
        const caption=page.locator(".application-zone-caption").first();
        await expect(caption).toBeVisible();
        const captionBox=await caption.boundingBox(),frame=await caption.locator("..").boundingBox();
        expect(captionBox&&frame&&captionBox.y>=frame.y+5).toBeTruthy();
      }
      if(route==="calibration")await expect(page.locator(".photoreal-terrain[data-scene-state='loading']")).toHaveCount(0,{timeout:20000});
      await page.evaluate(()=>window.scrollTo({top:0,behavior:"instant"}));
      const metrics=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,title:document.querySelector("#main-content h1")?.textContent??"",text:document.querySelector<HTMLElement>("#main-content")?.innerText.slice(0,320)}));
      results.push({route,...metrics});
      if(metrics.scroll>metrics.width+2)issues.push({route,overflow:metrics});
      await page.screenshot({path:root+"/"+mode+"/"+route+".png",scale:"css",animations:"disabled"});
      const body=focus[route]??(scenes.includes(route)?".photoreal-terrain":null);
      if(body){
        const target=page.locator(body).first();
        if(await target.count()){
          await target.evaluate(el=>el.scrollIntoView({block:"start",behavior:"instant"}));
          await page.screenshot({path:root+"/"+mode+"/"+route+"-body.png",scale:"css",animations:"disabled"});
        }
      }
      console.log(mode,route,metrics.scroll,metrics.width);
    }catch(error){issues.push({route,error:String(error)});console.log("quality issue",mode,route,String(error));}
  }
  let previous={results:[] as any[],issues:[] as any[]};
  if(process.env.AGROMAX_QUALITY_ROUTES)try{previous=JSON.parse(await readFile(root+"/"+mode+"/audit.json","utf8"))}catch{}
  await writeFile(root+"/"+mode+"/audit.json",JSON.stringify({results:[...previous.results.filter(row=>!selected.includes(row.route)),...results],issues:[...previous.issues.filter(row=>!selected.includes(row.route)),...issues]},null,2));
  expect(issues).toEqual([]);
});

