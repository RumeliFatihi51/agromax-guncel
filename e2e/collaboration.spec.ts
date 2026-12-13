import { expect, test } from "@playwright/test";
import { addDays } from "../commercial/field-learning/water-pilot";

test("the same frozen decision opens in field intelligence, twin, scenarios, research and Filiz", async ({ page, baseURL }, info) => {
  test.skip(process.env.AGROMAX_WATER_PILOT_BROWSER !== "true", "Uses a dedicated research fixture");
  const field = "8".repeat(32);
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair => {
    const index = pair.indexOf("=");
    return { name: pair.slice(0, index), value: pair.slice(index + 1), url: baseURL! };
  }));
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
  const issued = addDays(new Date().toISOString().slice(0, 10), -3);
  const result = await page.request.get("/api/v1/fields/" + field + "/learning/pilot?asOf=" + issued);
  expect(result.ok()).toBe(true);
  const { report } = await result.json();
  const id = report.id;
  await page.goto("/#overview");
  await page.locator(".season-home .agromax-context > summary").click();
  const journey = page.locator(".field-journey-home");
  await expect(journey.getByRole("button", { name: /Arazi hafızası/ })).toBeVisible();
  await expect(journey.getByRole("button", { name: /Tarla Zekâsı/ })).toBeVisible();
  await expect(journey.getByRole("button", { name: /Ortak tarla kararı/ })).toBeVisible();
  await journey.screenshot({ path: info.outputPath("field-journey.png") });
  await page.goto("/#temporal?field=" + field);
  await page.locator(".agromax-context-route > summary").click();
  await page.locator(".field-journey-strip").getByRole("button", { name: "Ortak tarla kararı" }).click();
  await expect(page).toHaveURL(new RegExp("#intelligence\\?field=" + field + "&metric=shared-decision"));
  await expect(page.locator("#shared-field-decision")).toHaveAttribute("open", "");
  const failures: string[] = [];
  page.on("pageerror", error => failures.push(error.message));
  for (const route of ["intelligence", "twin", "scenarios", "terra-brain", "assistant"]) {
    await page.goto("/#" + route + "?field=" + field + "&decision=" + id);
    const panel = page.locator("#shared-field-decision");
    await expect(panel.getByText("Sürüm ve hesap yeniden doğrulandı")).toBeVisible({ timeout: 12000 });
    await expect(panel.getByRole("columnheader", { name: "Alternatif − kayıtlı" })).toBeVisible();
    expect(await panel.evaluate(node => node.getBoundingClientRect().width <= innerWidth)).toBe(true);
    if (route !== "intelligence") continue;
    await panel.getByText("Gelecek yedi günde iki sulama zamanı dene").click();
    await panel.getByLabel("Denenecek ek su (mm)").fill("10");
    await panel.getByRole("button", { name: "Zamanları karşılaştır" }).click();
    await expect(panel.getByRole("rowheader", { name: "Ek sulama yok" })).toBeVisible();
    const download = page.waitForEvent("download");
    await panel.getByRole("button", { name: "Karar kaydını indir" }).click();
    expect((await download).suggestedFilename()).toBe("agromax-karar-" + id + ".json");
    await panel.screenshot({ path: info.outputPath("shared-decision.png") });
  }
  expect(failures).toEqual([]);
});
