import {revealWorkspaceNavigation} from "./workspace-navigation";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function login(page: Page, project: string) {
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
  await page.goto("/?account=existing");
  await page.getByLabel("E-posta adresiniz").fill(project + "@example.invalid");
  await page.getByLabel("Şifreniz", { exact: true }).fill("browser-fixture-password-123");
  await page.getByRole("button", { name: "Platforma giriş yap" }).click();
  await expect(page.locator(".season-home")).toBeVisible();
}

test("workspace navigation keeps the chosen field and exposes secondary tools", async ({ page }, info) => {
  await login(page, info.project.name);
  const home = page.locator(".season-home");
  await expect(home).toBeVisible();
  const fieldPicker = home.getByLabel("Ana sayfada gösterilen parsel");
  const field = await fieldPicker.inputValue();
  expect(field).toBeTruthy();

  const nav = page.getByRole("navigation", { name: "Ana gezinme" });
  await revealWorkspaceNavigation(page,"primary");
  await nav.getByRole("button", { name: "Tarlalar", exact: true }).click();
  const tabs = page.getByRole("navigation", { name: "Bölüm sekmeleri" });
  await revealWorkspaceNavigation(page,"section");
  const weather = tabs.getByRole("button", { name: "Hava durumu", exact: true });
  await expect(tabs.getByRole("button", { name: "Parseller", exact: true })).toHaveAttribute("aria-current", "page");
  await weather.click();
  await expect(page).toHaveURL(new RegExp("#weather.*" + field));
  await expect(page.locator(".agromax-subnav button[aria-current=page]")).toHaveText("Hava durumu");
  await expect(page.locator("main h1").first()).toBeVisible();

  await page.getByRole("button", { name: "Tüm araçlar" }).click();
  const directory = page.getByRole("dialog", { name: "Tüm araçlar" });
  await expect(directory.getByRole("searchbox")).toBeFocused();
  await directory.getByRole("searchbox").fill("terra brain");
  await directory.getByRole("button", { name: "Araştırma", exact: true }).click();
  await expect(page).toHaveURL(/#terra-brain/);
  await expect(directory).toHaveCount(0);
  await expect(page.locator("main h1")).toHaveText("Araştırma");

  await revealWorkspaceNavigation(page,"primary");
  await nav.getByRole("button", { name: "Dijital İkiz", exact: true }).click();
  if(await page.locator(".agromax-section-menu").isVisible()){
    await revealWorkspaceNavigation(page,"section");
    await tabs.getByRole("button",{name:"MRV",exact:true}).click();
  }else{
    await page.locator(".agromax-more-tabs summary").click();
    await page.locator(".agromax-more-tabs").getByRole("button",{name:"MRV",exact:true}).click();
  }
  await expect(page).toHaveURL(/#mrv/);
  await expect(page.locator(".agromax-subnav button[aria-current=page]").filter({hasText:"MRV"}))
    .toHaveAttribute("aria-current", "page");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)).toBe(true);
});

test("report status visual uses the same records as the archive", async ({ page }, info) => {
  await login(page, info.project.name);
  await page.goto("/#reports");
  const reports = page.locator(".report-file-list > li");
  await expect(reports).toHaveCount(1);
  await expect(page.locator(".report-archive-summary .decision-ring-shape")).toHaveText("1");
  const filter = page.getByLabel("Duruma göre göster");
  await filter.selectOption("completed");
  await expect(reports).toHaveCount(1);
  await reports.first().getByRole("button", { name: "Önizle" }).click();
  await expect(page.locator(".report-cover h2")).toBeVisible();
});
