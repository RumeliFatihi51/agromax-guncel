import {revealWorkspaceNavigation} from "./workspace-navigation";
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
});

test("plain-language summary opens recorded and archived parcel analysis", async ({ page }) => {
  const cookie = process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!;
  await page.context().addCookies(cookie.split("; ").map(pair => {
    const separator = pair.indexOf("=");
    return { name: pair.slice(0, separator), value: pair.slice(separator + 1), url: `http://127.0.0.1:${process.env.AGROMAX_E2E_PORT || "5182"}` };
  }));
  // Older demo reports omitted fieldChecks.
  await page.route("**/api/records/**/analysis", async route => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const payload = await response.json();
    if (payload.analysis) payload.analysis.report = {
      interpretation: { overview: "Eski kayıt açıklaması", findings: [] },
    };
    await route.fulfill({ response, json: payload });
  });
  await page.goto("/#overview");
  await expect(page.getByRole("heading", { name: "Belirgin bir düşüş görünmüyor." })).toBeVisible();
  await page.getByRole("button", { name: "Son gözleme bak" }).click();
  await expect(page.getByRole("heading", { name: "Tarlada ne değişti?" })).toBeVisible();
  await expect(page.locator(".analysis-story table").getByRole("row", { name: /^NDVI/ })).toBeVisible();
  await page.getByRole("button", { name: "Teknik ayrıntıları aç" }).click();
  await expect(page.getByRole("heading", { name: "EXPLICIT TEST PARCEL upgrade", exact: true })).toBeVisible();
  await expect(page.getByText("Eski kayıt açıklaması", { exact: true })).toBeVisible();
  await revealWorkspaceNavigation(page,"section");
  await page.getByRole("navigation", { name: "Bölüm sekmeleri" }).getByRole("button", { name: "Analiz geçmişi" }).click();
  await page.getByRole("button", { name: "Anlaşılır analizi aç" }).first().click();
  await expect(page).toHaveURL(/#field-insights\?.*analysis=f{32}/);
  await expect(page.getByRole("button", { name: "Son analize dön" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tarlada ne değişti?" })).toBeVisible();
});
