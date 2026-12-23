import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin=process.env.AGROMAX_GUIDANCE_TEST_ORIGIN;
assert.ok(origin&&/^http:\/\/127\.0\.0\.1:\d+$/.test(origin),"Use an isolated loopback test runtime.");
const browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000}});
page.setDefaultTimeout(25_000);
const other=await browser.newContext();
const api=page.request;
const geometry={type:"Polygon",coordinates:[[[27.5,38.5],[27.501,38.5],[27.501,38.501],[27.5,38.501],[27.5,38.5]]]};
const card=page.getByRole("region",{name:"Filiz’in saha değerlendirmesi"});
const day=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul"}).format(new Date());
async function json(response,status=200) {
  assert.equal(response.status(),status,await response.text());
  return response.json();
}
async function parcel(name) {
  return json(await api.post(origin+"/api/records",{data:{kind:"field",name,geometry,crop:"Buğday"}}),201);
}
const base=field=>origin+`/api/v1/fields/${field.id}`;
const path=field=>base(field)+"/data-guidance/follow-ups";
const read=(field,locale="tr")=>api.get(path(field)+"?locale="+locale).then(response=>json(response));
const payload=current=>({revision:current.revision,geometry:current.geometry,locale:"tr"});
async function assertScreen(screen,field,marker) {
  await page.goto(origin+`/#${screen}?field=${field.id}`);
  await card.getByText(marker,{exact:true}).waitFor();
}
try {
  await json(await api.get(origin+"/api/runtime"));
  await json(await api.post(origin+"/api/guest",{data:{}}),201);
  await json(await other.request.post(origin+"/api/guest",{data:{}}),201);
  const field=await parcel("Kademe 5 QA · sensör");
  const manualField=await parcel("Kademe 5 QA · saha formu");
  const initial=(await read(field)).current;
  assert.equal(initial.next.code,"point");
  assert.equal((await read(field,"en")).current.revision,initial.revision);
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  await assertScreen("assistant",field,initial.next.text);
  await card.getByRole("button",{name:"Saha kontrolünü başlat",exact:true}).click();
  await card.getByText("Bu kontrol açıldıktan sonra kaydedilen uygun bir ölçüm bekleniyor.").waitFor();
  const started=await read(field);
  assert.equal(started.followUps.length,1);
  const id=started.followUps[0].id;
  const repeats=await Promise.all(Array.from({length:4},()=>api.post(path(field),{data:payload(initial)})));
  assert.ok(repeats.every(response=>response.status()===200));
  for(const repeat of repeats)assert.equal((await repeat.json()).followUp.id,id);
  assert.equal((await other.request.get(path(field))).status(),404);
  assert.equal((await other.request.get(path(field)+"/"+id)).status(),404);

  const device=await json(await api.post(base(field)+"/sensors",{data:{name:"Kademe 5 sensörü"}}),201);
  async function ingest(event,value) {
    await json(await api.post(origin+"/api/v1/sensor-readings",{
      headers:{Authorization:"Bearer "+device.token},data:{readings:[{
        id:event,measuredAt:new Date().toISOString(),values:{soilMoistureVwc:value},
      }]},
    }),201);
  }
  await ingest("follow-up-first",0.30);
  await card.getByRole("combobox",{name:"Kontrolde kullanılan ölçüm"}).waitFor({timeout:25000});
  const following=await read(field);
  const source=following.followUps[0].eligible[0];
  assert.ok(source);
  assert.equal(following.current.next.code,"soil");
  assert.notEqual(following.current.revision,initial.revision);
  assert.equal((await api.post(path(field),{data:payload({...initial,revision:"f".repeat(64)})})).status(),409);
  assert.equal((await api.post(path(manualField)+"/"+id+"/complete",{data:{source:source.id,digest:source.digest}})).status(),404);
  assert.equal((await api.post(path(field)+"/"+id+"/complete",{data:{source:source.id,digest:"f".repeat(64)}})).status(),409);
  const note="Parselde aynı noktadan nem ölçümü alındı.";
  await card.getByRole("combobox",{name:"Kontrolde kullanılan ölçüm"}).selectOption(source.id);
  await card.getByLabel("Saha notu",{exact:true}).fill(note);
  await card.getByRole("button",{name:"Sonucu kaydet",exact:true}).click();
  await card.getByText("Ölçüm kaydedildi. Öneri değişti.",{exact:true}).waitFor();
  const completed=(await json(await api.get(path(field)+"/"+id))).followUp;
  assert.equal(completed.before.next.code,"point");
  assert.equal(completed.outcome.after.next.code,"soil");
  assert.equal(completed.outcome.measurement.value,0.30);
  assert.ok(completed.outcome.changes.some(change=>change.code==="point"&&change.from==="missing"&&change.to==="ready"));
  assert.ok(completed.outcome.added.includes(source.id));
  const replay=await json(await api.post(path(field)+"/"+id+"/complete",{data:{source:source.id,digest:source.digest,note}}));
  assert.equal(replay.followUp.closedAt,completed.closedAt);
  assert.equal((await api.post(path(field)+"/"+id+"/complete",{data:{source:source.id,digest:source.digest,note:"Başka not"}})).status(),409);
  console.log("Sensor to recommendation, saved result and immutable replay passed");

  // All four screens render the same server revision and the same saved result.
  for(const screen of ["twin","terra-brain","tasks","assistant"]) {
    await assertScreen(screen,field,following.current.revision.slice(0,12));
    await card.getByText("Ölçüm kaydedildi. Öneri değişti.",{exact:true}).waitFor();
  }
  await ingest("follow-up-second",0.35);
  assert.notEqual((await read(field)).current.revision,following.current.revision);
  assert.deepEqual((await json(await api.get(path(field)+"/"+id))).followUp.outcome,completed.outcome);
  await json(await api.patch(origin+"/api/records/"+field.id,{data:{version:field.version??1,geometry:{
    type:"Polygon",coordinates:[geometry.coordinates[0].map(([x,y])=>[x+0.01,y])],
  }}}));
  const historical=(await json(await api.get(path(field)+"/"+id))).followUp;
  assert.equal(historical.currentBoundary,false);
  assert.deepEqual(historical.outcome,completed.outcome);
  assert.equal((await read(field)).current.next.code,"point");
  console.log("Filiz, Digital Twin, Research and Field screens share one revision; archived boundary is preserved");

  const manualBefore=(await read(manualField)).current;
  const manualStart=await json(await api.post(path(manualField),{data:payload(manualBefore)}),201);
  await json(await api.post(origin+"/api/platform/records",{data:{
    kind:"observation",fieldId:manualField.id,name:"Kademe 5 QA nem kaydı",
    payload:{observedAt:day,notes:"Deneme parseli noktası",category:"sensor",coordinate:[27.5005,38.5005],
      sensor:{metric:"soilMoisture",device:"El tipi nem ölçer",value:32}},
  }}),201);
  const manualCheck=(await read(manualField)).followUps[0];
  const reading=manualCheck.eligible[0];
  assert.ok(reading?.id.startsWith("record:"));
  assert.equal(reading.value,0.32);
  const manualResult=await json(await api.post(path(manualField)+"/"+manualStart.followUp.id+"/complete",{
    data:{source:reading.id,digest:reading.digest},
  }),201);
  assert.equal(manualResult.followUp.outcome.after.next.code,"soil");
  await page.setViewportSize({width:390,height:844});
  await assertScreen("twin",manualField,"Ölçüm kaydedildi. Öneri değişti.");
  assert.equal(await card.evaluate(element=>element.scrollWidth<=element.clientWidth),true);
  console.log(JSON.stringify({sensor:true,manualFieldRecord:true,oldGeometry:true,idempotent:true,
    tenantIsolation:true,localesShareRevision:true,sharedScreens:4,widths:[1440,390]}));
} finally { await browser.close(); }
