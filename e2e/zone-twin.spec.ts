import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { addDays } from "../commercial/field-learning/water-pilot";

const field="8".repeat(32);
const api="/api/v1/fields/"+field+"/learning/zone-twins";
const day=new Date().toISOString().slice(0,10);
const sowing=addDays(day,-4);
const initial=addDays(day,-3);
const dates=[addDays(day,-2),addDays(day,-1)];
const rectangle=(x:number)=>({type:"Polygon",coordinates:[[
  [x,41.2514],[x+.00065,41.2514],[x+.00065,41.2539],[x,41.2539],[x,41.2514],
]]});
const weather=(date:string)=>({date,et0Mm:5,effectiveRainMm:0,cropCoefficient:1,meanTempC:15});
const provenance={source:"Tarayıcıda ayrılmış saha girdisi",method:"Kontrollü kabul senaryosu",observedOn:dates[1],consent:true};
const settings={efficiency:.8,thresholdFraction:.5,baseTemperature:0};
async function post(page:Page,path:string,value:unknown) {
  const response=await page.request.post(path,{data:value});
  expect(response.ok(),await response.text()).toBeTruthy();
  return response.json();
}
async function get(page:Page,path:string) {
  const response=await page.request.get(path);
  expect(response.ok(),await response.text()).toBeTruthy();
  return response.json();
}

test("separate map regions keep their water evidence, fill a missing day and reopen the archived result", async({page,baseURL},info)=>{
  test.skip(process.env.AGROMAX_ZONE_TWIN_BROWSER!=="true","Requires the isolated zone twin fixtures.");
  test.setTimeout(90000);
  if(info.project.name==="mobile")await page.setViewportSize({width:390,height:844});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const index=pair.indexOf("=");
    return {name:pair.slice(0,index),value:pair.slice(index+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#intelligence?field="+field);
  const deck=page.locator(".zone-desk");
  await expect(deck).toBeVisible();
  const {fieldRevision}=await get(page,api);
  const offset=info.project.name==="mobile" ? .0019 : 0;
  const leftTitle="Kuzey "+info.project.name;
  const rightTitle="Güney "+info.project.name;
  async function seed(name:string,x:number,missing:boolean) {
    const {boundary}=await post(page,api,{name,fieldRevision,boundary:{type:"drawn",shape:rectangle(x)}});
    const route=api+"/"+boundary.zone;
    const {season}=await post(page,route+"/seasons",{boundary:boundary.id,sowing,settings});
    const values={boundary:boundary.id,season:season.id};
    const point=[x+.0005,41.252];
    const soil=await post(page,route+"/inputs",{...values,...provenance,kind:"soil",
      value:{date:initial,fieldCapacity:.30,wiltingPoint:.15,rootDepthCm:100,point}});
    expect(soil.assessment.result.status).toBe("needs_data");
    await post(page,route+"/inputs",{...values,...provenance,kind:"moisture",
      value:{date:initial,point,timing:"day_end",layers:[{topCm:0,bottomCm:100,fraction:.25}]}});
    await post(page,route+"/inputs",{...values,...provenance,kind:"weather",point,rows:dates.map(weather)});
    return {...await post(page,route+"/inputs",{...values,...provenance,kind:"irrigation",rows:
      dates.filter((_,i)=>i===0||!missing).map(date=>({date,grossMm:0}))}),route,point,values};
  }
  const north=await seed(leftTitle,27.5012+offset,false);
  const south=await seed(rightTitle,27.5024+offset,true);
  expect(north.assessment.result.computed.mm).toBe(60);
  expect(south.assessment.result.computed.mm).toBe(55);
  expect(south.assessment.result.gaps.some((gap:{code:string;from:string})=>gap.code==="irrigation_missing"&&gap.from===dates[1])).toBe(true);
  await deck.locator(":scope > summary").click();
  const map=deck.getByRole("group",{name:"Bölge sınırları haritası"});
  await map.getByRole("button",{name:leftTitle+" bölgesini aç",exact:true}).click();
  const panel=deck.getByRole("region",{name:"Seçilen bölgenin dijital ikizi"});
  await expect(panel.getByRole("heading",{name:leftTitle})).toBeVisible();
  await expect(panel.getByText("Günlük su dengesi hazır",{exact:true})).toBeVisible();
  await map.getByRole("button",{name:rightTitle+" bölgesini aç",exact:true}).click();
  await expect(panel.getByRole("heading",{name:rightTitle})).toBeVisible();
  await expect(panel.locator(".zone-hero-next").getByText(/Uygulanan sulama kaydı eksik/)).toBeVisible();
  await panel.getByRole("button",{name:"Gerekli kaydı ekle"}).click();
  const form=panel.getByRole("region",{name:"Bölge ölçümleri"});
  await form.getByLabel("Kayıt günü",{exact:true}).fill(dates[1]);
  await form.getByLabel("Uygulanan brüt sulama (mm)").fill("0");
  await form.getByLabel("Kaynak adı").fill("Sayaç ve saha defteri "+info.project.name);
  await form.getByLabel("Ölçüm veya üretim yöntemi").fill("Gün sonu sulama çizelgesi");
  await form.getByLabel("Kaynak kayıt tarihi").fill(dates[1]);
  await form.getByLabel("Kaynak ve konum bilgilerini kaydetme iznim var.").check();
  await form.getByRole("button",{name:"Gerçekleşen sulama kaydet"}).click();
  await expect(deck.getByText("Kaynak kaydedildi. Bölgenin hesabı güncellendi.")).toBeVisible();
  await panel.getByRole("button",{name:"Su durumu",exact:true}).click();
  await expect(panel.getByText("Günlük su dengesi hazır",{exact:true})).toBeVisible();
  const result=await get(page,south.route);
  expect(result.detail.assessment.result.computed.mm).toBe(60);
  expect(result.detail.assessment.id).not.toBe(south.assessment.id);
  const qs="?boundary="+south.values.boundary+"&season="+south.values.season;
  const archived=await get(page,south.route+"/assessments/"+south.assessment.id+qs);
  expect(archived.assessment.result.computed.mm).toBe(55);
  await panel.getByRole("button",{name:"Geçmiş",exact:true}).click();
  await panel.getByRole("button",{name:"Hesap geçmişi",exact:true}).click();
  const prior=panel.getByRole("region",{name:"Bölge karar geçmişi"}).getByRole("listitem").filter({hasText:/55 mm/});
  await prior.getByRole("button",{name:"Hesabı aç"}).first().click();
  const snapshot=panel.getByRole("region",{name:"Arşivdeki bölge hesabı"});
  await snapshot.getByRole("button",{name:"Aynı girdilerle doğrula"}).click();
  await expect(snapshot.getByText("Saklanan girdiler aynı sonucu üretti.")).toBeVisible();

  await panel.getByRole("button",{name:"Kanıt dosyası",exact:true}).click();
  const evidence=panel.getByRole("region",{name:"Bölgenin sürümlü kanıtları"});
  await expect(evidence.locator(".zone-source-list").getByText("Kök bölgesindeki su açığı",{exact:true})).toBeVisible();
  await expect(evidence.getByRole("button",{name:"Kanıt dosyasını indir"})).toBeVisible();
  await deck.getByText("İki bölgeyi yan yana incele",{exact:true}).click();
  await deck.getByLabel("İkinci bölge",{exact:true}).selectOption((await get(page,north.route)).detail.boundary.zone);
  await expect(deck.getByRole("region",{name:"Aynı günlerde su açığı karşılaştırması"})).toBeVisible();
  await panel.getByRole("button",{name:"Su durumu",exact:true}).click();
  await deck.screenshot({path:info.outputPath("zone-twin.png")});
});

test("imports a GeoJSON boundary, keeps its origin and reopens the archived version",async({page,baseURL},info)=>{
  test.skip(process.env.AGROMAX_ZONE_TWIN_BROWSER!=="true","Requires the isolated zone twin fixtures.");
  if(info.project.name==="mobile")await page.setViewportSize({width:390,height:844});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const index=pair.indexOf("=");
    return {name:pair.slice(0,index),value:pair.slice(index+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#intelligence?field="+field);
  const desk=page.locator(".zone-desk");
  await desk.locator(":scope > summary").click();
  await desk.getByRole("button",{name:"Bölge çiz",exact:true}).click();
  const editor=desk.getByRole("region",{name:"Bölge sınırını kaydet"});
  await editor.getByRole("button",{name:"GeoJSON yükle",exact:true}).click();
  const base=info.project.name==="mobile"?27.503:27.5012;
  const pool={type:"Feature",geometry:{type:"Polygon",coordinates:[[
    [base,41.25415],[base+.0007,41.25415],[base+.0007,41.2548],[base,41.2548],[base,41.25415],
  ]]},properties:{example:"Isolated fixture"}};
  await editor.getByLabel(/GeoJSON sınır dosyası/).setInputFiles({
    name:"izole-harita.geojson",mimeType:"application/geo+json",buffer:Buffer.from(JSON.stringify(pool)),
  });
  await expect(editor.getByText("Sınır güncel parsel içinde")).toBeVisible();
  await expect(desk.locator(".zone-map-preview")).toBeVisible();
  const title="İçe aktarılan "+info.project.name;
  await editor.getByLabel("Bölge adı").fill(title);
  await editor.getByRole("button",{name:"Bölgeyi kaydet",exact:true}).click();
  const panel=desk.getByRole("region",{name:"Seçilen bölgenin dijital ikizi"});
  await expect(panel.getByRole("heading",{name:title})).toBeVisible();
  await expect(panel.getByText(/GeoJSON sınırı/)).toBeVisible();
  const file=page.waitForEvent("download");
  await panel.getByRole("button",{name:"Sınırı GeoJSON olarak indir"}).click();
  expect((await file).suggestedFilename()).toMatch(/^agromax-bolge-[a-f0-9]{7}-v1\.geojson$/);
  await panel.getByText("Bölgeyi yönet",{exact:true}).click();
  await panel.getByLabel("Arşive alma gerekçesi").fill("İzole tarayıcı arşiv testi.");
  await panel.getByRole("button",{name:"Bölgeyi arşive al",exact:true}).click();
  await expect(panel.getByText(/Arşiv görünümü/)).toBeVisible();
  await panel.getByLabel("Sınır sürümü",{exact:true}).selectOption({index:1});
  await expect(panel.getByText(/Sınır v1/)).toBeVisible();
});
