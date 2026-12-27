import {revealWorkspaceNavigation} from "./workspace-navigation";

import {expect,test} from "@playwright/test";

test("microclimate rehearsal and a source-backed cube open at production widths",async({page,baseURL},info)=>{
  test.setTimeout(90000);
  const field="e".repeat(32),origin=baseURL!;
  const api="/api/v1/fields/"+field+"/environment";
  await page.setViewportSize(info.project.name==="mobile"?{width:390,height:844}:{width:1440,height:900});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:origin};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#twin?field="+field);
  const tab=page.getByRole("navigation",{name:"Bölüm sekmeleri"});
  await revealWorkspaceNavigation(page,"section");
  await tab.getByRole("button",{name:"4D Fizik İkizi",exact:true}).click();
  const save=page.waitForResponse(response=>response.url().endsWith("/"+field+"/physics-twin")&&response.request().method()==="POST");
  await page.getByRole("button",{name:"İki planı çalıştır"}).click();
  expect((await save).ok()).toBe(true);
  await revealWorkspaceNavigation(page,"section");
  await tab.getByRole("button",{name:"Mikro-İklim",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Mikro-İklim & Don Savunma"})).toBeVisible();
  await page.getByLabel("Çalışma türü").selectOption("frost");
  const calc=page.waitForResponse(response=>response.url().endsWith(api+"/climate")&&response.request().method()==="POST");
  await page.getByRole("button",{name:"Mikro-iklimi hesapla"}).click();
  const created=await calc;
  expect(created.ok(),await created.text()).toBe(true);
  await expect(page.getByLabel("15 dakikalık zaman çubuğu")).toHaveAttribute("max","47");
  await expect(page.getByText("Don eşiği altında hücreler")).toBeVisible();
  await expect(page.getByRole("button",{name:"Prova planını indir"})).toBeEnabled();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await page.locator(".environment-desk").screenshot({path:info.outputPath("mikro-iklim.png")});

  const meta=await (await page.request.get(api)).json();
  const observedAt=new Date(Date.now()-20*60_000).toISOString();
  const scene={geometry:meta.geometry,source:"sar",channel:"soilVwc",product:"Sentinel-1 browser fixture",
    version:info.project.name,observedAt,value:.29,resolutionM:20,sigma:.03,quality:.9,coverage:1,
    calibration:"Paired sensor browser fixture"};
  const headers={Origin:origin};
  for(const data of [scene,{...scene,point:[27.5005,38.5005]}]){
    const observation=await page.request.post(api+"/observation",{headers,data});
    expect(observation.ok(),await observation.text()).toBe(true);
  }
  await page.getByRole("button",{name:"Veri küpünü aç"}).click();
  await expect(page.getByRole("heading",{name:"Veri Birleştirme Küpü"})).toBeVisible();
  const fuse=page.waitForResponse(response=>response.url().endsWith(api+"/cube")&&response.request().method()==="POST");
  await page.getByRole("button",{name:"Küpü hesapla"}).click();
  const fused=await fuse;
  expect(fused.ok(),await fused.text()).toBe(true);
  await expect(page.getByLabel("Günlük zaman çizelgesi")).toBeVisible();
  await expect(page.locator(".environment-weights")).toContainText("SAR radar");
  await page.getByLabel("Harita görünümü").selectOption("uncertainty");
  await expect(page.getByText("Turkuaz düşük", {exact:false})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await page.locator(".environment-desk").screenshot({path:info.outputPath("veri-kupu.png")});

  await page.getByRole("button",{name:"Hibrit Kalibrasyon",exact:true}).last().click();
  await expect(page.getByText("Veri Birleştirme Küpü · karar kanıtı")).toBeVisible();
});

