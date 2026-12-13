import assert from "node:assert/strict";
import test from "node:test";
import { createCommercialApplication } from "../../app";
import { farmRecords } from "../../db/schema";
import { createStore } from "../../db/store";
import { encryptedBackup,restoreEncryptedBackup } from "../../operations/backup";
import { uid } from "../../organizations/service";
import { scoped } from "../../terra-brain/service";
import { addDays } from "../water-pilot";
import { geometry } from "../water-pilot-fixture";
import { fieldForLearning } from "../service";
import { fieldScope,findBoundary } from "../zone-twin/zones";
import { seasonById } from "../zone-twin/receipts";
import { actualInput } from "./contracts";
import { recordActual } from "./actuals";
import { planById } from "./plan-store";
import { importExpenses, importExpensesInput } from "./cost-import";
import { profileReview } from "./profile-review";
import { trialMaterial } from "./trial-material";
import { saveZoneInput } from "../zone-twin/receipts";
import { saveAssessment } from "../zone-twin/assessments";

const host="http://localhost:5189";
const crop="Kışlık buğday";
const today=new Date().toISOString().slice(0,10),tomorrow=addDays(today,1);
const past=addDays(today,-3),middle=addDays(today,-2),yesterday=addDays(today,-1);
const weather=(date:string)=>({date,et0Mm:5,effectiveRainMm:0,cropCoefficient:1,meanTempC:18});
const sowing=addDays(today,-5);
const rates={waterMinorPerM3:200,energyMinorPerKWh:550,laborMinorPerHour:10000,setupMinorPerApplication:1500,
  pumpWatts:2000,flowLitersPerHour:100000,laborPeople:2,setupMinutes:3};
const tokens=()=>uid();

test("verified decision opens scoped economy, rejects conflicts, reconciles actuals and restores the phase-four packet",async()=>{
  const store=await createStore({migrate:true});
  const old=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  try {
    const app=await createCommercialApplication({store,baseURL:host,secret:"isolated-zone-economy-local-api-test",
      rateLimit:false,enforceQuota:false});
    async function request(route:string,cookie:string,body?:unknown) {
      const response=await app.handle(new Request(host+route,{method:body===undefined?"GET":"POST",
        headers:{Origin:host,Cookie:cookie,"Content-Type":"application/json"},
        ...(body===undefined?{}:{body:JSON.stringify(body)}),
      }));
      return {status:response.status,text:await response.text(),type:response.headers.get("content-type"),
        cookie:response.headers.getSetCookie().map(row=>row.split(";")[0]).join("; ")};
    }
    const owner=(await request("/api/guest","",{})).cookie;
    const visitor=(await request("/api/guest","",{})).cookie;
    async function json(path:string,payload?:unknown,status=payload===undefined?200:201) {
      const response=await request(path,owner,payload);
      assert.equal(response.status,status,response.text);
      return JSON.parse(response.text);
    }

    const org=(await json("/api/v1/bootstrap")).organizations[0].id;
    const field=uid();
    await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",
      body:JSON.stringify({name:"İzole ekonomi test parseli",geometry,crop,location:"Tekirdağ"})});
    const root="/api/v1/fields/"+field+"/learning/zone-twins";
    const {fieldRevision}=await json(root);
    async function seed(name:string,x:number,forecast:boolean,fieldRoot=root,revision=fieldRevision) {
      const shape={type:"Polygon",coordinates:[[
        [x,41.2515],[x+.0006,41.2515],[x+.0006,41.2535],[x,41.2535],[x,41.2515],
      ]]};
      const {boundary}=await json(fieldRoot,{name,fieldRevision:revision,boundary:{type:"drawn",shape}});
      const base=fieldRoot+"/"+boundary.zone;
      const {season}=await json(base+"/seasons",{boundary:boundary.id,sowing,
        settings:{efficiency:.8,thresholdFraction:.5,baseTemperature:0}});
      const point=[x+.0005,41.252];
      const key={boundary:boundary.id,season:season.id};
      const qs="?"+new URLSearchParams(key);
      const source={source:"İzole fiziksel veri",method:"Yazılım test girdisi",observedOn:yesterday,consent:true};
      const write=(kind:string,data:object)=>json(base+"/inputs",{...key,...source,kind,...data});
      await write("soil",{value:{date:past,point,fieldCapacity:.3,wiltingPoint:.15,rootDepthCm:100}});
      const moisture=(date:string,fraction:number)=>write("moisture",{value:{date,point,timing:"day_end",layers:[
        {topCm:0,bottomCm:100,fraction},
      ]}});
      await moisture(past,.214);
      await write("weather",{point,rows:[middle,yesterday].map(weather)});
      await write("irrigation",{rows:[middle,yesterday].map(date=>({date,grossMm:0}))});
      await moisture(yesterday,.20);
      if(forecast)await write("forecast",{observedOn:today,rows:[today,tomorrow].map(weather)});
      const reason=base+"/reasoning";
      const {run}=await json(reason+"/runs",key);
      assert.equal(run.result.planning.mode,"scenario_ready");
      const {handoff}=await json(reason+"/handoffs",{...key,run:run.id,action:"compare_water_options",
        reason:"Kaynaklı sulama seçeneklerini aç.",expected:run.resultDigest});
      const economy=base+"/economics";
      return {economy,reason,base,boundary,season,key,qs,handoff,write,point};
    }
    const north=await seed("Kuzey",27.5013,true);
    const south=await seed("Güney",27.5024,true);
    const missing=await seed("Tahmin boşluğu",27.5036,false);
    const otherField=uid();
    await store.db.insert(farmRecords).values({id:otherField,organizationId:org,kind:"field",
      body:JSON.stringify({name:"İkinci parsel pompa testi",geometry,crop,location:"Tekirdağ"})});
    const otherRoot="/api/v1/fields/"+otherField+"/learning/zone-twins";
    const otherRevision=(await json(otherRoot)).fieldRevision;
    const east=await seed("İkinci parseldeki bölge",27.5014,true,otherRoot,otherRevision);
    const contextOf=(item:typeof north)=>json(item.economy+"/context"+item.qs+"&handoff="+item.handoff.id);
    const context=(await contextOf(north)).context;
    assert.equal(context.supportedDays,2);
    assert.equal(context.days[2].code,"forecast_missing");
    assert.equal(context.starting.firstPlanningDay,today);
    assert.equal((await contextOf(missing)).context.supportedDays,0);

    const tariffInput={label:"Ortak pompa masrafı",source:"Sayaç hesap tablosu",reason:"Vergi dahil test fiyatları",
      startsOn:today,endsOn:addDays(today,8),permission:true,rates};
    const tariff=async(item:typeof north)=>(await json(item.economy+"/tariffs",{...item.key,...tariffInput})).tariff;
    const first=await tariff(north),second=await tariff(south),unready=await tariff(missing),eastTariff=await tariff(east);
    assert.equal((await tariff(north)).id,first.id);
    const compares=(item:typeof north,tariff:typeof first,horizon=2)=>{
      return {...item.key,handoff:item.handoff.id,tariff:tariff.id,horizon,request:tokens(),strategy:"minimum_stress",
        limits:{availableLiters:900000,budgetMinor:999000,maxDepthMm:30,resource:"ortak-pompa",minGapDays:1,maxApplications:1,
          worstStressDays:null,worstDrainageMm:null,windows:[{date:tomorrow,startMinute:600,endMinute:980}]},
        sensitivity:{dryRainPercent:60,wetRainPercent:120,etVariationPercent:10,priceVariationPercent:15},
        baseline:{name:"Mevcut plan",applications:[{date:tomorrow,depthMm:20,startMinute:600}]},
        alternative:{name:"Alternatif",applications:[{date:tomorrow,depthMm:25,startMinute:600}]},depthOptionsMm:[5,10,15,20,25],
      };
    };
    assert.equal((await json(missing.economy+"/runs",compares(missing,unready),422)).code,"ZONE_ECONOMY_FORECAST");
    const input=compares(north,first);
    const [same,other]=await Promise.all([json(north.economy+"/runs",input),json(north.economy+"/runs",input)]);
    const run=same.run;
    assert.equal(run.id,other.run.id);
    assert.equal((await json(north.economy+"/runs",{...input,depthOptionsMm:[10]},409)).code,"ZONE_ECONOMY_REQUEST_REUSED");
    assert.equal((await json(north.economy+"/runs/"+run.id+"/replay"+north.qs)).replay.valid,true);
    assert.equal((await request(north.economy+"/runs/"+run.id+north.qs,visitor)).status,404);
    assert.equal((await request(north.economy+"/context"+north.qs+"&handoff="+south.handoff.id,owner)).status,404);
    const revision=(await json(north.economy+"/tariffs",{...north.key,...tariffInput,previous:first.id,
      reason:"Elektrik bedelinin güncel sürümü",rates:{...rates,energyMinorPerKWh:900}})).tariff;
    const northChoice=run.result.alternatives.find((row:{domain:string})=>row.domain==="baseline");
    const confirm=(item:typeof north,run:typeof same.run,candidate:string)=>{
      return {...item.key,run:run.id,candidate,expected:run.resultDigest,note:"Ortak kaynağı bu saatlerde ayır.",request:tokens()};
    };
    assert.equal((await json(north.economy+"/plans",confirm(north,run,northChoice.id),409)).code,"ZONE_ECONOMY_TARIFF_REVISED");
    assert.equal((await json(north.economy+"/tariffs"+north.qs)).tariffs.some((item:{id:string;revised:boolean})=>item.id===first.id&&item.revised),true);

    const northNew=(await json(north.economy+"/runs",compares(north,revision))).run;
    const southRun=(await json(south.economy+"/runs",compares(south,second))).run;
    const eastRun=(await json(east.economy+"/runs",compares(east,eastTariff))).run;
    const difference=(await json(north.economy+"/runs/"+northNew.id+"/compare"+north.qs+"&before="+run.id)).comparison;
    assert.equal(difference.changed.tariff,true);
    assert.equal(difference.changed.physics,false);
    assert.equal(difference.nominalCost.nominalTariffDeltaMinor,difference.nominalCost.totalDeltaMinor);
    assert.equal(difference.nominalCost.operatingAssumptionDeltaMinor,0);
    assert.equal(difference.physicalOutcome.worstStressDays,0);
    assert.equal((await json(north.economy+"/runs/"+run.id+"/compare"+north.qs+"&before="+southRun.id,undefined,404)).code,"ZONE_ECONOMY_RUN_NOT_FOUND");
    const schedule=confirm(north,northNew,northNew.result.alternatives[0].id);
    const {plan}=await json(north.economy+"/plans",schedule);
    assert.equal((await json(north.economy+"/plans",schedule)).plan.id,plan.id);
    const conflict=await json(south.economy+"/plans",confirm(south,southRun,southRun.result.alternatives[0].id),409);
    assert.equal(conflict.code,"ZONE_ECONOMY_CALENDAR_CONFLICT");
    const betweenFields=await json(east.economy+"/plans",confirm(east,eastRun,eastRun.result.alternatives[0].id),409);
    assert.equal(betweenFields.code,"ZONE_ECONOMY_CALENDAR_CONFLICT");
    const availability=east.economy+"/availability"+east.qs+"&resource=ortak-pompa&from="+tomorrow+"&through="+tomorrow+"&start=600&end=980";
    const after=(await json(availability)).availability;
    assert.equal(after.days[0].openings[0].startMinute,northNew.result.alternatives[0].slots[0].endMinute);
    assert.equal((await request(availability,visitor)).status,404);
    const {board}=await json(root+"/economics-board?from="+today+"&through="+tomorrow);
    assert.equal(board.days[0].rows[0].plan,plan.id);
    assert.equal(board.days[0].rows[0].resource,"ortak-pompa");
    const alternativeRun=(await json(south.economy+"/runs",compares(south,second))).run;
    assert.equal(alternativeRun.result.alternatives[0].state,"restricted");
    const alternative=alternativeRun.result.alternatives.find((item:{domain:string;state:string;slots:unknown[]})=>
      item.domain==="searched"&&item.state==="feasible"&&item.slots.length);
    assert.ok(alternative);
    assert.ok(alternative.slots[0].startMinute>=northNew.result.alternatives[0].slots[0].endMinute);
    const southApproved=(await json(south.economy+"/plans",confirm(south,alternativeRun,alternative.id))).plan;
    await json(south.base+"/archive",{previous:south.boundary.id,fieldRevision,reason:"Bölge sınırı geçici olarak kapatıldı."},200);
    const cancel={...south.key,expected:southApproved.digest,reason:"Pompa bakımı nedeniyle iptal",request:tokens()};
    assert.equal((await json(south.economy+"/plans/"+southApproved.id+"/cancel",cancel,200)).plan.state,"canceled");
    assert.equal((await json(south.economy+"/plans/"+southApproved.id+"/cancel",cancel,200)).plan.state,"canceled");

    const ledgerPath=north.economy+"/plans/"+plan.id;
    const before=(await json(ledgerPath+north.qs)).ledger;
    const slot=before.rows[0].slot;
    assert.equal(before.aggregate.water.actualLiters,null);
    assert.equal(before.aggregate.finance.actualKnownMinor,null);
    const ics=await request(ledgerPath+"/calendar"+north.qs,owner);
    assert.equal(ics.type,"text/calendar; charset=utf-8");
    assert.ok(ics.text.includes("DTSTART:"+tomorrow.replaceAll("-","")+"T070000Z"));
    const csv=await request(north.economy+"/runs/"+northNew.id+"/csv"+north.qs,owner);
    assert.equal(csv.type,"text/csv; charset=utf-8");
    assert.ok(csv.text.includes("estimated_cost_kurus"));
    const performed={kind:"performed" as const,actualOn:tomorrow,grossMm:18,runMinutes:32,energyWh:2300,
      laborMinutes:68,source:"İşletme saha defteri",method:"Debimetre ölçümü",permission:true as const,accounting:"partial" as const,
      costs:[{category:"energy",minor:14700,proof:"invoice",reference:"Fatura E123"}]};
    const requestActual={...north.key,expected:slot.digest,request:tokens(),note:"Debimetrede ve faturada görülen değer.",outcome:performed};
    const path=ledgerPath+"/actuals/"+slot.id;
    assert.equal((await json(path,requestActual,422)).code,"ZONE_ECONOMY_ACTUAL_DATE");
    const inNorth=<T>(handler:(tx:Parameters<typeof planById>[0],key:Parameters<typeof planById>[1])=>Promise<T>)=>scoped(store,org,async tx=>{
      const fieldRecord=await fieldForLearning(tx,org,field,true);
      const scope={...fieldScope(org,field,"isolation-fixture",fieldRecord.body),zone:north.boundary.zone};
      const boundary=await findBoundary(tx,scope,north.boundary.id);
      const season=await seasonById(tx,scope,boundary.id,north.season.id);
      return handler(tx,{scope,boundary,season});
    });
    const operational=tomorrow+"T16:00:00.000000Z";
    const advance=(body:unknown)=>inNorth(async(tx,key)=>{
      const confirmed=await planById(tx,key,plan.id);
      return recordActual(tx,key,confirmed,slot.id,actualInput.parse(body),operational);
    });
    const posted=await advance(requestActual);
    assert.equal((await advance(requestActual)).id,posted.id);
    const noInvoice=(await json(ledgerPath+north.qs)).ledger;
    assert.equal(noInvoice.plan.state,"closed");
    assert.equal(noInvoice.aggregate.water.actualLiters,Math.round(18*north.boundary.areaM2));
    assert.equal(noInvoice.aggregate.finance.actualKnownMinor,14700);
    assert.equal(noInvoice.aggregate.finance.actualVsPlanMinor,null);
    assert.equal(noInvoice.rows[0].receiptState,"active");
    const corrected=await advance({...requestActual,expected:posted.digest,request:tokens(),note:"Faturalar ve gerçek metraj tamamlandı.",
      outcome:{...performed,grossMm:17,accounting:"complete",costs:[
        ...performed.costs,{category:"water",minor:0,proof:"invoice",reference:"Su ücreti yok"},
        {category:"labor",minor:9000,proof:"field_log",reference:"Defter 13"},
        {category:"setup",minor:1200,proof:"invoice",reference:"Kurulum fişi"},
      ]}});
    assert.equal(corrected.revision,2);
    assert.notEqual(corrected.receipt,posted.receipt);
    const done=(await json(ledgerPath+north.qs)).ledger;
    assert.equal(done.aggregate.finance.actualKnownMinor,24900);
    assert.equal(done.aggregate.finance.actualVsPlanMinor,24900-done.rows[0].comparison.plannedMinor);
    assert.equal(done.history.length,2);
    assert.equal(done.rows[0].actual.id,corrected.id);
    assert.equal(done.rows[0].variance.complete,true);
    assert.equal(done.rows[0].variance.allocatedDeltaMinor,done.aggregate.finance.actualVsPlanMinor);
    assert.equal(done.rows[0].variance.details.filter((row:{kind:string})=>row.kind==="water")[0].actualQuantity,
      Math.round(17*north.boundary.areaM2));
    const scopeDay="?from="+tomorrow+"&through="+tomorrow;
    const cash=(await json(north.economy+"/cashflow"+north.qs+"&"+scopeDay.slice(1))).cashflow;
    assert.equal(cash.totals.recordedMinor,24900);
    assert.equal(cash.coverage.costPairCount,1);
    assert.equal(cash.coverage.docLines,4);
    const archived=(await json(north.economy+"/profile-review"+north.qs+"&"+scopeDay.slice(1))).profileReport;
    assert.equal(archived.summary.applications,1);
    assert.equal(archived.summary.alignedApplications,0);
    assert.ok(archived.applications[0].review.reasons.includes("root_measurement_missing"));
    const exported=(await json(ledgerPath+"/profile-outcome"+north.qs)).outcome;
    assert.equal(exported.version,"zone-economics-profile-outcome-v1");
    assert.equal(exported.profile.id,north.season.profile);
    assert.equal(exported.outcomes[0].observation.accountedCostMinor,24900);
    assert.equal(exported.stageFour.eligibleForIndependentEvaluation,false);
    assert.equal((await json(north.economy+"/runs"+north.qs)).items.length,2);
    assert.equal((await request(ledgerPath+"/profile-outcome"+north.qs,visitor)).status,404);
    const fetchSources=ledgerPath+"/actual-sources/"+slot.id+north.qs+"&date="+tomorrow;
    assert.equal((await json(fetchSources)).records.state,"outside_range");
    assert.equal((await request(fetchSources,visitor)).status,404);

    const csvHeader="scheduled_date;category;amount_try;proof;reference";
    const filename={...north.key,permission:true,mode:"append",accounting:"by_coverage",reason:"Saha fişi listesi",
      request:tokens(),csv:[csvHeader,tomorrow+";other;23,15;invoice;Fatura destek girişi"].join("\n")};
    const upload=(data:unknown)=>inNorth(async(tx,key)=>{
      const saved=await planById(tx,key,plan.id);
      return importExpenses(tx,key,saved,importExpensesInput.parse(data),operational);
    });
    const wrongFile=await upload({...filename,csv:[csvHeader,tomorrow+";energy;8;invoice;Fatura E123",
      today+";other;1;invoice;Eşleşmeyen gün"].join("\n")});
    assert.equal(wrongFile.preview?.canConfirm,false);
    assert.deepEqual(wrongFile.preview?.issues.map(row=>row.row),[2,3]);
    await assert.rejects(upload({...filename,confirm:"a".repeat(64)}),/önizle/);
    const preview=(await upload(filename)).preview;
    assert.equal(preview?.canConfirm,true);
    assert.equal(preview?.targets[0]?.proposed.comparableMinor,27215);
    const result=await upload({...filename,confirm:preview!.digest});
    assert.equal((result.applied as {completed:unknown[]}).completed.length,1);
    assert.deepEqual(await upload({...filename,confirm:preview!.digest}),result);
    await assert.rejects(upload({...filename,reason:"Var olan istek içeriği değişti",confirm:preview!.digest}),/isteğinin içeriği/);
    assert.ok((await json(ledgerPath+north.qs)).ledger.events.some((row:{event:string})=>row.event==="expense_batch"));
    const afterCosts=(await json(north.economy+"/cashflow"+north.qs+"&"+scopeDay.slice(1))).cashflow;
    assert.equal(afterCosts.totals.recordedMinor,27215);
    assert.equal(afterCosts.byCategory.other,2315);
    const fieldObservation=await inNorth(async(tx,key)=>{
      const from={...north.key,source:"Model doğrulama test kayıtları",method:"Ölçülen gerçek kaynak",
        observedOn:tomorrow,consent:true as const};
      await saveZoneInput(tx,key,{...from,kind:"weather",point:north.point as [number,number],rows:[today,tomorrow].map(weather)},tomorrow);
      await saveZoneInput(tx,key,{...from,kind:"irrigation",rows:[{date:today,grossMm:0}]},tomorrow);
      await saveZoneInput(tx,key,{...from,kind:"moisture",value:{date:tomorrow,timing:"day_end",point:north.point as [number,number],
        layers:[{topCm:0,bottomCm:100,fraction:.21}]}},tomorrow);
      const next=addDays(tomorrow,1);
      await saveAssessment(tx,key,next);
      return profileReview(tx,key,{from:tomorrow,through:tomorrow},next+"T17:30:00.000000Z");
    });
    assert.equal(fieldObservation.summary.alignedApplications,1);
    assert.equal(fieldObservation.summary.alignedRootObservations,1);
    assert.equal(fieldObservation.validation.status,"one_season_observations");
    assert.ok(fieldObservation.sources.length>=3);
    const material=trialMaterial(fieldObservation);
    assert.equal(material.validationScope.verifiedForRelease,false);
    assert.equal(material.samples.length,1);
    assert.equal(material.samples[0]?.appliedMm,17);
    assert.equal(material.samples[0]?.actualCostMinor,27215);
    assert.ok(material.samples[0]?.ids.includes(corrected.receipt!));
    assert.equal(material.samples[0]?.observed.meanMm,90);
    const withoutWater=trialMaterial({...fieldObservation,
      sources:fieldObservation.sources.filter(row=>row.kind!=="irrigation")});
    assert.equal(withoutWater.samples.length,0);
    assert.equal(withoutWater.heldOut.length,1);
    assert.equal(trialMaterial(fieldObservation).digest,material.digest);
    const password="isolated encrypted restore economy 2026";
    const backup=await encryptedBackup(store,password);
    const restored=await createStore({migrate:true});
    try {
      await restoreEncryptedBackup(restored,backup.bytes,password);
      const copy=await scoped(restored,org,tx=>tx.query(`select (select digest from field_learning.zone_economy_plans where id=$1) as plan,
        (select digest from field_learning.zone_economy_actuals where id=$2) as actual`,[plan.id,corrected.id]));
      assert.deepEqual(copy.rows[0],{plan:plan.digest,actual:corrected.digest});
    } finally {await restored.close();}
  } finally {
    if(old===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=old;
    await store.close();
  }
});
