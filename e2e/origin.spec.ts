import { expect, test } from "@playwright/test";

test("origin workspace and anonymous QR rejection", async ({ page, baseURL, playwright }, info) => {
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
  await page.getByRole("button",{name:"Menşe Pasaportları & QR",exact:true}).first().click();
  await expect(page.locator(".origins")).toBeVisible();
  await expect(page.locator(".origins").getByText(/Satıcı olduğunuz/)).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath("origin.png"),fullPage:true});
  const foreign=await playwright.request.newContext({baseURL});
  try{
    const res=await foreign.get("/api/v1/origin/"+"e".repeat(32)+"/"+"0".repeat(64));
    expect(res.status()).toBe(404);
    expect(await res.text()).toContain("Doğrulanamadı");
  }finally{await foreign.dispose()}
});
