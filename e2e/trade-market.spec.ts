import {test,expect} from "@playwright/test";

test("the market catalog, listing form and filters remain usable at the requested widths",async({page,baseURL},info)=>{
  const mobile=info.project.name==="mobile";
  await page.setViewportSize(mobile?{width:390,height:844}:{width:1440,height:900});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");
    return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#trade");
  await expect(page.getByRole("heading",{name:"Pazar vitrini"})).toBeVisible();
  const api="/api/v1/market",meta=await(await page.request.get(api+"/catalog")).json();
  expect(meta.products.length).toBeGreaterThan(240);
  const profile=await(await page.request.get("/api/v1/trade")).json();
  if(!profile.profile){
    const created=await page.request.post("/api/v1/trade/profile",{data:{name:"İzole tarım ticareti",sectors:["producer"],threshold:2500000}});
    expect(created.ok(),await created.text()).toBe(true);
  }
  await page.getByRole("button",{name:"İlan Ver"}).click();
  await page.getByRole("combobox",{name:"Kategori",exact:true}).selectOption("Hububat ve Tahıllar");
  await page.getByRole("combobox",{name:"Katalog ürünü",exact:true}).selectOption("ekmeklik-bugday");
  await page.getByRole("button",{name:"Devam et",exact:true}).click();
  await page.getByLabel("İlan başlığı").fill("Tarayıcı buğday lotu "+info.project.name);
  await page.getByLabel("Nem (%)",{exact:true}).fill("13");
  await page.getByRole("button",{name:"Devam et",exact:true}).click();
  await page.getByLabel("Birim fiyat (₺)",{exact:true}).fill("11");
  await page.getByRole("button",{name:"Devam et",exact:true}).click();
  const pending=page.waitForResponse(r=>r.url().endsWith("/market/lots")&&r.request().method()==="POST");
  await page.getByRole("button",{name:"Yayınla veya taslak kaydet",exact:true}).click();
  const saved=await pending;
  expect(saved.status(),await saved.text()).toBe(201);
  await expect(page.locator(".market-card-title").filter({hasText:"Tarayıcı buğday lotu "+info.project.name})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await page.locator(".trade-desk").screenshot({path:info.outputPath("pazar.png")});
  await page.locator(".market-card-title").filter({hasText:"Tarayıcı buğday lotu "+info.project.name}).click();
  await expect(page.getByText("Güvenlik kayıt kimliği")).toBeVisible();
  await page.getByRole("button",{name:"Açık Artırmalar",exact:true}).click();
  await expect(page.getByText("Bu görünümde kayıt bulunamadı.")).toBeVisible();
});
