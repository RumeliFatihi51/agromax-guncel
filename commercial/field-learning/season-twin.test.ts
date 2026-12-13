import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../db/store";
import { user, farmRecords, domainRecords } from "../db/schema";
import { createOrganization, resolveContext, uid } from "../organizations/service";
import { seasonTwinRoutes } from "./season-twin-api";
import { assistantRoutes } from "../assistant/api";
import { encryptedBackup, restoreEncryptedBackup } from "../operations/backup";
import { addDays, businessDay } from "../operations/farm-planner";
import { farmOperationsRoutes } from "../operations/farm-api";
import { geometryHash } from "../../server/analysis-jobs.js";
import { checkSchedule, computeSeason, seasonInput, type SeasonInput } from "./season-twin";
import { DomainError } from "../core/errors";
import type { WorkspaceRequest } from "../core/api";

const geometry={type:"Polygon",coordinates:[[[27,41],[27.01,41],[27.01,41.01],[27,41.01],[27,41]]]};
const inputFor=(sowing:string,workDay:string,harvest:string)=>seasonInput.parse({
  title:"Buğday sezonu",sowing,through:harvest,openingMinor:1000,budgetMinor:50000,dailyWorkMinutes:90,dailyWaterM3:40,
  waterRun:null,discovery:null,
  plans:[0,1].map(index=>({
    title:index?"Alternatif":"Referans",crop:"Kışlık buğday",variety:"Kayıtlı çeşit",sowing,harvest,baseC:5,
    milestones:[{title:"Gelişim eşiği",offset:1,targetGdd:8}],
    harvestQuote:{kgPerDecare:[100,200,300],pricesMinorPerKg:[1,2,3],lossPercent:10,saleOn:harvest},
    waterOption:null,
    activities:[{title:"Sulama ve ekip",category:"irrigation",day:workDay,payOn:workDay,costMinor:index?2000:3000,waterM3:index?10:20,
      team:"Ortak ekip",equipment:"Pompa",start:480,minutes:60},
    {title:"Besleme bütçesi",category:"fertilizer",day:workDay,payOn:workDay,costMinor:null,waterM3:null,team:"",equipment:"",start:600,minutes:0,
      material:{quantity:20,unit:"kg",rateMinor:50,nPercent:10,pPercent:20,kPercent:0}}],
  })),
});

test("season projections compare cash, labels, water, and stop thermal accumulation at an input gap",()=>{
  const input=inputFor("2026-11-01","2026-11-02","2026-11-06");
  const result=computeSeason(input,"field",10,[],[
    {day:"2026-11-01",meanC:10},{day:"2026-11-02",meanC:9},{day:"2026-11-04",meanC:30},
  ]);
  const [left,right]=result.plans;
  assert.equal(left!.costMinor,4000);
  assert.equal(left!.cases![1]!.saleableKg,1800);
  assert.equal(left!.cases![1]!.cash!.gapMinor,3000);
  assert.deepEqual(left!.thermal,{total:9,through:"2026-11-02",stages:[{title:"Gelişim eşiği",threshold:8,day:"2026-11-02"}]});
  assert.deepEqual(right!.nutritionKg,{nPercent:2,pPercent:4,kPercent:0});
  assert.deepEqual(result.differences[0],{costMinor:-1000,waterM3:-10,marginMinor:1000,stress:null});
  const issues=checkSchedule([...left!.calendar,...right!.calendar],input);
  assert.deepEqual(issues.map(issue=>issue.code),["labor_limit","team_conflict","equipment_conflict"]);
  const incomplete=structuredClone(input) as SeasonInput;
  incomplete.plans[0]!.activities[1]!.material!.rateMinor=null;
  assert.equal(computeSeason(incomplete,"f",10,[]).plans[0]!.costMinor,null);
  assert.throws(()=>seasonInput.parse({...input,through:"2026-10-01"}));
  const linked=structuredClone(input) as SeasonInput;
  linked.plans[0]!.waterOption="baseline";
  linked.plans[1]!.waterOption="alternative";
  const weather=[["baseline",20,[1,4,0]],["alternative",10,[0,5,0]]] as const;
  const combined=computeSeason(linked,"f",10,weather.map(([key,volume,stresses])=>({
    key,from:"2026-11-02",through:"2026-11-03",volumeM3:volume,
    applications:[{day:"2026-11-02",waterM3:volume,costMinor:null,minutes:60}],
    final:["reference","dry","wet"].map((condition,index)=>({condition,stress:stresses[index]!,depletionMm:25})),
    costMinor:null,lowMinor:null,highMinor:null,excluded:[],
  })));
  assert.deepEqual(combined.weatherAlternatives.map(row=>row.best),[1,0,1]);
  assert.equal(combined.differences[0]!.stress?.[1]?.delta,1);
});

test("scoped season requests save and replay, link Filiz and Saha, detect source revisions, and restore",async()=>{
  const store=await createStore({migrate:true});
  const restored=await createStore({migrate:true});
  const restoreFlag=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  try {
    const actor={id:uid(),name:"Fixture",email:"season@example.invalid",emailVerified:true};
    await store.db.insert(user).values(actor);
    const org=await createOrganization(store.db,actor,{name:"Season study"});
    const otherOrg=await createOrganization(store.db,actor,{name:"Other tenant"});
    const context=await resolveContext(store.db,actor,org.id);
    const other=await resolveContext(store.db,actor,otherOrg.id);
    const ids=[uid(),uid()];
    for(const id of ids)await store.db.insert(farmRecords).values({id,kind:"field",organizationId:org.id,
      body:JSON.stringify({name:"Test field "+id.slice(0,4),crop:"Buğday",geometry,area:30})});
    const now=businessDay();
    const input=inputFor(addDays(now,-20),now,addDays(now,30));
    const call=async (field:string,suffix:string,body?:Record<string,unknown>,requestContext=context, db=store)=>{
      const url=new URL(suffix.startsWith("/api")?suffix:"/api/v1/fields/"+field+"/learning/season-twin"+suffix,"http://localhost");
      const method=body?"POST":"GET";
      const request:WorkspaceRequest={db:db.db,context:requestContext,request:new Request(url,{method}),options:{store:db,baseURL:url.origin,secret:"fixture"},
        url,path:url.pathname,method,body:body??{}};
      const route=suffix.startsWith("/api/v1/farm-operations")?farmOperationsRoutes:
        suffix.startsWith("/api/v1/assistant")?assistantRoutes:seasonTwinRoutes;
      const result=await route(request);
      assert.ok(result);
      return result.json();
    };
    const dates="?start="+input.sowing+"&through="+input.through;
    const [first,second]=ids as [string,string];
    const basis=(await call(first,dates)).basis;
    const envelope={input,stamp:basis.stamp,previous:null};
    const saved=await call(first,"",envelope);
    assert.equal(saved.run.result.plans[0].costMinor,4000);
    assert.equal(saved.changed,false);
    assert.equal((await call(first,"",envelope)).run.id,saved.run.id);
    await assert.rejects(call(first,"/"+saved.run.id,undefined,other),(error:DomainError)=>error.status===404);
    await assert.rejects(call(first,"/"+saved.run.id+"/handoff",{choice:0},{...context,role:"viewer"}),(error:DomainError)=>error.status===403);
    const approved=await call(first,"/"+saved.run.id+"/handoff",{choice:0});
    assert.equal(approved.operations.length,1);
    assert.deepEqual(await call(first,"/"+saved.run.id+"/handoff",{choice:0}),approved);
    const chronicle=await call(first,"/"+saved.run.id);
    assert.equal(chronicle.jobs[0].state,"draft");
    const b2=(await call(second,dates)).basis;
    const saved2=await call(second,"",{input,stamp:b2.stamp,previous:null});
    const shared=await call(first,"/portfolio",{dailyWaterM3:25,dailyWorkMinutes:90,budgetMinor:100000,
      inputs:[{field:first,run:saved.run.id,choice:0},{field:second,run:saved2.run.id,choice:0}]});
    assert.ok(shared.review.some((issue:{code:string})=>issue.code==="equipment_conflict"));
    const operation=String(approved.operations[0]);
    const scheduled=await call(first,"/api/v1/farm-operations",{action:"schedule",id:operation,revision:1,mutation:uid(),
      limits:{water:null,cost:null},slot:{day:now,start:480}});
    assert.equal(scheduled.row.state,"approved");
    await call(first,"/api/v1/farm-operations",{action:"observe",id:operation,revision:2,mutation:uid(),
      outcome:{observedOn:now,minutes:55,water:19,cost:28,observation:"Yerel deneme sulaması kaydı.",
        finding:"inconclusive",moisture:null,depthCm:null,checklist:{site:true,measurement:false},photo:null}});
    const completed=await call(first,"/"+saved.run.id);
    assert.equal(completed.jobs[0].state,"completed");
    assert.equal(Number(completed.jobs[0].water),19);
    const actual={mutation:uid(),plan:0,on:now,paidOn:now,saleableKg:100,revenueMinor:5000,reference:"Hasat fişi 1"};
    await call(first,"/"+saved.run.id+"/harvest",actual);
    const counted=await call(first,"/"+saved.run.id+"/harvest",{...actual,mutation:uid()});
    assert.equal(counted.comparisons[0].count,1);
    await store.db.insert(domainRecords).values({id:uid(),kind:"cost",organizationId:org.id,fieldId:first,createdBy:actor.id,
      data:{date:now,currency:"TRY",amountMinor:1800,fieldContext:{geometryHash:geometryHash(geometry)}}});
    const changed=await call(first,"/"+saved.run.id);
    assert.deepEqual(changed.changes,[]);
    assert.equal(changed.ledgerChanged,true);
    assert.equal(changed.actualLedger.TRY,1800);
    await assert.rejects(call(first,"",envelope),(error:DomainError)=>error.status===409);
    const active=(await call(first,dates)).basis;
    const version=await call(first,"",{input,stamp:active.stamp,previous:saved.run.id});
    assert.equal(version.previous.id,saved.run.id);
    const brief=await call(first,"/api/v1/assistant/brief?screen=economics&fieldId="+first+"&seasonTwin="+version.run.id);
    assert.ok(brief.findings.some((item:{fact?:{source:string}})=>item.fact?.source==="season-twin:"+version.run.id));
    const key="fixture backup key for season study data";
    const backup=await encryptedBackup(store,key);
    await restoreEncryptedBackup(restored,backup.bytes,key);
    const recovered=await call(first,"/"+saved.run.id,undefined,context,restored);
    assert.equal(recovered.run.resultDigest,saved.run.resultDigest);
    assert.equal(recovered.comparisons[0].saleableKg,100);
  } finally {
    if(restoreFlag===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=restoreFlag;
    await Promise.all([store.close(),restored.close()]);
  }
});
