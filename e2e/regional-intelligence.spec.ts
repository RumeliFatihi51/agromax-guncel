import { expect,test } from "@playwright/test";
test("regional center, Filiz and cooperative share a gated and anonymous alert",async({page,baseURL,playwright},info)=>{
  test.setTimeout(105_000);
  if(info.project.name==="mobile")await page.setViewportSize({width:390,height:844});
  else await page.setViewportSize({width:1440,height:900});
  const origin=baseURL!,field="e".repeat(32);
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");
    return {name:pair.slice(0,i),value:pair.slice(i+1),url:origin};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#fields?field="+field);
  const menu=page.locator(".workspace-center-menu");
  await menu.locator("summary").click();
  await menu.getByRole("button",{name:"Bölgesel Tarım Zekâsı"}).click();
  await expect(page.locator(".regional-alert")).toContainText("kök bölgesi nemini kontrol et");
  await expect(page.getByText("Yayın eşiği geçildi",{exact:true})).toBeVisible();
  await expect(page.getByRole("table")).toContainText("Bölgesel sinyal ekli");
  const matches=page.getByRole("region",{name:"İşletmenin aktif eşleşmeleri"});
  await expect(matches.getByRole("button",{name:"EXPLICIT TEST PARCEL upgrade"})).toBeVisible();
  await expect(matches).toContainText("Erken uyarı");
  await expect(page.getByText("ISOLATED REGIONAL FIXTURE",{exact:false})).toHaveCount(0);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await page.locator(".regional-desk").screenshot({path:info.outputPath("bolgesel-tarim.png")});

  await page.goto("/#assistant?field="+field+"&view=assessment");
  await expect(page.getByRole("region",{name:"Bölgesel bulgu"})).toContainText("kök bölgesi nemini kontrol et");
  await page.goto("/#cooperative");
  const entry=page.getByRole("listitem").filter({has:page.getByRole("heading",{name:"EXPLICIT TEST PARCEL upgrade",exact:true})});
  await expect(entry.getByRole("button",{name:/Bölgesel su stresi/})).toBeVisible();
  await entry.getByRole("button",{name:/Bölgesel su stresi/}).click();
  await expect(page.locator(".regional-alert")).toBeVisible();

  const foreign=await playwright.request.newContext({baseURL,extraHTTPHeaders:{Origin:origin}});
  try{
    const response=await foreign.post("/api/login",{data:{email:"desktop@example.invalid",password:"browser-fixture-password-123"}});
    expect(response.ok()).toBe(true);
    expect((await foreign.get("/api/v1/fields/"+field+"/regional-intelligence")).status()).toBe(404);
    expect(await (await foreign.get("/api/v1/regional-intelligence")).json()).toEqual({items:[],truncated:false});
    const config=await foreign.get("/api/v1/regional-intelligence/consent");
    const previous=await config.json() as {consent:{allowed:boolean;version:number}};
    expect(previous.consent.allowed).toBe(false);
    const changed=await foreign.post("/api/v1/regional-intelligence/consent",{data:{allowed:true,expected:previous.consent.version}});
    expect(changed.ok(),await changed.text()).toBe(true);
    const enabled=await changed.json() as {consent:{allowed:boolean;version:number}};
    expect(enabled.consent.allowed).toBe(true);
    const disabled=await foreign.post("/api/v1/regional-intelligence/consent",{data:{allowed:false,expected:enabled.consent.version}});
    expect(disabled.ok(),await disabled.text()).toBe(true);
  } finally{await foreign.dispose();}
});
