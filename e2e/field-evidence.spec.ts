
import { expect,test } from "@playwright/test";
import type { PortfolioInput } from "../commercial/field-learning/farm-portfolio-contract";

test("a saved farm plan becomes a field protocol, measurement, shared report and Saha backlink",async({page},info)=>{
  test.skip(process.env.AGROMAX_FIELD_EVIDENCE_BROWSER!=="true","Requires isolated field evidence fixtures.");
  const fixture=JSON.parse(process.env["AGROMAX_FARM_PORTFOLIO_"+info.project.name.toUpperCase()]!) as PortfolioInput;
  const field=fixture.parcels[0]!.field;
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/?account=existing");
  await page.getByLabel("E-posta adresiniz").fill(info.project.name+"@example.invalid");
  await page.getByLabel("Şifreniz",{exact:true}).fill("browser-fixture-password-123");
  await page.getByRole("button",{name:"Platforma giriş yap"}).click();
  await expect(page.locator(".filiz-companion-trigger")).toBeVisible();
  const headers={Origin:new URL(page.url()).origin};
  const post=async(url:string,data:object)=>{
    const response=await page.request.post(url,{headers,data});
    expect(response.ok(),await response.text()).toBe(true);
    return response.json();
  };
  const mutation=()=>globalThis.crypto.randomUUID().replaceAll("-","");
  const index=await page.request.get("/api/v1/farm-planning");
  const {plans}=await index.json();
  let plan=plans.find((row:{state:string})=>row.state==="approved");
  if(!plan){
    ({plan}=await post("/api/v1/farm-planning",{
      mutation:mutation(),input:{...fixture,parcels:fixture.parcels.slice(0,2),dailyWaterM3:200},
    }));
    await post("/api/v1/farm-planning/"+plan.id+"/approve",{
      mutation:mutation(),expected:plan.digest,candidate:plan.result.recommended,
    });
  }
  await page.goto("/#economics?field="+field+"&metric=farm-portfolio&analysis="+plan.id);
  await page.getByText("Bu planı sahada değerlendir",{exact:true}).click();
  await page.getByRole("button",{name:"Kota Test Parseli 01",exact:true}).click();
  const desk=page.getByRole("region",{name:"Saha Deneyleri"});
  await expect(desk.getByRole("heading",{name:"Yeni saha protokolü"})).toBeVisible();
  await desk.getByLabel("Deney adı").fill("İki noktalı izleme");
  await desk.getByLabel("Hangi soruyu saha ölçümüyle sınayacaksın?").fill("Alternatif uygulama kök bölgesindeki farkı açıklıyor mu?");
  for(const [index,point] of [[27.002,41.003],[27.007,41.006]].entries()){
    const site=desk.locator(".field-study-site").nth(index);
    await site.getByLabel("Bu noktada uygulanacak yöntem").fill(index?"Alternatif saha uygulaması":"Kayıtlı asıl uygulama");
    await site.getByLabel("Boylam",{exact:true}).fill(String(point[0]));
    await site.getByLabel("Enlem",{exact:true}).fill(String(point[1]));
  }
  await desk.getByRole("button",{name:"Protokolü kaydet"}).click();
  await expect(desk.getByRole("heading",{name:"İki noktalı izleme"})).toBeVisible();
  const id=new URL(page.url()).hash.split("analysis=")[1];
  expect(id).toMatch(/^[a-f0-9]{32}$/);
  await desk.getByRole("button",{name:"Protokolü onayla"}).click();
  await desk.getByLabel("Ekip",{exact:true}).fill("Deney ekibi");
  await desk.getByRole("button",{name:"Onayla ve taslakları aç"}).click();
  await expect(desk.getByRole("button",{name:"Saha işini aç"})).toHaveCount(4);
  await desk.getByRole("button",{name:"Ölçüm ekle",exact:true}).first().click();
  await desk.getByLabel("Cihaz veya laboratuvar kimliği").fill("Saha cihazı 3");
  for(let index=1;index<=3;index++)await desk.getByLabel("Tekrar "+index+" (%)",{exact:true}).fill("20");
  await desk.getByLabel("Saha notu").fill("Kalibre cihazla aynı noktadan üç okuma yapıldı.");
  await desk.getByRole("button",{name:"Ölçümü kaydet",exact:true}).click();
  await expect(desk.getByText("3/3 tekrar",{exact:false})).toBeVisible();
  const raw=await page.request.get("/api/v1/fields/"+field+"/learning/field-evidence/"+id);
  const afterMeasurement=await raw.json();
  const day=afterMeasurement.study.protocol.baselineDay;
  const csv=["area,phase,date,longitude,latitude,depth_cm,technique,device,reading_pct",
    ...[18,19,20].map(value=>["alternative","baseline",day,27.007,41.006,30,"calibrated_probe","Saha cihazı 3",value].join(",")),
  ].join("\n");
  await desk.getByText("Ölçüm dosyasını içe aktar",{exact:true}).click();
  await desk.getByLabel("Ölçüm dosyası",{exact:true}).setInputFiles({
    name:"izole-saha-okumalari.csv",mimeType:"text/csv",buffer:Buffer.from(csv),
  });
  await desk.getByLabel("Bu ölçümleri sisteme kaydetme yetkim var.").check();
  await desk.getByRole("button",{name:"Dosyayı denetle"}).click();
  await desk.getByRole("button",{name:"Denetlenen ölçümleri kaydet"}).click();
  await expect(desk.getByText("3/3 tekrar",{exact:false})).toHaveCount(2);
  await desk.getByRole("button",{name:"İlk raporu kaydet"}).click();
  await expect(desk.getByRole("button",{name:"Kanıt raporunu indir"})).toBeVisible();
  const nav=desk.getByRole("navigation",{name:"Ortak saha kaydı"});
  for(const [name,route] of [["Dijital İkiz","twin"],["Saha","tasks"]]){
    await nav.getByRole("button",{name,exact:true}).click();
    await expect(page).toHaveURL(new RegExp("#"+route+"[^#]*"+id));
    await expect(desk.getByRole("button",{name:"Kanıt raporunu indir"})).toBeVisible();
  }
  await expect(desk.getByRole("heading",{name:"Saha Deneyleri",exact:true})).toHaveCSS("color","rgb(248, 245, 232)");
  expect(await desk.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
  await desk.screenshot({path:info.outputPath("saha-deneyleri.png"),animations:"disabled"});
  await desk.getByRole("button",{name:"Saha işini aç",exact:true}).first().click();
  await expect(page.getByRole("button",{name:"Saha deneyine git"})).toBeVisible();
  await page.getByRole("button",{name:"Saha deneyine git"}).click();
  await desk.getByRole("button",{name:"Tüm deneyler"}).click();
  await desk.getByRole("button",{name:"İşletme özeti"}).click();
  await expect(desk.getByRole("heading",{name:"Parsellerden ne öğrendik?"})).toBeVisible();
  await expect(desk.getByText("Koşulları karşılayan saha raporu bekleniyor.")).toBeVisible();
});
