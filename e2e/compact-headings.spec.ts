import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const focus = {
  overview: ".os27-kpis,.season-home-map",
  fields: ".satellite-scene .parcel-map",
  "soil-twin": ".la-soil-profile svg,.soil-strategy-card .ag-chart svg",
  solar: ".sol-comparison article svg,.la-waterfall svg",
  assistant: ".filiz-composer,.la-filiz-flow ol",
  "physics-twin": ".physics-scene canvas",
  "war-room": ".wr-pair canvas,.wr-single canvas",
};

test("compact workspace titles put primary visualizations above the fold", async ({page, baseURL}, info)=>{
  const mobile=info.project.name==="mobile";
  test.setTimeout(150000);
  const output="outputs/AgroMax-2027-Temiz-Ust-Kanit/"+(mobile?"mobile":"desktop");
  mkdirSync(output,{recursive:true});
  const field="e".repeat(32);
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");
    return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  const measurements=[];
  for(const [width,height] of (mobile?[[390,844]]:[[1440,900],[1536,864]])){
    await page.setViewportSize({width,height});
    for(const [route,target] of Object.entries(mobile?{...focus,vision:".work-center",origins:".origins",macro:".mc"}:focus)){
      await page.goto("/#"+route+"?field="+field);
      const content=page.locator(".studio-page-"+route+" #main-content");
      await expect(content.locator("h1").first()).toBeVisible();
      if(route==="soil-twin"&&width!==1536){
        await content.getByRole("button",{name:"Toprak senaryolarını çalıştır"}).click();
      }
      if(route==="physics-twin"&&width!==1536){
        await content.getByRole("button",{name:"İki planı çalıştır"}).click();
      }
      const visual=content.locator(target).first();
      await expect(visual).toBeVisible({timeout:25000});
      if(route==="assistant") await expect(content.locator(".la-filiz-flow ol li")).toHaveCount(4,{timeout:25000});
      await page.evaluate(()=>scrollTo(0,0));
      const bounds=await content.locator(target).evaluateAll(nodes=>nodes.map(node=>{
        const box=node.getBoundingClientRect();
        return {top:Math.round(box.top),bottom:Math.round(box.bottom)};
      }));
      measurements.push({route,width,height,bounds});
      if(!mobile) for(const box of bounds) expect.soft(Math.min(box.bottom,height)-box.top,route+" visible height at "+width).toBeGreaterThan(85);
      const compact=content.locator(".lc-compact-bar");
      if(await compact.count()){
        expect.soft((await compact.boundingBox())?.height??0).toBeLessThanOrEqual(40);
        if(route==="solar"&&width===1440){
          await compact.getByRole("button",{name:"Çıkarımı incele"}).click();
          await expect(content.getByRole("navigation",{name:"İşlem aşaması"})).toBeVisible();
          await content.getByRole("button",{name:/Detayı kapat/}).click();
        }
      }
      await page.screenshot({path:output+"/"+(mobile?"":width+"-")+route+".png",animations:"disabled",scale:"css"});
    }
  }
  writeFileSync(output+"/first-view.json",JSON.stringify(measurements,null,2));
});
