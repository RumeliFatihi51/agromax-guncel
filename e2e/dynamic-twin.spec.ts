import { test,expect } from "@playwright/test";

const field="3".repeat(32);

test("saves a scenario and shares the exact run with costs, twin and Filiz",async({page,baseURL},info)=>{
  test.skip(process.env.AGROMAX_DYNAMIC_TWIN_BROWSER!=="true","Requires isolated twin fixtures.");
  const cookies=process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const offset=pair.indexOf("=");
    return {name:pair.slice(0,offset),value:pair.slice(offset+1),url:baseURL!};
  });
  await page.context().addCookies(cookies);
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#scenarios?field="+field);
  const panel=page.getByRole("region",{name:"Dinamik tarla modeli"});
  await expect(panel.getByText("Başlangıç kök açığı · Model",{exact:true})).toBeVisible();
  await panel.getByText("Su, elektrik ve işçilik tarifesi",{exact:true}).click();
  await panel.getByLabel("Kendi tarifemle hesapla").check();
  await panel.getByLabel("Su (₺/m³)",{exact:true}).fill("2");
  await panel.getByLabel("Uygulama başı (₺)",{exact:true}).fill("50");
  const updated=page.waitForResponse(response=>response.url().endsWith("/learning/dynamic-twin")&&response.request().method()==="POST");
  await panel.getByRole("button",{name:"Seçenekleri hesapla ve kaydet"}).click();
  const response=await updated;
  expect(response.status()).toBe(200);
  const saved=await response.json();
  expect(saved.state).toBe("ready");
  await expect(panel.getByRole("img",{name:/Günlük kök bölgesi açığı/})).toBeVisible();
  await panel.getByRole("button",{name:"Maliyet",exact:true}).click();
  await expect(page).toHaveURL(new RegExp(saved.id+"$"));
  await expect(panel.getByText("Fiyat değişimiyle toplam")).toBeVisible();
  await panel.getByRole("button",{name:"Dijital İkiz",exact:true}).click();
  await expect(panel.getByText("Dijital tarlanın bugünkü durumu")).toBeVisible();
  await expect(panel.getByRole("img",{name:/Günlük kök bölgesi açığı/})).toBeVisible();
  const brief=await page.request.get("/api/v1/assistant/brief?screen=twin&fieldId="+field+"&twinRun="+saved.id);
  expect(brief.ok()).toBe(true);
  expect((await brief.json()).findings.some((item:{fact?:{source:string}})=>item.fact?.source==="dynamic-twin:"+saved.id)).toBe(true);
  await panel.screenshot({path:info.outputPath("dynamic-twin.png")});
});
