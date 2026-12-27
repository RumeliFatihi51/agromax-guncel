import {revealWorkspaceNavigation} from "./workspace-navigation";
import {expect,test} from "@playwright/test";

test("station mesh saves topology, proves failover and traces an in-flight wind return",async({page,baseURL},info)=>{
  const field="e".repeat(32),origin=baseURL!,api="/api/v1/fields/"+field+"/station-mesh";
  await page.setViewportSize(info.project.name==="mobile"?{width:390,height:844}:{width:1440,height:900});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:origin};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#tasks?field="+field);
  await revealWorkspaceNavigation(page,"section");
  await page.getByRole("navigation",{name:"Bölüm sekmeleri"}).getByRole("button",{name:"Mesh ve İstasyon",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Saha Mesh & İstasyon Kontrolü"})).toBeVisible();
  await page.getByRole("combobox",{name:"İstasyon",exact:true}).selectOption("");
  await page.getByLabel("İstasyon adı").fill("Tarayıcı prova istasyonu "+info.project.name);
  const saved=page.waitForResponse(r=>r.url().endsWith(api)&&r.request().method()==="POST");
  await page.getByRole("button",{name:"İstasyonu kaydet"}).click();
  const created=await saved;
  expect(created.ok(),await created.text()).toBe(true);
  const relay=page.waitForResponse(r=>r.url().endsWith("/rehearse")&&r.request().method()==="POST");
  await page.getByRole("button",{name:"Düğüm kopmasını simüle et"}).click();
  const failover=await relay;
  expect(failover.ok(),await failover.text()).toBe(true);
  await expect(page.getByText(/Alternatif rota devrede/)).toBeVisible();
  await expect(page.getByText("İstasyon → Güney rölesi → Yedek geçit",{exact:true})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await page.locator(".station-mesh").screenshot({path:info.outputPath("mesh-yedek-rota.png")});
  await page.getByRole("button",{name:"Rüzgârı simüle et"}).click();
  await expect(page.getByText(/Operatör uyarısı · Hava kilidi/)).toBeVisible();
  await expect(page.getByText("7 dk · İniş provası",{exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Operatör uyarısı · Hava kilidi/)).toBeVisible();
  await expect(page.getByRole("button",{name:"2D İnternetsiz Saha"})).toBeVisible();
});

