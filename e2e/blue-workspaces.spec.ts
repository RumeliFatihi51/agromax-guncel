import { expect, test } from "@playwright/test";

test("expense, field activity, scenario and prescription views preserve saved data", async ({ page, baseURL }, info) => {
  const fieldId = (info.project.name === "mobile" ? "b" : "a").repeat(32);
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?account=existing");
  await page.getByLabel("E-posta adresiniz").fill(info.project.name + "@example.invalid");
  await page.getByLabel("Şifreniz", { exact: true }).fill("browser-fixture-password-123");
  await page.getByRole("button", { name: "Platforma giriş yap" }).click();
  await expect(page.locator(".season-home")).toBeVisible();
  const screenshot = async (name: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), name).toBe(true);
    await page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled" });
  };
  await page.goto("/#finance?field=" + fieldId);
  await page.getByRole("button", { name: "Yeni kayıt", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('[name="date"]').fill("2026-10-20");
  await dialog.locator('[name="title"]').fill("İzole enerji gideri");
  await dialog.locator('[name="amountMinor"]').fill("123,45");
  await dialog.getByRole("button", { name: "Kaydı kaydet" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".ledger-months")).toContainText("123,45");
  const query = page.getByRole("textbox", { name: "Kayıtlarda ara" });
  await query.fill("bu gider adı yok");
  await expect(page.locator(".ledger-months")).toContainText("Listelenen giderlerde tarihli kayıt yok.");
  await expect(page.locator(".ledger-insights > header")).toContainText("123,45");
  await query.clear();
  await screenshot("maliyet");

  await page.goto("/#operations?field=" + fieldId);
  const tabs = page.getByRole("navigation", { name: "Sezon ve saha araçları" });
  await expect(tabs.getByRole("button")).toHaveCount(6);
  const tabLayout = await tabs.getByRole("button").evaluateAll(items => items.map(item => {
    const {x,y,width,height} = item.getBoundingClientRect();
    return { x,y,width,height };
  }));
  expect(tabLayout.every((item, index) => index === 0 ||
    item.y >= tabLayout[index - 1]!.y + tabLayout[index - 1]!.height - 1 ||
    item.x >= tabLayout[index - 1]!.x + tabLayout[index - 1]!.width - 1)).toBe(true);
  await tabs.getByRole("button", { name: "Sulama", exact: true }).click();
  await expect(page.locator("main h1")).toHaveText("Sulama günlüğü");
  await page.getByRole("button", { name: "Yeni kayıt", exact: true }).click();
  await dialog.locator('[name="date"]').fill("2026-10-21");
  await dialog.locator('[name="volumeM3"]').fill("18");
  await dialog.getByRole("button", { name: "Kaydı kaydet" }).click();
  await expect(page.locator(".operation-entry meter")).toHaveAttribute("value", "18");
  await expect(page.getByRole("button", { name: "Yenile", exact: true })).toBeEnabled();
  await screenshot("sezon-ve-saha");

  const origin = new URL(baseURL!).origin;
  for (const [name, waterM3] of [["Referans sulama", 120], ["Alternatif sulama", 75]] as const) {
    const response = await page.request.post("/api/platform/records", {
      headers: { Origin: origin },
      data: { fieldId, kind: "scenario", name, payload: { waterM3, waterUnitCost: 3, laborHours: 2, laborHourlyCost: 70,
        fertilizerKg: 0, fertilizerUnitCost: 0, otherCost: 0, currency: "TRY" } },
    });
    expect(response.status(), await response.text()).toBe(201);
  }
  await page.goto("/#economics?field=" + fieldId);
  await expect(page.locator(".decision-columns li")).toHaveCount(2);
  await expect(page.getByRole("rowheader", { name: "Alternatif sulama" })).toBeVisible();
  await screenshot("ekonomi");
  await page.getByRole("button", { name: "Maliyet defterini aç" }).click();
  await expect(page).toHaveURL(new RegExp("#finance.*" + fieldId));

  const zone = { type: "Polygon", coordinates: [[[27.5001,38.5001],[27.5004,38.5001],[27.5004,38.5004],[27.5001,38.5004],[27.5001,38.5001]]] };
  const prescription = await page.request.post("/api/platform/records", {
    headers: { Origin: origin },
    data: { fieldId, kind: "prescription", name: "Kuzey sulama taslağı", payload: {
      application: "irrigation", unit: "m3/ha", rate: 12, scope: "İzole inceleme", zones: [{name:"Kuzey bölgesi",geometry:zone,rate:12}],
    }},
  });
  expect(prescription.status(), await prescription.text()).toBe(201);
  await page.goto("/#prescriptions?field=" + fieldId);
  const region = page.getByRole("button", { name: /Kuzey bölgesi/ });
  await region.click();
  await expect(region).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "Kuzey sulama taslağı", exact: true })).toBeVisible();
  await screenshot("receteler");
  await page.getByRole("button", { name: "Yeni reçete taslağı", exact: true }).click();
  await expect(dialog.getByLabel("Dosya adı", { exact: true })).toBeVisible();
  await page.goto("/?account=existing#assistant?field=" + fieldId);
  await expect(page.getByRole("heading", { name: /Filiz/ }).first()).toBeVisible();
  await expect(page.getByLabel("Hangi parsele bakalım?")).toHaveValue(fieldId);
  await page.locator(".filiz-source-drawer > summary").click();
  await expect(page.locator(".filiz-source-drawer")).toHaveAttribute("open", "");
  await screenshot("filiz");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)).toBe(true);
  expect(errors).toEqual([]);
});
