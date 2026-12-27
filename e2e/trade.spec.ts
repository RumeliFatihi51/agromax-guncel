import {test,expect} from "@playwright/test";

const trade="/api/v1/trade";
test("the B2B workspace opens from navigation and persists verification and safety screening",async({page,baseURL},info)=>{
  const key=info.project.name;
  await page.setViewportSize(key==="mobile"?{width:390,height:844}:{width:1440,height:900});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");
    return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#tasks");
  const group=page.getByRole("navigation",{name:"Bölüm sekmeleri"});
  await expect(group.getByRole("button",{name:"B2B Ticaret",exact:true})).toHaveCount(0);
  if(key==="mobile")await page.locator(".agromax-primary-menu").click();
  await page.getByRole("button",{name:"B2B Ticaret Merkezi",exact:true}).first().click();
  await expect(page.getByRole("heading",{name:"B2B Ticaret Merkezi",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Mağazam & Güven",exact:true}).click();
  await page.getByRole("button",{name:"Yetkiler ve çift onay",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Ticari karar ve çift onay"})).toBeVisible();
  await page.getByRole("navigation",{name:"Mağaza ayarları"}).getByRole("button",{name:"Kurum ve KYB"}).click();
  await page.getByLabel("Kurum adı").fill("AgroMax ticaret kabul "+key);
  await page.getByRole("checkbox",{name:"Üretici",exact:true}).check();
  await page.getByRole("button",{name:"Profili kaydet"}).click();
  await expect(page.getByRole("status").filter({hasText:"İşlem kaydedildi."})).toBeVisible();
  await page.getByRole("button",{name:"E-posta durumunu kontrol et"}).click();
  await expect(page.locator(".trade-checklist").getByText("Doğrulandı", {exact:true})).toBeVisible();
  await expect(page.locator(".trade-hero")).toHaveCount(0);
  const nav=page.getByRole("navigation",{name:"Mağaza ayarları"});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await page.locator(".trade-desk").screenshot({path:info.outputPath("b2b-kurum.png")});

  await nav.getByRole("button",{name:"Tarla Pasaportu",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Paylaşım ve pasaport önizlemesi"})).toBeVisible();
  await page.getByRole("button",{name:"Görünürlüğü kaydet"}).click();
  await expect(page.getByRole("button",{name:"Herkese açık",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Herkese açık",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Canlı Tarla Pasaportu"})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await page.locator(".trade-desk").screenshot({path:info.outputPath("b2b-pasaport.png")});

  await nav.getByRole("button",{name:"Güvenlik ve moderasyon",exact:true}).click();
  await page.getByLabel("Birim fiyat", {exact:true}).fill("100");
  await page.getByLabel("Erken iletişim metni").fill("https://example.invalid");
  await page.getByRole("button",{name:"Güvenlik kontrolü yap"}).click();
  await expect(page.getByText("Harici bağlantı",{exact:true}).first()).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);

  await nav.getByRole("button",{name:"Denetim izi",exact:true}).click();
  await expect(page.getByText("Görüntülenen zincir doğrulandı.")).toBeVisible();
  await expect(page.getByText(/market_screened/).first()).toBeVisible();
  const {profile,passports}=await (await page.request.get(trade)).json();
  expect(profile.verified).toBe(false);
  expect(passports).toContainEqual(expect.objectContaining({tier:0}));
  expect((await page.request.get(trade+"/public/"+passports[0].id)).status()).toBe(404);
});
