import { expect,test } from "@playwright/test";

const field="e".repeat(32);

test("actual precipitation model and station failover rendered as geographic proof",async({page,baseURL},info)=>{
  test.setTimeout(100000);
  const mobile=info.project.name==="mobile";
  const renderErrors:string[]=[];
  page.on("pageerror",error=>renderErrors.push(error.message));
  page.on("console",message=>{if(message.type()==="error"&&/THREE|WebGL|shader|GL_INVALID/u.test(message.text()))renderErrors.push(message.text());});
  await page.setViewportSize(mobile?{width:390,height:844}:{width:1440,height:900});
  const origin=baseURL!;
  const auth=process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:origin};
  });
  await page.context().addCookies(auth);
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#physics-twin?field="+field);
  for(const [name,value] of Object.entries({rainMm:84,rainDuration:2,aHour:0,aDuration:2,bHour:0,bDuration:2})){
    const input=page.locator('input[name="'+name+'"]');
    await input.fill(String(value));
  }
  await page.getByText("Toprak katmanları ve varsayımlar",{exact:true}).click();
  await page.locator('input[name="conductivity0"]').fill("1");
  await page.locator('input[name="conductivity1"]').fill("1");
  const posted=page.waitForResponse(r=>r.url().endsWith("/physics-twin")&&r.request().method()==="POST");
  await page.getByRole("button",{name:"İki planı çalıştır"}).click();
  const response=await posted;
  expect(response.ok(),await response.text()).toBe(true);
  const study=await response.json();
  const highest=(run:{frames:{pond:(number|null)[]}[]})=>run.frames.map(row=>Math.max(0,...row.pond.filter((value):value is number=>typeof value==="number"&&Number.isFinite(value))));
  const levels=highest(study.result.runs[0]);
  const peak=Math.max(...levels),hour=levels.indexOf(peak);
  expect(peak).toBeGreaterThan(0);
  await page.locator("#physics-model-hour").fill(String(hour));
  await expect(page.locator(".physics-time output")).toContainText(hour+" / 72");
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await expect.poll(()=>page.locator(".physics-pair .photoreal-terrain[data-scene-imagery='Mapbox Satellite']").count(),{timeout:22000}).toBe(2);
  await page.locator(".physics-pair").evaluate(el=>{el.scrollIntoView();window.scrollBy(0,-48);});
  await page.waitForTimeout(500);
  await page.screenshot({path:info.outputPath("physics-twin-ponding.png"),scale:"css"});
  await page.goto("/#station-mesh?field="+field);
  await page.getByRole("combobox",{name:"İstasyon",exact:true}).selectOption("");
  await page.getByLabel("İstasyon adı").fill("Açık etiketli yedek rota provası "+info.project.name);
  await page.getByRole("button",{name:"İstasyonu kaydet"}).click();
  await page.getByRole("button",{name:"Düğüm kopmasını simüle et"}).click();
  await expect(page.getByText("İstasyon → Güney rölesi → Yedek geçit",{exact:true})).toBeVisible();
  await expect(page.locator(".mesh-map .photoreal-terrain[data-scene-state='ready']")).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await page.locator(".mesh-map").evaluate(el=>{el.scrollIntoView();window.scrollBy(0,-42);});
  await page.screenshot({path:info.outputPath("station-mesh-failover.png"),scale:"css"});
  expect(renderErrors).toEqual([]);
  console.log("model ponding",info.project.name,peak.toFixed(2),"mm at hour",hour);
});




