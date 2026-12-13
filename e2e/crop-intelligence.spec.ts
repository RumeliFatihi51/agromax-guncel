import { expect, test } from "@playwright/test";
import { seedCropFixture } from "./crop-intelligence-fixture";

test("new crop water balance flows from Architect to scenarios, scout calendar and Filiz", async ({ page, baseURL }, info) => {
  test.skip(process.env.AGROMAX_CROP_BROWSER !== "true", "Requires the explicitly isolated crop fixture.");
  test.setTimeout(100_000);
  if (info.project.name === "mobile") await page.setViewportSize({ width: 390, height: 844 });
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair => {
    const separator = pair.indexOf("=");
    return { name: pair.slice(0, separator), value: pair.slice(separator + 1), url: baseURL! };
  }));
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
  const subject = await seedCropFixture(page.request, info.project.name);
  const visitedSvg: string[] = [];
  page.on("pageerror", error => visitedSvg.push(error.message));
  await page.goto(subject.path);
  const zone = page.getByRole("region", { name: "Seçilen bölgenin dijital ikizi" });
  await expect(zone.getByRole("button", { name: "Ürün araştırması" })).toHaveAttribute("aria-pressed", "true");
  const crop = zone.locator(".crop-research-shell");
  await expect(crop.getByRole("heading", { name: "Dane mısır", exact: true })).toBeVisible();
  await expect(crop.getByRole("heading", { name: "Toprak nemini sahada kontrol et" })).toBeVisible();
  await page.locator(".filiz-companion-trigger").click();
  const assistant = page.locator(".filiz-companion-panel");
  await expect(assistant.getByText("Toprak nemini sahada kontrol et", { exact: true })).toBeVisible();
  await expect(assistant.getByText(/^zone-assessment:/)).toBeVisible();
  await assistant.getByRole("button", { name: "Filiz panelini kapat" }).click();
  await expect(crop.getByRole("heading", { name: "Saha kayıtlarının kapsamı" })).toBeVisible();
  await expect(crop.getByText("4 gün sulama yapılmadığı kayıtlı", { exact: false })).toBeVisible();
  await crop.getByText("Son 14 günün kaynakları", { exact: true }).click();
  await expect(crop.getByRole("table").getByRole("button", { name: "0 mm" }).first()).toBeVisible();
  await crop.getByText("Son 14 günün kaynakları", { exact: true }).click();
  await crop.getByText("Sezon boyunca su tüketimi katsayısı",{exact:true}).click();
  await expect(crop.getByRole("img",{name:"Bitki büyüme evrelerinde değişen Kc"})).toBeVisible();
  await crop.getByRole("slider",{name:"Ekimden sonra seçilen gün"}).press("End");
  await expect(crop.getByRole("slider",{name:"Ekimden sonra seçilen gün"})).toHaveAttribute("aria-valuetext",/Kc 0,35/);
  await crop.getByText("Sezon boyunca su tüketimi katsayısı",{exact:true}).click();
  await crop.locator(".crop-summary-head").screenshot({ path: info.outputPath("crop-profile.png") });

  const compare = crop.getByRole("heading", { name: "İki sulama seçeneğini dene", exact: true }).locator("../..").locator("..");
  await compare.getByRole("group", { name: "B · Alternatif" }).getByRole("button", { name: "Gün ekle" }).click();
  await compare.getByRole("group", { name: "B · Alternatif" }).getByLabel("Sulama (mm)").fill("15");
  await compare.getByText("Su ve hazırlık fiyatları", { exact: true }).click();
  await compare.getByLabel("Su (TL/m³)").fill("2.5");
  await compare.getByLabel("Hazırlık (TL/ziyaret)").fill("18");
  await compare.getByText("Su ve bütçe sınırlarıyla seçenek ara", { exact: true }).click();
  await compare.getByLabel("Uygun günlere alternatif sulama planı hesapla").check();
  await compare.getByLabel("Kullanılabilir su (m³)").fill("250");
  await compare.getByLabel("En çok gider (TL)").fill("750");
  await compare.getByRole("button", { name: "Planları karşılaştır", exact: true }).click();
  const results = compare.locator(".crop-results");
  await expect(results.getByRole("img", { name: "İki sulama planının günlük su açığı" })).toBeVisible();
  await expect(results.getByRole("heading", { name: "Sınırlar içinde kalan seçenekler" })).toBeVisible();
  await results.screenshot({ path: info.outputPath("crop-scenarios.png") });
  await compare.getByRole("button", { name: "Karşılaştırmayı ve girdileri sakla" }).click();
  await expect(compare.getByRole("status")).toContainText("Karşılaştırma arşive alındı.");
  await crop.getByText("Kaydedilen sulama karşılaştırmaları").click();
  await crop.getByRole("combobox", { name: "Karşılaştırma", exact: true }).selectOption({ index: 1 });
  await expect(crop.getByText("Kayıtlı saha durumu ve hava girdileriyle yeniden hesaplandı.")).toBeVisible();

  await crop.getByText("Saha takvimine kontrol ekle").click();
  await crop.getByRole("button", { name: "Nem kontrolü görevini kaydet" }).click();
  await expect(crop.getByText("Saha kontrolü kaydedildi.", { exact: false })).toBeVisible();
  await crop.getByRole("button", { name: "Saha takvimini aç" }).click();
  await expect(page.getByText(subject.label + " · Kök bölgesi nem kontrolü")).toBeVisible();
  await page.locator(".fw-task-entry").filter({ hasText: subject.label }).getByRole("button", { name: "Nem kontrolünün saha kanıtı" }).click();
  await expect(zone.getByRole("button", { name: "Ürün araştırması" })).toHaveAttribute("aria-pressed", "true");

  for (const route of ["twin", "scenarios", "economics", "assistant", "field-insights", "field-studio", "satellite", "reports", "mrv"]) {
    await page.goto("/#" + route + "?field=" + subject.field.id);
    const card = page.getByRole("complementary", { name: "Tarla Zekâsı ürün özeti" });
    await expect(card).toContainText(subject.field.name);
    await expect(card).toContainText("hesaplanan kök su açığı");
  }
  await page.goto("/#overview?field="+subject.field.id);
  await page.getByText("Tarlalarımda su ve saha kontrolü",{exact:true}).click();
  const portfolio=page.locator(".crop-portfolio");
  await expect(portfolio.getByText(subject.field.name+" · "+subject.label)).toBeVisible();
  await portfolio.getByRole("button",{name:"Parseller",exact:true}).click();
  await expect(portfolio.getByText(subject.field.name,{exact:true})).toBeVisible();
  const facts = await page.request.get("/api/v1/assistant/facts?locale=tr&fieldId=" + subject.field.id);
  expect(facts.ok()).toBeTruthy();
  expect((await facts.json()).facts.some((item: { id: string }) => item.id === "crop-zone-" + subject.zone)).toBe(true);
  expect(visitedSvg).toEqual([]);
});

test("an administrator can archive a real empty independent report with all three horizons still held back", async ({ page, baseURL }, info) => {
  test.skip(process.env.AGROMAX_CROP_BROWSER !== "true" || info.project.name !== "desktop", "Desktop research acceptance.");
  test.setTimeout(70_000);
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair => {
    const separator = pair.indexOf("=");
    return { name: pair.slice(0, separator), value: pair.slice(separator + 1), url: baseURL! };
  }));
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
  const subject = await seedCropFixture(page.request, "sınama arşivi");
  const protocolTitle = "Farklı parsellerde ileriye dönük saha sınaması";
  await page.goto("/#intelligence?field=" + subject.field.id + "&metric=crop-profile");
  const research = page.locator("#crop-profile-desk");
  await expect(research.getByRole("heading", { name: "Ürün profilleri ve bağımsız sınama" })).toBeVisible();
  await research.getByText("Yeni bağımsız sınama protokolü", { exact: true }).click();
  const form = research.locator("form").first();
  await form.getByLabel("Araştırma adı").fill(protocolTitle);
  await form.getByLabel("Uzman / inceleme sorumlusu").fill("Yerel kabul araştırmacısı");
  await form.getByLabel("Son kalibrasyon günü").fill(String(Number(subject.today.slice(0, 4)) - 1) + "-12-31");
  await form.getByLabel("İleri sınama başlangıcı").fill(subject.tomorrow);
  await form.getByLabel("İleri sınama bitişi").fill(String(Number(subject.today.slice(0, 4)) + 1) + "-12-25");
  await form.getByLabel("Örnekleme protokolünün adı").fill("Üç sabit istasyonda gün sonu tam profil");
  await form.getByLabel("Bölge, toprak ve yetiştirme kapsamı").fill("İzole yazılım kabulüne ait test çiftliği");
  for (const [field, value] of [["mae", "6"], ["bias", "2"], ["improve", "12"], ["regress", "1.5"]])
    await form.locator(`input[name="${field}"]`).fill(value!);
  await form.locator("input[type=checkbox]").check();
  await form.getByRole("button", { name: "Araştırma protokolünü kilitle" }).click();
  await expect(research.getByRole("heading", { name: protocolTitle })).toBeVisible();
  const studyPanel = research.getByRole("heading", { name: protocolTitle }).locator("../../..");
  await studyPanel.getByRole("button", { name: "Kalibrasyonu dene ve dondur" }).click();
  await expect(studyPanel.getByRole("status").filter({hasText:"Kalibrasyon ölçümü yetersiz"})).toBeVisible();
  await expect(studyPanel.getByText("En az 50 eşleşme gerekli")).toBeVisible();
  await studyPanel.getByRole("button", { name: "Tarihli raporu sakla" }).click();
  await expect(studyPanel.getByText("Rapor arşive alındı", { exact: false })).toBeVisible();
  await studyPanel.getByText("Arşiv ve uzman kararları").click();
  await studyPanel.getByLabel("Saklanan rapor").selectOption({ index: 1 });
  const decision = studyPanel.getByLabel("Uzman kararı");
  await expect(decision.locator("option[value=endorse_research]")).toHaveAttribute("disabled", "");
  const download = page.waitForEvent("download");
  await studyPanel.getByRole("button", { name: "CSV", exact: true }).click();
  expect((await download).suggestedFilename()).toContain("agromax-urun-sinamasi");
  await studyPanel.getByText("Raporun tahmin ve gözlem kanıtı").click();
  await expect(studyPanel.getByText("Bu sürüme bağlı saha örneği yok.")).toBeVisible();
});
