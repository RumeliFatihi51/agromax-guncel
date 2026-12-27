import { expect, test } from "@playwright/test";

test("Farmer report", async ({ page, baseURL, playwright }, info) => {
  const field = "e".repeat(32);

  const origin = baseURL!;
  await page.setViewportSize(info.project.name === "mobile" ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair => {
    const i = pair.indexOf("=");
    return { name: pair.slice(0, i), value: pair.slice(i + 1), url: origin };
  }));
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
 await page.goto("/#field-insights?field="+field);
 const guide=page.locator(".farmer-guide");
 page.on("response",async r=>{if(r.url().includes("/guide"))console.log(r.status(),(await r.text().catch(()=>"")).slice(0,140))});
 await expect(guide.locator(".fg-grid > article")).toHaveCount(7,{timeout:25000});
 expect(await guide.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(2);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThan(2);
 const pdfResponse=page.waitForResponse(r=>r.url().includes("/guide/pdf?digest=")&&r.ok());
 await guide.getByRole("button",{name:"PDF önizleme"}).click();
 expect((await pdfResponse).ok()).toBe(true);
 await expect(guide.locator(".os27-pdf-preview iframe")).toBeVisible();
 await guide.getByRole("button",{name:"Önizlemeyi kapat"}).click();
 await expect(guide.locator(".os27-pdf-preview")).toHaveCount(0);
 const download=page.waitForEvent("download");
 await guide.getByText("Çiftçi raporu indir · PDF").click();
 expect((await (await download).suggestedFilename())).toMatch(/pdf$/);
});
