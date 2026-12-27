import {expect,test} from "@playwright/test";
test("Tur 2B eight workspaces expose genuine three-phase analysis without horizontal overflow",async({page,baseURL},info)=>{
 test.setTimeout(180000);
 const field="e".repeat(32),mobile=info.project.name==="mobile";
 await page.setViewportSize(mobile?{width:390,height:844}:{width:1440,height:900});
 await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};}));
 await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
 const titles=["Filo İşletim Sistemi","Saha İstasyonu","Bölgesel Kaynak Takas","Güneş–Su–Tarife","Salgın ve Zararlı Radarı","B2B Ticaret Merkezi","Menşe Pasaportu","Makro Gıda ve Kuraklık"];let index=0;
 for(const route of ["fleet","station-mesh","clearing","solar","health-watch","trade","origins","macro"]){
  await page.goto("/#"+route+"?field="+field);
  const panel=page.locator(".lifecycle-copilot");
  await expect(panel).toBeVisible();
  await expect(panel.locator(".lc-title small")).toContainText(titles[index++]!);
  await panel.getByRole("button",{name:"Çıkarımı incele"}).click();
  await expect(panel.locator(".lc-columns ol li")).toHaveCount(4,{timeout:20000});
  await expect(panel.locator(".lc-band>div")).toHaveCount(3);
  expect(await panel.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(2);
  await panel.getByRole("button",{name:"Sonrası",exact:true}).click();
  await expect(panel.locator(".lc-compact-label, .lc-badges")).toContainText("Sonrası");
 }
});
