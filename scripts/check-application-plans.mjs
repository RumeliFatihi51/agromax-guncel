import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { unzipSync } from "fflate";

const origin=process.env.AGROMAX_GUIDANCE_TEST_ORIGIN;
assert.match(origin||"",/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const outsider=await browser.newContext();
const api=page.request;
const key=()=>randomBytes(16).toString("hex");
async function json(response,status=200) {
  assert.equal(response.status(),status,await response.text());
  return response.json();
}
const polygon=(west,east)=>({type:"Polygon",coordinates:[[[west,41],[east,41],[east,41.001],[west,41.001],[west,41]]]});
const fixtureDir=process.env.AGROMAX_EXPORT_QA_DIR;
const date=(offset=0)=>new Date(Date.now()+offset*86400000).toISOString().slice(0,10);
try {
  await json(await api.get(origin+"/api/runtime"));
  await json(await api.post(origin+"/api/guest",{data:{}}),201);
  await json(await outsider.request.post(origin+"/api/guest",{data:{}}),201);
  const field=await json(await api.post(origin+"/api/records",{data:{kind:"field",name:"Bölüm 2A QA parseli",
    geometry:polygon(27.5,27.502),crop:"Kışlık buğday",location:"Tekirdağ"}}),201);
  const fieldPath=origin+"/api/v1/fields/"+field.id;
  const path=fieldPath+"/application-plans";
  const read=()=>api.get(path).then(response=>json(response));
  const {geometry,today}=await read();
  const boundaries=[];
  for(const [name,shape] of [["Batı",polygon(27.5,27.50095)],["Doğu",polygon(27.50105,27.502)]]) {
    boundaries.push((await json(await api.post(fieldPath+"/learning/zone-twins",{data:{name,fieldRevision:geometry,
      boundary:{type:"drawn",shape}}}),201)).boundary);
  }
  const zones=(await read()).zones.filter(zone=>zone.id!=="parcel");
  assert.equal(zones.length,2);
  assert.equal((await outsider.request.get(path)).status(),404);
  const labels={irrigation:"Sulama",nutrition:"Gübreleme",protection:"Bitki koruma",scouting:"Saha kontrolü"};
  const approval={reviewer:"İzole kabul gözlemcisi",confirmation:true};
  const send=(command,status=200)=>api.post(path,{data:{mutation:key(),...command}}).then(response=>json(response,status));
  const [boundary]=boundaries;
  const zonePath=fieldPath+"/learning/zone-twins/"+boundary.zone;
  const postZone=(part,data)=>api.post(zonePath+"/"+part,{data}).then(response=>json(response,201));
  const {season}=await postZone("seasons",{boundary:boundary.id,sowing:date(-5),
    settings:{efficiency:0.8,thresholdFraction:0.5,baseTemperature:0}});
  const scope={boundary:boundary.id,season:season.id};
  const source=(kind,payload)=>postZone("inputs",{...scope,kind,source:"İzole ölçüm defteri",method:"Saha kabul girdisi",
    observedOn:date(-1),consent:true,...payload});
  const first=date(-3);
  const point=[27.5004,41.0004];
  await source("soil",{value:{date:first,point,fieldCapacity:.30,wiltingPoint:.15,rootDepthCm:100}});
  const initial=(await source("moisture",{value:{date:first,point,timing:"day_end",
    layers:[{topCm:0,bottomCm:100,fraction:.205}]}})).receipt;
  const fixedDays=[date(-2),date(-1)];
  await source("weather",{point,rows:fixedDays.map(date=>({date,et0Mm:5,effectiveRainMm:0,cropCoefficient:1,meanTempC:16}))});
  await source("irrigation",{rows:fixedDays.map(date=>({date,grossMm:0}))});
  const {assessment}=await postZone("assessments",scope);
  const suggestions=(await read()).suggestions;
  const suggested=suggestions[boundary.id];
  assert.equal(suggested?.assessment,assessment.id,JSON.stringify(assessment.result));
  assert.ok(suggested.rate>0);
  assert.equal(suggestions[boundaries[1].id],undefined);
  await page.addInitScript(()=>localStorage.setItem("agromax.locale","tr"));
  const card=page.getByRole("region",{name:"Bölgesel uygulama planları"});
  await page.goto(origin+"/#prescriptions?field="+field.id);
  await card.getByLabel("Bölge seç").selectOption(boundary.id);
  const fieldset=card.locator("fieldset").filter({hasText:"Batı ·"});
  const rateInput=fieldset.locator('input[name^="rate-"]');
  assert.equal(Number(await rateInput.inputValue()),suggested.rate);
  await rateInput.fill(String(suggested.rate+1));
  await card.getByLabel("Plan adı").fill("QA düzenlenmiş öneri");
  await fieldset.getByLabel("Uygulanacak iş veya saha kontrolü").fill("Saha kabulü");
  await card.getByRole("button",{name:"Taslağı kaydet",exact:true}).click();
  await card.getByRole("heading",{name:"QA düzenlenmiş öneri · Taslak",exact:true}).waitFor();
  const recorded=(await read()).rows.find(row=>row.plan.name==="QA düzenlenmiş öneri");
  assert.equal(recorded.plan.zones[0].rate,suggested.rate+1);
  assert.equal(recorded.plan.zones[0].reference,"zone-assessment:"+assessment.id);
  await card.getByLabel("İnceleyen kişi veya yetkili uzman").fill(approval.reviewer);
  await card.getByRole("checkbox").check();
  await card.getByRole("button",{name:"Planı onayla",exact:true}).click();
  await card.getByRole("button",{name:/ISOXML/}).waitFor();
  const downloading=page.waitForEvent("download");
  await card.getByRole("button",{name:/ISOXML/}).click();
  assert.match((await downloading).suggestedFilename(),/^agromax-isoxml-.*\.zip$/);
  const forged=await send({action:"create",geometry,plan:{kind:"irrigation",name:"Geçersiz kaynak",day:today,currency:"TRY",
    zones:[{zone:boundary.id,activity:"Saha kabulü",reference:"zone-assessment:"+key(),evidenceDay:suggested.day,
      rate:suggested.rate,costMinor:null}]}},201);
  await send({action:"approve",id:forged.row.id,version:forged.row.version,...approval},409);
  await source("moisture",{replaces:initial.id,revisionReason:"Cihaz okuması yeniden doğrulandı.",
    value:{date:first,point,timing:"day_end",layers:[{topCm:0,bottomCm:100,fraction:.23}]}});
  const refreshed=(await read()).suggestions[boundary.id];
  assert.notEqual(refreshed?.assessment,assessment.id);
  assert.ok(!refreshed||refreshed.rate<suggested.rate);
  if(fixtureDir)await mkdir(fixtureDir,{recursive:true});
  let last;
  for(const [kind,label] of Object.entries(labels)) {
    const plan={kind,name:"QA "+label,day:today,currency:"TRY",zones:zones.map((item,index)=>({
      zone:item.id,activity:"Kayıtlı saha uygulaması "+index,reference:kind==="irrigation"?"":"İzole saha dayanağı "+index,
      evidenceDay:kind==="irrigation"?null:today,rate:kind==="irrigation"?5+index:kind==="nutrition"?10+index:null,costMinor:10000+index,
    }))};
    const command={action:"create",geometry,plan,mutation:key()};
    const created=await send(command,201);
    const replay=await send(command);
    assert.equal(replay.row.id,created.row.id);
    assert.equal(replay.replayed,true);
    let row=created.row;
    assert.equal((await api.get(path+"/"+row.id+"/report?format=isoxml")).status(),409);
    if(kind==="irrigation") {
      await send({action:"approve",id:row.id,version:row.version,...approval},422);
      const overlap={...plan,zones:[plan.zones[0],{...plan.zones[1],zone:"parcel"}]};
      await send({action:"create",geometry,plan:overlap},422);
      plan.zones.forEach(item=>{item.reference="QA nem profili";item.evidenceDay=today;});
      row=(await send({action:"edit",id:row.id,version:row.version,plan})).row;
      assert.ok(Math.abs(row.plan.quantity-zones.reduce((sum,zone,index)=>sum+zone.areaM2*(5+index)/1000,0))<1e-9);
    }
    if(kind==="nutrition")assert.ok(Math.abs(row.plan.quantity-zones.reduce((sum,zone,index)=>sum+zone.areaM2*(10+index)/10000,0))<1e-9);
    if(["protection","scouting"].includes(kind))assert.equal(row.plan.quantity,null);
    row=(await send({action:"approve",id:row.id,version:row.version,...approval})).row;
    assert.equal(row.state,"approved");
    for(const format of ["shapefile","isoxml"]) {
      const endpoint=path+"/"+row.id+"/report?format="+format;
      const response=await api.get(endpoint);
      assert.equal((await outsider.request.get(endpoint)).status(),404);
      const equipment=kind==="irrigation"||kind==="nutrition";
      assert.equal(response.status(),equipment?200:422,response.ok()?"":await response.text());
      if(equipment) {
        const bytes=await response.body();
        const manifest=unzipSync(bytes);
        assert.ok(manifest[format==="isoxml"?"TASKDATA/TASKDATA.XML":"PRESCRIPTION.SHP"]);
        if(fixtureDir)await writeFile(join(fixtureDir,kind+"-"+format+".zip"),bytes);
      }
    }
    await send({action:"edit",id:row.id,version:row.version,plan},409);
    const outcomes=row.plan.zones.map((item,index)=>({zone:item.zone,disposition:index?"skipped":"partial",
      areaHa:index?0:item.region.areaM2/20000,amount:row.plan.unit?(index?0:item.quantity/2):null,
      costMinor:index?0:3500,note:index?"Bu bölge uygulanmadı.":"Yarım alan gerçekleşti."}));
    await send({action:"complete",id:row.id,version:row.version,day:today,zones:outcomes.slice(0,1)},422);
    if(kind==="scouting") {
      const logged=await json(await api.post(origin+"/api/platform/records",{data:{kind:"observation",fieldId:field.id,
        name:"QA doğu saha gözlemi",payload:{observedAt:today,notes:"Saha örneği kaydedildi.",category:"crop",
          coordinate:[27.5015,41.0005]}}}),201);
      const index=row.plan.zones.findIndex(item=>item.region.name==="Doğu");
      const wrong=outcomes.map((item,i)=>i===1-index?{...item,observation:logged.record.id}:item);
      await send({action:"complete",id:row.id,version:row.version,day:today,zones:wrong},422);
      outcomes[index].observation=logged.record.id;
    }
    row=(await send({action:"complete",id:row.id,version:row.version,day:today,zones:outcomes})).row;
    assert.equal(row.state,"completed");
    assert.equal(row.outcome.costDeltaMinor,-16501);
    if(kind==="scouting")assert.ok(row.outcome.zones.some(item=>item.linked?.version===1));
    assert.ok(row.outcome.areaDeltaHa<0);
    const report=await json(await api.get(path+"/"+row.id+"/report"));
    assert.equal(report.features.length,2);
    assert.equal(report.properties.purpose,"human_review");
    assert.equal((await outsider.request.get(path+"/"+row.id+"/report")).status(),404);
    const audit=await json(await api.get(path+"/"+row.id));
    assert.equal(audit.events[0].action,"complete");
    assert.equal(audit.events.at(-1).action,"create");
    console.log(label+" · taslak, onay, gerçekleşen farkı ve rapor geçti");
    last=row;
  }
  const facts=await json(await api.get(origin+"/api/v1/assistant/facts?fieldId="+field.id+"&locale=tr"));
  assert.equal(facts.facts.filter(fact=>fact.id.startsWith("application-")).length,4);
  await page.reload();
  await card.getByRole("heading",{name:"Yeni uygulama planı"}).waitFor({timeout:25000});
  await card.getByLabel("Kayıtlı plan").selectOption(last.id);
  await card.getByRole("heading",{name:"Plan ve gerçekleşen farkı"}).waitFor();
  await card.getByLabel("İş türü").selectOption("scouting");
  await card.getByLabel("Plan adı").fill("QA tarayıcı saha kontrolü");
  await card.getByLabel("Uygulanacak iş veya saha kontrolü").fill("Bitki örtüsünü yerinde kontrol et.");
  await card.getByRole("button",{name:"Taslağı kaydet",exact:true}).click();
  await card.getByRole("heading",{name:"QA tarayıcı saha kontrolü · Taslak",exact:true}).waitFor();
  await card.getByLabel("İnceleyen kişi veya yetkili uzman").fill("QA tarayıcı sorumlusu");
  await card.getByRole("checkbox").check();
  await card.getByRole("button",{name:"Planı onayla",exact:true}).click();
  await card.getByLabel("Saha bulgusu veya uygulama notu").fill("Parsel yerinde incelendi.");
  await card.getByRole("button",{name:"Gerçekleşmeyi kaydet",exact:true}).click();
  await card.getByRole("heading",{name:"QA tarayıcı saha kontrolü · Tamamlandı",exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+"/#tasks?field="+field.id);
  await card.getByLabel("Kayıtlı plan").selectOption(last.id);
  await card.getByRole("heading",{name:"Plan ve gerçekleşen farkı"}).waitFor();
  assert.equal(await card.evaluate(node=>node.scrollWidth<=node.clientWidth),true);
  await json(await api.patch(origin+"/api/records/"+field.id,{data:{version:field.version??1,geometry:polygon(27.51,27.512)}}));
  assert.equal((await json(await api.get(path+"/"+last.id))).row.current,false);
  console.log(JSON.stringify({fourWorkflows:true,twoZones:true,idempotency:true,foreignTenant:true,
    missingEvidenceRejected:true,overlapRejected:true,boundaryArchive:true,desktopMobile:true,uiWorkflow:true,
    filizReadsOutcomes:true,observationScope:true,editableModelRate:true,machineExports:true}));
} finally {await browser.close();}
