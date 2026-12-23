import {test,expect} from "@playwright/test";

test("trade aftercare, records, navigation and regional privacy at production widths",async({page,baseURL},info)=>{
  await page.setViewportSize(info.project.name==="mobile"?{width:390,height:844}:{width:1440,height:900});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");
    return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#trade");
  await page.getByRole("button",{name:"Mesajlarım",exact:true}).click();
  const tabs=page.getByRole("navigation",{name:"Ticaret sonrası görünümleri"});
  await expect(tabs.getByRole("button",{name:"Pazarlık odaları"})).toHaveAttribute("aria-current","page");
  for(const tab of ["Pazarlık odaları","Emanet ve teslimat","Hakemlik","Bölgesel fiyatlar"]){
    await tabs.getByRole("button",{name:tab}).click();
    await expect(tabs.getByRole("button",{name:tab})).toHaveAttribute("aria-current","page");
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  }
  await page.getByRole("combobox",{name:"Ürün",exact:true}).selectOption("ekmeklik-bugday");
  await page.getByRole("button",{name:"Fiyat bandını getir"}).click();
  await expect(page.getByText("Sonuç için en az beş bağımsız alıcı ve beş satıcı gerekli.")).toBeVisible();
  await page.locator(".deal-desk").screenshot({path:info.outputPath("ticaret-sonrasi.png")});
});
