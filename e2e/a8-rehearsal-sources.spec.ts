import { expect, test } from "@playwright/test";
import { terrainFixture } from "./terrain-fixture";

test.use({launchOptions:{args:["--enable-webgl","--enable-unsafe-swiftshader","--disable-quic"]}});

test("the automatic scene uses the selected field's orthomosaic and DTM and isolates provider fallbacks", async ({page,baseURL},info)=>{
  test.skip(process.env.AGROMAX_REHEARSAL_AUTO_BROWSER!=="1"||info.project.name!=="desktop");
  test.setTimeout(100_000);
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  const first="e".repeat(32), second="7".repeat(32);
  const root="/api/v1/fields/"+first+"/terrain-datasets", headers={Origin:baseURL!};
  const {context}=await (await page.request.get("/api/platform/fields/"+first)).json();
  const tiePoint=process.env.AGROMAX_SCAN_DEMO==="1"?[7.75075,48.47965]:undefined;
  const ortho=terrainFixture({tiePoint}),dtm=terrainFixture({dtm:true,tiePoint});
  const init=await page.request.post(root,{headers,data:{
    geometryVersion:context.geometryHash,capturedOn:"2026-10-24",source:"Isolated field imagery",
    ortho:{name:"ortho.tif",bytes:ortho.length},dtm:{name:"terrain.tif",bytes:dtm.length},
  }});
  expect(init.status(),await init.text()).toBe(201);
  const {dataset,uploads}=await init.json();
  for(const upload of uploads){
    const data=upload.layer==="ortho"?ortho:dtm;
    const response=await page.request.put(upload.url,{headers:{...headers,"Content-Range":"bytes 0-"+(data.length-1)+"/"+data.length},data});
    expect(response.ok(),await response.text()).toBe(true);
  }
  const done=await page.request.post(root+"/"+dataset.id+"/finish",{headers,data:{}});
  expect(done.status(),await done.text()).toBe(202);
  await expect.poll(async()=> (await (await page.request.get(root+"/"+dataset.id)).json()).dataset.state).toBe("ready");

  await page.goto("/#flight?field="+first);
  const open=()=>page.getByRole("button",{name:/3D’de Simüle Et/}).click();
  await open();
  const panel=page.getByRole("region",{name:"3D Uçuş provası"});
  const imagery=panel.getByRole("combobox",{name:"Görüntü kaynağı",exact:true});
  await expect(imagery).toHaveValue("auto");
  await expect(panel.getByText("Drone ortomozaik ve DTM · 2026-10-24")).toBeVisible({timeout:32_000});
  await expect(panel.locator('.rehearsal-scene[data-scene-status="ready"] canvas')).toBeVisible();
  await page.getByRole("combobox",{name:"Parsel seç",exact:true}).selectOption(second);
  await expect(page.getByRole("combobox",{name:"Parsel seç",exact:true})).toHaveValue(second);
  await open();
  await expect(imagery).toHaveValue("auto");
  await expect(panel.getByText("Drone ortomozaik ve DTM · 2026-10-24")).toHaveCount(0);
  await expect(panel.getByText("Arazi simülasyonu · Temsili yakın yüzey",{exact:true})).toBeVisible({timeout:34_000});
  await expect(panel.locator('.rehearsal-scene[data-scene-status="ready"] canvas')).toBeVisible({timeout:37_000});
});
