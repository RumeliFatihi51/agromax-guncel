import {expect,test} from "@playwright/test";

test("war room compares and transfers a frozen scenario",async({page,baseURL},info)=>{
  const field="e".repeat(32),origin=baseURL!,api="/api/v1/fields/"+field+"/war-room";
  await page.setViewportSize(info.project.name==="mobile"?{width:390,height:844}:{width:1440,height:900});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:origin};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#twin?field="+field);
 await page.getByRole("navigation",{name:"Bölüm sekmeleri"}).getByRole("button",{name:"4D Zaman Makinesi",exact:true}).click();
 await expect(page.locator(".wr canvas")).toBeVisible({timeout:30000});
 await page.getByText("Sezon değiştir").click();
 await page.getByLabel(/Referans buğday · Ekim tarihi/).fill("2027-10-15");
 await page.getByText("300 gün oluştur").click();
 await expect(page.locator(".wr")).toContainText("2027-10-15");
 await page.getByLabel("Oynat",{exact:true}).click();
 await page.waitForTimeout(350);
 await page.getByLabel("Durdur").click();
 await page.getByLabel("İlk gün mm").fill("24");
 await page.getByText("Dalı hesapla ve kaydet").click();
 await expect(page.locator(".wr canvas")).toHaveCount(2);
 await page.getByText("Fark haritası").click();
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
 await page.locator(".wr").screenshot({path:info.outputPath("war.png")});
 await page.getByText("Filiz ile İncele").click();
 await expect(page).toHaveURL(/#assistant/);
 await page.goBack();
 await page.getByLabel("Dal arşivi").selectOption({index:1});
 await expect(page.locator(".wr canvas")).toHaveCount(2);
 await page.getByText("Bu daldan 2A Reçete Taslağı Oluştur").click();
 await expect(page.getByText(/4D simülasyon taslağı/)).toBeVisible();
 await expect(page.locator('input[name="rate-parcel"]')).toHaveValue("24");
});

