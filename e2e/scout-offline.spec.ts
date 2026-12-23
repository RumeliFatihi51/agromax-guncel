import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
const uid=()=>randomUUID().replaceAll("-","");
test("offline field kit keeps photos and queues three record types, then replays safely after a boundary change",async({page,baseURL,playwright},info)=>{
  test.setTimeout(150_000);
  const cookie=process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!;
  await page.context().addCookies(cookie.split("; ").map(pair=>{
    const n=pair.indexOf("=");
    return {name:pair.slice(0,n),value:pair.slice(n+1),url:baseURL!};
  }));
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto("/#access");
  const day=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul"}).format(new Date());
  const polygon=(east:number)=>({type:"Polygon",coordinates:[[[27.5,41.25],[east,41.25],[east,41.26],[27.5,41.26],[27.5,41.25]]]});
  async function ok(path:string,data?:unknown){
    const response=data===undefined?await page.request.get(path):await page.request.post(path,{data});
    expect(response.ok(),await response.text()).toBe(true);return response.json();
  }
  const field=await ok("/api/records",{kind:"field",name:"İzole saha "+info.project.name,crop:"Buğday",geometry:polygon(27.51)});
  const base="/api/v1/fields/"+field.id+"/scout";
  const initial=await ok(base);
  const rev={version:initial.field.version,geometry:initial.field.hash};
  const photo=await page.evaluate(()=>{
    const c=document.createElement("canvas");c.width=c.height=24;
    const ctx=c.getContext("2d")!;ctx.fillStyle="#588245";ctx.fillRect(0,0,24,24);
    return c.toDataURL("image/jpeg").split(",")[1]!;
  });
  const logged=await ok(base,{...initial.scope,mutation:uid(),capture:rev,target:rev,entry:{
    kind:"observation",date:day,note:"Önceden kaydedilmiş fotoğraflı gözlem",point:[27.505,41.255],photo,
  }});
  await page.reload();
  const setup=page.getByRole("region",{name:"İnternetsiz Saha paketi"});
  await setup.getByLabel("Saha paketi parseli").selectOption(field.id);
  await setup.getByRole("button",{name:"Saha paketini indir"}).click();
  await expect(setup.getByRole("status")).toContainText("çevrimdışı kullanıma hazır");
  await setup.getByRole("button",{name:"Saha paketini aç"}).click();
  await expect(page.getByRole("heading",{name:"İnternetsiz Saha"})).toBeVisible();
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.getByRole("img",{name:"Kaydedilmiş parsel sınırı"})).toBeVisible();
  await expect(page.getByText("Önceden kaydedilmiş fotoğraflı gözlem")).toBeVisible();
  const cached=page.locator('img[data-photo="'+logged.id+'"]');
  await expect.poll(()=>cached.evaluate((node:HTMLImageElement)=>node.complete&&node.naturalWidth>0)).toBe(true);

  const capture=page.locator("#capture");
  await capture.getByLabel("Saha notu").fill("Çevrimdışı yeni gözlem");
  await capture.getByLabel("Fotoğraf").setInputFiles({name:"capture.jpg",mimeType:"image/jpeg",buffer:Buffer.from(photo,"base64")});
  await capture.getByRole("button",{name:"Bu cihazda kaydet"}).click();
  await expect(page.locator("#counts")).toHaveText("1 bekleyen kayıt");
  await capture.getByLabel("Kayıt türü").selectOption("task");
  await capture.getByLabel("Görev adı").fill("İzole tarla kontrolü");
  await capture.getByRole("button",{name:"Bu cihazda kaydet"}).click();
  await expect(page.locator("#counts")).toHaveText("2 bekleyen kayıt");
  await capture.getByLabel("Kayıt türü").selectOption("measurement");
  await capture.getByLabel("Saha notu").fill("Prob ile hacimsel ölçüm");
  await capture.getByLabel("Değer (% hacim)").fill("0");
  await capture.getByLabel("Derinlik (cm)").fill("25");
  await capture.getByLabel("Cihaz veya ölçüm kaynağı").fill("Kabul probu A");
  await page.getByLabel("Boylam").fill("27.505");
  await page.getByLabel("Enlem").fill("41.255");
  await capture.getByRole("button",{name:"Bu cihazda kaydet"}).click();
  await expect(page.locator("#counts")).toHaveText("3 bekleyen kayıt");
  await page.reload();
  await expect(page.locator("#counts")).toHaveText("3 bekleyen kayıt");

  const foreign=await playwright.request.newContext({baseURL,extraHTTPHeaders:{Origin:baseURL!}});
  const admin=await playwright.request.newContext({baseURL,extraHTTPHeaders:{Origin:baseURL!,Cookie:cookie}});
  try {
    const login=await foreign.post("/api/login",{data:{email:"desktop@example.invalid",password:"browser-fixture-password-123"}});
    expect(login.ok()).toBe(true);
    expect((await foreign.get(base+"/"+logged.id+"/photo")).status()).toBe(404);
    expect((await foreign.post(base,{data:{...initial.scope,mutation:uid(),capture:rev,target:rev,entry:{
      kind:"task",date:day,title:"Yetkisiz kayıt",point:null,
    }}})).status()).toBe(403);

    const update=await admin.patch("/api/records/"+field.id,{data:{version:rev.version,geometry:polygon(27.511)}});
    expect(update.ok(),await update.text()).toBe(true);
    await page.context().setOffline(false);
    await expect(page.getByRole("button",{name:"Yeni sınırı haritada incele"})).toHaveCount(3);
    const pending=page.locator("#queue li");
    await pending.nth(0).getByRole("button",{name:"Yeni sınırı haritada incele"}).click();
    await page.getByRole("button",{name:"Şimdi eşitle"}).click();
    await expect(pending.nth(0).getByRole("button",{name:"Yeni sınırı onayla ve eşitle"})).toBeVisible();
    let lost=false;
    await page.route("**"+base,async route=>{
      if(!lost&&route.request().method()==="POST") {
        lost=true;
        const response=await route.fetch();
        expect(response.status()).toBe(201);
        await route.abort();
      } else await route.continue();
    });
    await pending.nth(0).getByRole("button",{name:"Yeni sınırı onayla ve eşitle"}).click();
    await expect.poll(()=>lost).toBe(true);
    await page.getByRole("button",{name:"Şimdi eşitle"}).click();
    await expect(page.locator("#counts")).toHaveText("2 bekleyen kayıt");
    for(const left of [2,1]){
      await pending.first().getByRole("button",{name:"Yeni sınırı haritada incele"}).click();
      await pending.first().getByRole("button",{name:"Yeni sınırı onayla ve eşitle"}).click();
      await expect(page.locator("#counts")).toHaveText((left-1)+" bekleyen kayıt");
    }
    const confirmed=await ok(base);
    expect(confirmed.items).toHaveLength(4);
    const measured=confirmed.items.find((item:{kind:string})=>item.kind==="measurement");
    expect(measured.entry).toMatchObject({value:0,depthCm:25});
    expect(measured.capture.geometry).not.toEqual(measured.accepted.geometry);
    expect(confirmed.tasks.filter((item:{data:{name:string}})=>item.data.name==="İzole tarla kontrolü")).toHaveLength(1);
    expect(confirmed.observations.some((item:{data:{sensor?:{value:number}}})=>item.data.sensor?.value===0)).toBe(true);
    const reloaded=await ok(base);
    expect(reloaded.items.filter((item:{entry:{note?:string}})=>item.entry.note==="Çevrimdışı yeni gözlem")).toHaveLength(1);
    await page.screenshot({path:info.outputPath("saha-cevrimdisi.png"),fullPage:true});
  } finally {await foreign.dispose();await admin.dispose();}
});
