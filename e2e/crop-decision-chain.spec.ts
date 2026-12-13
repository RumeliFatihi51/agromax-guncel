
import { expect,test } from "@playwright/test";
import { seedCropFixture } from "./crop-intelligence-fixture";
import { addDays } from "../commercial/field-learning/water-pilot";

test("one maize decision connects the dashboard, evidence, economics, fieldwork and Filiz",async({page,baseURL},info)=>{
  test.skip(process.env.AGROMAX_CROP_BROWSER!=="true","Requires the isolated crop fixture.");
  test.setTimeout(100_000);
  if(info.project.name==="mobile")await page.setViewportSize({width:390,height:844});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const separator=pair.indexOf("=");
    return {name:pair.slice(0,separator),value:pair.slice(separator+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  const subject=await seedCropFixture(page.request,"ortak karar "+info.project.name);
  const field=subject.field.id;
  const endpoint="/api/v1/fields/"+field+"/learning/decision-chain";
  const head=await page.request.get(endpoint);
  expect(head.ok(),await head.text()).toBe(true);
  const id=(await head.json()).priority.id;
  await page.goto("/#overview?field="+field);
  const signal=page.getByRole("complementary",{name:"Tarla Zekâsı ürün özeti"});
  await signal.getByRole("button",{name:"Tarla kararını aç"}).click();
  const card=page.getByRole("region",{name:"Tarla kararı",exact:true});
  const nav=card.getByRole("navigation",{name:"Ortak tarla kararı görünümleri"});
  await expect(card.getByRole("heading",{name:"Tarla kararı",exact:true})).toHaveCSS("color","rgb(250, 248, 237)");
  await expect(card.getByRole("heading",{name:"Toprak nemini sahada kontrol et"})).toBeVisible();
  await nav.getByRole("button",{name:"Bölge ve kanıt"}).click();
  await expect(page).toHaveURL(new RegExp("#intelligence.*"+id));
  await expect(card.getByLabel("Karar bölgesinin kayıtlı sınırı")).toBeVisible();
  await nav.getByRole("button",{name:"Senaryolar",exact:true}).click();
  await expect(page).toHaveURL(new RegExp("#twin.*"+id));
  const alt=card.getByRole("group",{name:"B · Alternatif"});
  await alt.getByRole("button",{name:"Gün ekle"}).click();
  await alt.getByLabel("Sulama (mm)").fill("14");
  await card.getByText("Su ve hazırlık fiyatları",{exact:true}).click();
  await card.getByLabel("Su (TL/m³)").fill("3");
  await card.getByLabel("Hazırlık (TL/ziyaret)").fill("15");
  await card.getByRole("button",{name:"Planları karşılaştır"}).click();
  await card.getByRole("button",{name:"Karşılaştırmayı ve girdileri sakla"}).click();
  await expect(card.getByRole("table",{name:"Bu karara bağlanan kayıtlı senaryolar"})).toBeVisible();
  await nav.getByRole("button",{name:"Ekonomi",exact:true}).click();
  await expect(page).toHaveURL(new RegExp("#economics.*"+id));
  await expect(card.getByRole("table",{name:"Bu karara bağlanan kayıtlı senaryolar"}).getByRole("row")).toHaveCount(2);
  await expect(card.getByText("Gider hesabı senaryoya girilen",{exact:false})).toBeVisible();

  await nav.getByRole("button",{name:"Saha",exact:true}).click();
  await card.getByRole("button",{name:"Ölçüm işi hazırla"}).click();
  await card.getByLabel("Saha ekibi").fill("Test saha "+info.project.name);
  await card.getByRole("button",{name:"Saha taslağını kaydet"}).click();
  await card.getByRole("button",{name:"Saha işini aç"}).click();
  await page.getByRole("button",{name:"Planı onayla",exact:true}).click();
  await page.getByText("Saha sonucunu işle",{exact:true}).click();
  await page.getByLabel("Saha gözlemi",{exact:true}).fill("Sahada kayıtlı kontrol noktası gözlendi.");
  await page.getByLabel("Toprak nemi (%)",{exact:true}).fill("28");
  await page.getByLabel("Derinlik (cm)",{exact:true}).fill("100");
  await page.getByRole("button",{name:"Saha sonucunu kaydet",exact:true}).click();
  await page.getByRole("button",{name:"Sürümlü tarla kararına git"}).click();
  await expect(card.getByText("Sahada kayıtlı kontrol noktası gözlendi.",{exact:true})).toBeVisible();
  const brief=await page.request.get("/api/v1/assistant/brief?screen=tasks&fieldId="+field+"&cropDecision="+id);
  expect(brief.ok(),await brief.text()).toBe(true);
  const fact=(await brief.json()).findings.find((row:{code:string})=>row.code==="crop-decision-chain");
  expect(fact.fact.source).toBe("crop-decision:"+id);

  await page.context().setOffline(true);
  await expect(card.getByRole("heading",{name:"Tarla kararı"})).toBeVisible();
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await expect(card.getByText("Bağlantı kesildi.",{exact:false})).toBeVisible();
  await page.context().setOffline(false);
  await expect(card.getByText("Bağlantı kesildi.",{exact:false})).toHaveCount(0);

  const inputPath="/api/v1/fields/"+field+"/learning/zone-twins/"+subject.zone+"/inputs";
  const previous=addDays(subject.today,-1);
  const result=await page.request.post(inputPath,{data:{...subject.scope,kind:"moisture",source:"İzole son ölçüm",method:"Test tam profil",
    consent:true,observedOn:previous,value:{date:previous,timing:"day_end",point:[27.5017,41.2524],
      layers:[{topCm:0,bottomCm:100,fraction:.28}]}}});
  expect(result.ok(),await result.text()).toBe(true);
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await card.getByRole("button",{name:"En yeni kararı aç"}).click();
  await expect(page).not.toHaveURL(new RegExp(id));
  await expect(card.getByRole("heading",{name:"Ölçümle su hesabı farklı. Bölgeyi kontrol et"})).toBeVisible();
  await expect(card.getByText("Son günün doğrulanabilir saha su açığı",{exact:false})).toContainText("20 mm");
  await expect(card.getByRole("heading",{name:"Bölgenin son kayıtlı saha sonucu"})).toBeVisible();
  await card.getByText("Önceki karardan bu yana ne değişti?",{exact:true}).click();
  await expect(card.getByText("İzole son ölçüm",{exact:true}).first()).toBeVisible();
  expect(await card.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBeTruthy();
  await card.screenshot({path:info.outputPath("tarla-karari.png"),animations:"disabled"});
});
