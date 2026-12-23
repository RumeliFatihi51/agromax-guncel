import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { geometryHash } from "../server/analysis-jobs.js";

const origin = process.env.AGROMAX_GUIDANCE_TEST_ORIGIN;
assert.ok(origin && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin), "Use an isolated loopback test runtime.");
const browser = await chromium.launch({headless:true});
const page = await browser.newPage({viewport:{width:1440,height:1000}});
const outsider = await browser.newContext();
page.setDefaultTimeout(25_000);
const api = page.request;
const calendar = new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul"});
const now = new Date();
const day = calendar.format(now);
const earlier = n=>calendar.format(new Date(now.valueOf()-n*86400_000));
const geometry = {type:"Polygon",coordinates:[[[27.5,38.5],[27.501,38.5],[27.501,38.501],[27.5,38.501],[27.5,38.5]]]};
const revision = geometryHash(geometry);
const season = Number(day.slice(0,4))-(day.slice(5,10)<"07-01"?1:0);
const key = ()=>randomBytes(16).toString("hex");
async function json(response, expected=200) {
  assert.equal(response.status(),expected,await response.text());
  return response.json();
}
async function waitFor(fn, limit=30_000) {
  const until=Date.now()+limit;
  while(Date.now()<until) {
    const result=await fn();
    if(result)return result;
    await delay(500);
  }
  throw new Error("Timed out waiting for staged evidence.");
}

try {
  const runtime=await json(await api.get(origin+"/api/runtime"));
  assert.equal(runtime.runtime,"commercial");
  await json(await api.post(origin+"/api/guest",{data:{}}),201);
  await json(await outsider.request.post(origin+"/api/guest",{data:{}}),201);
  const field=await json(await api.post(origin+"/api/records",{data:{
    kind:"field",name:"Kademe 4 QA parseli",geometry,crop:"Buğday",sowingDate:earlier(30),
  }}),201);
  const url=origin+"/api/v1/fields/"+field.id;
  const read=()=>api.get(url+"/data-guidance").then(response=>json(response));
  const initial=await read();
  console.log("Initial scoped guidance returned");
  assert.equal(initial.next.code,"point");
  assert.equal(initial.facts.length,0);
  assert.equal((await outsider.request.get(url+"/data-guidance")).status(),404);
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await page.goto(origin+"/#assistant?field="+field.id);
  const card=page.getByRole("region",{name:"Filiz’in saha değerlendirmesi"});
  await card.getByText(initial.next.text,{exact:true}).waitFor();
  const device=await json(await api.post(url+"/sensors",{data:{name:"QA probu"}}),201);
  const ingest=(id, measuredAt, values)=>api.post(origin+"/api/v1/sensor-readings",{
    headers:{Authorization:"Bearer "+device.token},data:{readings:[{id,measuredAt,values}]},
  });
  const stale=new Date(now.valueOf()-48*3600_000).toISOString();
  await json(await ingest("stale",stale,{soilMoistureVwc:0.28}),201);
  assert.equal((await read()).next.code,"point");
  const reading=new Date().toISOString();
  await json(await ingest("fresh",reading,{soilMoistureVwc:0.31}),201);
  await json(await ingest("fresh",reading,{soilMoistureVwc:0.31}));
  const measured=await read();
  assert.equal(measured.next.code,"soil");
  assert.match(measured.facts[0].text,/31 %/);
  assert.equal(measured.facts.filter(item=>item.code==="sensor/soilMoistureVwc").length,1);
  assert.notEqual(initial.revision,measured.revision);
  // No tab navigation or manual refresh between intake and this assertion.
  await card.getByText(measured.next.text,{exact:true}).waitFor({timeout:25000});
  await card.getByText(/Öneri güncellendi/).waitFor();
  console.log("Live reading updated Filiz without a manual refresh");

  const terra=origin+"/api/v1/terra-brain";
  async function importFile(kind,csv,observedOn=day,source="QA saha kaydı") {
    const result=await json(await api.post(terra+"/fields/"+field.id+"/imports",{
      headers:{"Idempotency-Key":key()},data:{schemaVersion:1,season,geometryVersion:revision,
        kind,csv,source,observedOn,permissionConfirmed:true,origin:"measurement",measurementMethod:"QA kalibre edilmiş ölçüm"},
    }),202);
    const job=await waitFor(async()=>{
      const value=await json(await api.get(terra+"/jobs/"+result.job.id));
      return ["queued","running"].includes(value.job.state)?null:value.job;
    });
    assert.equal(job.state,"succeeded",JSON.stringify(job));
    console.log("Published input:",kind);
  }
  await importFile("soil","field_capacity,wilting_point,root_depth_m,initial_depletion_mm,unit\n0.30,0.12,1,0,m3/m3");
  assert.equal((await read()).next.code,"profile");
  await importFile("weather","date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c\n"+earlier(1)+",4,2,0.8,12");
  const partial=await read();
  assert.equal(partial.coverage.find(item=>item.code==="weather").state,"partial");
  assert.ok(partial.facts.some(item=>item.code.startsWith("weather/") && /3,2 mm/.test(item.text)));
  assert.equal(partial.coverage.find(item=>item.code==="irrigation").state,"missing");
  await importFile("moisture","date,top_cm,bottom_cm,moisture,unit\n"+day+",0,35,0.24,m3/m3");
  assert.equal((await read()).next.code,"profile");
  await importFile("moisture","date,top_cm,bottom_cm,moisture,unit\n"+day+",0,35,0.24,m3/m3\n"+day+",35,100,0.24,m3/m3");
  const profile=await read();
  assert.equal(profile.next.code,"irrigation");
  assert.match(profile.facts[0].text,/60 mm/);
  await json(await api.post(origin+"/api/v1/records/irrigation",{data:{
    fieldId:field.id,date:day,state:"applied",volumeM3:15,method:"drip",
  }}),201);
  const operationalRecord=await read();
  assert.match(operationalRecord.facts.find(item=>item.code==="application/"+day)?.text??"",/15 m³/);
  assert.equal(operationalRecord.coverage.find(item=>item.code==="irrigation").state,"missing");
  const days=[earlier(3),earlier(2),earlier(1)];
  const irrigation="date,gross_mm\n"+days.map(date=>date+",0").join("\n");
  await importFile("irrigation",irrigation);
  const recordedZero=await read();
  assert.equal(recordedZero.next.code,"weather");
  assert.equal(recordedZero.coverage.find(item=>item.code==="irrigation").state,"ready");
  assert.equal(recordedZero.facts.filter(item=>item.code.startsWith("irrigation/")).length,3);
  await json(await api.post(origin+"/api/v1/records/irrigation",{data:{
    fieldId:field.id,date:earlier(1),state:"applied",volumeM3:10,method:"drip",
  }}),201);
  assert.match((await read()).facts.find(item=>item.code==="application/"+earlier(1))?.text??"",/sıfır sulama/);
  await importFile("irrigation","date,gross_mm\n"+earlier(1)+",10",day,"QA çelişkili kayıt");
  assert.equal((await read()).coverage.find(item=>item.code==="irrigation").state,"conflict");
  await importFile("moisture","date,top_cm,bottom_cm,moisture,unit\n"+day+",0,100,0.21,m3/m3",day,"QA çelişkili profil");
  assert.equal((await read()).next.code,"repeat_profile");
  await page.setViewportSize({width:390,height:844});
  await card.getByText(/Bugünkü kök profilleri uyuşmuyor/).waitFor({timeout:25000});
  const fit=await card.evaluate(element=>element.scrollWidth<=element.clientWidth);
  assert.equal(fit,true);
  const moved={type:"Polygon",coordinates:[geometry.coordinates[0].map(([x,y])=>[x+0.01,y])]};
  await json(await api.patch(origin+"/api/records/"+field.id,{data:{geometry:moved,version:field.version}}));
  const changed=await read();
  assert.equal(changed.next.code,"point");
  assert.equal(changed.facts.length,0);
  console.log(JSON.stringify({native:runtime.runtime,automaticUpdate:true,tenantIsolation:true,staleReadingRejected:true,
    explicitZero:true,partialProfileRejected:true,fullProfileDeficitMm:60,conflictingSourceFlagged:true,
    weatherPartial:true,oldBoundaryExcluded:true,fieldLogPreserved:true,widths:[1440,390]}));
} finally {
  await browser.close();
}
