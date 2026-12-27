import {revealWorkspaceNavigation} from "./workspace-navigation";
import {expect,test} from "@playwright/test";
import {seedSeasonFinance} from "./season-finance-fixture";

const api="/api/v1/clearing", field="e".repeat(32);
test("regional exchange reserves and approves capacity with anonymous counterparties",async({page,baseURL,playwright},info)=>{
  test.setTimeout(100000);
  const origin=baseURL!,supplier=await playwright.request.newContext({baseURL,extraHTTPHeaders:{Origin:origin}});
  const type=info.project.name==="mobile"?"silo":"cold";
  await page.setViewportSize(info.project.name==="mobile"?{width:390,height:844}:{width:1440,height:900});
  await page.context().addCookies(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!.split("; ").map(pair=>{
    const i=pair.indexOf("=");return {name:pair.slice(0,i),value:pair.slice(i+1),url:origin};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  try{
    const login=await supplier.post("/api/login",{data:{email:info.project.name+"@example.invalid",password:"browser-fixture-password-123"}});
    expect(login.ok()).toBe(true);
    const share=(await(await supplier.get(api)).json()).share;
    if(!share.allowed)expect((await supplier.post(api+"/consent",{data:{allowed:true,expected:share.version}})).ok()).toBe(true);
    const from=new Date(Date.now()+8*3600000).toISOString(),to=new Date(Date.now()+52*3600000).toISOString(),sold={kind:type,from,to,amount:1200};
    const supply=await supplier.post(api+"/entries",{data:{...sold,side:"offer",resource:"isolated-storage-"+type,field:(type==="silo"?"b":"a").repeat(32)}});
    expect(supply.status(),await supply.text()).toBe(201);
    await page.goto("/#tasks?field="+field);
    await revealWorkspaceNavigation(page,"section");
    await page.getByRole("navigation",{name:"Bölüm sekmeleri"}).getByRole("button",{name:"Kaynak Takas"}).click();
    await expect(page.getByRole("heading",{name:"Bölgesel Kaynak Takas",exact:true})).toBeVisible();
    await expect(page.locator(".clearing-hero p")).toHaveCSS("color","rgb(91, 113, 109)");
    const consent=page.getByRole("button",{name:"Bölgesel paylaşımı aç"});
    if((await(await page.request.get(api)).json()).share.allowed===false){
      await page.getByRole("checkbox",{name:/anonim kapasite paylaşımına/}).check();
      await consent.click();
    }
    await expect(page.getByRole("heading",{name:"İlan veya talep oluştur"})).toBeVisible();
    const created=await page.request.post(api+"/entries",{data:{...sold,amount:800,side:"request",field}});
    expect(created.status(),await created.text()).toBe(201);
    await page.reload();
    const preview=page.getByRole("button",{name:"Geçici rezervasyon iste"}).first();
    await expect(preview).toBeVisible();
    await expect(page.getByText(/TEST WORKSPACE (desktop|mobile)/)).toHaveCount(0);
    const wait=page.waitForResponse(r=>r.url().endsWith("/reserve")&&r.request().method()==="POST");
    await preview.click();
    const saved=await wait;
    expect(saved.status(),await saved.text()).toBe(201);
    const {id}=await saved.json();
    const approved=await supplier.post(api+"/booking/"+id,{data:{action:"confirm"}});
    expect(approved.ok(),await approved.text()).toBe(true);
    await page.reload();
    await expect(page.getByText(/^Onaylandı · /).first()).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
    await page.locator(".clearing-desk").screenshot({path:info.outputPath("kaynak-takas.png")});
    if(info.project.name==="desktop"){
      const offset=(days:number)=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);
      const fixture=await seedSeasonFinance(page.request,field,offset(-45));
      const season=await page.request.post(fixture.endpoint,{data:{geometry:fixture.geometry,water:fixture.water,roi:fixture.roi,roiOption:0,seed:3327,trials:1000,
        strategies:[0,1],critical:{from:offset(-40),through:offset(-20),label:"İzole dönem"},cutoffRainMm:20,fromDayHeatC:28,
        startQuotaM3:700,quotaChance:.4,maxQuotaCut:.4,heatChance:.5,maxHeatC:6,heatDays:8,rainChance:.5,maxRainShift:5,
        rainChange:.3,inputChange:.15,priceChange:.25,waterSensitivity:.6,heatSensitivity:.01,evidencePermission:true}});
      expect(season.ok(),(await season.text()).slice(0,600)).toBe(true);
      const {record}=await season.json();
      const order={field,kind:"harvest",crop:"wheat",grade:"ungraded",side:"offer",from,to,amount:100};
      for(const [source,basis] of [["roi",fixture.roi],["season",record.id]]){
        const post=await page.request.post(api+"/entries",{data:{...order,source,basis}});
        expect(post.status(),await post.text()).toBe(201);
        const published=(await post.json()).id;
        const overview=(await(await page.request.get(api)).json()).entries.find((x:{id:string})=>x.id===published);
        expect(overview.harvest.low).toBeGreaterThan(100);
        expect(overview.harvest.high).toBeGreaterThanOrEqual(overview.harvest.low);
        expect((await page.request.post(api+"/close/"+published,{data:{}})).ok()).toBe(true);
      }
    }
  }finally{await supplier.dispose();}
});
