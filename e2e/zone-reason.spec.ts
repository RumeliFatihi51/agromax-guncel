import { expect,test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { addDays } from "../commercial/field-learning/water-pilot";

const field="8".repeat(32);
const endpoint="/api/v1/fields/"+field+"/learning/zone-twins";
const today=new Date().toISOString().slice(0,10);
const first=addDays(today,-3), prior=addDays(today,-2), yesterday=addDays(today,-1);

async function request(page:Page,path:string,body?:unknown) {
  const result=body===undefined?await page.request.get(path):await page.request.post(path,{data:body});
  expect(result.ok(),await result.text()).toBeTruthy();
  return result.json();
}

test("region reasoning links the local map, field review, historical replay and a validated stage-three package",async({page,baseURL},info)=>{
  test.skip(process.env.AGROMAX_ZONE_REASON_BROWSER!=="true","Requires an isolated water pilot browser fixture.");
  test.setTimeout(110000);
  if(info.project.name==="mobile")await page.setViewportSize({width:390,height:844});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const index=pair.indexOf("=");
    return {name:pair.slice(0,index),value:pair.slice(index+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#intelligence?field="+field);
  const {fieldRevision}=await request(page,endpoint);
  const x=info.project.name==="mobile"?27.5027:27.5011;
  const name="Saha testi "+info.project.name;
  const shape={type:"Polygon",coordinates:[[
    [x,41.25107],[x+.0008,41.25107],[x+.0008,41.25135],[x,41.25135],[x,41.25107],
  ]]};
  const {boundary}=await request(page,endpoint,{fieldRevision,name,boundary:{type:"drawn",shape}});
  const zone=endpoint+"/"+boundary.zone;
  const reason=zone+"/reasoning";
  const {season}=await request(page,zone+"/seasons",{boundary:boundary.id,sowing:addDays(today,-5),
    settings:{efficiency:.8,thresholdFraction:.5,baseTemperature:0}});
  const scope={boundary:boundary.id,season:season.id};
  const lookup="?"+new URLSearchParams(scope);
  const point=[x+.0005,41.25120];
  const data={...scope,source:"İzole tarayıcı kaydı",method:"Kabul senaryosu",observedOn:yesterday,consent:true};
  const saved=(kind:string,content:object)=>request(page,zone+"/inputs",{...data,kind,...content});
  const moisture=(date:string,fraction:number)=>saved("moisture",{value:{date,timing:"day_end",point,layers:[{topCm:0,bottomCm:100,fraction}]}});
  await saved("soil",{value:{date:first,point,fieldCapacity:.3,wiltingPoint:.15,rootDepthCm:100}});
  await moisture(first,.214);
  await saved("weather",{point,rows:[prior,yesterday].map(date=>({date,et0Mm:5,effectiveRainMm:0,cropCoefficient:1,meanTempC:18}))});
  await saved("irrigation",{rows:[prior,yesterday].map(date=>({date,grossMm:0}))});

  const parent=page.locator(".zone-desk");
  await parent.locator(":scope > summary").click();
  await parent.getByText("Parselin saha kontrol sırası",{exact:true}).click();
  await parent.getByRole("button",{name:name+" kaydını aç"}).click();
  const desk=parent.locator(".reason-desk");
  await desk.getByRole("button",{name:"Neden analizini oluştur",exact:true}).click();
  await expect(desk.getByRole("heading",{name:"Olası açıklamalar",exact:true})).toBeVisible();
  await expect(desk.getByRole("heading",{name:"Gözlem gününün su geçmişi",exact:true})).toBeVisible();
  const chart=desk.getByRole("group",{name:"Günlük sulama ve yağış grafiği"});
  await expect(chart.getByRole("button").last()).toHaveCSS("display","grid");
  const savedRun=(await request(page,reason+lookup)).run;
  await desk.getByRole("button",{name:"Ölçüm sırası",exact:true}).click();
  await desk.getByRole("button",{name:/Yüzeyde su birikmesini kontrol et/}).click();
  await desk.getByRole("button",{name:"Saha kontrolünü aç",exact:true}).click();
  const check=desk.getByRole("region",{name:"Saha sonucunu kaydet",exact:true});
  await expect(check).toBeVisible();
  await check.getByRole("combobox",{name:"Sahada ne gördün?",exact:true}).selectOption("not_seen");
  await check.getByLabel("Saha notu",{exact:true}).fill("Kontrol noktasında birikme görülmedi.");
  await check.getByLabel(/Bu gözlemi parsel araştırmasında/).check();
  await check.getByRole("button",{name:"Gözlemi kaydet",exact:true}).click();
  await expect(desk.getByText("Saha sonucu kaydedildi. Neden analizi yeni kanıtla güncellendi.")).toBeVisible();
  await desk.getByRole("button",{name:"Bulgular",exact:true}).click();
  await desk.getByRole("button",{name:/Yüzeyde birikme veya ıslak profil/}).click();
  await expect(desk.getByText(/Kontrol anında noktada yüzey suyu görülmedi/).first()).toBeVisible();
  await desk.getByRole("button",{name:"Sürümler",exact:true}).click();
  await desk.getByRole("button",{name:"Hesabı doğrula",exact:true}).click();
  await expect(desk.getByText("Girdi ve sonuç özetleri kayıtla eşleşti.")).toBeVisible();
  await desk.getByRole("combobox",{name:"Karşılaştırılacak önceki sürüm",exact:true}).selectOption(savedRun.id);
  await desk.getByRole("button",{name:"Farkları hesapla",exact:true}).click();
  await expect(desk.getByRole("heading",{name:"Sürüm farkları",exact:true})).toBeVisible();

  await moisture(yesterday,.20);
  await desk.getByRole("button",{name:"Analizi yenile",exact:true}).click();
  await desk.getByRole("button",{name:"Karar paketi",exact:true}).click();
  const packageTab=desk.getByRole("region",{name:"Karar paketi",exact:true});
  await expect(packageTab.getByText("Karşılaştırmaya aday",{exact:true})).toBeVisible();
  await packageTab.getByRole("combobox",{name:"Bir sonraki adım",exact:true}).selectOption("compare_water_options");
  await packageTab.getByLabel("Karar notu",{exact:true}).fill("Aynı su açığıyla seçenek karşılaştırılacak.");
  await packageTab.getByRole("button",{name:"Karar paketini kaydet",exact:true}).click();
  await expect(packageTab.getByText("Plan karşılaştırmasına uygun",{exact:true})).toBeVisible();
  const download=page.waitForEvent("download");
  await packageTab.getByRole("button",{name:"Karar paketini indir",exact:true}).click();
  expect((await download).suggestedFilename()).toMatch(/^agromax-bolge-karari-[a-f0-9]{32}\.json$/);
  await desk.getByRole("button",{name:"Bulgular",exact:true}).click();
  await desk.screenshot({path:info.outputPath("zone-reason.png")});
});
