import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { PNG } from "pngjs";

test.use({viewport:{width:1440,height:960},deviceScaleFactor:1,
  launchOptions:{args:["--enable-webgl","--enable-unsafe-swiftshader","--disable-quic"]}});
test("an imported QGC file is flown by the isolated native motor and survives reopening", async ({page,baseURL},info)=>{
  test.skip(process.env.AGROMAX_REHEARSAL_LOCAL!=="1"||info.project.name!=="desktop");
  const scanUrl=process.env.AGROMAX_SCAN_DEMO==="1" ?
    "https://s3.eu-west-2.wasabisys.com/ems-sgct-photomaillage/ODACIT/EMS_PM2022/tileset.json" : "";
  test.setTimeout(scanUrl?240_000:180_000);
  const shaderErrors:string[]=[];
  page.on("console",message=>{
    if(message.type()==="error"&&message.text().includes("shader compile log"))shaderErrors.push(message.text());
  });
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  const field="e".repeat(32), entry="/#flight?field="+field;
  await page.goto(entry);
  await page.getByRole("button",{name:/3D’de Simüle Et/}).click();
  const panel=page.getByRole("region",{name:"3D Uçuş provası"});
  await expect(panel.getByText("ArduCopter SITL",{exact:true})).toBeVisible();
  const plan=JSON.parse(await readFile("outputs/qgc-plan/desktop-fixture.plan","utf8"));
  plan.mission.firmwareType=3;
  // A small isolated acceptance plan with a complete takeoff/waypoint/landing sequence.
  plan.mission.items=[...plan.mission.items.slice(0,4),plan.mission.items.at(-1)];
  if(scanUrl){
    const offsetLat=48.4784-38.5, offsetLon=7.751-27.5;
    plan.mission.plannedHomePosition[0]+=offsetLat;
    plan.mission.plannedHomePosition[1]+=offsetLon;
    plan.mission.plannedHomePosition[2]=149;
    for(const item of plan.mission.items)if([16,21,22].includes(item.command)){
      item.params[4]+=offsetLat;
      item.params[5]+=offsetLon;
    }
  }
  const file=(mode:number)=>{plan.mission.firmwareType=mode;return {name:"isolated-field.plan",
    mimeType:"application/json",buffer:Buffer.from(JSON.stringify(plan))};};
  await panel.locator('input[type=file]').setInputFiles(file(12));
  await expect(panel.getByRole("button",{name:"Provayı başlat"})).toBeDisabled();
  await panel.locator('input[type=file]').setInputFiles(file(3));
  await panel.getByLabel("Rüzgâr (m/sn)",{exact:true}).fill("1.5");
  await panel.getByLabel("Geldiği yön (°)",{exact:true}).fill("80");
  const response=page.waitForResponse(value=>value.url().endsWith("/flight-rehearsals")&&value.request().method()==="POST");
  await panel.getByRole("button",{name:"Provayı başlat"}).click();
  const loaded=await response;
  expect(loaded.status(),await loaded.text()).toBe(202);
  const {run}=await loaded.json();
  await expect(panel.getByText("Görev tamamlandı, sanal araç indi",{exact:true})).toBeVisible({timeout:130_000});
  const saved=await (await page.request.get("/api/v1/fields/"+field+"/flight-rehearsals/"+run.id)).json();
  expect(saved.plan.items).toEqual(plan.mission.items);
  expect(saved.settings.windMps).toBe(1.5);
  expect(saved.samples.length).toBeGreaterThan(40);
  expect(saved.samples.some((point:{relativeM:number})=>point.relativeM>20)).toBe(true);
  expect(saved.report.maxDeviationM).toBeGreaterThan(0);
  await page.reload();
  await page.getByRole("button",{name:/3D’de Simüle Et/}).click();
  await panel.getByRole("combobox",{name:"Arşiv koşumu",exact:true}).selectOption(run.id);
  await expect(panel.getByText("Görev tamamlandı, sanal araç indi",{exact:true})).toBeVisible();
  if(scanUrl){
    await panel.getByRole("combobox",{name:"Görüntü kaynağı",exact:true}).selectOption("survey");
    await panel.getByRole("textbox",{name:"3D Tiles adresi",exact:true}).fill(scanUrl);
    await panel.getByRole("button",{name:"Taramayı aç",exact:true}).click();
  }else{
    await panel.getByRole("combobox",{name:"Görüntü kaynağı",exact:true}).selectOption("satellite");
  }
  await panel.getByRole("slider",{name:"Uçuş zamanı"}).fill(String(Math.round(saved.report.durationS*.42)));
  const stage=panel.locator(".rehearsal-map");
  await expect(stage.locator('.rehearsal-scene[data-scene-status="ready"] canvas')).toBeVisible({timeout:45_000});
  await expect(stage.locator(".rehearsal-hud strong").first()).toContainText("m");
  if(scanUrl) await expect.poll(async()=>{
    const pixels=PNG.sync.read(await stage.screenshot({animations:"disabled"}));
    const values:number[]=[];
    for(let y=Math.floor(pixels.height*.52);y<pixels.height*.82;y+=13)
      for(let x=Math.floor(pixels.width*.10);x<pixels.width*.90;x+=19){
        const i=(y*pixels.width+x)*4;
        values.push((pixels.data[i]+pixels.data[i+1]+pixels.data[i+2])/3);
      }
    const mean=values.reduce((sum,n)=>sum+n,0)/values.length;
    return Math.sqrt(values.reduce((sum,n)=>sum+(n-mean)**2,0)/values.length);
  },{timeout:30000}).toBeGreaterThan(9);
  await stage.screenshot({path:info.outputPath("flight-chase-studio.png"),animations:"disabled",timeout:40_000});
  await stage.getByRole("button",{name:"Serbest kamera"}).click();
  await expect(stage).toHaveAttribute("data-view","orbit");
  const canvas=stage.locator("canvas");
  await canvas.scrollIntoViewIfNeeded();
  const view=await canvas.boundingBox();
  expect(view).not.toBeNull();
  const x=view!.x+view!.width*.55, y=view!.y+view!.height*.48;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x-43,y+22,{steps:4});
  await page.mouse.up();
  await expect(canvas).toBeVisible();
  await stage.getByRole("button",{name:"Burun",exact:true}).click();
  await expect(stage).toHaveAttribute("data-view","nose");
  await expect(stage.locator('.rehearsal-reticle')).toBeVisible();
  await stage.getByRole("button",{name:"Rotaları göster"}).click();
  await expect(stage.locator(".rehearsal-map-label")).toHaveCount(0);
  await stage.getByRole("button",{name:"Görev haritası"}).click();
  await expect(stage.locator(".spatial-map")).toBeVisible();
  const pending=page.waitForEvent("download");
  await panel.getByRole("button",{name:"Koşum ve kanıtı indir"}).click();
  expect((await pending).suggestedFilename()).toBe("agromax-prova-"+run.id+".json");
  expect(shaderErrors).toEqual([]);

});
