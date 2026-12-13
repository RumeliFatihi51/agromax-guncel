import { expect,test } from "@playwright/test";
import type { PortfolioInput } from "../commercial/field-learning/farm-portfolio-contract";

test("a 30 percent quota cut yields a 12-parcel plan shared by Digital Twin, Economics and Fieldwork",async({page},info)=>{
  test.skip(process.env.AGROMAX_FARM_PLANNING_BROWSER!=="true","Requires isolated farm-planning fixtures.");
  const input=JSON.parse(process.env["AGROMAX_FARM_PORTFOLIO_"+info.project.name.toUpperCase()]!) as PortfolioInput;
  const first=input.parcels[0]!.field;
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/?account=existing");
  await page.getByLabel("E-posta adresiniz").fill(info.project.name+"@example.invalid");
  await page.getByLabel("Şifreniz",{exact:true}).fill("browser-fixture-password-123");
  await page.getByRole("button",{name:"Platforma giriş yap"}).click();
  await expect(page.locator(".filiz-companion-trigger")).toBeVisible();
  await page.goto("/#twin?field="+first);
  await page.locator(".agromax-context-route > summary").click();
  await page.getByRole("button",{name:"İşletme planını aç",exact:true}).click();
  const desk=page.getByRole("region",{name:"İşletme Planı",exact:true});
  await expect(desk.getByRole("heading",{name:"İşletme Planı",exact:true})).toBeVisible();
  await expect(desk.getByRole("heading",{name:"İşletme Planı",exact:true})).toHaveCSS("color","rgb(241, 246, 238)");
  await desk.getByRole("button",{name:"Yeni işletme planı"}).click();
  const composer=desk.locator(".farm-plan-form");
  for(const parcel of input.parcels.slice(0,2)){
    await composer.getByRole("combobox",{name:"Parsel seç",exact:true}).selectOption(parcel.field);
    await composer.getByRole("button",{name:"Parseli ekle",exact:true}).click();
    await expect(composer.locator(".farm-plan-picks article")).toHaveCount(input.parcels.indexOf(parcel)+1);
  }
  await composer.getByLabel("Günlük su kotası (m³)",{exact:true}).fill("200");
  const save=page.waitForResponse(response=>response.url().endsWith("/api/v1/farm-planning")&&response.request().method()==="POST");
  await composer.getByRole("button",{name:"Kota düşüşünü hesapla"}).click();
  const small=await save;
  expect(small.status(),await small.text()).toBe(201);
  await expect(desk.getByText("Mevcut planın önündeki engeller",{exact:true})).toBeVisible();
  const created=await page.request.post("/api/v1/farm-planning",{
    headers:{Origin:new URL(page.url()).origin},
    data:{mutation:globalThis.crypto.randomUUID().replaceAll("-",""),input},
  });
  expect(created.status(),await created.text()).toBe(201);
  const {plan}=await created.json();
  await page.goto("/#twin?field="+first+"&metric=farm-portfolio&analysis="+plan.id);
  await expect(desk.getByText(/12 parsel · Su kotası düşüşü %30/)).toBeVisible();
  await expect(desk.getByText(/1.200 m³ → 840 m³/)).toBeVisible();
  await desk.getByText("Kısmi uygulama, bekleme ve yedek plan eşikleri",{exact:true}).click();
  await expect(desk.getByText("Günlük kota gereği",{exact:false}).first()).toBeVisible();
  await desk.getByText("Kısmi uygulama, bekleme ve yedek plan eşikleri",{exact:true}).click();
  await desk.getByRole("button",{name:"Seçeneği onayla ve Saha taslaklarını aç"}).click();
  await desk.getByRole("button",{name:"Plan onayını doğrula"}).click();
  await expect(desk.getByText(/Saha’ya bağlanan işler.*12/)).toBeVisible();
  const route=desk.getByRole("navigation",{name:"Planın göründüğü çalışma alanları"});
  const selected=plan.result.recommended;
  for(const [target,label] of [["economics","Ekonomi"],["tasks","Saha"]]){
    await route.getByRole("button",{name:label,exact:true}).click();
    await expect(page).toHaveURL(new RegExp("#"+target+".*"+plan.id));
    await expect(desk.getByText(/Saha’ya bağlanan işler.*12/)).toBeVisible();
    const stored=await page.request.get("/api/v1/farm-planning/"+plan.id);
    expect((await stored.json()).plan.approval.candidate).toBe(selected);
  }
  const filiz=await page.request.get("/api/v1/assistant/brief?screen=tasks&fieldId="+first+"&farmPortfolio="+plan.id);
  expect(filiz.ok(),await filiz.text()).toBe(true);
  expect((await filiz.json()).findings.some((row:{code:string})=>row.code==="farm-portfolio")).toBe(true);
  const [download]=await Promise.all([page.waitForEvent("download"),desk.getByRole("button",{name:"Planı indir",exact:true}).click()]);
  expect(download.suggestedFilename()).toMatch(/^agromax-isletme-plani-[a-f0-9]{12}\.json$/);
  expect(await desk.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  await desk.screenshot({path:info.outputPath("isletme-plani.png")});
  await desk.getByRole("button",{name:"Saha işini aç",exact:true}).first().click();
  await expect(page.getByRole("button",{name:"Onaylı işletme planına git",exact:true})).toBeVisible();
});
