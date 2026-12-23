import { expect, type Page } from "@playwright/test";

export async function openWorkspaceTool(page: Page, name: string) {
  await page.getByRole("button", { name: "Tüm araçlar", exact: true }).click();
  const catalog = page.getByRole("dialog", { name: "Tüm araçlar" });
  await catalog.getByRole("searchbox").fill(name);
  await catalog.getByRole("button", { name, exact: true }).click();
  await expect(catalog).toBeHidden();
}
