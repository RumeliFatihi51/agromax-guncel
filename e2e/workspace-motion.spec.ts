import {revealWorkspaceNavigation} from "./workspace-navigation";
import { expect, test } from "@playwright/test";

test("module motion matches preferences and the Filiz guide fits and opens its sources", async ({ page, baseURL }) => {
  const cookies = process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(entry => {
    const index = entry.indexOf("=");
    return { name: entry.slice(0, index), value: entry.slice(index + 1), url: baseURL! };
  });
  await page.context().addCookies(cookies);
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/#overview");
  const cut = page.locator(".workspace-light-cut");
  await expect(cut).toHaveCSS("animation-name", "workspace-cut-light");
  await revealWorkspaceNavigation(page,"primary");
  await page.getByRole("navigation", { name: "Ana gezinme" }).getByRole("button", { name: "Filiz" }).click();
  await expect(cut).toHaveAttribute("data-route", "assistant");
  const filiz = page.locator(".filiz-ai-console");
  await expect(filiz.getByRole("heading", { name: "Filiz AI", exact: true })).toBeVisible();
  await expect(filiz.locator(".filiz-composer")).toBeVisible();
  await expect(filiz.locator(".filiz-record-rail")).toBeVisible();
  await expect.poll(async () => {
    const composer = await filiz.locator(".filiz-composer").boundingBox();
    const rail = await filiz.locator(".filiz-record-rail").boundingBox();
    return !!(composer && rail && (composer.x + composer.width <= rail.x + 1 || composer.y + composer.height <= rail.y + 1));
  }).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)).toBe(true);
  await filiz.getByRole("button", { name: "Kayıt özetini göster" }).click();
  await expect(filiz.getByRole("heading", { name: "Kayıtlardan seçilen bulgular" })).toBeVisible();
  await filiz.getByRole("button", { name: "Kaynaklarda ara" }).click();
  const search = page.getByRole("searchbox", { name: "Parsel kaynaklarında ara" });
  await expect(search).toBeFocused();
  await search.fill("eşleşmeyecek-kaynak-123");
  await expect(filiz.getByText("Aramana uyan kaynak yok.")).toBeVisible();
  await search.clear();
  await expect(filiz.locator(".filiz-source-list .business-fact").first()).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(cut).toHaveCSS("animation-name", "none");
  await expect(filiz.locator("[data-motion-reveal]")).toHaveCSS("animation-name", "none");
});
