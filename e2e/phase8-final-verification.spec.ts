import {expect,test} from "@playwright/test";
import {PNG} from "pngjs";
test.use({launchOptions:{args:["--enable-webgl","--enable-unsafe-swiftshader"]}});
test("phase 8 remaining Architect interactions",async({page,baseURL},info)=>{
  test.setTimeout(95000);
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  const png=new PNG({width:256,height:256});
  for(let y=0;y<256;y++)for(let x=0;x<256;x++){
    const packed=Math.round((140+x*.065+y*.07+32768)*256);
    png.data.set([packed>>16,(packed>>8)&255,packed&255,255],(y*256+x)*4);
  }
  const body=PNG.sync.write(png);
  await page.route("**/elevation-tiles-prod/terrarium/**",route=>route.fulfill({contentType:"image/png",body}));
  const field="e".repeat(32), analysis="f".repeat(32), coordinate=[27.5005,38.5005];
  const bundle=await (await page.request.get("/api/platform/fields/"+field)).json();
  await page.route("**/learning/architect",route=>route.fulfill({json:{enabled:true,geometry:bundle.context.geometryHash,
    findings:[{id:"1".repeat(32),review:"2".repeat(32),day:"2026-10-31",analysis,synthetic:true,hypotheses:[],
      region:{point:coordinate,change:-.1,commonCoverage:.95}}]}}));
  await page.goto("/#field-studio?field="+field+"&view=drainage");
  const scene=page.locator(".scene-live");
  await expect(scene.getByText(/Mavi çizgiler olası akış/)).toBeVisible();
  await scene.getByLabel("Senaryo · akışa geçen yağış (mm)",{exact:true}).fill("10");
  await scene.getByLabel("Alternatif akışa geçen yağış (mm)",{exact:true}).fill("20");
  const endpoint=scene.getByRole("button",{name:/olası (çıkış|birikim).*m³ \(B\)/}).first();
  const formatted=await endpoint.innerText();
  const numbers=[...formatted.matchAll(/([\d.,]+) m[²³]/g)].map(m=>Number(m[1].replaceAll(".","").replace(",",".")));
  expect(numbers).toHaveLength(3);
  expect(numbers[1]).toBeCloseTo(numbers[0]*.01,0);
  expect(numbers[2]).toBeCloseTo(numbers[0]*.02,0);
  await scene.getByRole("button",{name:"Yükseklik kesiti çiz",exact:true}).click();
  const map=scene.locator(".maplibregl-canvas");
  const box=(await map.boundingBox())!;
  await map.click({position:{x:box.width*.42,y:box.height*.5}});
  await map.click({position:{x:box.width*.58,y:box.height*.5}});
  await expect(scene.getByRole("img",{name:"Seçilen hattın yükseklik profili"})).toBeVisible();
  await expect(scene.locator(".architect-profile")).toContainText(/Örnek adımı.*m/);
  await scene.screenshot({path:info.outputPath("architect-cut-water.png")});
  await scene.getByRole("button",{name:"Discovery ve saha kontrolü",exact:true}).click();
  const pending=page.waitForResponse(res=>res.url().endsWith("/api/platform/records")&&res.request().method()==="POST");
  await scene.getByRole("button",{name:"Hedefte saha görevi hazırla"}).click();
  const response=await pending;
  expect(response.ok(),await response.text()).toBe(true);
  expect(response.request().postDataJSON()).toMatchObject({fieldId:field,kind:"investigation",payload:{coordinate,analysisId:analysis}});
  const dialog=page.getByRole("dialog",{name:"Sırada ne var?"});
  await expect(dialog.locator('select[name="fieldId"]')).toHaveValue(field);
  await expect(dialog.getByLabel("Görev adı")).toHaveValue("Discovery · Hedef alanda ölçüm");
  await dialog.getByLabel("Planlanan tarih").fill("2026-12-01");
  const taskResponse=page.waitForResponse(res=>res.request().method()==="POST"&&/\/records$/.test(res.url()));
  await dialog.getByRole("button",{name:"Görevi planla"}).click();
  const task=await taskResponse;
  expect(task.ok(),await task.text()).toBe(true);
  expect(task.request().postDataJSON()).toMatchObject({kind:"task",fieldId:field});
});
