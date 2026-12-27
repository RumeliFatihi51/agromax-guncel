import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
});

test("NASA layers and catalog are separate from existing parcel analysis", async ({ page }) => {
  await page.route("**/api/platform/nasa/layers", route => route.fulfill({
    json: { latest: { smap: "2026-10-30" }, checkedAt: "2026-10-31T01:00:00Z" },
  }));
  await page.route("**/nasa-scenes?*", route => route.fulfill({ json: { scenes: [] } }));
  await page.goto("/?account=existing");
  await page.getByLabel("E-posta adresiniz").fill("upgrade@example.invalid");
  await page.getByLabel("Şifreniz", { exact: true }).fill("browser-fixture-password-123");
  await page.getByRole("button", { name: "Platforma giriş yap" }).click();
  await expect(page.getByRole("heading", { name: /^Genel Bakış & Aktif Zekâ Merkezi/, level: 1 })).toBeVisible();
  await page.goto("/#satellite");
  const sources = page.getByRole("region", { name: "Kullanılan uydular" });
  await expect(sources.getByRole("button", { name: /ECOSTRESS · Yüzey sıcaklığı/ })).toBeVisible();
  await expect(sources.getByRole("button", { name: /EMIT · Yüzey yansıtımı/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Ek uydu gözlemleri" })).toHaveCount(0);
  const smap = sources.locator("article").filter({ has: page.getByRole("button", { name: /SMAP · Yüzey toprak nemi/ }) });
  await sources.getByRole("button", { name: /SMAP · Yüzey toprak nemi/ }).click();
  await smap.getByRole("button", { name: "Gözlemleri incele" }).click();
  const nasa = page.getByRole("region", { name: "Ek uydu gözlemleri" });
  await expect(nasa.locator(".nasa-map")).toBeVisible();
  await expect(nasa.getByText("Bölgesel görsel katman.")).toBeVisible();
  await nasa.getByLabel("Karşılaştırma tarihi").fill("2026-10-22");
  await nasa.getByRole("button", { name: "Karşılaştırma tarihini göster" }).click();
  await expect(nasa.getByRole("link", { name: "NASA Worldview’de aç" })).toHaveAttribute("href", /[&?]t=2026-10-22$/);
  await nasa.getByLabel("NASA ürünü").selectOption("nisar");
  await expect(nasa.getByText("Bu parseli kapsayan katalog kaydı bulunamadı.")).toBeVisible();
});
