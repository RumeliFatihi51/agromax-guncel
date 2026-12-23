import { expect, test } from "@playwright/test";

test("macro live suppression, rehearsal, shocks and briefing", async ({ page, baseURL, playwright }, info) => {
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
  await page.getByRole("button",{name:"Makro Gıda & Kuraklık Merkezi",exact:true}).first().click();
  const desk=page.locator(".mc");
  await expect(desk.getByText("Yeterli örneklem yok")).toBeVisible();
  await desk.getByText("Prova",{exact:true}).click();
  await expect(desk.locator(".mc-band")).toHaveCount(4);
  await desk.getByText(/−%30 yağış/).click();
  await desk.getByRole("button",{name:"Senaryoyu çalıştır",exact:true}).click();
  await expect(desk.locator(".mc-band")).toHaveCount(4);
  for(const mode of ["İl","Ülke","Havza"]){
    await desk.getByRole("button",{name:mode,exact:true}).click();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  }
  await page.screenshot({path:info.outputPath("macro.png"),fullPage:true});
  for(const label of ["JSON","PDF indir"]){
    const download=page.waitForEvent("download");
    await desk.getByText(label,{exact:true}).click();
    const file=await download;
    const path=info.outputPath(file.suggestedFilename());
    await file.saveAs(path);
    const bytes=await (await import("node:fs/promises")).readFile(path);
    if(label==="JSON"){
      const packet=JSON.parse(bytes.toString());
      expect(packet.result.available).toBe(24000000);
      expect(packet.source).toContain("PROVA");
      expect(packet.result.gap).toBeGreaterThan(0);
    }else expect(bytes.subarray(0,4).toString()).toBe("%PDF");
  }
  await desk.getByText("Rızalı ağ",{exact:true}).click();
  await expect(desk.getByText("Yeterli örneklem yok")).toBeVisible();
  await expect(desk.locator(".mc-band")).toHaveCount(0);
});

