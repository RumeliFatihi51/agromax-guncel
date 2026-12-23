import { expect,test } from "@playwright/test";

test.use({viewport:{width:1440,height:900}});
test("top menu opens eight working centers, preserves the parcel and shows live sensor data",async({page,baseURL,request},info)=>{
  test.setTimeout(100_000);
  if(info.project.name==="mobile") await page.setViewportSize({width:390,height:844});
  const origin=baseURL!;
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(value=>{
    const position=value.indexOf("=");
    return {name:value.slice(0,position),value:value.slice(position+1),url:origin};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  const parcel="e".repeat(32);
  const endpoint="/api/v1/fields/"+parcel+"/sensors";
  await page.goto("/#fields?field="+parcel);
  const menu=page.locator(".workspace-center-menu");
  await expect(menu).toBeVisible();
  async function open(name:string,route:string){
    await menu.locator("summary").click();
    await menu.getByRole("button",{name,exact:true}).click();
    await expect(page).toHaveURL(new RegExp("#"+route+"(?:\\?|$)"));
  }
  async function fits(){
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  }
  await open("Görüntü ve Öğrenen ML","vision");
  await expect(page.locator(".vision-desk .vision-training")).toBeVisible();
  await expect(page.locator(".vision-desk select").first().locator("option")).toHaveCount(8);
  await fits();
  await open("Canlı Saha Sensörleri","sensors");
  const response=await page.request.post(endpoint,{data:{name:"Kabul probu "+info.project.name}});
  expect(response.status(),await response.text()).toBe(201);
  const {token}=await response.json() as {token:string};
  for(const [id,value] of [["first",0],["second",0.31]] as const){
    const received=await request.post("/api/v1/sensor-readings",{headers:{Authorization:"Bearer "+token},data:{readings:[{
      id,measuredAt:new Date(Date.now()-(id==="first"?60_000:0)).toISOString(),values:{soilMoistureVwc:value},
    }]}});
    expect(received.status(),await received.text()).toBe(201);
  }
  await expect(page.locator(".sensor-overview article")).toHaveCount(6);
  await expect(page.locator(".sensor-plot svg")).toBeVisible();
  await expect(page.locator(".sensor-plot svg circle").first()).toBeVisible();
  await fits();
  await open("Hibrit Kalibrasyon","calibration");
  await expect(page.locator(".zone-desk[open]")).toBeVisible();
  await fits();
  await open("Ekonomi ve MRV","impact");
  await expect(page.getByRole("region",{name:"Bölge kârlılığı"})).toBeVisible();
  await page.locator(".work-center-tabs").getByRole("button",{name:"Su ve karbon MRV"}).click();
  await expect(page.getByRole("region",{name:"Su ve karbon MRV"})).toBeVisible();
  await expect(page.getByRole("region",{name:"Gerçekleşen uygulama kaynakları"})).toBeVisible();
  await fits();
  await open("Reçete ve Operasyonlar","application-center");
  await expect(page.locator(".application-desk .application-grid")).toBeVisible();
  await fits();
  await open("İnternetsiz Saha","access");
  await expect(page.getByLabel("Saha paketi parseli")).toHaveValue(parcel);
  await fits();
  await open("Kooperatif Merkezi","cooperative");
  await expect(page.locator(".coop-desk .coop-rows")).toBeVisible();
  const owned=page.getByRole("listitem").filter({has:page.getByRole("heading",{name:"EXPLICIT TEST PARCEL upgrade",exact:true})});
  await owned.getByText("Parsel çalışma alanları",{exact:true}).click();
  await owned.getByRole("button",{name:"Görüntü ve ML"}).click();
  await expect(page).toHaveURL(new RegExp("#vision\\?field="+parcel));
  await fits();
  await open("Filiz Karar Asistanı","assistant");
  await page.locator(".filiz-center-evidence summary").click();
  await expect(page.locator(".filiz-data-guidance code").first()).toBeVisible();
  await fits();
});
