import {revealWorkspaceNavigation} from "./workspace-navigation";
import {expect,test} from "@playwright/test";

test("health watch keeps weather rehearsal separate from reported observations",async({page,baseURL},info)=>{
  const field="e".repeat(32),origin=baseURL!,api="/api/v1/fields/"+field+"/health-watch";
  await page.setViewportSize(info.project.name==="mobile"?{width:390,height:844}:{width:1440,height:900});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:origin};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));

 let writes=0;
 page.on("request",r=>{if(r.url().includes(api)&&r.method()!=="GET")writes++});
 await page.goto("/#fields?field="+field);
 await revealWorkspaceNavigation(page,"section");
 await page.getByRole("navigation",{name:"Bölüm sekmeleri"}).getByRole("button",{name:"Salgın ve Zararlı Radarı",exact:true}).click();
 await expect(page.locator(".hw-map")).toBeVisible();
 const width=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);
 expect(await width()).toBe(true);
 await page.getByRole("button",{name:"Hava takibi"}).click();
 await page.getByRole("button",{name:"Hava provası"}).click();
 await page.getByRole("button",{name:"48 sa",exact:true}).click();
 await expect(page.locator(".hw-stats")).toContainText("90°");
 await page.getByLabel("Oynat",{exact:true}).click();
 await page.getByLabel("Duraklat").click();
 expect(await width()).toBe(true);
 await page.getByRole("button",{name:"Gözlemler",exact:true}).click();
 await page.getByText("2A saha kontrolü taslağı").click();
 await expect(page.locator(".application-desk input[name=name]")).toHaveValue("Bitki sağlığı saha kontrolü");
 await expect(page.locator(".application-desk form input[value=scouting]")).toBeChecked();
 expect(writes).toBe(0);
 await page.goBack();
 await expect(page.locator(".hw-map")).toBeVisible();
 const id="QA-HEALTH-"+info.project.name;
 await page.getByLabel("Saha rapor numarası").fill(id);
 await page.getByLabel("Uzman raporunu kontrol ettim.").check();
 await page.getByRole("button",{name:"Gözlemi kaydet"}).click();
 await expect(page.locator(".health-watch")).toContainText(id+" · İşletmeye özel");
 await page.reload();
 await expect(page.locator(".health-watch")).toContainText(id+" · İşletmeye özel");
 expect(await width()).toBe(true);
 await page.getByText("Filiz ile incele",{exact:true}).click();
 await expect(page).toHaveURL(/#assistant/);
 await page.goBack();
 await page.getByText("3.2 keşif provası",{exact:true}).click();
 await expect(page).toHaveURL(/#live-scout/);
 expect(writes).toBe(1);
});

