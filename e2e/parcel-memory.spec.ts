import { expect, test } from "@playwright/test";

test("offline notes reach the same parcel on another device after reconnect", async ({ browser, page }, info) => {
  const origin = `http://127.0.0.1:${process.env.AGROMAX_E2E_PORT || "5182"}`;
  const cookies = process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair => {
    const index = pair.indexOf("=");
    return { name: pair.slice(0,index), value: pair.slice(index+1), url: origin };
  });
  const other = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  try {
    for (const context of [page.context(), other]) {
      await context.addCookies(cookies);
      await context.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    const memory = await other.newPage();
    const fieldFixture = await memory.request.post(origin + "/api/records", { data: {
      kind: "field", name: "Trakya çevrimdışı deneme parseli · " + info.project.name,
      crop: "Kışlık buğday",
      geometry: { type: "Polygon", coordinates: [[
        [27.525,41.1],[27.526,41.1],[27.526,41.101],[27.525,41.101],[27.525,41.1],
      ]] },
    } });
    expect(fieldFixture.status(),await fieldFixture.text()).toBe(201);
    const {id:fieldId} = await fieldFixture.json();
    const note = "Saha kaydı · Kuzey sınırında toprak yüzeyi kontrol edildi · " + info.project.name;
    const irrigationNote = "Test kaydı · Damla sulama · " + info.project.name;
    const irrigationText = "120 m³ · Uygulandı · " + irrigationNote;
    const season = await memory.request.post(origin + "/api/v1/records/season", {
      data: { fieldId, name: "Kışlık buğday · test sezonu", crop: "wheat", sowingDate: "2026-10-01", harvestDate: "2027-07-01", countryCode: "TR" },
    });
    expect(season.status()).toBe(201);
    const irrigation = await memory.request.post(origin + "/api/v1/records/irrigation", {
      data: { fieldId, date: "2026-10-19", volumeM3: 120, method: "drip", state: "applied", notes: irrigationNote },
    });
    expect(irrigation.status()).toBe(201);
    await memory.goto(origin + "/#temporal?field=" + fieldId);
    const ledger = memory.getByRole("region", { name: "Tarlanın kayıt defteri" });
    await expect(ledger).toBeVisible();

    await page.goto(origin + "/#access?field=" + fieldId);
    await page.getByLabel("Çevrimdışı parsel").selectOption(fieldId);
    await page.getByRole("button", { name: "Bu cihazda sakla" }).click();
    await expect(page.getByText("Çevrimdışı parsel kopyası bu tarayıcıda hazır.")).toBeVisible();
    await page.context().setOffline(true);
    await page.goto(origin + "/agromax-offline.html");
    await page.getByLabel("Tarih", { exact: true }).fill("2026-11-24");
    await page.getByLabel("Gözlem", { exact: true }).fill(note);
    await page.getByRole("button", { name: "Taslağı bu cihazda kaydet" }).click();
    await expect(page.getByText("1 eşitlenmemiş saha notu")).toBeVisible();
    const draft = await page.evaluate(() => JSON.parse(localStorage.getItem("agromax-offline-v1")!).drafts[0]);
    await expect(ledger.getByText(note, { exact:true })).toHaveCount(0);
    if (info.project.name === "mobile") await page.screenshot({ path: "data/phase2-offline-mobile.png" });

    await page.context().setOffline(false);
    await expect(page).toHaveURL(/resume=offline#access/);
    await expect(page.getByText(/^(Çevrimdışı saha notları eşitlendi|Saha notları değerlendirme kayıtlarına eşitlendi)\.$/).first()).toBeVisible();
    await memory.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(ledger.getByText(note, { exact:true })).toBeVisible();
    const row = ledger.locator("li").filter({ hasText: note });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Çevrimdışı saha notu");
    await expect(row).toContainText("Güncel sınır");
    await ledger.getByLabel("Sezon", { exact:true }).selectOption((await season.json()).id);
    await expect(ledger.getByText(irrigationText, { exact:true })).toBeVisible();
    await ledger.getByLabel("Kayıt türü").selectOption("evaluation");
    await expect(ledger.getByText(irrigationText, { exact:true })).toHaveCount(0);
    await ledger.getByLabel("Kayıt türü").selectOption("");
    const response = await memory.request.get(origin + "/api/v1/fields/" + fieldId + "/memory");
    expect(response.ok()).toBe(true);
    const { records }: { records: { id: string; data: { observation?: string }; fieldContext: { geometryHash: string } }[] } = await response.json();
    const matched = records.filter(record => record.data.observation === note);
    expect(matched).toHaveLength(1);
    expect(matched[0].fieldContext.geometryHash).toMatch(/^[a-f0-9]{64}$/);
    const earlier = await memory.request.get(origin + "/api/v1/fields/" + fieldId + "/memory?before=" + matched[0].id);
    expect(earlier.ok()).toBe(true);
    expect((await earlier.json()).records).toEqual(expect.arrayContaining([expect.objectContaining({ id: (await irrigation.json()).id })]));
    const replay = await memory.request.post(origin + "/api/v1/offline/field-notes", {
      data: {fieldId, draftId: draft.draftId, date: draft.date, observation: draft.observation, fieldVersion: draft.fieldVersion, geometryHash: draft.geometryHash},
    });
    expect(replay.status()).toBe(201);
    const replayed = await (await memory.request.get(origin + "/api/v1/records/evaluation?fieldId=" + fieldId)).json();
    expect(replayed.records.filter((record: { data: { observation: string } }) => record.data.observation === note)).toHaveLength(1);
    expect((await memory.request.get(origin + "/api/v1/fields/" + "a".repeat(32) + "/memory")).status()).toBe(404);
    expect((await memory.request.get(origin + "/api/v1/fields/" + fieldId + "/memory?before=" + "a".repeat(32))).status()).toBe(404);
    if (info.project.name === "desktop") {
      await memory.screenshot({ path: "data/phase2-shared-memory-desktop.png" });
    }

    // Keep the web workspace online while a second deferred note encounters a changed parcel.
    const disputed = "Saha kaydı · Parsel sürümü teyidi bekliyor · " + info.project.name;
    await page.context().setOffline(true);
    await page.goto(origin + "/agromax-offline.html");
    await page.getByLabel("Tarih", { exact: true }).fill("2026-11-25");
    await page.getByLabel("Gözlem", { exact: true }).fill(disputed);
    await page.getByRole("button", { name: "Taslağı bu cihazda kaydet" }).click();
    const fieldResponse = await memory.request.get(origin + "/api/platform/fields/" + fieldId);
    const { context: { field } } = await fieldResponse.json();
    const west = field.geometry.coordinates[0][0][0];
    const geometry = {
      type: "Polygon",
      coordinates: field.geometry.coordinates.map((ring: number[][]) =>
        ring.map(([longitude, latitude]) => [longitude > west ? longitude + 0.00005 : longitude, latitude])),
    };
    const update = await memory.request.patch(origin + "/api/records/" + fieldId, {
      data: { version: field.version || 1, name: "Trakya deneme parseli · " + info.project.name, geometry },
    });
    expect(update.status()).toBe(200);
    await page.context().setOffline(false);
    await expect(page).toHaveURL(/resume=offline#access/);
    const conflict = page.locator(".business-fact").filter({ has: page.getByRole("heading", { name: "Parsel sürümü değişti" }) });
    await expect(conflict).toBeVisible();
    expect(await conflict.getByText(/^Taslağın sınır özeti/).textContent()).not.toContain(
      (await conflict.getByText(/^Güncel sınır özeti/).textContent())!.split(" · ")[1],
    );
    await expect(page.getByText(disputed, { exact:true })).toBeVisible();
    if (info.project.name === "desktop") await page.screenshot({ path: "data/phase2-conflict-desktop.png", fullPage: true });
    await page.getByRole("button", { name: "Güncel parsel sürümüyle kaydet" }).click();
    await expect(page.getByText("Saha notları değerlendirme kayıtlarına eşitlendi.")).toBeVisible();
    await memory.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(ledger.getByText(disputed, { exact:true })).toBeVisible();
  } finally { await other.close(); }
});
