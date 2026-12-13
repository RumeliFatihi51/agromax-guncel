import { expect,test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { addDays } from "../commercial/field-learning/water-pilot";

const parcel="8".repeat(32);
const endpoint="/api/v1/fields/"+parcel+"/learning/zone-twins";
const today=new Date().toISOString().slice(0,10),tomorrow=addDays(today,1);
const left=addDays(today,-3),one=addDays(today,-2),two=addDays(today,-1);
const weather=(date:string)=>({date,et0Mm:5,effectiveRainMm:0,cropCoefficient:1,meanTempC:18});
async function workspace(page:Page,path:string,payload?:unknown) {
  const response=payload===undefined?await page.request.get(path):await page.request.post(path,{data:payload});
  expect(response.ok(),await response.text()).toBeTruthy();
  return response.json();
}
async function seed(page:Page,project:string) {
  const {fieldRevision}=await workspace(page,endpoint);
  const start=project==="desktop"?27.5011:27.5026;
  const name="Ekonomi "+project;
  const shape={type:"Polygon",coordinates:[[
    [start,41.25392],[start+.00072,41.25392],[start+.00072,41.25412],[start,41.25412],[start,41.25392],
  ]]};
  const {boundary}=await workspace(page,endpoint,{name,fieldRevision,boundary:{type:"drawn",shape}});
  const zone=endpoint+"/"+boundary.zone;
  const {season}=await workspace(page,zone+"/seasons",{boundary:boundary.id,sowing:addDays(today,-5),
    settings:{efficiency:.8,thresholdFraction:.5,baseTemperature:0}});
  const scope={boundary:boundary.id,season:season.id};
  const point=[start+.0004,41.25402];
  const save=(kind:string,data:object)=>workspace(page,zone+"/inputs",{...scope,kind,
    source:"İzole saha kabul verisi",method:"Sabit kaynaklı yazılım testi",observedOn:two,consent:true,...data});
  const moisture=(date:string,fraction:number)=>save("moisture",{value:{date,timing:"day_end",point,
    layers:[{topCm:0,bottomCm:100,fraction}]}});
  await save("soil",{value:{date:left,point,fieldCapacity:.30,wiltingPoint:.15,rootDepthCm:100}});
  await moisture(left,.214);
  await save("weather",{point,rows:[one,two].map(weather)});
  await save("irrigation",{rows:[one,two].map(date=>({date,grossMm:0}))});
  await moisture(two,.20);
  await save("forecast",{observedOn:today,rows:[today,tomorrow,addDays(today,2)].map(weather)});
  const reason=zone+"/reasoning";
  const {run}=await workspace(page,reason+"/runs",scope);
  const {handoff}=await workspace(page,reason+"/handoffs",{...scope,run:run.id,action:"compare_water_options",
    expected:run.resultDigest,reason:"Su giderini ve pompa saatini sınamak için."});
  return {name,zone,handoff,scope};
}

test("economics starts from the decision package, saves rates and reserves a feasible appointment",async({page,baseURL},info)=>{
  test.skip(process.env.AGROMAX_ZONE_ECONOMY_BROWSER!=="true","Requires the isolated economy browser fixture.");
  test.setTimeout(100000);
  const project=info.project.name;
  if(project==="mobile")await page.setViewportSize({width:390,height:844});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const split=pair.indexOf("=");
    return {name:pair.slice(0,split),value:pair.slice(split+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#intelligence?field="+parcel);
  const subject=await seed(page,project);
  const zone=page.locator(".zone-desk");
  await zone.locator(":scope > summary").click();
  const map=zone.getByRole("group",{name:"Bölge sınırları haritası"});
  await map.getByRole("button",{name:subject.name+" bölgesini aç",exact:true}).click();
  const region=zone.getByRole("region",{name:"Seçilen bölgenin dijital ikizi"});
  await region.getByRole("button",{name:"Neden analizi",exact:true}).click();
  const reason=region.locator(".reason-desk");
  await reason.getByRole("button",{name:"Karar paketi",exact:true}).click();
  await reason.getByRole("combobox",{name:"Kayıtlı kararlar",exact:true}).selectOption(subject.handoff.id);
  await reason.getByRole("button",{name:"Su ve maliyet planına geç"}).click();

  const economy=region.locator(".econ-desk");
  await expect(economy.getByText("Kanıt ve sınır doğrulandı",{exact:true})).toBeVisible();
  const nav=economy.getByRole("group",{name:"Ekonomi çalışma alanı"});
  await nav.getByRole("button",{name:"Tarifeler",exact:true}).click();
  await economy.getByRole("button",{name:"Tarife ekle",exact:true}).click();
  const tariff=economy.locator(".econ-editor");
  await tariff.getByRole("textbox",{name:"Tarife adı",exact:true}).fill("Tarife "+project);
  await tariff.getByRole("textbox",{name:"Fiyat kaynağı",exact:true}).fill("Yerel kabul fiyat belgesi");
  await tariff.getByLabel("Geçerlilik bitişi",{exact:true}).fill(addDays(today,12));
  for(const [name,value] of [
    [/Suyun birim fiyatı/,"2.5"],[/Elektriğin birim fiyatı/,"3.8"],[/İşçi saat ücreti/,"80"],[/Uygulamaya hazırlık bedeli/,"25"],
    [/Pompa gücü/,"2.5"],[/Pompa debisi/,"100"],[/Çalışan kişi sayısı/,"2"],[/Kurulum süresi/,"5"],
  ] as const)await tariff.getByRole("spinbutton",{name}).fill(value);
  await tariff.getByRole("textbox",{name:"Tarife notu",exact:true}).fill("Kutu testinde kullanılan fiyat belgesi.");
  await tariff.getByLabel(/Bu tarife ve kaynak bilgisi/).check();
  await tariff.getByRole("button",{name:"Tarifeyi kaydet",exact:true}).click();
  await expect(economy.getByText("Maliyet tarifesi kaydedildi.",{exact:true})).toBeVisible();
  await economy.getByRole("button",{name:"Karşılaştırmaya geç",exact:true}).click();
  const form=economy.getByRole("region",{name:"Planın sınırlarını belirle",exact:true});
  await form.getByRole("combobox",{name:"Plan süresi",exact:true}).selectOption("2");
  await form.getByRole("spinbutton",{name:/Kalan su/}).fill("500");
  await form.getByRole("spinbutton",{name:/Ayırdığın bütçe/}).fill("5000");
  await form.getByRole("textbox",{name:/Ortak pompanın kodu/}).fill("pompa-"+project);
  await form.getByRole("combobox",{name:"Çalışma günü",exact:true}).selectOption(tomorrow);
  await form.getByRole("button",{name:"Seçili güne ekle",exact:true}).click();
  await form.getByRole("spinbutton",{name:/Tek uygulama üst sınırı/}).fill("40");
  await form.getByRole("textbox",{name:/Denenecek sulama derinlikleri/}).fill("15 30");
  await form.getByRole("combobox",{name:"Mevcut plan uygulama günü",exact:true}).selectOption(tomorrow);
  await form.getByRole("button",{name:"Mevcut plan satırı ekle",exact:true}).click();
  await form.getByRole("button",{name:"Planları karşılaştır",exact:true}).click();

  const choices=economy.getByRole("region",{name:"Sulama kararının su ve bütçe etkisi",exact:true});
  await expect(choices).toBeVisible();
  await expect(choices.getByRole("button",{name:/Bölge planını 3D incele/})).toBeVisible();
  const chart=economy.getByRole("group",{name:"Kayıtlı tahmin · Gün sonu su açığı",exact:true});
  await expect(chart.getByRole("button").last()).toHaveCSS("display","grid");
  await choices.getByRole("button",{name:"Hesabı doğrula",exact:true}).click();
  await expect(economy.getByText("Aynı girdi sürümleri aynı sonucu üretti.",{exact:true})).toBeVisible();
  await economy.locator(".econ-result-grid").screenshot({path:info.outputPath("zone-economy-comparison.png")});
  const report=page.waitForEvent("download");
  await choices.getByRole("button",{name:"Günlük CSV",exact:true}).click();
  expect((await report).suggestedFilename()).toMatch(/^agromax-sulama-[a-f0-9]{32}\.csv$/);

  const calendar=economy.getByRole("region",{name:"Önerilen saha saatleri",exact:true});
  await calendar.getByRole("textbox",{name:/Takvim onay notu/}).fill("Bu pompayı yarın kullanmak için saat ayrıldı.");
  await calendar.getByRole("button",{name:"Saha takvimine al",exact:true}).click();
  await expect(economy.getByText("Doğrulanmış saatler saha takvimine alındı.",{exact:true})).toBeVisible();
  await expect(economy.getByRole("region",{name:"Plan ile gerçekleşen uygulama",exact:true})).toBeVisible();
  const ical=page.waitForEvent("download");
  await economy.getByRole("button",{name:"Takvimi indir (.ics)",exact:true}).click();
  expect((await ical).suggestedFilename()).toMatch(/\.ics$/);
  const profile=page.waitForEvent("download");
  await economy.getByRole("button",{name:"Ürün inceleme paketini indir",exact:true}).click();
  expect((await profile).suggestedFilename()).toMatch(/\.json$/);
  await economy.getByRole("button",{name:"Gider geçmişi",exact:true}).click();
  await expect(economy.getByRole("region",{name:"Bölgenin gider geçmişi",exact:true})).toBeVisible();
  await expect(economy.getByText("Bu dönemde gider tutarı girilmiş saha uygulaması bulunamadı.",{exact:true})).toBeVisible();
  await nav.getByRole("button",{name:"Arşiv",exact:true}).click();
  await economy.getByRole("button",{name:"Kayıtları incele",exact:true}).click();
  await expect(economy.getByText("Bu dönemde incelenebilecek kaydedilmiş sulama yok.",{exact:true})).toBeVisible();
  await expect(economy.getByRole("button",{name:"Model sınaması örneklerini indir",exact:true})).toBeDisabled();
  await zone.getByText("Parselin sulama takvimi",{exact:true}).click();
  await expect(zone.locator(".econ-field-calendar").getByText(subject.name,{exact:true})).toBeVisible();
  await zone.locator(".econ-field-calendar").getByRole("button",{name:"Saha kaydını aç",exact:true}).filter({visible:true}).last().click();
  await expect(economy.getByRole("region",{name:"Plan ile gerçekleşen uygulama",exact:true})).toBeVisible();

  const exact=await workspace(page,subject.zone+"/economics/runs?"+new URLSearchParams(subject.scope));
  await page.goto("/#field-studio?"+new URLSearchParams({field:parcel,view:"zone-cost",analysis:exact.items[0].id,
    zone:subject.zone.split("/").at(-1)!,region:subject.scope.boundary,season:subject.scope.season}));
  const studio=page.locator(".scene-live");
  const timeline=studio.locator('[aria-label="Bölge senaryosu"]');
  await expect(timeline.getByText("Bölgeye özgü arşiv koşumu")).toBeVisible();
  await timeline.getByRole("slider",{name:/Bölge senaryo günü/}).press("End");
  await expect(timeline.getByText(exact.items[0].dates.at(-1),{exact:false})).toBeVisible();
  await expect(timeline.getByText("Tahmini gider",{exact:true})).toBeVisible();
});
