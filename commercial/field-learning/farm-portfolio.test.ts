import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../db/store";
import { user } from "../db/schema";
import { createOrganization,resolveContext,uid } from "../organizations/service";
import type { WorkspaceRequest } from "../core/api";
import { farmOperationsRoutes } from "../operations/farm-api";
import { encryptedBackup,restoreEncryptedBackup } from "../operations/backup";
import { evaluatePortfolio,portfolioRelief } from "./farm-portfolio-engine";
import { learningRoutes } from "./api";
import { type PortfolioBasis,type PortfolioInput } from "./farm-portfolio-contract";

import { seedFarmPortfolio } from "./farm-portfolio-fixture";

const day="2026-12-04";
const id=(value:number)=>value.toString(16).padStart(32,"0");
function smallBasis():{input:PortfolioInput;basis:PortfolioBasis} {
  const fields=[1,2].map((n)=>({
    id:id(n), title:"Test "+n, priority:n, geometry:"a".repeat(64),run:id(n+20),resultDigest:"b".repeat(64),
    options:[{
      field:id(n),run:id(n+20),index:0,strategy:"current" as const,title:"Original",
      work:[{field:id(n),run:id(n+20),option:0,activity:0,title:"Water",day,start:480+n*30,minutes:30,
        team:"Ekip",equipment:"Pompa",kind:"irrigation" as const,waterLitres:20000,costMinor:3000}],
      cash:[{day,amount:-3000},{day,amount:1000}],cashComplete:true,sourceIssues:[],
      costMinor:3000,revenueMinor:1000,saleableKg:50,
    },{
      field:id(n),run:id(n+20),index:1,strategy:"wait" as const,title:"Inspect and wait",
      work:[{field:id(n),run:id(n+20),option:1,activity:0,title:"Inspect",day,start:480+n*30,minutes:30,
        team:"Ekip",equipment:"",kind:"inspection" as const,waterLitres:0,costMinor:100}],
      cash:[{day,amount:-100}],cashComplete:true,sourceIssues:[],
      costMinor:100,revenueMinor:null,saleableKg:null,
    }],
  }));
  return {
    basis:{today:day,fields,bookings:[],unavailable:[],scheduleIncomplete:false},
    input:{title:"Test portfolio",parcels:fields.map(field=>({field:field.id,run:field.run,priority:field.priority,
      choices:field.options.map(option=>({index:option.index,strategy:option.strategy}))})),dailyWaterM3:40,seasonWaterM3:40,
      dailyWorkMinutes:60,budgetMinor:10_000,openingMinor:6000,reduction:50,objective:"preserve"},
  };
}

test("quota, cash ordering, priorities and an unknown measured water value have distinct effects",()=>{
  const {input,basis}=smallBasis();
  const result=evaluatePortfolio(input,basis);
  assert.equal(result.baseline.feasible,true);
  assert.equal(result.baseline.cash.requiredOpeningMinor,6000);
  assert.equal(result.stressed.issues[0]?.code,"daily_water");
  assert.equal(result.delta?.waterLitres,-20000);
  assert.equal(result.delta?.fields[0]?.field,id(1));
  assert.ok(result.thresholds.find(item=>item.field===id(1)&&item.strategy==="current")?.blockers.includes("daily_water"));
  basis.bookings.push({...basis.fields[0]!.options[0]!.work[0]!,id:id(98),revision:3,geometry:"a".repeat(64),
    state:"completed",waterLitres:null});
  const unknown=evaluatePortfolio(input,basis);
  assert.equal(unknown.recommended,null);
  assert.ok(unknown.exploration.blockers.some(item=>item.code==="water_unknown"));
});

test("verified bookings are counted once, preserve approved work and prevent alternative reservation",()=>{
  const {input,basis}=smallBasis();
  basis.bookings.push({...basis.fields[0]!.options[0]!.work[0]!,id:id(99),revision:2,geometry:"a".repeat(64),state:"approved"});
  const result=evaluatePortfolio(input,basis);
  assert.equal(result.baseline.totalWaterLitres,40000);
  assert.deepEqual(result.baseline.reused,[id(99)]);
  assert.equal(result.delta?.fields[0]?.field,id(2));
  assert.ok(result.thresholds.find(item=>item.field===id(1)&&item.strategy==="wait")?.blockers.includes("approved_work_change"));
  basis.unavailable.push({id:id(90),day,kind:"team",key:"ekip",start:540,end:570});
  assert.equal(evaluatePortfolio(input,basis).recommended,null);
});

test("a failed cash constraint can be relaxed without relaxing water or labor",()=>{
  const {input,basis}=smallBasis();
  input.openingMinor=50;
  const result=evaluatePortfolio(input,basis);
  assert.equal(result.recommended,null);
  const relief=portfolioRelief(input,basis,result);
  assert.deepEqual(relief.find(row=>row.axis==="openingMinor"),{axis:"openingMinor",current:50,
    required:200,extra:150,exact:true,scanned:6,blockers:["daily_water"]});
  assert.equal(relief.find(row=>row.axis==="dailyLitres")?.required,null);
});

test("twelve parcels share a saved crisis plan, exact drafts, approval checks and an encrypted restore",async()=>{
  const previous=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  const previousDriver=process.env.AGROMAX_POSTGRES_DRIVER;
  const connection=process.env.AGROMAX_TEST_FARM_PORTFOLIO_POSTGRES;
  if(connection){
    const url=new URL(connection);
    assert.ok(["localhost","127.0.0.1","[::1]"].includes(url.hostname)&&url.pathname==="/agromax_farm_portfolio_test",
      "Use the disposable agromax_farm_portfolio_test database on loopback.");
    process.env.AGROMAX_POSTGRES_DRIVER="pg";
  }
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const store=await createStore({url:connection,migrate:true});
  const restored=await createStore({migrate:true});
  try {
    const actor={id:uid(),name:"Farm planning fixture",email:uid()+"@example.invalid",emailVerified:true};
    await store.db.insert(user).values(actor);
    const org=await createOrganization(store.db,actor,{name:"Crisis fixture"});
    const other=await createOrganization(store.db,actor,{name:"Other farm"});
    const context=await resolveContext(store.db,actor,org.id), outsider=await resolveContext(store.db,actor,other.id);
    const input=await seedFarmPortfolio(store,org.id,actor.id);
    const root="/api/v1/farm-planning",ops="/api/v1/farm-operations";
    async function call(path:string,body?:unknown,ctx=context,active=store) {
      const url=new URL(path,"http://localhost"),method=body?"POST":"GET";
      const r:WorkspaceRequest={context:ctx,db:active.db,options:{store:active,baseURL:url.origin,secret:"isolated-portfolio"},
        method,path,url,body:(body??{}) as Record<string,unknown>,request:new Request(url,{method})};
      const result=await (path.startsWith(ops)?farmOperationsRoutes(r):learningRoutes(r));
      assert.ok(result);
      return result.json();
    }
    const command={mutation:uid(),input};
    const draft=(await call(root,command)).plan;
    const path=root+"/"+draft.id;
    assert.equal(draft.result.crisisCaps.dailyLitres,840000);
    assert.equal(draft.result.baseline.totalWaterLitres,1200000);
    assert.equal(draft.result.stressed.feasible,false);
    const picked=draft.result.exploration.candidates[0];
    assert.equal(picked.feasible,true);
    assert.ok(picked.totalWaterLitres<=840000);
    assert.equal(picked.assignments.length,12);
    assert.ok(draft.result.delta.fields.length>0);
    assert.ok(draft.result.delta.costMinor<0);
    assert.ok(draft.result.thresholds.some((row:{strategy:string})=>row.strategy==="wait"));
    assert.deepEqual((await call(root,command)).plan.digest,draft.digest);
    assert.equal((await call(root+"/parcels/"+input.parcels[0]!.field)).runs[0].choices.length,4);
    await assert.rejects(call(path,undefined,outsider),(error:{status:number})=>error.status===404);
    const approval={expected:draft.digest,mutation:uid(),candidate:picked.key};
    await assert.rejects(call(path+"/approve",approval,{...context,role:"viewer"}),(error:{status:number})=>error.status===403);
    await assert.rejects(call(path+"/approve",{...approval,candidate:"f".repeat(64)}),(error:{status:number})=>error.status===409);
    assert.equal((await call(path+"/check")).state,"feasible");
    const approved=(await call(path+"/approve",approval)).plan;
    assert.deepEqual((await call(path+"/approve",approval)).plan.approval,approved.approval);
    assert.equal(approved.operations.length,12);
    assert.ok(approved.operations.every((operation:{state:string})=>operation.state==="draft"));
    assert.ok((await call(root)).plans.some((row:{id:string;state:string})=>row.id===draft.id&&row.state==="approved"));
    const job=(await call(ops+"/"+approved.operations[0].id)).row;
    assert.deepEqual(job.plan.portfolio,{id:draft.id,candidate:picked.key});
    const schedule={action:"schedule",mutation:uid(),id:job.id,revision:1,
      slot:{day:job.plan.day,start:job.plan.start},limits:{water:null,cost:null}};
    await assert.rejects(call(ops,{...schedule,slot:{...schedule.slot,start:job.plan.start+15}}),(error:{status:number})=>error.status===409);
    const scheduled=await call(ops,schedule);
    assert.equal(scheduled.row.state,"approved");
    assert.equal((await call(path+"/check")).state,"feasible");
    await assert.rejects(call(path+"/retire",{expected:draft.digest}),(error:{status:number})=>error.status===409);
    const newer=(await call(root,{mutation:uid(),input:{...input,title:"Kota değerlendirmesi ikinci sürüm"}})).plan;
    const newerPath=root+"/"+newer.id;
    const release={mutation:uid(),expected:newer.digest,candidate:newer.result.recommended};
    await assert.rejects(call(newerPath+"/approve",release),(error:{status:number})=>error.status===409);
    const superseding={...release,replace:{id:draft.id,approval:approved.approval.digest}};
    const replaced=(await call(newerPath+"/approve",superseding)).plan;
    assert.equal(replaced.approval.replaces.closedDrafts.length,11);
    assert.deepEqual(replaced.approval.reused,[job.id]);
    assert.equal(replaced.operations.length,12);
    assert.equal((await call(path)).plan.state,"retired");
    assert.equal((await call(ops+"/"+job.id)).row.state,"approved");
    assert.deepEqual((await call(newerPath+"/approve",superseding)).plan.approval,replaced.approval);
    const saved=await encryptedBackup(store,"isolated portfolio restore passphrase");
    await restoreEncryptedBackup(restored,saved.bytes,"isolated portfolio restore passphrase");
    const again=(await call(path,undefined,context,restored)).plan;
    assert.equal(again.digest,approved.digest);
    assert.deepEqual(again.approval,approved.approval);
    assert.equal(again.operations.find((row:{id:string})=>row.id===job.id).state,"approved");
    const current=(await call(newerPath,undefined,context,restored)).plan;
    assert.deepEqual(current.approval,replaced.approval);
    console.info(JSON.stringify({method:draft.result.method,parcels:picked.assignments.length,
      baselineLitres:draft.result.baseline.totalWaterLitres,quotaLitres:draft.result.crisisCaps.dailyLitres,
      chosenLitres:picked.totalWaterLitres,deltaMinor:draft.result.delta.costMinor,changed:draft.result.delta.fields.length,
      candidates:draft.result.exploration.candidates.length,truncated:draft.result.exploration.truncated,
      backingStore:connection?"postgresql":"pglite"}));
  }finally{
    if(previous===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=previous;
    if(previousDriver===undefined)delete process.env.AGROMAX_POSTGRES_DRIVER;else process.env.AGROMAX_POSTGRES_DRIVER=previousDriver;
    await Promise.all([store.close(),restored.close()]);
  }
});
