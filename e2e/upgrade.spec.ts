import { test, expect } from "@playwright/test";

test("water-balance persistence, linked evidence, and reference screens", async ({ page, baseURL }, info) => {
  test.setTimeout(190_000);
  test.skip(info.project.name !== "desktop", "The reference screens are exercised at all widths in the desktop project.");
  const login=await page.request.post("/api/login",{headers:{Origin:baseURL!},data:{
    email:"upgrade@example.invalid",password:"browser-fixture-password-123",
  }});
  expect(login.ok(),await login.text()).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await page.goto("/#twin");
  const balance = page.locator(".water-balance");
  await page.getByRole("button", { name: "Model girdilerini aç" }).click();
  await expect(balance).toBeVisible();
  await balance.getByText("Yeni su dengesi çalıştır", { exact: true }).click();
  const values = {
    weatherSource: "EXPLICIT SYNTHETIC WEATHER FIXTURE",
    soilSource: "EXPLICIT SYNTHETIC SOIL FIXTURE",
    sowingDate: "2026-01-01",
    fieldCapacity: "0.3",
    wiltingPoint: "0.15",
    rootDepthM: "1",
    initialDepletionMm: "120",
    depletionFraction: "0.5",
    systemEfficiency: "0.8",
    baseTemperatureC: "2",
    waterCost: "2",
    maxVolumeM3: "10000",
    maxCost: "10000",
    days: "2026-01-02,4,0,1,10\n2026-01-03,4,0,1,10",
    baseline: "2026-01-03,100",
    alternative: "2026-01-02,100",
  };
  for (const [name, value] of Object.entries(values))
    await balance.locator(`[name="${name}"]`).fill(value);
  await balance.getByRole("checkbox").check();
  await balance.getByRole("button", { name: "Senaryoları hesapla ve kaydet" }).click();
  await expect(balance.getByText("Girilen takvimler arasında en az stres ve suyla: Alternatif.")).toBeVisible();
  await page.reload();
  await page.getByText("Toprak, hava ve temel sulama planı", { exact: true }).click();
  await expect(balance.getByRole("rowheader", { name: "Alternatif" })).toBeVisible();
  await expect(balance.getByRole("img", { name: /günlük su açığı/ })).toBeVisible();
  const consolePanel = page.getByRole("region", { name: "Parsel simülasyon laboratuvarı" });
  await expect(consolePanel).toContainText("FAO-56");
  await consolePanel.getByRole("button", { name: "Takvim önerisini gör" }).click();
  await expect(consolePanel).toContainText("takvimi 1 gün öne çek");
  await consolePanel.getByRole("button", { name: "B planına yükle" }).click();
  await consolePanel.getByLabel("Su · mm").fill("85");
  await consolePanel.getByRole("button", { name: "Simülasyonu çalıştır" }).click();
  await expect(consolePanel.getByRole("img", { name: /günlük su açığı grafiği/ })).toBeVisible();
  await consolePanel.getByRole("slider", { name: "Simülasyon günü" }).press("End");
  await expect(consolePanel.getByRole("slider", { name: "Simülasyon günü" })).toHaveAttribute("aria-valuetext", /3 Oca/);
  await expect(consolePanel.getByRole("img", { name: "Günlük yağış ve sulama sütunları" })).toBeVisible();
  await expect(consolePanel.getByRole("table", { name: "Senaryo karşılaştırması · dönem toplamı" })
    .getByRole("row", { name: /^Su kullanımı/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath("twin-1440.png"), animations: "disabled" });
  await page.goto("/#scenarios");
  await page.locator("#scn-details > summary").click();
  const comparison = balance.getByRole("region", { name: "Su dengesi senaryolarının 3D karşılaştırması" });
  await expect(comparison.getByRole("img", { name: /günlük su açığı/ })).toBeVisible();
  await expect(comparison.locator(".water-compare-panel")).toHaveCount(2);
  await expect(comparison.locator(".water-compare-panel").nth(0)).toContainText("Temel");
  await expect(comparison.locator(".water-compare-panel").nth(1)).toContainText("Alternatif");
  await comparison.getByRole("slider", { name: "Model günü" }).press("End");
  await expect(comparison.getByRole("slider", { name: "Model günü" })).toHaveAttribute("aria-valuetext", /3 Oca/);
  await expect(comparison.locator(".maplibregl-canvas")).toHaveCount(1);
  if (process.env.AGROMAX_VERIFY_LIVE_TERRAIN)
    await expect(comparison.getByRole("link", { name: "Mapzen yükseklik kaynağı" })).toBeVisible({ timeout: 14000 });
  await comparison.screenshot({ path: info.outputPath("spatial-decision.png"), animations: "disabled" });
  await balance.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("scenarios-1440.png"), animations: "disabled" });

  await page.goto("/#evidence");
  await page.getByRole("button", { name: "Kaynaklar ve yöntem", exact:true }).click();
  await page.getByText(/^NDVI\s*·\s*Dönem farkı/).click();
  await page.getByRole("button", { name: "Saha inceleme taslağı oluştur" }).click();
  await expect(page.getByText("Kanıta bağlı saha inceleme taslağı kaydedildi.")).toBeVisible();
  await page.goto("/#investigation");
  await expect(page.getByRole("heading", { name: /NDVI\s*·\s*Taslak/ })).toBeVisible();

  const parcel = await page.request.post("/api/records", { data: {
    kind: "field", name: "EXPLICIT SATELLITE PIPELINE PARCEL",
    geometry: { type: "Polygon", coordinates: [[[26.5, 41], [26.501, 41], [26.501, 41.001], [26.5, 41]]] },
  } });
  expect(parcel.status()).toBe(201);
  const { id: pipelineFieldId } = await parcel.json();
  const analysisRequest = { range: { start: "2026-01-01", split: "2026-01-02", end: "2026-01-02" } };
  const analysis = await page.request.post(`/api/records/${pipelineFieldId}/analysis`, {
    data: analysisRequest, headers: { "Idempotency-Key": "explicit-compiled-pipeline-test" },
  });
  expect(analysis.status()).toBe(202);
  const { job } = await analysis.json();
  await expect.poll(async () =>
    (await (await page.request.get(`/api/analyses/${job.id}`)).json()).job.state,
    { timeout: 30_000 },
  ).toBe("completed");
  const replay = await page.request.post(`/api/records/${pipelineFieldId}/analysis`, {
    data: analysisRequest, headers: { "Idempotency-Key": "explicit-compiled-pipeline-test" },
  });
  expect((await replay.json()).job.id).toBe(job.id);
  const published = await (await page.request.get(`/api/v1/fields/${pipelineFieldId}/claims`)).json();
  expect(published.claims.some((claim: { analysisId: string }) => claim.analysisId === job.id)).toBe(true);
  const notifications = await page.request.get("/api/notifications");
  expect(await notifications.text()).toContain(job.id);

  const revised = await page.request.patch(`/api/records/${pipelineFieldId}`, { data: {
    version: 1,
    geometry: { type: "Polygon", coordinates: [[[26.5, 41], [26.502, 41], [26.502, 41.002], [26.5, 41]]] },
  } });
  expect(revised.status()).toBe(200);
  await page.goto("/?temporal=1#temporal");
  const temporal = page.locator(".memory-desk");
  const historicalRaster = page.waitForResponse((response) =>
    response.url().endsWith(`/api/records/${pipelineFieldId}/image`) && response.request().method() === "POST",
  );
  await page.getByLabel("Hafıza parseli").selectOption(pipelineFieldId);
  await expect(temporal.getByText("Bu analiz, kaydedildiği eski parsel sınırıyla gösteriliyor.")).toBeVisible();
  await expect(temporal.getByLabel("Hafıza analiz kaydı").locator("option:checked")).toContainText("Eski sınır");
  const archivedResponse = await historicalRaster;
  expect(archivedResponse.ok()).toBe(true);
  expect(archivedResponse.request().postDataJSON().analysisId).toBe(job.id);
  expect(JSON.parse(archivedResponse.headers()["x-image-bounds"]!)[2]).toBeCloseTo(26.501, 5);

  await page.getByLabel("Hafıza parseli").selectOption("eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee");
  const scene = temporal.getByRole("region", { name: "Tarihli görüntü karşılaştırması" });
  await scene.getByLabel("Hafıza harita katmanı").selectOption("NDRE");
  await scene.getByLabel("Karşılaştırma bitişi").selectOption("2026-10-28");
  await expect(scene.locator(".memory-date-after")).toContainText("28");
  await expect(temporal.locator(".memory-date-inspector h3")).toContainText("28");
  await page.screenshot({ path: info.outputPath("temporal-1440.png"), animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)).toBe(true);
  const mobileMap = scene.locator(".parcel-map").first();
  await mobileMap.scrollIntoViewIfNeeded();
  await expect(mobileMap).toBeInViewport();
  await page.screenshot({ path: info.outputPath("temporal-390.png"), animations: "disabled" });

  const fieldId = "e".repeat(32);
  const viewports = [[360,800],[390,844],[768,1024],[1024,768],[1280,800],[1440,900],
    [1600,900],[1672,941],[1920,1080]];
  for (const screen of ["overview","fields","assistant"]) {
    await page.setViewportSize({width:1440,height:1000});
    await page.goto(`/#${screen}?field=${fieldId}`);
    if(screen==="fields") {
      await expect(page.locator(".analysis-page").getByRole("search",{name:"Haritada yer ara"})).toBeVisible();
    } else if(screen==="assistant") {
      await expect(page.getByRole("heading",{level:1,name:"Filiz"})).toBeVisible();
      await page.getByLabel("Hangi parsele bakalım?").selectOption(fieldId);
      const drawer=page.locator(".filiz-source-drawer");
      await drawer.locator("summary").click();
      await expect(drawer.getByText(/s2-period-change-v1/).first()).toBeVisible();
      await drawer.locator("summary").click();
    } else {
      await page.getByLabel("Ana sayfada gösterilen parsel").selectOption(fieldId);
      await expect(page.getByRole("heading",{name:"Son gözlemler"})).toBeVisible();
      await page.getByRole("button",{name:"Son gözleme bak"}).click();
      await expect(page.getByLabel("Grafik indeksi")).toHaveValue("NDVI");
      await page.getByLabel("Grafik indeksi").selectOption("NDRE");
      await expect(page.getByRole("img",{name:/^NDRE · /}).first()).toBeVisible();
      await page.route(`**/api/records/${fieldId}/image`, route=>route.fulfill({
        status:503,json:{error:"EXPLICIT RASTER UNAVAILABLE FIXTURE"},
      }),{times:1});
      await page.getByLabel("Grafik indeksi").selectOption("NDMI");
      await expect(page.getByText("Katman yüklenemedi veya uygun veri yok.")).toBeVisible();
      await page.getByLabel("Grafik indeksi").selectOption("NDRE");
      await expect(page.getByText("Katman yüklenemedi veya uygun veri yok.")).toHaveCount(0);
      await page.goBack();
      await expect(page.getByRole("heading",{name:/^Genel Bakış & Aktif Zekâ Merkezi/,level:1})).toBeVisible();
    }
    for (const [width,height] of viewports) {
      await page.setViewportSize({width:width!,height:height!});
      await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),{
        message:`${screen} at ${width}`,
      }).toBe(true);
      if(width===390||width===1672)
        await page.screenshot({path:info.outputPath(`${screen}-${width}.png`),animations:"disabled"});
    }
  }
  await page.emulateMedia({ reducedMotion:"reduce" });
  const sourceEvidence = await (await page.request.get(`/api/v1/fields/${fieldId}/evidence-bundle`)).json();
  expect(sourceEvidence.claims).toHaveLength(1);
  expect(sourceEvidence.reportFiles[0].sha256).toMatch(/^[a-f0-9]{64}$/);
  await page.goto("/#access");
  await page.getByLabel("Çevrimdışı parsel").selectOption(pipelineFieldId);
  await page.getByRole("button", { name: "Bu cihazda sakla" }).click();
  await expect(page.getByText("Çevrimdışı parsel kopyası bu tarayıcıda hazır.")).toBeVisible();
  await page.context().setOffline(true);
  await page.goto("/?test-offline=1");
  await expect(page.getByRole("heading", { name: "Çevrimdışı saha" })).toBeVisible();
  const note = "EXPLICIT OFFLINE TEST NOTE";
  await page.getByLabel("Gözlem", { exact: true }).fill(note);
  await page.getByRole("button", { name: "Taslağı bu cihazda kaydet" }).click();
  await expect(page.getByText("1 eşitlenmemiş saha notu")).toBeVisible();
  const mutation = await page.request.patch(`/api/records/${pipelineFieldId}`, {
    data: { version: 2, name: "EXPLICIT SATELLITE PIPELINE PARCEL · v3" },
  });
  expect(mutation.status()).toBe(200);
  await page.context().setOffline(false);
  await expect(page).toHaveURL(/resume=offline#access/);
  await expect(page.getByRole("heading", { name: "Parsel sürümü değişti" })).toBeVisible();
  await expect(page.getByText(note)).toBeVisible();
  await page.getByRole("button", { name: "Güncel parsel sürümüyle kaydet" }).click();
  await expect(page.getByText("Saha notları değerlendirme kayıtlarına eşitlendi.")).toBeVisible();
  const saved = await page.request.get(`/api/v1/records/evaluation?fieldId=${pipelineFieldId}`);
  expect(await saved.text()).toContain(note);
  const evidence = await (await page.request.get(`/api/v1/fields/${pipelineFieldId}/evidence-bundle`)).json();
  expect(evidence.schema).toBe("agromax.evidence-bundle.v2");
  expect(evidence.integrity.digest).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify(evidence.measurementsAndInterventions)).toContain(note);
  await page.getByRole("banner").getByRole("button", { name: "Hesap ve işletme", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Çıkış yap" }).click();
  await expect(page.getByRole("heading", {name:/^Genel Bakış & Aktif Zekâ Merkezi/,level:1})).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("agromax-offline-v1"))).toBeNull();
  expect(failures).toEqual([]);
});
