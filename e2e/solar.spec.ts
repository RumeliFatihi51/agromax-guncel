import { expect, test } from "@playwright/test";

test("solar plan to 2A and 2C", async ({ page, baseURL, playwright }, info) => {
  const field = "e".repeat(32);
  const root = "/api/v1/fields/" + field + "/application-plans";
  const origin = baseURL!;
  await page.setViewportSize(info.project.name === "mobile" ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair => {
    const i = pair.indexOf("=");
    return { name: pair.slice(0, i), value: pair.slice(i + 1), url: origin };
  }));
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
  await page.goto("/#solar?field="+field);
  await expect(page.locator(".sol-gain")).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath("solar.png"),fullPage:true});
  const saved=page.waitForResponse(r=>r.url().endsWith(root)&&r.request().method()==="POST");
  await page.getByText("2A taslağı oluştur").click();
  const res=await saved;
  expect(res.status(),await res.text()).toBe(201);
  const {row}=await res.json();
  expect(row.plan.solar.hours.length).toBeGreaterThan(0);
  expect(row.plan.costMinor).toBeLessThanOrEqual(100*row.plan.solar.standard+.01);
  await expect(page.getByText(/Pompa takvimi · saha/)).toBeVisible();
  await page.getByText("2C maliyet kıyası").click();
  await expect(page.getByText(/Planlanan pompa gideri/)).toBeVisible();
  const data=res.request().postDataJSON();
  const replay=await page.request.post(root,{headers:{Origin:origin},data});
  expect((await replay.json()).row.id).toBe(row.id);
  data.settings.reserve=data.settings.initial;
  data.settings.recharge=0;
  data.mutation="f".repeat(32);
  expect((await page.request.post(root,{headers:{Origin:origin},data})).status()).toBe(422);
  const foreign = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { Origin: origin } });
  try {
    const login = await foreign.post("/api/login", { data: { email: "desktop@example.invalid", password: "browser-fixture-password-123" } });
    expect(login.ok()).toBe(true);
    expect((await foreign.get(root+"/"+row.id)).status()).toBe(404);
  } finally {
    await foreign.dispose();
  }
});
