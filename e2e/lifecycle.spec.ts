import {expect,test} from "@playwright/test";

test("Lifecycle copilot stays visible and follows a real draft operation",async({page,baseURL},info)=>{
 test.setTimeout(180000);
 const field="e".repeat(32);
 await page.setViewportSize(info.project.name==="mobile"?{width:390,height:844}:{width:1440,height:900});
 await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
  const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
 }));
 await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
 const panel=page.locator(".lifecycle-copilot");
 for(const route of ["twin","scenarios","physics-twin","war-room","growth-twin","soil-twin","microclimate","data-cube","season-finance","impact","vision","application-center"]){
  await page.goto("/#"+route+"?field="+field);
  await expect(panel).toBeVisible();
  await expect(panel.locator(".lc-compact-summary")).not.toContainText("Kaynaklar karşılaştırılıyor…");
  await panel.getByRole("button",{name:"Çıkarımı incele"}).click();
  await expect(panel.locator(".lc-columns ol li")).toHaveCount(4);
  await expect(panel.locator(".lc-band>div")).toHaveCount(3);
  expect(await panel.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(2);
  await panel.getByRole("button",{name:"Detayı kapat"}).click();
 }
 const form=page.locator(".application-desk form").filter({has:page.locator('input[name="name"]')}).first();
 await expect(form).toBeVisible();
 await form.locator('input[name="name"]').fill("Lifecycle saha planı "+info.project.name);
 await form.locator('input[name="activity-parcel"]').fill("Bağımsız test saha kontrolü");
 await form.locator('input[name="ref-parcel"]').fill("test-source-reference");
 await form.locator('input[name="rate-parcel"]').fill("4");
 await form.locator('input[name="cost-parcel"]').fill("120");
 await form.getByRole("button",{name:"Taslağı kaydet"}).click();
 await expect(panel.locator(".lc-compact-label")).toContainText("Sonrası",{timeout:30000});
 await expect(panel.locator(".lc-compact-summary")).toContainText("120");
 await panel.getByRole("button",{name:"Çıkarımı incele"}).click();
 await expect(panel.locator(".lc-source").first()).toContainText("completed");
 await panel.getByRole("button",{name:"Reddet",exact:true}).click();
 await expect(panel).toContainText("Geri bildirim kaydedildi.");
 expect(await panel.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(2);
});
