import {revealWorkspaceNavigation} from "./workspace-navigation";
import {expect,test} from "@playwright/test";
import {readFile} from "node:fs/promises";
import {seedFleet} from "./fleet-fixture";

test("fleet workspace creates a vehicle and safely replans and exports the remaining work",async({page,baseURL,playwright},info)=>{
  test.setTimeout(100000);
  const field="e".repeat(32),origin=baseURL!;
  await page.setViewportSize(info.project.name==="mobile"?{width:390,height:844}:{width:1440,height:900});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:origin};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await seedFleet(page.request,info.project.name,1);
  await page.goto("/#tasks?field="+field);
  await revealWorkspaceNavigation(page,"section");
  await page.getByRole("navigation",{name:"Bölüm sekmeleri"}).getByRole("button",{name:"Filo İşletim Sistemi"}).click();
  await expect(page.getByRole("heading",{name:"Filo İşletim Sistemi",exact:true})).toBeVisible();
  await page.getByText("Filo aracı ekle veya düzenle",{exact:true}).click();
  await page.getByLabel("Araç adı").fill("İzole ikinci araç "+info.project.name);
  await page.getByRole("button",{name:"Aracı kaydet"}).click();
  const selection=page.getByRole("group",{name:"Bu provaya katılan araçlar"}).getByRole("checkbox");
  await expect.poll(()=>selection.count()).toBeGreaterThanOrEqual(2);
  for(const item of await selection.all())await item.uncheck();
  await page.getByRole("checkbox",{name:"İzole Filo "+info.project.name+" 1",exact:false}).check();
  await page.getByRole("checkbox",{name:"İzole ikinci araç "+info.project.name,exact:false}).check();
  await page.getByLabel("Operasyon hedefi").fill("Yağmur öncesi ölçüm "+info.project.name);
  const response=page.waitForResponse(r=>r.url().endsWith("/api/v1/fleet/plans")&&r.request().method()==="POST");
  await page.getByRole("button",{name:"Görev planını derle"}).click();
  const run=await response;
  expect(run.ok(),(await run.text()).slice(0,350)).toBe(true);
  const initial=await run.json();
  expect(initial.result.state).toBe("scheduled");
  await expect(page.getByRole("img",{name:"Görev alanları ve ayrım sınırları"})).toBeVisible();
  const replan=page.waitForResponse(r=>r.url().endsWith("/replan")&&r.request().method()==="POST");
  await page.getByRole("button",{name:"Olayı simüle et ve yeniden planla"}).click();
  const modified=await replan;
  expect(modified.ok(),(await modified.text()).slice(0,350)).toBe(true);
  const update=await modified.json();
  expect(update.parent).toBe(initial.id);
  expect(update.result.state).toBe("scheduled");
  expect(update.result.segments.some((s:{state:string})=>s.state==="partial")).toBe(true);
  expect(update.result.segments.filter((s:{state:string})=>s.state==="scheduled").every((s:{asset:string})=>s.asset!==initial.result.segments[0].asset)).toBe(true);

  await expect(page.getByRole("region",{name:"Derlenen filo planı"})).toHaveCount(1);
  const download=page.waitForEvent("download");
  await page.getByRole("button",{name:"Görev planını indir"}).click();
  const file=await download;
  expect(JSON.parse(await readFile((await file.path())!,"utf8")).purpose).toBe("simulation_review");
  const foreign=await playwright.request.newContext({baseURL,extraHTTPHeaders:{Origin:origin}});
  try{
    expect((await foreign.post("/api/login",{data:{email:"desktop@example.invalid",password:"browser-fixture-password-123"}})).ok()).toBe(true);
    expect((await foreign.get("/api/v1/fleet/plans/"+update.id+"/export")).status()).toBe(404);
  }finally{await foreign.dispose();}
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await page.locator(".fleet-visuals").screenshot({path:info.outputPath("filo.png")});
});
