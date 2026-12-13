import { expect,test } from "@playwright/test";
import { PNG } from "pngjs";

test.use({launchOptions:{args:["--enable-webgl","--enable-unsafe-swiftshader"]}});

test("Architect preserves the camera across signed raster relief, surveys and source views",async({page,baseURL},info)=>{
  test.setTimeout(90_000);
  const failures:string[]=[];
  page.on("pageerror",error=>failures.push(error.message));
  const cookies=process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");
    return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
  });
  await page.context().addCookies(cookies);
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  const png=new PNG({width:256,height:256});
  for(let y=0;y<256;y++)for(let x=0;x<256;x++){
    const height=140+x*.065+y*.07;
    const packed=Math.round((height+32768)*256);
    png.data.set([packed>>16,(packed>>8)&255,packed&255,255],(y*256+x)*4);
  }
  await page.route("**/elevation-tiles-prod/terrarium/**",route=>route.fulfill({
    status:200,contentType:"image/png",body:PNG.sync.write(png),
  }));
  await page.goto("/#field-studio?field="+"e".repeat(32));
  const scene=page.locator(".scene-live");
  const map=scene.locator(".maplibregl-canvas");
  await expect(map).toBeVisible();
  const canvas=await map.elementHandle();
  await scene.getByRole("button",{name:"3D sütun",exact:true}).click();
  await expect(scene.getByText("Sütun yüksekliği indeks ölçeğini gösterir.")).toBeVisible();
  await scene.getByLabel("İndeks",{exact:true}).selectOption("NDMI");
  await expect(scene.getByRole("button",{name:"3D sütun",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(scene.getByText("Sütun yüksekliği indeks ölçeğini gösterir.")).toBeVisible();
  await scene.getByRole("button",{name:"3D fark",exact:true}).click();
  await expect(scene.getByText("Sütun boyu farkın büyüklüğünü, renk yönünü gösterir.")).toBeVisible();
  await expect(scene.getByLabel("Değer aralığına göre alan")).toBeVisible();
  await scene.getByRole("button",{name:"Paneli kapat"}).click();
  await scene.getByRole("button",{name:"2D ve 3D görünüm arasında geç"}).click();
  await expect(scene).toHaveAttribute("data-camera-pitch","0");
  await scene.getByRole("button",{name:"2D ve 3D görünüm arasında geç"}).click();
  await expect(scene).not.toHaveAttribute("data-camera-pitch","0");
  await scene.getByRole("button",{name:"Topoğrafya",exact:true}).click();
  await scene.getByRole("combobox",{name:"Arazi ölçümü",exact:true}).selectOption("SLOPE");
  await expect(scene.locator(".field-studio-legend")).toContainText("°");
  await scene.getByRole("combobox",{name:"Arazi ölçümü",exact:true}).selectOption("FLOW_AREA");
  await expect(scene.locator(".field-studio-legend")).toContainText("m²");
  await expect(scene.getByText(/Mavi çizgiler olası akış/)).toBeVisible();
  await scene.getByRole("button",{name:"Yükseklik kesiti çiz",exact:true}).click();
  await expect(scene.getByText(/Kesit için iki konum seç/)).toBeVisible();
  await scene.getByRole("button",{name:"Vazgeç",exact:true}).click();
  await scene.getByRole("button",{name:"Discovery ve saha kontrolü",exact:true}).click();
  await expect(scene.getByText("Bu parsel sınırında açık araştırma bulunamadı.")).toBeVisible();
  await scene.getByRole("button",{name:"Kök bölgesi su dengesi",exact:true}).click();
  await expect(scene.getByText("Bu parsel sınırına bağlı güncel senaryo koşumu bulunamadı.")).toBeVisible();
  await scene.getByRole("button",{name:"Paneli kapat"}).click();
  await scene.getByRole("button",{name:"3D sütun",exact:true}).click();
  await scene.getByLabel("İndeks",{exact:true}).selectOption("NDVI");
  await expect(scene.getByText("Sütun yüksekliği indeks ölçeğini gösterir.")).toBeVisible();
  const brief=await page.request.get("/api/v1/assistant/brief?screen=field-studio&fieldId="+"e".repeat(32)+
    "&analysis="+"f".repeat(32)+"&pixelDay=2026-10-31&pixelMetric=NDVI&pixelPoint=27.5005%2C38.5005");
  expect(brief.ok()).toBe(true);
  expect((await brief.json()).findings.some((item:{code:string})=>item.code==="architect-pixel")).toBe(true);
  expect(await map.evaluate((element,original)=>element===original,canvas)).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  expect(failures).toEqual([]);
  await scene.screenshot({path:info.outputPath("architect-relief.png"),animations:"disabled"});
  const selection="field="+"e".repeat(32)+"&metric=NDMI&view=timeline&analysis="+"f".repeat(32)+"&date=2026-10-31";
  await page.goto("/#field-studio?"+selection);
  await expect(scene.getByRole("button",{name:"3D sütun",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(scene.getByLabel("İndeks",{exact:true})).toHaveValue("NDMI");
  await page.goto("/#assistant?field="+"e".repeat(32));
  await page.getByRole("button",{name:/Tarlayı 3D aç/}).click();
  await expect(page).toHaveURL(/#field-studio\?field=e{32}&view=relief$/);
});

test("Architect renders a shaped display sample over available satellite imagery",async({page,baseURL},info)=>{
  test.skip(process.env.AGROMAX_ARCHITECT_SHOWCASE!=="true","Requires the spatial visualization sample.");
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const offset=pair.indexOf("=");
    return {name:pair.slice(0,offset),value:pair.slice(offset+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/#field-studio?field="+"2".repeat(32));
  const scene=page.locator(".scene-live");
  await expect(scene.getByLabel("Saha stüdyosu parseli")).toHaveValue("2".repeat(32));
  await scene.getByRole("button",{name:"3D sütun",exact:true}).click();
  await expect(scene.getByText("Sütun yüksekliği indeks ölçeğini gösterir.")).toBeVisible();
  if(await scene.getByRole("button",{name:"Paneli kapat"}).isVisible()) await scene.getByRole("button",{name:"Paneli kapat"}).click();
  await expect(scene.locator(".spatial-map")).toHaveAttribute("data-basemap-loaded","true");
  await expect(scene.locator(".spatial-map")).toHaveAttribute("data-basemap",/mapbox|archive/);
  await scene.screenshot({path:info.outputPath("architect-showcase.png"),animations:"disabled"});
});

test("Architect displays the exact saved scenario and opens a local georeferenced LAS",async({page,baseURL},info)=>{
  test.setTimeout(90_000);
  test.skip(process.env.AGROMAX_DYNAMIC_TWIN_BROWSER!=="true","Requires the isolated water-twin sample.");
  const field="3".repeat(32);
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const offset=pair.indexOf("=");
    return {name:pair.slice(0,offset),value:pair.slice(offset+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#field-studio?field="+field);
  const url="/api/v1/fields/"+field+"/learning/dynamic-twin";
  const input=await (await page.request.get(url)).json();
  const saved=await page.request.post(url,{headers:{Origin:baseURL!},data:{report:input.source.report,horizon:7,goal:"protect_crop",
    depthMm:20,efficiencyPercent:null,rainDownPercent:30,rainUpPercent:25,etVariationPercent:10,priceVariationPercent:10,
    maxWaterM3:null,maxCostMinor:null,maxStressDays:null,maxWorkMinutes:null,availableOffsets:null,manual:[],tariff:null}});
  expect(saved.ok()).toBe(true);
  const data=await saved.json();
  expect(data.state).toBe("ready");
  await page.goto("/#twin?field="+field+"&metric=dynamic-twin&analysis="+data.run.id);
  await page.getByRole("button",{name:/İki planı burada yan yana aç/}).click();
  const compared=page.getByRole("region",{name:"3D senaryo karşılaştırması"});
  await expect(compared.locator(".maplibregl-canvas")).toHaveCount(2);
  await compared.getByRole("slider",{name:/Senaryo günü/}).press("End");
  await expect(compared.getByRole("slider",{name:/Senaryo günü/})).toHaveValue("6");
  await expect(compared.locator('.spatial-map[data-basemap-loaded="true"]')).toHaveCount(2);
  await compared.screenshot({path:info.outputPath("scenario-terrain.png"),animations:"disabled"});
  await page.getByRole("button",{name:/Sulama planlarını 3D karşılaştır/}).click();
  await expect(page).toHaveURL(new RegExp(data.run.id+".*view=scenario"));
  const scene=page.locator(".scene-live");
  await expect(scene.getByText("Parsel geneli · Model · Sentetik örnek")).toBeVisible();
  const day=scene.getByRole("slider",{name:/Senaryo günü/});
  await day.press("End");
  const option=data.run.result.options.find((item:{key:string})=>item.key===data.run.result.advice.option);
  const expected=option.traces[0].rows[6].depletionMm.toLocaleString("tr-TR",{maximumFractionDigits:2})+" mm";
  await expect(scene.locator(".architect-stats>div").filter({hasText:"Kök bölgesi su açığı"})).toContainText(expected);
  await scene.getByRole("button",{name:"Dijital ikizde aç",exact:true}).click();
  await expect(page).toHaveURL(new RegExp(data.id+"$"));
  await page.goto("/#field-studio?field="+field);
  await scene.getByRole("button",{name:"Kaynaklar",exact:true}).click();
  await scene.getByRole("button",{name:"Yerel LAS nokta bulutunu aç"}).click();
  const cloud=page.getByRole("dialog");
  const n=20, length=20, offset=227, bytes=Buffer.alloc(offset+length*n);
  bytes.write("LASF");bytes.writeUInt8(1,24);bytes.writeUInt8(2,25);
  bytes.writeUInt16LE(offset,94);bytes.writeUInt32LE(offset,96);bytes.writeUInt16LE(length,105);bytes.writeUInt32LE(n,107);
  [1e-7,1e-7,.01].forEach((n,i)=>bytes.writeDoubleLE(n,131+8*i));
  for(let i=0;i<n;i++){
    const row=offset+i*length;
    bytes.writeInt32LE(Math.round((27.502+i*.00006)*1e7),row);
    bytes.writeInt32LE(Math.round((41.252+i*.00004)*1e7),row+4);
    bytes.writeInt32LE(15000+i*25,row+8);
  }
  await cloud.getByLabel("Yerel LAS dosyası").setInputFiles({name:"isolated-test.las",mimeType:"application/octet-stream",buffer:bytes});
  await cloud.getByLabel("Yatay EPSG").fill("4326");
  await cloud.getByRole("checkbox").check();
  await cloud.getByRole("button",{name:"Parsele kırp ve aç"}).click();
  await expect(cloud.getByText(/20 gösterilen nokta/)).toBeVisible();
  await expect(cloud.locator(".cesium-widget canvas")).toBeVisible();
  await cloud.getByRole("button",{name:"Nokta bulutunu kapat"}).click();
});
