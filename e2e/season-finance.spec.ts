import { expect,test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { seedSeasonFinance } from "./season-finance-fixture";
import { fingerprint } from "../commercial/terra-brain/kernel";

test("season finance compares 1,200 repeatable scenarios and exports a private verifiable package",async({page,baseURL,playwright},info)=>{
  test.setTimeout(100_000);
  await page.setViewportSize(info.project.name==="mobile"?{width:390,height:844}:{width:1440,height:900});
  const origin=baseURL!,field="e".repeat(32);
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:origin};
  }));
  const fixture=await seedSeasonFinance(page.request,field);
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#overview?field="+field);
  if(info.project.name==="desktop"){
    await page.setViewportSize({width:360,height:800});
    await expect(page.getByRole("heading",{name:/^Genel Bakış & Aktif Zekâ Merkezi/,level:1})).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
    await page.setViewportSize({width:1440,height:900});
  }
  const menu=page.locator(".workspace-center-menu");
  await menu.locator("summary").click();
  await menu.getByRole("button",{name:"Sezon Simülatörü ve Finans Kanıt Merkezi"}).click();
  await page.getByLabel("Kaynak kayıtların finans kanıt paketinde kullanılmasına izin veriyorum.").check();
  const response=page.waitForResponse(value=>value.url().endsWith(fixture.endpoint)&&value.request().method()==="POST");
  await page.getByRole("button",{name:"Sezonu simüle et"}).click();
  const result=await response;
  expect(result.status(),await result.text()).toBe(201);
  const {record}=await result.json();
  expect(record.result.count).toBe(1200);
  for(const row of record.result.strategies){
    expect(row.histogram.reduce((a:number,b:number)=>a+b,0)).toBe(1200);
    expect(row.p90).toBeGreaterThanOrEqual(row.p50);
    expect(row.p50).toBeGreaterThanOrEqual(row.p10);
  }
  const replay=await page.request.post(fixture.endpoint,{data:record.manifest.selection});
  expect(replay.status()).toBe(200);
  expect((await replay.json()).record.resultDigest).toBe(record.resultDigest);
  await expect(page.getByRole("region",{name:"Kâr ve zarar dağılımı"})).toBeVisible();
  const verification=page.waitForResponse(value=>value.url().includes(fixture.endpoint)&&value.url().endsWith("/verify"));
  await page.getByRole("button",{name:"Yeniden çalıştır ve doğrula"}).click();
  await expect(page.getByRole("status")).toContainText("Sonuç yeniden üretildi");
  const trusted=await (await verification).json();
  expect(trusted.valid).toBe(true);
  for(const format of ["json","pdf"]){
    const downloading=page.waitForEvent("download");
    await page.getByRole("button",{name:format.toUpperCase()+" indir"}).click();
    const dl=await downloading;
    const target=info.outputPath("izole-sezon-kaniti."+format);
    await dl.saveAs(target);
    const bytes=await readFile(target);
    if(format==="pdf")expect(bytes.subarray(0,5).toString()).toBe("%PDF-");
    else{
      const {integrity,...payload}=JSON.parse(bytes.toString());
      expect(fingerprint(payload)).toBe(integrity.digest);
      expect(integrity.digest).toBe(trusted.digest);
      expect(integrity.resultDigest).toBe(record.resultDigest);
    }
  }
  const foreign=await playwright.request.newContext({baseURL,extraHTTPHeaders:{Origin:origin}});
  try{
    expect((await foreign.post("/api/login",{data:{email:"desktop@example.invalid",password:"browser-fixture-password-123"}})).ok()).toBe(true);
    expect((await foreign.get(fixture.endpoint+"/"+record.id+"/export?format=json")).status()).toBe(404);
  }finally{await foreign.dispose();}
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await page.locator(".season-finance").screenshot({path:info.outputPath("sezon-finans.png")});
});
