import {expect,test} from "@playwright/test";
import {mkdirSync} from "node:fs";
const root="outputs/AgroMax-2027-Kanit/baseline";
test.skip(!process.env.AGROMAX_UI_BASELINE,"Capture baseline only before redesign");
test("2027 baseline with existing workspace and B2B visual evidence",async({page,baseURL},info)=>{
 test.setTimeout(180000);mkdirSync(root,{recursive:true});
 await page.setViewportSize(info.project.name==="mobile"?{width:390,height:844}:{width:1440,height:900});
 await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};}));
 await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
 const field="e".repeat(32);
 for(const [route,selector] of [["overview",".season-home"],["fields",".parcel-desk"],["physics-twin",".physics-twin"],["trade",".trade-desk"]]){
  await page.goto("/#"+route+"?field="+field);
  await expect(page.locator("#main-content")).toBeVisible();
  await page.waitForTimeout(1400);
  if(route==="trade")await expect(page.locator(selector).first()).toBeVisible();
  await page.screenshot({path:root+"/"+info.project.name+"-"+route+".png",animations:"disabled"});
  if(route==="trade")await page.locator(selector).first().screenshot({path:root+"/"+info.project.name+"-trade-content.png",animations:"disabled"});
 }
});
