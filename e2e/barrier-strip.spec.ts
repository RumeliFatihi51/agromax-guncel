import {revealWorkspaceNavigation} from "./workspace-navigation";
import { expect, test } from "@playwright/test";

test("manual barrier survives transfer, review, approval and export", async ({ page, baseURL, playwright }, info) => {
  const field = "e".repeat(32);
  const root = "/api/v1/fields/" + field + "/application-plans";
  const origin = baseURL!;
  await page.setViewportSize(info.project.name === "mobile" ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair => {
    const i = pair.indexOf("=");
    return { name: pair.slice(0, i), value: pair.slice(i + 1), url: origin };
  }));
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
  await page.goto("/#fields?field=" + field);
  await revealWorkspaceNavigation(page,"section");
  await page.getByRole("navigation", { name: "Bölüm sekmeleri" }).getByRole("button", { name: "Salgın ve Zararlı Radarı" }).click();
  await page.getByRole("button", { name: "Bariyer şeridi çiz" }).click();
  const editor = page.getByRole("region", { name: "Bariyer şeridi" });
  await editor.getByRole("button",{name:"Kuşbakışı"}).click();
  const map = editor.locator(".photoreal-terrain canvas");
  await expect(map).toBeVisible();
  await map.evaluate(element => element.scrollIntoView({block:"center"}));
  const viewport = (await map.boundingBox())!;
  for (const [x,y] of [[.42,.43],[.58,.43],[.58,.56],[.42,.56]]) {
    await page.mouse.click(viewport.x + x * viewport.width, viewport.y + y * viewport.height);
  }
  await expect(editor).toContainText("4 köşe");
  await editor.getByRole("button", { name: "Şeridi kapat" }).click();
  await expect(editor).toHaveText(/m²/);
  const config = await (await page.request.get(root)).json();
  await editor.getByLabel("Rapor tarihi").fill(config.today);
  await editor.getByLabel(/Uzman raporu/).fill("QA uzman saha raporu 116");
  await editor.getByLabel("Uygulama notu").fill("Çizilen şeridin sınırını saha raporuyla karşılaştır.");
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2);
  expect(await overflow()).toBe(false);
  await editor.screenshot({path:info.outputPath("bariyer-cizim.png")});

  const created = page.waitForResponse(r => r.url().endsWith(root) && r.request().method() === "POST");
  await editor.getByRole("button", { name: "2A’ya aktar ve onaya sun" }).click();
  const response = await created;
  expect(response.status(), await response.text()).toBe(201);
  const command = response.request().postDataJSON();
  const { row } = await response.json();
  const shape = row.plan.zones[0].region.geometry;
  expect(row.state).toBe("draft");
  expect(row.plan.kind).toBe("protection");
  expect(shape.coordinates[0].slice(0, -1)).toEqual(command.vertices);
  expect(row.plan.areaHa).toBeGreaterThan(0);
  expect(row.plan.areaHa).toBeLessThan(config.zones[0].areaM2 / 10000);
  const replay = await page.request.post(root, { data:command, headers:{ Origin:origin } });
  expect((await replay.json()).row.id).toBe(row.id);
  const outside = await page.request.post(root, {
    headers:{ Origin:origin }, data:{...command,mutation:"a".repeat(32),vertices:[[27.499,38.5],[27.5005,38.5],[27.5005,38.5007]]}
  });
  expect(outside.status()).toBe(422);
  const crossing = await page.request.post(root, {
    headers:{ Origin:origin }, data:{...command,mutation:"b".repeat(32),vertices:[command.vertices[0],command.vertices[2],command.vertices[1],command.vertices[3]]}
  });
  expect(crossing.status()).toBe(422);
  expect((await page.request.get(root+"/"+row.id+"/report")).status()).toBe(409);

  await expect(page).toHaveURL(new RegExp("plan="+row.id));
  await page.reload();
  const result = page.locator(".application-result");
  await expect(result).toContainText("Operatör onayı bekliyor");
  await expect(result.locator(".application-barrier-review .leaflet-overlay-pane path")).toHaveCount(2);
  await result.getByLabel(/İnceleyen kişi/).fill("Yetkili saha operatörü");
  await result.getByRole("checkbox").check();
  await result.getByRole("button", { name: "Planı onayla" }).click();
  await expect(result.getByRole("heading", { name: /Onaylandı/ })).toBeVisible();
  const exported = await page.request.get(root+"/"+row.id+"/report");
  expect(exported.ok()).toBe(true);
  expect((await exported.json()).features[0].geometry).toEqual(shape);
  await result.screenshot({path:info.outputPath("bariyer-onay.png")});

  const foreign = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { Origin: origin } });
  try {
    const login = await foreign.post("/api/login", { data: { email: "desktop@example.invalid", password: "browser-fixture-password-123" } });
    expect(login.ok()).toBe(true);
    expect((await foreign.get(root+"/"+row.id)).status()).toBe(404);
  } finally {
    await foreign.dispose();
  }
});
