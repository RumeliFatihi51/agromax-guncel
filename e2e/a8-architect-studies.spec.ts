import { expect,test } from "@playwright/test";
import {readFile} from "node:fs/promises";
import {terrainFixture} from "./terrain-fixture";

test.use({launchOptions:{args:["--enable-webgl","--enable-unsafe-swiftshader"]}});
test("Architect opens the multi-date atlas, saves a review, and compares aligned drone terrain",async({page,baseURL},info)=>{
  test.skip(process.env.AGROMAX_A8_STUDIES!=="1");
  test.setTimeout(125000);
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  const field="e".repeat(32), entry="/#field-studio?field="+field;
  const bundle=await (await page.request.get("/api/platform/fields/"+field)).json();
  const scene=page.locator(".scene-live");
  const route="/api/v1/fields/"+field+"/terrain-datasets";
  const headers={Origin:baseURL!};
  const terrainIds=[];
  if(info.project.name==="desktop"){
    for(const [i,capturedOn] of ["2026-10-21","2026-10-23"].entries()) {
      const ortho=terrainFixture(),dtm=terrainFixture({dtm:true,heightOffset:i*2});
      const init=await page.request.post(route,{headers,data:{geometryVersion:bundle.context.geometryHash,capturedOn,
        source:"İzole DTM "+i,ortho:{name:"ortho.tif",bytes:ortho.length},dtm:{name:"dtm.tif",bytes:dtm.length}}});
      expect(init.status(),await init.text()).toBe(201);
      const {dataset,uploads}=await init.json();
      terrainIds.push(dataset.id);
      for(const upload of uploads){
        const bytes=upload.layer==="ortho"?ortho:dtm;
        const uploadResponse=await page.request.put(upload.url,{headers:{...headers,"Content-Range":"bytes 0-"+(bytes.length-1)+"/"+bytes.length},data:bytes});
        expect(uploadResponse.ok(),await uploadResponse.text()).toBe(true);
      }
      const done=await page.request.post(route+"/"+dataset.id+"/finish",{headers,data:{}});
      expect(done.status(),await done.text()).toBe(202);
      await expect.poll(async()=> (await (await page.request.get(route+"/"+dataset.id)).json()).dataset.state).toBe("ready");
    }
  }
  await page.goto(entry);
  await page.getByRole("navigation",{name:"3D analiz araçları"}).getByRole("button",{name:"Değişim atlası",exact:true}).click();
  const atlas=scene.getByRole("complementary",{name:"Değişim atlası"});
  await atlas.getByRole("button",{name:"Atlası hesapla"}).click();
  await expect(atlas.getByText("Kalıcı gerileme",{exact:true})).toBeVisible({timeout:22000});
  await scene.screenshot({path:info.outputPath("change-atlas.png"),animations:"disabled"});
  await page.getByRole("navigation",{name:"3D analiz araçları"}).getByRole("button",{name:"İndeks kabartması",exact:true}).click();
  await expect(scene.getByText("Sütun yüksekliği indeks ölçeğini gösterir.")).toBeVisible();
  await page.getByRole("navigation",{name:"3D analiz araçları"}).getByRole("button",{name:"3D incelemeler",exact:true}).click();
  const reviews=scene.getByRole("complementary",{name:"3D incelemeler"});
  const reviewName="İzole ölçüm incelemesi "+info.project.name;
  await reviews.getByLabel("İnceleme adı",{exact:true}).fill(reviewName);
  await reviews.getByRole("button",{name:"3D incelemeyi kaydet",exact:true}).click();
  await expect(reviews.getByText("3D inceleme kaydedildi.",{exact:true})).toBeVisible();
  await page.reload();
  await page.getByRole("navigation",{name:"3D analiz araçları"}).getByRole("button",{name:"3D incelemeler",exact:true}).click();
  await reviews.getByRole("combobox",{name:"Kayıtlı 3D inceleme"}).selectOption({label:reviewName+" · v1"});
  await expect(reviews.getByText("Kayıtlı kamera, katman ve ölçümler açıldı.",{exact:true})).toBeVisible();
  if(process.env.AGROMAX_A8_REPORT==="1"){
    const downloaded=page.waitForEvent("download");
    await reviews.getByRole("button",{name:"Görselli inceleme raporunu indir"}).click();
    const file=await downloaded;
    expect(file.suggestedFilename()).toBe("agromax-3d-inceleme.html");
    const content=await readFile((await file.path())!,"utf8");
    expect(content).toContain("data:image/png;base64,");
    expect(content).toContain("<table>");
  }
  if(terrainIds.length){
    await page.getByRole("navigation",{name:"3D analiz araçları"}).getByRole("button",{name:"Drone yüzey farkı",exact:true}).click();
    const delta=scene.getByRole("complementary",{name:"Drone yüzey farkı"});
    await delta.getByRole("combobox",{name:"Önceki drone ölçümü"}).selectOption(terrainIds[0]!);
    await delta.getByRole("combobox",{name:"Sonraki drone ölçümü"}).selectOption(terrainIds[1]!);
    await delta.getByRole("checkbox").check();
    await delta.getByRole("button",{name:"Yüzey farkını hesapla"}).click();
    await expect(delta.getByText("Alan ağırlıklı yüzey farkı")).toBeVisible();
    await expect(delta.getByText("2 m",{exact:true})).toBeVisible();
  }
  if(process.env.AGROMAX_A8_LAZ){
    await scene.getByRole("button",{name:"Kaynaklar",exact:true}).click();
    await scene.getByRole("button",{name:"Yerel LAS nokta bulutunu aç"}).click();
    const dialog=page.getByRole("dialog");
    await dialog.locator('input[type=file]').setInputFiles({name:"isolated-field.laz",mimeType:"application/octet-stream",
      buffer:await readFile(process.env.AGROMAX_A8_LAZ)});
    await dialog.getByLabel("Yatay EPSG").fill("4326");
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button",{name:"Parsele kırp ve aç"}).click();
    await expect(dialog.getByText(/20 gösterilen nokta/)).toBeVisible({timeout:20000});
  }
});
