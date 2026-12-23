import { expect, test } from "@playwright/test";
import { addDays } from "../commercial/field-learning/water-pilot";

test("hybrid calibration updates from field surveys, keeps an immutable replay and opens in the twin", async ({ page, baseURL, playwright }, info) => {
  test.setTimeout(150_000);
  const browserCookie = process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!;
  await page.context().addCookies(browserCookie.split("; ").map(pair => {
    const n = pair.indexOf("=");
    return { name: pair.slice(0,n), value: pair.slice(n+1), url: baseURL! };
  }));
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
  await page.emulateMedia({ reducedMotion:"reduce" });
  const day = (delta: number) => addDays(new Date().toISOString().slice(0,10),delta);
  const today = day(0);
  async function api(path: string, data?: unknown) {
    const res = data === undefined ? await page.request.get(path) : await page.request.post(path, { data });
    expect(res.ok(),await res.text()).toBe(true);
    return res.json();
  }
  const polygon = (w:number,s:number,e:number,n:number) => ({ type:"Polygon", coordinates:[[[w,s],[e,s],[e,n],[w,n],[w,s]]] });
  const field = await api("/api/records", { kind:"field", crop:"Dane mısır", name:"İzole Hibrit " + info.project.name,
    geometry:polygon(27.50,41.25,27.51,41.26) });
  const endpoint = "/api/v1/fields/"+field.id+"/learning/zone-twins";
  const {fieldRevision} = await api(endpoint);
  const {boundary} = await api(endpoint,{name:"Hibrit kuzey",fieldRevision,
    boundary:{type:"drawn",shape:polygon(27.501,41.251,27.505,41.255)}});
  const url=endpoint+"/"+boundary.zone;
  const {season,assessment:initial}=await api(url+"/seasons",{
    boundary:boundary.id,sowing:day(-70),settings:{efficiency:.85,thresholdFraction:.5,baseTemperature:10},
    research:{profile:"grain-maize-fao56-v1",stages:{development:day(-55),mid:day(-40),late:day(20),end:day(32),
      source:"İzole test takvimi",cultivar:"Test",permission:true}},
  });
  expect(initial.result.hybrid.kc.state).toBe("needs_data");
  const scope={boundary:boundary.id,season:season.id};
  const query="?"+new URLSearchParams(scope);
  const point=[27.502,41.252];
  const provenance={...scope,observedOn:day(-1),source:"İzole sensör fixture",method:"Aynı ölçüm protokolü",consent:true};
  const weather = (date:string) => ({date,et0Mm:5,effectiveRainMm:0,cropCoefficient:1.2,meanTempC:20});
  const dates=Array.from({length:28},(_,index)=>day(index-28));
  await api(url+"/inputs",{...provenance,kind:"soil",value:{date:day(-29),point,fieldCapacity:.32,wiltingPoint:.15,rootDepthCm:100}});
  await api(url+"/inputs",{...provenance,kind:"weather",point,rows:dates.map(weather)});
  await api(url+"/inputs",{...provenance,kind:"irrigation",rows:dates.map(date=>({date,grossMm:0}))});
  await api(url+"/inputs",{...provenance,observedOn:today,kind:"forecast",rows:[today,day(1),day(2)].map(weather)});
  let assessed=initial, lastReceipt="";
  for (const offset of [-29,-26,-23,-20,-17,-14,-11,-8,-2]) {
    for (const [shift,fraction] of [[0,.295],[1,.2884]]) {
      const rows=[0,1,2].map(i=>["site"+i,(27.502+i*.0003).toFixed(6),41.252,0,100,fraction,"m3/m3"].join(","));
      const form={...scope,date:day(offset!+shift!),source:"İzole üç noktalı test",method:"Aynı ölçüm protokolü",
        protocol:"Hibrit kabul nem protokolü",dayEnd:true,permission:true,
        csv:["site,longitude,latitude,top_cm,bottom_cm,moisture,unit",...rows].join("\n")};
      const {preview}=await api(url+"/profile-survey",form);
      const result=await api(url+"/profile-survey",{...form,confirm:preview.digest});
      assessed=result.assessment;
      lastReceipt=result.receipt.id;
    }
  }
  expect(assessed.result.hybrid.kc).toMatchObject({state:"shadow_ready",curve:{mid:1.32},train:6,validation:3});
  expect(assessed.result.hybrid.outlook.map((row:{state:string})=>row.state)).toEqual([
    "research_only","research_only","forecast_missing",
  ]);
  const same=await api(url+"/assessments",scope);
  expect(same.assessment.id).toBe(assessed.id);
  const view="/#intelligence?field="+field.id+"&metric=crop-profile&analysis="+boundary.zone+"&priorAnalysis="+season.id;
  await page.goto("/#twin?field="+field.id);
  await page.locator(".agromax-context-route > summary").click();
  await page.getByRole("button",{name:"Hibrit kalibrasyonu aç"}).click();
  const card=page.getByRole("region",{name:"Hibrit kalibrasyon"});
  await expect(card.getByRole("img",{name:"Referans ve öğrenilen Kc eğrileri"})).toBeVisible();
  await card.getByText("Hata karşılaştırması ve kullanılan kanıtlar").click();
  await expect(card.getByRole("row").filter({hasText:"3 gün ·"}).getByRole("cell").nth(1)).toHaveText(/\d/);
  const download=page.waitForEvent("download");
  await card.getByRole("button",{name:"Sürümü indir"}).click();
  expect((await download).suggestedFilename()).toBe("agromax-hibrit-kalibrasyon.json");
  await card.screenshot({path:info.outputPath("hibrit.png"),animations:"disabled"});

  const altered=await api(url+"/withdraw",{...scope,target:lastReceipt,reason:"Bağımsız yazılım geri çekme kontrolü"});
  expect(altered.assessment.result.hybrid.kc.state).toBe("needs_data");
  await page.goto(view);
  await page.reload();
  await expect(card.getByText("Ölçüm bekliyor", {exact:true}).first()).toBeVisible();
  const prior=url+"/assessments/"+assessed.id;
  expect((await api(prior+"/replay"+query)).replay.valid).toBe(true);
  expect((await api(prior+query)).assessment.result.hybrid.digest).toBe(assessed.result.hybrid.digest);
  const foreign=await playwright.request.newContext({baseURL,extraHTTPHeaders:{Origin:baseURL!}});
  try {
    const login=await foreign.post("/api/login",{data:{email:"desktop@example.invalid",password:"browser-fixture-password-123"}});
    expect(login.ok()).toBe(true);
    expect((await foreign.get(prior+query)).status()).toBe(404);
  } finally { await foreign.dispose(); }
});
