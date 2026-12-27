import {revealWorkspaceNavigation} from "./workspace-navigation";
import { expect,test } from "@playwright/test";

test("4D terrain compares two plans, preserves a recorded budget and opens a scoped Filiz finding",async({page,baseURL,playwright},info)=>{
  test.setTimeout(100000);
  const field="e".repeat(32),url=baseURL!;
  await page.setViewportSize(info.project.name==="mobile"?{width:390,height:844}:{width:1440,height:900});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#twin?field="+field);
  const tabs=page.getByRole("navigation",{name:"Bölüm sekmeleri"});
  await revealWorkspaceNavigation(page,"section");
  await tabs.getByRole("button",{name:"4D Fizik İkizi",exact:true}).click();
  await expect(page).toHaveURL(/#physics-twin/);
  const api="/api/v1/fields/"+field+"/physics-twin";
  const posted=page.waitForResponse(r=>r.url().endsWith(api)&&r.request().method()==="POST");
  await page.getByRole("button",{name:"İki planı çalıştır"}).click();
  const response=await posted;
  expect(response.ok(),(await response.text()).slice(0,400)).toBe(true);
  const {record,result,replayed}=await response.json();
  expect(response.status()).toBe(replayed?200:201);
  expect(result.runs).toHaveLength(2);
  expect(result.runs[0].frames).toHaveLength(73);
  expect(result.runs[0].total.rain).toBe(result.runs[1].total.rain);
  for(const plan of result.runs)expect(plan.worstMm).toBeLessThan(1e-7);
  await expect(page.locator(".physics-scene canvas")).toHaveCount(2);
  await expect(page.locator(".physics-section")).toHaveCount(2);
  await page.locator(".physics-time").getByRole("slider").fill("30");
  await expect(page.locator(".physics-time output")).toContainText("30 / 72");
  const replay=await page.request.get(api+"/"+record.id);
  expect(replay.ok()).toBe(true);
  expect((await replay.json()).result).toEqual(result);
  const other=await playwright.request.newContext({baseURL,extraHTTPHeaders:{Origin:url}});
  try{
    expect((await other.post("/api/login",{data:{email:"desktop@example.invalid",password:"browser-fixture-password-123"}})).ok()).toBe(true);
    expect((await other.get(api+"/"+record.id)).status()).toBe(404);
  }finally{await other.dispose();}
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await page.locator(".physics-pair").screenshot({path:info.outputPath("4d-arazi.png")});
  await page.getByRole("button",{name:"Bu noktayı Filiz ile incele"}).click();
  await expect(page).toHaveURL(/#assistant/);
  await expect(page.getByText("4D ikizde saha kontrolü",{exact:true})).toBeVisible();
});
