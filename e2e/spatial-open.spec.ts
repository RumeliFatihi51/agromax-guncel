import { expect, test } from "@playwright/test";

test.use({ launchOptions: { args: ["--enable-webgl", "--enable-unsafe-swiftshader"] } });

test("open Sentinel COGs render for an authorized parcel without creating saved analysis records", async ({ page, baseURL }, info) => {
  test.skip(process.env.AGROMAX_VERIFY_OPEN_SENTINEL !== "true", "Live public Earth Search and S3 opt-in.");
  test.setTimeout(100_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const cookies = process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!;
  await page.context().addCookies(cookies.split("; ").map(pair => {
    const offset = pair.indexOf("=");
    return { name: pair.slice(0, offset), value: pair.slice(offset + 1), url: baseURL! };
  }));
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
  const created = await page.request.post("/api/records", { data: {
    kind: "field", name: "Açık uydu arşivi · izole test parseli",
    geometry: { type: "Polygon", coordinates: [[
      [27.153, 41.114], [27.155, 41.114], [27.155, 41.116], [27.153, 41.116], [27.153, 41.114],
    ]] },
  } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const archive = "/api/platform/fields/" + id + "/spatial";
  const context = await (await page.request.get(archive)).json();
  expect(context.observations).toEqual([]);
  expect((await page.request.get(archive + "/earth-search?month=2025-06&geometry=stale")).status()).toBe(409);
  const otherId = (info.project.name === "desktop" ? "b" : "a").repeat(32);
  expect((await page.request.get("/api/platform/fields/" + otherId +
    "/spatial/earth-search?month=2025-06&geometry=" + context.geometryHash)).status()).toBe(404);
  await page.goto("/#satellite?field=" + id);
  await page.reload();
  const satellite = page.locator('[data-spatial="satellite"]');
  await expect(page.getByLabel("Platform parseli")).toHaveValue(id);
  await satellite.getByRole("combobox", { name: "Veri kaynağı" }).selectOption("earth-search");
  await satellite.getByLabel("Arşiv ayı", { exact: true }).fill("2025-06");
  await satellite.getByRole("combobox", { name: "Gözlem tarihi" }).selectOption("2025-06-30");
  await expect(satellite.locator(".spatial-stage .leaflet-container")).toBeVisible({ timeout: 20_000 });
  await expect(satellite.getByText("NDVI · Sentinel-2 L2A · Earth Search", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(satellite).toContainText("S2C_T35TNF_20250630T090706_L2A");
  await expect(satellite.getByLabel("Renk skalası")).toBeVisible();
  await satellite.locator(".spatial-distribution > summary").filter({ hasText: "Değer aralıklarına göre alan" }).click();
  await expect(satellite.getByLabel("Geçerli alan dağılımı", { exact: true })).toBeVisible();
  await satellite.screenshot({ path: info.outputPath("live-ndvi.png") });
  await satellite.getByRole("combobox", { name: "Analiz katmanı" }).selectOption("WDRVI");
  await expect(satellite.getByText("WDRVI · Sentinel-2 L2A · Earth Search", { exact: true })).toBeVisible({ timeout: 30_000 });
  await satellite.getByRole("group", { name: "Harita görünümü" }).getByRole("button", { name: "3D", exact: true }).click();
  await satellite.getByRole("combobox", { name: "Gösterim" }).selectOption("columns");
  await expect(satellite.getByLabel("Renk skalası")).toContainText("Sütun yüksekliği indeks ölçeğidir");
  await expect(satellite.getByText("Sütun katmanı açılamadı.", { exact: false })).toHaveCount(0);
  await satellite.getByRole("combobox", { name: "Gösterim" }).selectOption("difference");
  await satellite.getByRole("combobox", { name: "Karşılaştırma tarihi" }).selectOption("2025-06-25");
  await expect(satellite.getByLabel("Renk skalası")).toContainText("Güncel − karşılaştırma", { timeout: 30_000 });
  const landscape = "/earth-search/landscape?date=2025-06-30&scene=S2C_T35TNF_20250630T090706_L2A&geometry=";
  const image = await page.request.get(archive + landscape + context.geometryHash);
  expect(image.status()).toBe(200);
  expect(image.headers()["x-image-date"]).toBe("2025-06-30");
  expect(image.headers()["content-type"]).toBe("image/png");
  const [west, south, east, north] = JSON.parse(image.headers()["x-image-bounds"]);
  expect(west).toBeLessThan(27.153);
  expect(south).toBeLessThan(41.114);
  expect(east).toBeGreaterThan(27.155);
  expect(north).toBeGreaterThan(41.116);
  expect((await image.body()).length).toBeGreaterThan(5000);
  expect((await page.request.get(archive + landscape + "stale")).status()).toBe(409);
  expect((await page.request.get("/api/platform/fields/" + otherId + "/spatial" + landscape + context.geometryHash)).status()).toBe(404);
  if (!process.env.VITE_MAPBOX_ACCESS_TOKEN) {
    await page.goto("/#field-studio?field=" + id);
    const studio = page.getByRole("region", { name: "3D Saha Stüdyosu" });
    if (info.project.name === "mobile") await studio.getByRole("button", { name: "Katmanlar ve saha verisi" }).click();
    await studio.getByRole("button", { name: "Kaynaklar", exact: true }).click();
    await studio.getByLabel("Analiz kaynağı").selectOption("archive");
    await studio.getByLabel("Arşiv ayı", { exact: true }).fill("2025-06");
    await expect(studio.getByText("Sentinel-2 çevre görüntüsü · 30 Haz", { exact: true })).toBeVisible({ timeout: 35_000 });
    const values = studio.locator('[data-slot="index"] .scene-index-value strong');
    await expect(values).toHaveText(/^-?\d+(,\d+)?$/, { timeout: 30_000 });
    await studio.getByRole("button", { name: "Paneli kapat" }).click();
    await studio.screenshot({ path: info.outputPath("live-landscape.png"), animations: "disabled" });
    await studio.getByRole("button", { name: "Değer", exact: true }).click();
    await expect(studio.getByRole("complementary", { name: "İndeks ve nokta okuması" })).toContainText("Parsel ortalaması");
  }
  expect((await (await page.request.get(archive)).json()).observations).toEqual([]);
});
