import { expect,test } from "@playwright/test";
import { createHmac,randomUUID } from "node:crypto";

const endpoint="/api/v1/cooperative";
const cookieList=(raw:string,origin:string)=>raw.split("; ").map(pair=>{
  const index=pair.indexOf("=");
  return {name:pair.slice(0,index),value:pair.slice(index+1),url:origin};
});
const kindData={
  erp:{type:"erp.expense",data:{category:"seed",amountMinor:2500,currency:"TRY",reference:"invoice-24"}},
  weather:{type:"weather.observation",data:{station:"Kuzey istasyonu",precipitationMm:0}},
  machine:{type:"machine.work",data:{machine:"Kalibrasyon aracı",activity:"inspection",durationMinutes:45}},
};
test("cooperative triage, cross-farm assignment, SLA, and signed provider delivery",async({page,playwright,baseURL},info)=>{
  test.setTimeout(145_000);
  const farmProject=info.project.name==="mobile"?"mobile":"desktop";
  const engineerProject=farmProject==="desktop"?"mobile":"desktop";
  const origin=baseURL!;
  const farm=await playwright.request.newContext({baseURL,extraHTTPHeaders:{Origin:origin}});
  const engineer=await playwright.request.newContext({baseURL,extraHTTPHeaders:{Origin:origin}});
  const unknown=await playwright.request.newContext({baseURL});
  async function data<T=unknown>(response:Awaited<ReturnType<typeof farm.get>>,status=200){
    expect(response.status(),await response.text()).toBe(status);
    return await response.json() as T;
  }
  try {
    const login=(actor:typeof farm,project:string)=>actor.post("/api/login",{data:{
      email:project+"@example.invalid",password:"browser-fixture-password-123",
    }});
    await data(await login(farm,farmProject));await data(await login(engineer,engineerProject));
    await page.context().addCookies(cookieList(process.env.AGROMAX_BROWSER_UPGRADE_COOKIE!,origin));
    await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
    const main=await data<{org:string}>(await page.request.get(endpoint));
    const member=await data<{actor:string}>(await engineer.get(endpoint));
    const farmInfo=await data<{org:string; name:string}>(await farm.get(endpoint));
    const name="Kabul parseli "+farmProject;
    const parcel=await data<{id:string}>(await farm.post("/api/records",{data:{kind:"field",name,crop:"Buğday",geometry:{
      type:"Polygon",coordinates:[[[27.5,41.2],[27.51,41.2],[27.51,41.21],[27.5,41.21],[27.5,41.2]]],
    }}}),201);
    await page.goto("/#cooperative");
    const desk=page.locator(".coop-desk");
    const heading=desk.getByRole("heading",{name:"Kooperatif Merkezi"});
    await expect(heading).toBeVisible();
    await expect(heading).toHaveCSS("color","rgb(24, 50, 46)");
    await expect(desk.getByRole("navigation",{name:"Kooperatif görünümleri"})).toHaveCSS("display","grid");
    await expect(desk.getByText(name,{exact:true})).toHaveCount(0);
    await data(await farm.post(endpoint+"/grants",{data:{hub:main.org,scope:"dispatch"}}));
    await desk.getByRole("button",{name:"Yenile",exact:true}).click();
    await expect(desk.getByText(name,{exact:true})).toBeVisible();
    await desk.getByRole("radio",{name:"Çiftlikler",exact:true}).check();
    const rank=desk.getByRole("list",{name:"Sıralanan çiftlikler"});
    await rank.getByRole("listitem").filter({hasText:farmInfo.name}).getByRole("button",{name:"Parselleri aç"}).click();
    await expect(desk.getByText(name,{exact:true})).toBeVisible();
    await desk.getByRole("button",{name:"Çiftlikler ve ekip"}).click();
    await desk.getByLabel("Mühendis hesap kimliği").fill(member.actor);
    await desk.getByLabel("Azami açık görev").fill("4");
    await desk.getByRole("button",{name:"Mühendisi kaydet"}).click();
    await expect(desk.getByRole("status")).toContainText("Ekip güncellendi");
    await desk.getByRole("button",{name:"Risk sırası"}).click();
    const target=desk.getByRole("listitem").filter({has:page.getByRole("heading",{name,exact:true})});
    await target.getByRole("button",{name:"Görev ata",exact:true}).click();
    await desk.getByLabel("Görev adı").fill("Nem profilini denetle "+farmProject);
    await desk.getByLabel("SLA (saat)",{exact:true}).fill("6");
    await desk.getByRole("button",{name:"Görevi kaydet"}).click();
    await expect(desk.getByRole("status")).toContainText("Saha görevi atandı");
    await desk.getByRole("button",{name:"Görevler ve SLA"}).click();
    await expect(desk.getByRole("heading",{name:"Nem profilini denetle "+farmProject})).toBeVisible();
    const current=await data<{rows:Array<{field:string;id:string;engineer:string;farm:string;revision:number}>}>(await engineer.get(endpoint+"/tasks"));
    const task=current.rows.find((row:{field:string})=>row.field===parcel.id);
    expect(task).toBeTruthy();
    if(!task)throw new Error("Assigned task missing");
    expect(task.engineer).toBe(member.actor);
    expect(task.farm).toBe(farmInfo.org);
    await data(await engineer.post(endpoint+"/tasks/"+task.id,{data:{action:"start",revision:task.revision,note:""}}));
    await data(await engineer.post(endpoint+"/tasks/"+task.id,{data:{action:"done",revision:task.revision+1,note:"Nem profili kaydedildi."}}));
    await desk.getByLabel("Görev durumu").selectOption("closed");
    await desk.getByRole("button",{name:"Yenile",exact:true}).click();
    const closed=desk.getByRole("listitem").filter({hasText:"Nem profilini denetle "+farmProject});
    await expect(closed).toContainText("Zamanında kapandı");
    await closed.getByRole("button",{name:"Geçmiş"}).click();
    await expect(closed.getByText("Nem profili kaydedildi.",{exact:true})).toBeVisible();
    expect(await desk.evaluate(element=>element.scrollWidth<=element.clientWidth+2)).toBe(true);
    await desk.screenshot({path:info.outputPath("kooperatif-gorev.png")});
    if(process.env.AGROMAX_COOP_BROWSER==="1"){
      const candidate="7e".repeat(15)+(farmProject==="desktop"?"01":"02");
      const setRule=await page.request.post(endpoint+"/rule",{data:{enabled:true,minRisk:"urgent",slaHours:8}});
      await data(setRule);
      await expect.poll(async()=>{
        const queue=await data<{rows:Array<{field:string;mode:string}>}>(await page.request.get(endpoint+"/tasks"));
        return queue.rows.filter(row=>row.field===candidate).map(row=>row.mode);
      },{timeout:45_000,intervals:[1000,2000,4000]}).toEqual(["auto"]);
      await data(await page.request.post(endpoint+"/rule",{data:{enabled:false,minRisk:"urgent",slaHours:8}}));
    }

    for(const [kind,fixture] of Object.entries(kindData)){
      const connector=await data<{fieldsPath:string;eventsPath:string;token:string;webhookKey:string;id:string}>(await farm.post(endpoint+"/connectors",{data:{kind,field:parcel.id,label:"Kabul "+kind,days:5}}),201);
      const auth={Authorization:"Bearer "+connector.token};
      const catalog=await data<{fields:Array<{id:string;geometry:string}>}>(await unknown.get(connector.fieldsPath,{headers:auth}));
      expect(catalog.fields.map((item:{id:string})=>item.id)).toEqual([parcel.id]);
      const body=JSON.stringify({id:randomUUID(),field:parcel.id,geometry:catalog.fields[0]!.geometry,
        observedAt:new Date().toISOString(),...fixture},null,2);
      const timestamp=String(Math.floor(Date.now()/1000));
      const headers={"Content-Type":"application/json","X-Agromax-Timestamp":timestamp,
        "X-Agromax-Signature":"sha256="+createHmac("sha256",connector.webhookKey).update(timestamp+"."+connector.eventsPath+"."+body).digest("hex")};
      expect((await unknown.post(connector.eventsPath,{headers,data:body+" "})).status()).toBe(401);
      await data(await unknown.post(connector.eventsPath,{headers,data:body}),201);
      expect((await data<{replayed:boolean}>(await unknown.post(connector.eventsPath,{headers,data:body}))).replayed).toBe(true);
      await data(await farm.post(endpoint+"/connectors/"+connector.id+"/revoke",{data:{}}));
      expect((await unknown.get(connector.fieldsPath,{headers:auth})).status()).toBe(401);
    }
    const inbox=await data<{deliveries:Array<{field:string}>}>(await farm.get(endpoint+"/connectors"));
    expect(inbox.deliveries.filter((row:{field:string})=>row.field===parcel.id)).toHaveLength(3);
    expect((await data<{deliveries:unknown[]}>(await page.request.get(endpoint+"/connectors"))).deliveries).toHaveLength(0);
    await data(await farm.post(endpoint+"/grants",{data:{hub:main.org,scope:"revoke"}}));
    expect((await engineer.get(endpoint+"/tasks/"+task.id)).status()).toBe(404);
    const revoked=await data<{total:number}>(await page.request.get(endpoint+"/triage?farm="+farmInfo.org));
    expect(revoked.total).toBe(0);
  } finally {
    await farm.dispose();await engineer.dispose();await unknown.dispose();
  }
});
