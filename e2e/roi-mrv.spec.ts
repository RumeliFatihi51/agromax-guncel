import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

const uid=()=>randomUUID().replaceAll("-","");
test("zone ROI and MRV share a versioned region, use completed prescriptions and export reproducible reports",async({page,baseURL,playwright},info)=>{
  test.setTimeout(135_000);
  const cookie=process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!;
  await page.context().addCookies(cookie.split("; ").map(pair=>{
    const n=pair.indexOf("=");
    return {name:pair.slice(0,n),value:pair.slice(n+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.emulateMedia({reducedMotion:"reduce"});
  async function api(path:string,data?:unknown) {
    const response=data===undefined?await page.request.get(path):await page.request.post(path,{data});
    expect(response.ok(),await response.text()).toBe(true);
    return response.json();
  }
  const polygon=(e:number)=>({type:"Polygon",coordinates:[[[27.501,41.251],[e,41.251],[e,41.255],[27.501,41.255],[27.501,41.251]]]});
  const field=await api("/api/records",{kind:"field",name:"ROI MRV izole "+info.project.name,crop:"Kışlık buğday",
    location:"Tekirdağ",geometry:polygon(27.510)});
  const root="/api/v1/fields/"+field.id;
  const first=await api(root+"/learning/zone-twins");
  const {boundary}=await api(root+"/learning/zone-twins",{name:"Kuzey ölçüm bölgesi",fieldRevision:first.fieldRevision,
    boundary:{type:"drawn",shape:{type:"Polygon",coordinates:[[[27.502,41.252],[27.503,41.252],[27.503,41.253],[27.502,41.253],[27.502,41.252]]]}}});
  const app=root+"/application-plans";
  const {today,geometry}=await api(app);
  const plan=await api(app,{action:"create",mutation:uid(),geometry,plan:{name:"İzole Reçete su fişi",kind:"irrigation",day:today,currency:"TRY",
    zones:[{zone:boundary.id,activity:"Sayaçlı tarla sulaması",rate:15,costMinor:12000,reference:"E2E su sayaç tutanağı",evidenceDay:today}]}});
  const approved=await api(app,{action:"approve",mutation:uid(),id:plan.row.id,version:plan.row.version,reviewer:"İzole saha incelemesi",confirmation:true});
  const completed=await api(app,{action:"complete",mutation:uid(),id:plan.row.id,version:approved.row.version,day:today,
    zones:[{zone:boundary.id,disposition:"done",areaHa:boundary.areaM2/10000,amount:50,costMinor:11500,note:"İzole sayaç kontrolü."}]});
  expect(completed.row.state).toBe("completed");

  const endpoint=root+"/roi-mrv";
  const data={geometry,zone:boundary.id,period:{from:today,through:today},currency:"TRY",evidencePermission:true};
  const valuation={...data,request:{kind:"roi",priceMinorKg:[800,1000,1200],priceSource:"Kontrollü fiyat fixture",
    rates:{waterMinorM3:40,nitrogenMinorKg:800,electricityMinorKwh:100,dieselMinorL:300,source:"Kontrollü tarife fixture"},
    limits:{appliedM3:1000,nitrogenKg:60,budgetMinor:200000,electricityKwh:1000,minimumYieldKgHa:100},
    options:[
      {name:"Baz",appliedM3Ha:500,nitrogenKgHa:40,electricityKwhHa:100,dieselLHa:8,otherMinorHa:1000,yieldKgHa:[300,400,500],evidence:"İzole tarla planı"},
      {name:"Düşük girdi",appliedM3Ha:320,nitrogenKgHa:20,electricityKwhHa:50,dieselLHa:5,otherMinorHa:1000,yieldKgHa:[315,410,505],evidence:"Kontrollü girdi denemesi"},
    ]}};
  const preview=await api(endpoint+"/preview",valuation);
  expect(preview.preview.result.recommended).toBe(1);
  expect(preview.preview.manifest.applied[0]).toMatchObject({id:completed.row.id,amount:50,version:completed.row.version});
  const request={...valuation,expected:preview.preview.digest};
  const changed=await page.request.post(endpoint,{data:{...request,currency:"EUR"}});
  expect(changed.status()).toBe(409);
  const firstSave=await api(endpoint,request);
  const restarted=await Promise.all(Array.from({length:3},()=>api(endpoint,request)));
  expect(restarted.every(row=>row.record.id===firstSave.record.id)).toBe(true);

  await page.goto("/#economics?field="+field.id);
  const roi=page.getByRole("region",{name:"Bölge kârlılığı"});
  await expect(roi).toBeVisible();
  await roi.getByRole("button",{name:"Rapor arşivi"}).click();
  await roi.getByLabel("Kayıtlı rapor").selectOption(firstSave.record.id);
  await expect(roi.getByRole("heading",{name:"Düşük girdi"})).toBeVisible();
  await roi.getByRole("button",{name:"Su ve karbon raporlarına git"}).click();
  const mrv=page.getByRole("region",{name:"Su ve karbon MRV"});
  const form=mrv.locator("form");
  await form.getByLabel("Rapor bölgesi").selectOption(boundary.id);
  await form.getByLabel("Dönem başlangıcı").fill(today);
  await form.getByLabel("Dönem bitişi").fill(today);
  await form.getByLabel("Sayaçtan çekilen su (m³)",{exact:true}).fill("100");
  await form.locator('[name="withdrawalSource"]').fill("Çekim sayacı fixture 42");
  await form.getByLabel("Bölgeden satılabilir hasat (kg)",{exact:true}).fill("50");
  await form.locator('[name="outputSource"]').fill("İzole tartım fişi");
  await form.getByLabel("Uygulanan elementel azot (kg N)",{exact:true}).fill("0");
  await form.locator('[name="fertilizerNSource"]').fill("Azot uygulanmadı kayıt fişi");
  await form.getByLabel("Kullanılan motorin (L)",{exact:true}).fill("0");
  await form.locator('[name="dieselSource"]').fill("Elektrikli pompa çalışma fişi");
  await form.getByLabel("Kullanılan elektrik (kWh)",{exact:true}).fill("20");
  await form.locator('[name="electricitySource"]').fill("Pompa elektrik fişi");
  await form.getByText("Emisyon katsayıları",{exact:true}).click();
  await form.locator('[name="efgrid"]').fill(".4");
  await form.locator('[name="efgridSource"]').fill("İzole elektrik katsayısı");
  await form.locator('[name="efgridVersion"]').fill("Kabul faktörü sürümü 1");
  await form.locator('[name="permission"]').check();
  await form.locator('[name="register"]').check();
  await form.getByRole("button",{name:"Hesabı önizle"}).click();
  const report=mrv.getByRole("region",{name:"Hesap sonucu"});
  await expect(report.locator(".rm-metrics")).toContainText("50 m³");
  await expect(report.locator(".rm-metrics")).toContainText("100 m³");
  await expect(report.locator(".rm-metrics")).toContainText("8 kg CO₂e");
  await report.getByRole("button",{name:"Rapor sürümünü kaydet"}).click();
  await expect(mrv.getByRole("status")).toContainText("Rapor sürümü kaydedildi.");
  await report.getByRole("button",{name:"Yeniden üret"}).click();
  await expect(mrv.getByRole("status")).toContainText("Dondurulan girdiler aynı sonucu üretti.");
  const stored=await api(endpoint+"?kind=mrv");
  const id=stored.entries[0].id;
  const {record}=await api(endpoint+"/"+id);
  expect(record.manifest.zone.id).toBe(boundary.id);
  expect(record.result.water.appliedM3PerKg).toBe(1);
  expect(record.result.emissions.intensityKgCo2eKg).toBe(.16);
  for(const format of ["PDF","CSV","JSON"]) {
    const received=page.waitForEvent("download");
    await report.getByRole("button",{name:format+" indir"}).click();
    expect((await received).suggestedFilename()).toMatch(new RegExp("\\."+format.toLowerCase()+"$"));
  }
  const pdf=await page.request.get(endpoint+"/"+id+"/export?format=pdf");
  expect(pdf.ok(),await pdf.text()).toBe(true);
  expect((await pdf.body()).subarray(0,4).toString()).toBe("%PDF");
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await report.screenshot({path:info.outputPath("roi-mrv.png")});
  await page.goto("/#impact?field="+field.id+"&view=mrv");
  const liveEvidence=page.getByRole("region",{name:"Gerçekleşen uygulama kaynakları"});
  await expect(liveEvidence).toContainText("İzole Reçete su fişi");
  await liveEvidence.getByRole("button",{name:"Kaydı aç"}).click();
  await expect(page.locator(".application-desk")).toContainText("İzole Reçete su fişi");
  expect(new URL(page.url()).hash).toContain("plan="+completed.row.id);
  const foreign=await playwright.request.newContext({baseURL,extraHTTPHeaders:{Origin:baseURL!}});
  try {
    const login=await foreign.post("/api/login",{data:{email:"desktop@example.invalid",password:"browser-fixture-password-123"}});
    expect(login.ok()).toBe(true);
    expect((await foreign.get(endpoint+"/"+id+"/export?format=pdf")).status()).toBe(404);
  } finally {await foreign.dispose();}
  const update=await page.request.patch("/api/records/"+field.id,{data:{version:1,geometry:polygon(27.511)}});
  expect(update.ok(),await update.text()).toBe(true);
  const archived=await api(endpoint+"/"+id);
  expect(archived.current).toBe(false);
  expect((await api(endpoint+"/"+id+"/replay")).valid).toBe(true);
});
