import { expect, test } from "@playwright/test";

test("Parcels opens when there is no field or observation to select", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
  await page.route("**/api/records", route => route.fulfill({ json: [] }));

  await page.goto("/#fields");
  await expect(page.getByRole("heading", { name: "Tarlalarım" })).toBeVisible();
  await expect(page.getByText("İlk parselini çizerek başlayabilirsin.")).toBeVisible();
  await expect(page.getByText("Bu çalışma alanı açılamadı.", { exact: true })).toHaveCount(0);
});
