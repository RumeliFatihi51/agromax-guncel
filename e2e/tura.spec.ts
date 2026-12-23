import { expect, test } from "@playwright/test";

test("Active intelligence", async ({ page, baseURL, playwright }, info) => {
  const field = "e".repeat(32);

  const origin = baseURL!;
  await page.setViewportSize(info.project.name === "mobile" ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair => {
    const i = pair.indexOf("=");
    return { name: pair.slice(0, i), value: pair.slice(i + 1), url: origin };
  }));
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
  await page.goto("/#fields?field="+field);
  await page.locator(".workspace-center-menu summary:visible").first().click();
  await page.getByRole("button",{name:"Aktif Zekâ Merkezi",exact:true}).first().click();
 await expect(page.locator(".active-ai [role=status]")).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
});
