import {revealWorkspaceNavigation} from "./workspace-navigation";
import {expect,test} from "@playwright/test";

test("G×E×M and the soil twin run on the same parcel and retain their archived inputs",async({page,baseURL},info)=>{
  test.setTimeout(75000);
  const field="e".repeat(32),origin=baseURL!,root="/api/v1/fields/"+field+"/agronomy";
  await page.setViewportSize(info.project.name==="mobile"?{width:390,height:844}:{width:1440,height:900});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:origin};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#twin?field="+field);
  const tabs=page.getByRole("navigation",{name:"Bölüm sekmeleri"});
  await revealWorkspaceNavigation(page,"section");
  await tabs.getByRole("button",{name:"Bitki Büyüme",exact:true}).click();
  await expect(page.getByRole("heading",{name:/Bitki Büyüme & Çeşit Kıyaslama/})).toBeVisible();
  const run=page.waitForResponse(response=>response.url().endsWith(root+"/growth")&&response.request().method()==="POST");
  await page.getByRole("button",{name:"Çeşit kıyasını çalıştır"}).click();
  const calculated=await run;
  expect(calculated.ok(),await calculated.text()).toBe(true);
  await expect(page.getByLabel("Fenoloji zaman çizelgesi")).toBeVisible();
  await page.getByLabel("İklim senaryosu").selectOption("dry");
  await expect(page.getByRole("img",{name:"Stres ve kritik evre hafızası"})).toBeVisible();
  const model=await calculated.json();
  const first=model.result.comparison[0].normal;
  await page.getByText("Hasat ölçümü ve model sapması",{exact:true}).click();
  await page.getByLabel("Kuru dane · kg/ha").fill(String(Math.round(first.yieldKgHa)+42));
  await page.getByLabel("Saha kaynağı veya belge no").fill("Açık etiketli tarayıcı test numunesi · "+info.project.name);
  await page.getByRole("button",{name:"Hasat ölçümünü kaydet"}).click();
  await expect(page.getByText(/Model − ölçüm/).first()).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await page.locator(".ag-desk").screenshot({path:info.outputPath("bitki-buyume.png")});
  await revealWorkspaceNavigation(page,"section");
  await tabs.getByRole("button",{name:"Toprak Sağlığı",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Toprak Sağlığı İkizi (5–10 Yıl)"})).toBeVisible();
  const soilCalc=page.waitForResponse(response=>response.url().endsWith(root+"/soil")&&response.request().method()==="POST");
  await page.getByRole("button",{name:"Toprak senaryolarını çalıştır"}).click();
  const soil=await soilCalc;
  expect(soil.ok(),await soil.text()).toBe(true);
  await expect(page.getByText("Eksik tahlil · varsayım kullanıldı")).toBeVisible();
  await page.getByLabel("Grafik ölçütü").selectOption("ec");
  await expect(page.getByRole("img",{name:"Tuzluluk göstergesi"})).toBeVisible();
  await page.getByLabel("Bütçe stratejisi").selectOption("rotation");
  await expect(page.getByRole("heading",{name:/Kütle dengesi/})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await page.locator(".ag-desk").screenshot({path:info.outputPath("toprak-sagligi.png")});
  await page.reload();
  await expect(page.getByLabel("Toprak sağlığı zaman çizelgesi")).toBeVisible();
  await expect(page.getByRole("button",{name:"Kaynaklı JSON indir"})).toBeEnabled();
  const brief=await page.request.get("/api/v1/assistant/brief?fieldId="+field+"&screen=soil-twin&locale=tr");
  expect(brief.ok(),await brief.text()).toBe(true);
  expect((await brief.json()).findings).toEqual(expect.arrayContaining([
    expect.objectContaining({code:"long-term-soil",link:{page:"soil-twin",fieldId:field}}),
  ]));
});
