import { expect, type Page } from "@playwright/test";

export async function openWorkspaceTool(page: Page, name: string) {
  await page.getByRole("button", { name: "Tüm araçlar", exact: true }).click();
  const catalog = page.getByRole("dialog", { name: "Tüm araçlar" });
  await catalog.getByRole("searchbox").fill(name);
  await catalog.getByRole("button", { name, exact: true }).click();
  await expect(catalog).toBeHidden();
}

// 2027 navigation uses real dropdowns on narrow workspaces.
export async function revealWorkspaceNavigation(page: Page, section: "primary"|"section") {
  const button=page.locator(section==="primary"?".agromax-primary-menu":".agromax-section-menu");
  await page.locator(section==="primary"?".season-home-nav":".agromax-subnav").waitFor({state:"attached"});
  if(await button.isVisible() && await button.getAttribute("aria-expanded")!=="true")await button.click();
}

