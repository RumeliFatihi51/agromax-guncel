import { expect, test } from "@playwright/test";

test("parcel learning panel saves and opens a real assessment", async ({page,baseURL})=>{
  const cookies=process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");
    return {name:pair.slice(0,i),value:pair.slice(i+1),url:baseURL!};
  });
  await page.context().addCookies(cookies);
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#intelligence?field="+"e".repeat(32));
  const panel=page.getByRole("region",{name:"Öğrenen Tarla Zekâsı"});
  await expect(panel).toBeVisible();
  const response=page.waitForResponse(r=>r.url().endsWith("/learning/assess") && r.request().method()==="POST");
  await panel.getByRole("button",{name:"Yeniden değerlendir"}).click();
  expect((await response).status()).toBe(200);
  await expect(panel.getByRole("heading",{name:"Yeni gözlem gerekli"})).toBeVisible();
  await panel.getByText("Önceki değerlendirmeler",{exact:true}).click();
  await panel.getByRole("button",{name:/Yeni gözlem gerekli/}).first().click();
  await expect(panel.getByRole("button",{name:"Güncel değerlendirmeye dön"})).toBeVisible();
  await panel.getByRole("button",{name:"Güncel değerlendirmeye dön"}).click();
  await panel.getByText("Kanıtları ve sınırları incele",{exact:true}).click();
  await expect(panel.getByText(/parsel ortalamasını kullanır/)).toBeVisible();
  await panel.getByText("Bölge modelinin bağımsız sınaması",{exact:true}).click();
  await expect(panel.getByText("Yeterli bağımsız saha verisi birikmedi",{exact:true})).toBeVisible();
  await panel.getByText("Model deneyleri ve doğrulama",{exact:true}).click();
  await expect(panel.getByText("Bağımsız doğrulama için veri birikiyor",{exact:true})).toBeVisible();
  await expect(panel.getByText(/Eğitimde 0 kayıt/)).toBeVisible();
  await panel.getByText("İleriye dönük model sınaması",{exact:true}).click();
  await expect(panel.getByText("Bu işletmede henüz bir ileriye dönük model sınaması başlatılmadı.",{exact:true})).toBeVisible();
});

test("renders a saved spatial region and records the paired ground observation",async ({page,baseURL},info)=>{
  test.skip(process.env.AGROMAX_SPATIAL_BROWSER!=="true","Requires the isolated supplementary spatial fixture.");
  const cookies=process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const separator=pair.indexOf("=");
    return {name:pair.slice(0,separator),value:pair.slice(separator+1),url:baseURL!};
  });
  await page.context().addCookies(cookies);
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#intelligence?field="+"6".repeat(32));
  const panel=page.getByRole("region",{name:"Öğrenen Tarla Zekâsı"});
  await panel.getByText("Parsel içi değişim · 1 bölge",{exact:true}).click();
  await expect(panel.getByRole("img",{name:"Kayıtlı parsel sınırı ve gerileme bölgeleri"})).toBeVisible();
  await panel.getByText("Bölgenin geçmişi ve kontrol önceliği",{exact:true}).click();
  await expect(panel.getByText("İlk kontrol bu bölgede",{exact:true})).toBeVisible();
  await expect(panel.getByRole("button",{name:"Kayıtlı uydu geçmişini tara"})).toBeVisible();
  if (info.project.name==="desktop") {
    await panel.getByRole("button",{name:"Kayıtlı uydu geçmişini tara"}).click();
    await expect(panel.getByText(/1 arşiv tarihi kuyruğa alındı/)).toBeVisible();
  }
  await expect(panel.getByText(/Karşılaştırma noktası .* NDVI farkı/)).toBeVisible();
  await panel.locator("#learning-spatial-evidence summary").filter({hasText:/^Eşli saha ölçümü$/}).click();
  await panel.getByLabel("Ölçüm türü").selectOption("soil_moisture");
  if (info.project.name==="mobile") await panel.getByLabel("Ölçüm tarihi").fill(new Date(Date.now()-86400000).toISOString().slice(0,10));
  await panel.getByLabel("Hedef nokta (%)").fill(info.project.name==="mobile" ? "22" : "21");
  await panel.getByLabel("Karşılaştırma noktası (%)").fill("29");
  await panel.getByLabel("İki nokta için aynı derinlik (cm)").fill("25");
  await panel.getByLabel("İki noktada kullanılan yöntem veya cihaz").fill("İzole test cihazı");
  const checked=page.waitForResponse(response=>response.url().endsWith("/learning/spatial-measurements") && response.request().method()==="POST");
  await panel.getByRole("button",{name:"Ölçümü kaydet"}).click();
  expect((await checked).status()).toBe(201);
  await expect(panel.getByText("Eşli saha ölçümü kaydedildi.",{exact:true})).toBeVisible();
  await expect(panel.getByText(/Hacimsel nem · 25 cm.*yüzde puan/).first()).toBeVisible();
  await panel.getByText("Kanıtlar ve karar değişiklikleri",{exact:true}).click();
  const local=panel.locator(".learning-hypotheses li").filter({hasText:"Hedef noktanın daha kuru olması"});
  await expect(local.getByText("Destekleniyor",{exact:true})).toBeVisible();
  await panel.getByLabel("Kanıt sürümü").selectOption("1");
  await expect(local.getByText("Belirsiz",{exact:true})).toBeVisible();
  await panel.getByLabel("Kanıt sürümü").selectOption("");
  await expect(local.getByText("Destekleniyor",{exact:true})).toBeVisible();
  const route="/api/v1/fields/"+"6".repeat(32)+"/learning";
  const spatial=await page.evaluate(async url=>(await (await fetch(url)).json()).spatial,route);
  const area=spatial.result.regions[0];
  const day=new Date(Date.now()-86400000).toISOString().slice(0,10);
  const csv=["pair,site,captured_at,longitude,latitude,vegetated,inspected",
    ...Array.from({length:3},(_,i)=>[
      ["p"+i,"target",day+"T09:0"+i+":00Z",...area.point,6,20].join(","),
      ["p"+i,"reference",day+"T10:0"+i+":00Z",...area.comparison.point,14,20].join(","),
    ]).flat()].join("\n");
  await panel.getByText("Saha sayımlarını dosyadan incele",{exact:true}).click();
  const survey=panel.locator(".paired-survey");
  await survey.getByLabel("Saha sayımı CSV dosyası").setInputFiles({name:"izole-sayim.csv",mimeType:"text/csv",buffer:Buffer.from(csv)});
  await survey.getByLabel("Kaynak adı",{exact:true}).fill("İzole sayım "+info.project.name);
  await survey.getByLabel("Yöntem ve sürümü").fill("Nokta sayımı v1");
  await survey.getByLabel("Ölçüm cihazı veya araç").fill("Fotoğraf kareleri");
  await survey.getByLabel("Saha kaydı referansı").fill("Kontrollü tarayıcı ölçümü");
  await survey.getByLabel("Sayım kayıtlarını kullanma iznim var.").check();
  await survey.getByRole("button",{name:"Sayım dosyasını kontrol et"}).click();
  await expect(survey.getByText(/3 eşli sayım/)).toBeVisible();
  await survey.getByRole("button",{name:"Sayımı incelemeye gönder"}).click();
  await survey.getByRole("button",{name:"İzole sayım "+info.project.name}).click();
  await expect(survey.getByRole("region",{name:"Saha sayımı inceleme kaydı"})).toBeVisible();
  await expect(survey.getByRole("button",{name:"İnceleme kararını kaydet"})).toHaveCount(0);
});
