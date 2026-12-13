import test from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createStore } from "../db/store";
import { user, farmRecords, domainRecords, farmNotifications } from "../db/schema";
import { createOrganization, resolveContext, uid } from "../organizations/service";
import { enqueue, scoped } from "../terra-brain/service";
import { fingerprint, parseImport } from "../terra-brain/kernel";
import { workOne } from "../terra-brain/worker";
import { seasonTwinRoutes } from "./season-twin-api";
import { dynamicTwinRoutes } from "./dynamic-twin-api";
import { assistantRoutes } from "../assistant/api";
import { memoryRoutes } from "./memory-api";
import { farmOperationsRoutes } from "../operations/farm-api";
import { encryptedBackup, restoreEncryptedBackup } from "../operations/backup";
import { deleteDomainRecord, saveDomainRecord } from "../records/service";
import { addDays, businessDay } from "../operations/farm-planner";
import { geometryHash } from "../../server/analysis-jobs.js";
import { workDecisionMemory } from "./memory-worker";
import { decideImpact, type DecisionEvidence } from "./memory-impact-policy";
import { storeTwinFixture,twinFixture } from "./dynamic-twin-fixture";
import { fixture as waterFixture, geometry as pilotGeometry, revision as pilotRevision } from "./water-pilot-fixture";
import { assess } from "./service";
import { workTriggeredAssessments } from "./reassessment-queue";
import type { WorkspaceRequest } from "../core/api";
import type { PlatformEvent } from "./memory-events";

const polygon={type:"Polygon",coordinates:[[[27,41],[27.01,41],[27.01,41.01],[27,41.01],[27,41]]]};
const cutoff=new Date().toISOString().slice(0,10);
function seasonInput(day:string,source:string){
  const sowing=addDays(day,-7), through=addDays(day,30);
  return {title:"İzlenen kışlık buğday planı",sowing,through,openingMinor:10000,budgetMinor:100000,
    dailyWaterM3:null,dailyWorkMinutes:90,waterRun:null,discovery:null,
    plans:[0,1].map(index=>({title:index?"Alternatif":"Referans",crop:"Buğday",variety:"",sowing,harvest:through,milestones:[],
      harvestQuote:null,waterOption:null,activities:[{title:"Saha kontrolü",category:"inspection",day,payOn:day,costMinor:index?5000:100,
        ...(!index&&{costRecord:source}),waterM3:null,team:"A ekibi",equipment:"",start:480,minutes:30}]})),
  };
}

async function fixture() {
  const store=await createStore({migrate:true});
  const actor={id:uid(),name:"Fixture",email:uid()+"@example.invalid",emailVerified:true};
  await store.db.insert(user).values(actor);
  const org=(await createOrganization(store.db,actor,{name:"Decision memory fixture"})).id;
  const outsider=(await createOrganization(store.db,actor,{name:"Isolated workspace"})).id;
  const owner=await resolveContext(store.db,actor,org);
  const other=await resolveContext(store.db,actor,outsider);
  const field=uid();
  const draft={name:"Fixture field",geometry:polygon,area:20,crop:"Buğday"};
  const base="/api/v1/fields/"+field+"/learning/";
  const memory=base+"decision-memory";
  await store.db.insert(farmRecords).values({id:field,kind:"field",organizationId:org,body:JSON.stringify(draft)});
  const call=async(path:string,body?:Record<string,unknown>,context=owner,active=store)=>{
    const url=new URL(path,"http://localhost");
    const method=body?"POST":"GET";
    const req:WorkspaceRequest={db:active.db,context,options:{store:active,baseURL:url.origin,secret:"isolated-memory-test"},
      url,path:url.pathname,method,body:body??{},request:new Request(url,{method})};
    const handler=path.startsWith("/api/v1/farm-operations")?farmOperationsRoutes:path.startsWith("/api/v1/assistant")?assistantRoutes:
      path.includes("/season-twin")?seasonTwinRoutes:path.includes("/dynamic-twin")?dynamicTwinRoutes:memoryRoutes;
    const value=await handler(req);
    assert.ok(value);
    return value.json();
  };
  const drain=async()=>{for(let pass=0;pass<100;pass++)if(!await workDecisionMemory(store,org))return;
    throw new Error("Fixture queue did not drain.");};
  return {store,actor,org,owner,other,field,draft,base,memory,call,drain};
}

test("plan dependencies distinguish an off-season expense, an observed outcome and a new water decision",()=>{
  const item=(kind:string,payload:Record<string,unknown>)=>({kind,payload} as PlatformEvent);
  const window={start:"2026-10-01",through:"2027-06-01"};
  const basis:DecisionEvidence={geometry:"boundary",latestGeometry:"boundary",anchor:"initial",run:"current",kind:"season",
    dates:window,sample:false,hasProvenance:true,links:[]};
  const water={...basis,kind:"water" as const};
  assert.equal(decideImpact(item("record",{category:"cost",day:"2027-09-03"}),basis).action,"skip");
  const reclassified=item("record",{category:"cost",day:"2027-09-03",previousDay:"2027-05-01"});
  assert.equal(decideImpact(reclassified,basis).action,"record_context");
  assert.equal(decideImpact(reclassified,basis,"decision-impact-v1").action,"recalculate");
  assert.equal(decideImpact(item("operation",{action:"observe"}),basis).action,"skip");
  assert.equal(decideImpact(item("weather",{}),water).action,"record_context");
  assert.equal(decideImpact(item("pilot",{}),water).action,"recalculate");
  assert.equal(decideImpact(item("pilot",{sample:true}),water).action,"skip");
  assert.equal(decideImpact(item("harvest",{run:"initial"}),basis).action,"verify_outcome");
  assert.equal(decideImpact(item("field",{}),{...basis,latestGeometry:"new-boundary"}).action,"archive");
  const linked={...basis,links:[{type:"record",id:"cost",role:"input" as const,revision:"3"}]};
  assert.equal(decideImpact(item("record",{category:"cost",day:"2027-09-03",removed:true}),linked).reason,"linked_input_removed");
});

test("resource changes follow matching calendars across fields, block approval and preserve recovery history",async()=>{
  const previous=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const f=await fixture();
  try{
    const day=businessDay();
    const scheduledField=uid();
    await f.store.db.insert(farmRecords).values({id:scheduledField,kind:"field",organizationId:f.org,
      body:JSON.stringify({...f.draft,name:"Shared-resource field"})});
    const analysis=f.base+"season-twin";
    const cost=await saveDomainRecord(f.store.db,f.owner,"cost",{fieldId:f.field,date:day,title:"Saha kontrolü",
      category:"labor",amountMinor:4200,currency:"TRY"});
    const input=seasonInput(day,cost.id);
    input.plans[0]!.activities[0]!.equipment="İLAÇSIZ ÖLÇÜM SETİ";
    const basis=await f.call(analysis+"?start="+input.sowing+"&through="+input.through);
    await f.call(analysis,{input,stamp:basis.basis.stamp,previous:null});
    await f.drain();
    const track=(await f.call(f.memory)).tracks[0];
    const read=f.memory+"?track="+track.id+"&resources=true";
    assert.equal((await f.call(read)).latest.state,"clear");

    const calendar="/api/v1/fields/"+scheduledField+"/learning/decision-memory/calendar";
    const resource={day,start:490,end:520,kind:"equipment",name:"İlaçsız  ölçüm seti",reason:"maintenance"};
    const command={action:"create",mutation:uid(),window:resource};
    await assert.rejects(f.call(calendar,command,{...f.owner,role:"worker"}),(error:{status?:number})=>error.status===403);
    const scheduled=await f.call(calendar,command);
    assert.equal((await f.call(calendar,command)).window.id,scheduled.window.id);
    await assert.rejects(f.call(calendar,{...command,window:{...resource,start:480}}),(error:{status?:number})=>error.status===409);
    await f.drain();
    const blocked=await f.call(read);
    assert.equal(blocked.latest.state,"conflict");
    assert.equal(blocked.latest.result.conflicts.length,1);
    assert.equal(blocked.latest.result.conflicts[0].source.id,scheduled.window.id);
    assert.equal(blocked.latest.result.conflicts[0].slot.option,0);
    assert.equal(blocked.history[0].state,"clear");
    assert.equal((await f.call(f.memory)).tracks[0].state,"watching");
    const pulse=await f.call(f.memory+"/workspace?mode=review");
    assert.equal(pulse.fields.length,1);
    assert.equal(pulse.fields[0].id,f.field);
    assert.equal(pulse.fields[0].conflicts,1);
    assert.equal(pulse.fields[0].leadingTrack,track.id);
    assert.equal((await f.call(f.memory+"/workspace?mode=all&search=Shared-resource")).fields[0].id,scheduledField);
    await assert.rejects(f.call(f.memory+"/workspace",undefined,f.other),(error:{status?:number})=>error.status===404);

    const operations="/api/v1/farm-operations";
    const draft=await f.call(operations,{action:"create",mutation:uid(),field:scheduledField,
      plan:{title:"Kenar numune çalışması",kind:"inspection",day,start:480,minutes:30,team:"B ekibi",
        equipment:resource.name,priority:2,water:null,cost:null,maxRain:null,dependency:null,notes:""}});
    const assignment={action:"schedule",id:draft.row.id,revision:1,mutation:uid(),slot:{day,start:480},limits:{water:null,cost:null}};
    await assert.rejects(f.call(operations,assignment),(error:{status?:number;code?:string})=>error.code==="OPERATION_CONSTRAINT");
    const preview=await f.call(operations+"/review",{days:1,limits:{water:null,cost:null}});
    assert.ok(preview.review[0].issues.some((message:string)=>message.includes("Ekipman uygun değil")));
    assert.ok(preview.review[0].proposal.start+30<=resource.start||preview.review[0].proposal.start>=resource.end);

    await f.call(calendar,{action:"revoke",mutation:uid(),id:scheduled.window.id});
    await f.drain();
    assert.equal((await f.call(read)).latest.state,"clear");
    assert.equal((await f.call(calendar)).windows.length,0);
    assert.equal((await f.call(calendar+"?includeRevoked=true")).windows.length,1);
    await f.call(operations,assignment);
    await f.drain();
    const busy=await f.call(read);
    assert.equal(busy.latest.state,"conflict");
    assert.equal(busy.latest.result.conflicts[0].source.field,scheduledField);
    await f.call(operations,{action:"cancel",id:draft.row.id,revision:2,mutation:uid()});
    await f.drain();
    assert.equal((await f.call(read)).latest.state,"clear");
    await assert.rejects(f.call(calendar,undefined,f.other),(error:{status?:number})=>error.status===404);

    const pause={action:"status",track:track.id,pause:true,mutation:uid()};
    assert.equal((await f.call(f.memory,pause)).state,"paused");
    assert.equal((await f.call(f.memory,pause)).state,"paused");
    await assert.rejects(f.call(f.memory,{...pause,pause:false}),(error:{status?:number})=>error.status===409);
    assert.ok((await f.call(f.memory,{...pause,pause:false,mutation:uid()})).event);
    await f.drain();
    assert.equal((await f.call(f.memory)).tracks[0].state,"watching");
  }finally{
    if(previous===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=previous;
    await f.store.close();
  }
});

test("a terminal event recovery retains the original and audits one new processing attempt",async()=>{
  const previous=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const f=await fixture();
  try{
    await f.drain();
    const salt=uid();
    await scoped(f.store,f.org,tx=>tx.query(`insert into field_learning.platform_events(org_id,field_id,id,geometry,kind,source,
      payload,state,finished_at,attempts,error_code)
      values($1,$2,$3,$4,'review','field','{}','failed',clock_timestamp(),5,'40001')`,
    [f.org,f.field,salt,geometryHash(polygon)]));
    const command={action:"retry",event:salt,mutation:uid()};
    await assert.rejects(f.call(f.memory,command,{...f.owner,role:"worker"}),(error:{status?:number})=>error.status===403);
    const queue=await f.call(f.memory,command);
    assert.equal(queue.originalEvent,salt);
    assert.equal((await f.call(f.memory,command)).event,queue.event);
    assert.equal((await f.call(f.memory,{...command,mutation:uid()})).event,queue.event);
    await f.drain();
    const result=await f.call(f.memory);
    assert.equal(result.summary.failed,0);
    assert.equal(result.actions.length,1);
    assert.equal((await f.call(f.memory+"?event="+queue.event)).event.state,"completed");
    const original=await f.call(f.memory+"?event="+salt);
    assert.equal(original.event.state,"failed");
    assert.equal(original.event.attempts,5);
    await assert.rejects(f.call(f.memory,{...command,event:queue.event,mutation:uid()}),(error:{status?:number})=>error.status===409);
  }finally{
    if(previous===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=previous;
    await f.store.close();
  }
});

test("a removed calculation input opens a review with optimistic edits and retained field evidence",async()=>{
  const previous=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const f=await fixture();
  try{
    const day=businessDay();
    const cost=await saveDomainRecord(f.store.db,f.owner,"cost",{fieldId:f.field,date:day,title:"Ölçüm gideri",
      category:"labor",amountMinor:4200,currency:"TRY"});
    const input=seasonInput(day,cost.id);
    const endpoint=f.base+"season-twin";
    const {basis}=await f.call(endpoint+"?start="+input.sowing+"&through="+input.through);
    const first=await f.call(endpoint,{input,stamp:basis.stamp,previous:null});
    await f.drain();
    await deleteDomainRecord(f.store.db,f.owner,cost.id,1);
    await f.drain();
    const reviewUrl=f.memory+"/reviews";
    const initial=(await f.call(reviewUrl+"?state=active")).cases[0];
    assert.equal(initial.blocker,"linked_input_removed");
    assert.equal(initial.run,first.run.id);
    assert.equal(initial.state,"open");
    assert.equal((await f.call(f.memory)).tracks[0].state,"review");

    const claim={id:initial.id,revision:1,mutation:uid(),action:"claim"};
    await assert.rejects(f.call(reviewUrl,claim,{...f.owner,role:"viewer"}),(error:{status?:number})=>error.status===403);
    const taken=await f.call(reviewUrl,claim);
    assert.equal(taken.case.state,"in_review");
    assert.equal((await f.call(reviewUrl,claim)).replayed,true);
    await assert.rejects(f.call(reviewUrl,{...claim,mutation:uid()}),(error:{status?:number})=>error.status===409);
    const wait=await f.call(reviewUrl,{...claim,mutation:uid(),revision:2,action:"request_data",required:"cost_record",
      due:addDays(day,2),note:"Düzeltilmiş gider kaydı isteniyor."});
    assert.equal(wait.case.state,"needs_data");
    assert.equal(wait.case.due,addDays(day,2));
    const waitingCutoff=new Date(Date.parse(wait.case.updatedAt)+1).toISOString();
    const evidence=await f.call(reviewUrl,{...claim,mutation:uid(),revision:3,action:"attachment",event:initial.event,
      note:"Gider kaydının kaldırılması burada kayıtlı."});
    assert.equal(evidence.case.state,"needs_data");
    await assert.rejects(f.call(reviewUrl,{...claim,mutation:uid(),revision:4,action:"attachment",event:initial.event}),
      (error:{status?:number})=>error.status===409);
    await f.call(reviewUrl,{...claim,mutation:uid(),revision:4});
    const resolved=await f.call(reviewUrl,{...claim,mutation:uid(),revision:5,action:"resolve",
      resolution:"needs_new_plan",note:"Başka gider kaydıyla yeni plan hazırlanacak."});
    assert.equal(resolved.case.state,"closed");
    assert.equal((await f.call(f.memory)).tracks[0].state,"review");
    const details=await f.call(reviewUrl+"?case="+initial.id);
    assert.deepEqual(details.entries.map((entry:{action:string})=>entry.action),
      ["resolve","claim","attachment","request_data","claim","open"]);
    assert.equal(details.entries[2].event,initial.event);
    const historical=await f.call(f.memory+"?asOf="+encodeURIComponent(waitingCutoff));
    assert.equal(historical.snapshot.reviews[0].state,"needs_data");
    assert.equal(historical.snapshot.reviews[0].required,"cost_record");
    assert.equal(historical.snapshot.reviews[0].due,addDays(day,2));
    await assert.rejects(f.call(reviewUrl+"?case="+initial.id,undefined,f.other),(error:{status?:number})=>error.status===404);
    await f.call(reviewUrl,{...claim,mutation:uid(),revision:6,action:"reopen",note:"Yeni belge ulaşmadı, takip sürüyor."});
    const replacement=await saveDomainRecord(f.store.db,f.owner,"cost",{fieldId:f.field,date:day,title:"Yeni gider kaydı",
      category:"labor",amountMinor:5100,currency:"TRY"});
    const nextInput=seasonInput(day,replacement.id);
    const updated=(await f.call(endpoint+"?start="+nextInput.sowing+"&through="+nextInput.through)).basis;
    const next=await f.call(endpoint,{input:nextInput,stamp:updated.stamp,previous:first.run.id});
    const replaced=await f.call(reviewUrl+"?case="+initial.id);
    assert.equal(replaced.case.state,"superseded");
    assert.equal(replaced.entries[0].detail.replacement,next.run.id);
    assert.equal((await f.call(f.memory+"?event="+replaced.entries[0].event)).event.kind,"manual_run");
    await f.drain();
    await deleteDomainRecord(f.store.db,f.owner,replacement.id,1);
    await f.drain();
    const reopened=(await f.call(reviewUrl+"?state=active")).cases[0];
    assert.equal(reopened.id,initial.id);
    assert.equal(reopened.run,next.run.id);
    assert.equal(reopened.state,"open");
    const changed={...f.draft,geometry:{...polygon,coordinates:[[[27,41],[27.02,41],[27.02,41.01],[27,41.01],[27,41]]]}};
    await f.store.db.update(farmRecords).set({body:JSON.stringify(changed)}).where(eq(farmRecords.id,f.field));
    await f.drain();
    assert.equal((await f.call(reviewUrl+"?case="+initial.id)).case.state,"archived");
  }finally{
    if(previous===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=previous;
    await f.store.close();
  }
});

test("tracks exact revised expense from the operational API through season, Filiz, approval, outcome and restore",async()=>{
  const previous=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const f=await fixture();
  try{
    const day=businessDay();
    const price={fieldId:f.field,date:day,title:"İşçilik",category:"labor",amountMinor:4000,currency:"TRY"};
    const receipt=await saveDomainRecord(f.store.db,f.owner,"cost",price);
    const input=seasonInput(day,receipt.id);
    const endpoint=f.base+"season-twin";
    const basis=(await f.call(endpoint+"?start="+input.sowing+"&through="+input.through)).basis;
    const first=await f.call(endpoint,{input,stamp:basis.stamp,previous:null});
    assert.equal(first.run.result.plans[0].costMinor,4000);
    await f.drain();
    const original=(await f.call(f.memory)).tracks[0];
    assert.equal(original.currentRun,first.run.id);
    const beforeChange=new Date().toISOString();
    await saveDomainRecord(f.store.db,f.owner,"cost",{...price,amountMinor:7000},{id:receipt.id,version:1});
    await Promise.all([workDecisionMemory(f.store,f.org),workDecisionMemory(f.store,f.org)]);
    const detail=await f.call(f.memory+"?track="+original.id);
    const tracked=detail.tracks[0];
    const effect=detail.events.flatMap((entry:{effects:unknown[]})=>entry.effects)[0];
    assert.equal(effect.state,"recomputed");
    assert.equal(effect.before,first.run.id);
    assert.equal(effect.after,tracked.currentRun);
    assert.equal(effect.evidence.options[0].cost.delta,3000);
    assert.equal(effect.evidence.options[1].cost.delta,0);
    const recalc=await f.call(f.memory+"/impacts?track="+tracked.id+"&action=recalculate");
    assert.equal(recalc.receipts[0].reason,"linked_input_updated");
    assert.equal(recalc.receipts[0].links[0].id,receipt.id);
    assert.equal(recalc.receipts[0].links[0].revision,"1");
    assert.equal(recalc.receipts[0].replayState,"verified");
    const refreshed=await f.call(endpoint+"/"+tracked.currentRun);
    assert.equal(refreshed.run.result.plans[0].costMinor,7000);
    assert.equal(refreshed.run.manifest.previous,first.run.id);
    assert.equal((await f.call(endpoint+"/"+first.run.id)).run.result.plans[0].costMinor,4000);
    const provenance=f.memory+"?track="+tracked.id+"&run="+tracked.currentRun+"&compare="+first.run.id;
    const nextSources=await f.call(provenance);
    assert.equal(nextSources.run.stored,true);
    assert.equal(nextSources.run.sources.find((source:{id:string})=>source.id===receipt.id).state,"same");
    const expense=nextSources.comparison.changes.find((row:{key:string})=>row.key==="record:"+receipt.id);
    assert.equal(expense.previous.revision,"1");
    assert.equal(expense.current.revision,"2");
    assert.equal(expense.current.role,"input");
    const oldSources=await f.call(f.memory+"?track="+tracked.id+"&run="+first.run.id);
    assert.equal(oldSources.run.sources.find((source:{id:string})=>source.id===receipt.id).state,"revised");
    await assert.rejects(f.call(f.memory+"?track="+tracked.id+"&run="+uid()),(error:{status?:number})=>error.status===404);
    const historical=f.memory+"?track="+tracked.id+"&asOf="+encodeURIComponent(beforeChange);
    const then=(await f.call(historical)).snapshot;
    assert.equal(then.states[0].runId,first.run.id);
    assert.ok(then.transitions.every((row:{transition:string})=>row.transition!=="advanced"));
    const now=f.memory+"?track="+tracked.id+"&asOf="+encodeURIComponent(new Date().toISOString());
    const later=(await f.call(now)).snapshot;
    assert.equal(later.states[0].runId,tracked.currentRun);
    assert.equal(later.states[0].causeEvent,effect.eventId);
    assert.notEqual(then.digest,later.digest);
    await assert.rejects(f.call(f.memory+"?asOf=2099-01-01T00%3A00%3A00.000Z"),(error:{status?:number})=>error.status===422);
    const brief=await f.call("/api/v1/assistant/brief?screen=intelligence&fieldId="+f.field+"&memoryTrack="+original.id);
    assert.ok(brief.findings.some((row:{fact?:{text:string}})=>row.fact?.text.includes("30 TRY")));
    await assert.rejects(f.call(f.memory,undefined,f.other),(error:{status?:number})=>error.status===404);
    await assert.rejects(f.call(f.memory,{action:"review",mutation:uid()},{...f.owner,role:"viewer"}),(error:{status?:number})=>error.status===403);
    const drafts=await f.call(endpoint+"/"+tracked.currentRun+"/handoff",{choice:0});
    const job=drafts.operations[0];
    const path="/api/v1/farm-operations";
    await f.call(path,{action:"schedule",id:job,revision:1,mutation:uid(),slot:{day,start:480},limits:{water:null,cost:null}});
    await f.call(path,{action:"observe",id:job,revision:2,mutation:uid(),
      outcome:{observedOn:day,minutes:25,water:null,cost:63,observation:"Kontrol ziyareti tamamlandı.",
        finding:"inconclusive",moisture:null,depthCm:null,checklist:{site:true,measurement:false},photo:null}});
    await f.drain();
    const observed=await f.call(f.memory+"?track="+original.id);
    assert.ok(observed.events.some((row:{payload:{operation:string;action:string}})=>row.payload.operation===job&&row.payload.action==="observe"));
    const actuals=await f.call(f.memory+"/impacts?track="+tracked.id+"&action=verify_outcome");
    assert.equal(actuals.receipts[0].reason,"linked_fieldwork_outcome");
    assert.equal(actuals.receipts[0].outcome.state,"partial");
    assert.deepEqual(actuals.receipts[0].outcome.rows[0].measures[0],
      {key:"work_time",unit:"minutes",expected:30,observed:25,delta:-5});
    assert.deepEqual(actuals.receipts[0].outcome.rows[0].measures[2],
      {key:"work_cost",unit:"try_minor",expected:7000,observed:6300,delta:-700});
    const archived=await f.call(endpoint+"/"+tracked.currentRun);
    assert.equal(archived.jobs[0].state,"completed");
    assert.equal(Number(archived.jobs[0].cost),63);
    const resources=await f.call(f.memory+"?track="+tracked.id+"&resources=true");
    assert.equal(resources.latest.state,"conflict");
    assert.equal(resources.latest.result.options[0].booked,1);
    assert.equal(resources.latest.result.options[0].conflicts,0);
    assert.equal(resources.latest.result.options[1].conflicts,1);
    const beforeCount=(await f.call(f.memory)).events.length;
    const restored=await createStore({migrate:true});
    try{
      const passphrase="explicit long backup passphrase memory";
      await restoreEncryptedBackup(restored,(await encryptedBackup(f.store,passphrase)).bytes,passphrase);
      assert.equal((await f.call(f.memory,undefined,f.owner,restored)).events.length,beforeCount);
      assert.equal((await f.call(provenance,undefined,f.owner,restored)).run.projectionDigest,nextSources.run.projectionDigest);
      assert.equal((await f.call(historical,undefined,f.owner,restored)).snapshot.digest,then.digest);
    }finally{await restored.close();}
    const changed={...f.draft,geometry:{...polygon,coordinates:[[[27,41],[27.02,41],[27.02,41.01],[27,41.01],[27,41]]]}};
    await f.store.db.update(farmRecords).set({body:JSON.stringify(changed)}).where(eq(farmRecords.id,f.field));
    assert.notEqual(geometryHash(changed.geometry),geometryHash(polygon));
    await f.drain();
    const terminal=(await f.call(f.memory)).tracks[0];
    assert.equal(terminal.state,"archived");
    const notices=await f.store.db.select().from(farmNotifications).where(eq(farmNotifications.type,"decision_memory"));
    assert.equal(notices.length,3);
    assert.ok(notices.some(notice=>notice.title.includes("kaynak saatlerini")));
  }finally{
    if(previous===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=previous;
    await f.store.close();
  }
});

test("queued expense versions stay independent, approved work keeps its terms, and every screen reads the same proof",async()=>{
  const previous=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const f=await fixture();
  try {
    const day=businessDay(),endpoint=f.base+"season-twin",operations="/api/v1/farm-operations";
    const payload={fieldId:f.field,date:day,title:"Karar zinciri işçilik",category:"labor",amountMinor:4000,currency:"TRY"};
    const expense=await saveDomainRecord(f.store.db,f.owner,"cost",payload);
    const unrelated=await saveDomainRecord(f.store.db,f.owner,"cost",{...payload,title:"Bağımsız gider",amountMinor:300});
    const input=seasonInput(day,expense.id);
    const {basis}=await f.call(endpoint+"?start="+input.sowing+"&through="+input.through);
    const {run}=await f.call(endpoint,{input,stamp:basis.stamp,previous:null});
    const {operations:[operation]}=await f.call(endpoint+"/"+run.id+"/handoff",{choice:0});
    await f.call(operations,{action:"schedule",id:operation,revision:1,mutation:uid(),slot:{day,start:490},limits:{water:null,cost:null}});
    await f.drain();
    const track=(await f.call(f.memory)).tracks[0].id;
    await saveDomainRecord(f.store.db,f.owner,"cost",{...payload,amountMinor:600},{id:unrelated.id,version:1});
    await saveDomainRecord(f.store.db,f.owner,"cost",{...payload,amountMinor:7000},{id:expense.id,version:1});
    const costUrl=f.memory+"/dossier?kind=expense&source="+expense.id;
    const queued=await f.call(costUrl);
    const edit=queued.entries.find((row:{event:{payload:{version:number}}})=>Number(row.event.payload.version)===2);
    assert.equal(edit.event.state,"queued");
    assert.equal(edit.event.payload.expense.before.amountMinor,4000);
    assert.equal(edit.event.payload.expense.after.amountMinor,7000);
    const cutoff=new Date(Date.parse(edit.event.createdAt)+1).toISOString();
    await new Promise(resolve=>setTimeout(resolve,12));
    await saveDomainRecord(f.store.db,f.owner,"cost",{...payload,amountMinor:8200},{id:expense.id,version:2});
    await f.drain();
    const expenseTrail=await f.call(costUrl);
    const effects=expenseTrail.entries.flatMap((entry:{effects:typeof edit.effects})=>entry.effects);
    assert.deepEqual(effects.map((row:{evidence:{expense:{after:{amountMinor:number}}}})=>row.evidence.expense.after.amountMinor),[8200,7000]);
    assert.equal(effects[0].before,effects[1].after);
    assert.equal((await f.call(endpoint+"/"+effects[1].after)).run.result.plans[0].costMinor,7000);
    assert.equal((await f.call(endpoint+"/"+effects[0].after)).run.result.plans[1].costMinor,5000);
    assert.deepEqual(effects.map((row:{evidence:{workReview:{id:string;originalMinor:number}[]}})=>
      row.evidence.workReview.map(work=>[work.id,work.originalMinor])),[[[operation,4000]],[[operation,4000]]]);
    const unrelatedTrail=await f.call(f.memory+"/dossier?kind=expense&source="+unrelated.id);
    assert.ok(unrelatedTrail.entries.every((row:{effects:unknown[]})=>row.effects.length===0));
    assert.ok(unrelatedTrail.entries.some((row:{impacts:{reason:string}[]})=>row.impacts.some(impact=>impact.reason==="expense_context_only")));
    const eventUrl=f.memory+"/dossier?event="+edit.event.id;
    const historical=(await f.call(eventUrl+"&asOf="+encodeURIComponent(cutoff))).entries[0];
    assert.equal(historical.event.state,"queued");
    assert.equal(historical.effects.length,0);
    await assert.rejects(f.call(eventUrl,undefined,f.other),(error:{status?:number})=>error.status===404);
    const current=(await f.call(operations+"/"+operation)).row;
    assert.equal(current.state,"approved");
    assert.equal(current.plan.cost,40);
    assert.equal(current.plan.start,490);
    const currentEvent=expenseTrail.entries[0].event.id;
    const byRun=(await f.call(f.memory+"/dossier?run="+effects[0].after)).entries;
    assert.ok(byRun.some((row:{event:{id:string}})=>row.event.id===currentEvent));
    const byTrack=(await f.call(f.memory+"/dossier?track="+track)).entries;
    assert.ok(byTrack.some((row:{event:{id:string}})=>row.event.id===currentEvent));
    const byWork=(await f.call(f.memory+"/dossier?kind=operation&source="+operation)).entries;
    assert.ok(byWork.some((row:{event:{id:string}})=>row.event.id===currentEvent));
    const review=(await f.call(f.memory+"/reviews?track="+track)).cases;
    assert.equal(review.filter((row:{blocker:string;state:string})=>row.blocker==="approved_budget_review"&&row.state==="open").length,1);
    const filament=await f.call("/api/v1/assistant/brief?screen=tasks&fieldId="+f.field+"&farmOperation="+operation);
    assert.ok(filament.findings.some((row:{code:string;fact:{source:string;text:string}})=>row.code==="farm-operation-budget-history"&&
      row.fact.source==="platform-event:"+currentEvent&&row.fact.text.includes("82 TRY")));
    const saved=await f.call(operations,{action:"observe",id:operation,revision:2,mutation:uid(),
      outcome:{observedOn:day,minutes:24,water:null,cost:35,observation:"Onaylı saha işi tamamlandı.",
        finding:"inconclusive",moisture:null,depthCm:null,checklist:{site:true,measurement:false},photo:null}});
    assert.equal(saved.row.outcome.cost,35);
    await f.drain();
    const outcome=await f.call(f.memory+"/dossier?kind=operation&source="+operation);
    assert.ok(outcome.entries.some((row:{impacts:{outcome?:{rows:{measures:{key:string;delta:number|null}[]}[]}}[]})=>
      row.impacts.some(impact=>impact.outcome?.rows[0]?.measures.some(measure=>measure.key==="work_cost"&&measure.delta===-500))));
  } finally {
    if(previous===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=previous;
    await f.store.close();
  }
});

test("harvest receipts compare the cumulative published amount without treating an unpaid lot as zero revenue",async()=>{
  const previous=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const f=await fixture();
  try{
    const day=businessDay();
    const cost=await saveDomainRecord(f.store.db,f.owner,"cost",{fieldId:f.field,date:day,title:"Hasat masrafı",
      category:"labor",amountMinor:5000,currency:"TRY"});
    const source=seasonInput(day,cost.id);
    const input={...source,plans:source.plans.map(plan=>({...plan,harvestQuote:{kgPerDecare:[350,400,450],
      pricesMinorPerKg:[900,1000,1100],saleOn:plan.harvest,lossPercent:0}}))};
    const endpoint=f.base+"season-twin";
    const {basis}=await f.call(endpoint+"?start="+input.sowing+"&through="+input.through);
    const saved=await f.call(endpoint,{input,stamp:basis.stamp,previous:null});
    await f.drain();
    const track=(await f.call(f.memory)).tracks[0];
    const harvest=endpoint+"/"+saved.run.id+"/harvest";
    await f.call(harvest,{mutation:uid(),on:day,paidOn:day,saleableKg:3400,revenueMinor:3400000,reference:"Hasat fişi 1",plan:0});
    await f.call(f.memory,{action:"status",track:track.id,pause:true,mutation:uid()});
    await f.call(harvest,{mutation:uid(),on:day,paidOn:null,saleableKg:1200,revenueMinor:null,reference:"Hasat fişi 2",plan:0});
    await f.drain();
    const actual=await f.call(f.memory+"/impacts?track="+track.id+"&action=verify_outcome");
    assert.equal(actual.receipts.length,2);
    assert.deepEqual(actual.receipts[0].outcome.rows[0].measures,
      [{key:"harvest_cumulative",unit:"kg",expected:8000,observed:4600,delta:-3400},
        {key:"revenue_cumulative",unit:"try_minor",expected:8000000,observed:null,delta:null}]);
    assert.equal(actual.receipts[0].outcome.rows[0].sources.length,2);
    assert.equal(actual.receipts[1].outcome.rows[0].measures[1].observed,3400000);
    assert.equal((await f.call(f.memory)).tracks[0].currentRun,saved.run.id);
    assert.equal((await f.call(f.memory)).tracks[0].state,"paused");
  }finally{
    if(previous===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=previous;
    await f.store.close();
  }
});

test("satellite publication preserves the initial quality before a source row is revised",async()=>{
  const previous=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const f=await fixture();
  try{
    const day=cutoff;
    const cost=await saveDomainRecord(f.store.db,f.owner,"cost",{fieldId:f.field,date:day,title:"Toprak örnekleme",
      category:"labor",amountMinor:3800,currency:"TRY"});
    const input=seasonInput(day,cost.id);
    const endpoint=f.base+"season-twin";
    const {basis}=await f.call(endpoint+"?start="+input.sowing+"&through="+input.through);
    const season=await f.call(endpoint,{input,stamp:basis.stamp,previous:null});
    await f.drain();
    const track=(await f.call(f.memory)).tracks[0];
    const analysis=uid();
    const data=(coverage:number)=>JSON.stringify({provider:"fixture-sentinel",method:"coverage-test-v1",demo:false,
      observations:[{from:day+"T06:00:00.000Z",stats:{NDVI:{mean:.5,coverage}}}]});
    await scoped(f.store,f.org,async tx=>{
      await tx.query(`insert into farm_analysis_jobs(id,user_id,field_id,geometry_hash,snapshot,state,created_at,finished_at,result)
        values($1,$2,$3,$4,'{}','completed',clock_timestamp()::text,clock_timestamp()::text,$5)`,
      [analysis,f.org,f.field,geometryHash(polygon),data(.42)]);
      await tx.query("update farm_analysis_jobs set result=$2,finished_at=clock_timestamp()::text where id=$1",[analysis,data(.87)]);
    });
    await f.drain();
    const reports=(await f.call(f.memory+"/impacts?track="+track.id)).receipts;
    const entries=reports.filter((entry:{sourceId:string})=>entry.sourceId===analysis);
    assert.equal(entries.length,2);
    assert.equal(entries[0].reason,"new_analysis_context");
    assert.equal(entries[0].sourceQuality.coverage,.87);
    assert.equal(entries[1].reason,"imagery_coverage_limited");
    assert.equal(entries[1].sourceQuality.coverage,.42);
    assert.equal(entries[1].inputRun,season.run.id);
    assert.equal(entries[1].replayState,"verified");
  }finally{
    if(previous===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=previous;
    await f.store.close();
  }
});

test("recovery rolls back a failed publication then retries once and preserves the forecast comparison",async()=>{
  const previous=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const f=await fixture();
  try {
    const field=uid(), sample=twinFixture(cutoff,true);
    await scoped(f.store,f.org,tx=>storeTwinFixture(tx,f.org,field,sample));
    await f.drain();
    const path="/api/v1/fields/"+field+"/learning/";
    const saved=await f.call(path+"dynamic-twin",sample.input);
    assert.equal(saved.tracked,true);
    const next=uid(), result={...sample.result,forecast:{...sample.result.forecast!,initialMm:sample.result.forecast!.initialMm+2}};
    await scoped(f.store,f.org,async tx=>{
      await tx.query(`insert into field_learning.pilot_reports (id,org_id,field_id,geometry,season,digest,issued_at,synthetic,manifest,result)
        values($1,$2,$3,$4,$5,$6,clock_timestamp(),true,$7::jsonb,$8::jsonb)`,
      [next,f.org,field,sample.revision,sample.study.season,fingerprint([{},result,sample.review]),
        JSON.stringify({recipe:sample.recipe,review:sample.review}),JSON.stringify(result)]);
      await tx.query(`create function public.fail_memory_fixture() returns trigger language plpgsql as $$
        begin raise exception 'isolated test interruption' using errcode='40001'; end; $$`);
      await tx.query(`create trigger fail_memory_fixture before insert on field_learning.decision_effects
        for each row execute function public.fail_memory_fixture()`);
    });
    assert.equal(await workDecisionMemory(f.store,f.org),true);
    const waiting=await f.call(path+"decision-memory");
    assert.equal(waiting.events[0].attempts,1);
    assert.equal(waiting.events[0].state,"queued");
    assert.equal(waiting.tracks[0].currentRun,saved.id);
    await scoped(f.store,f.org,async tx=>{
      await tx.query("drop trigger fail_memory_fixture on field_learning.decision_effects");
      await tx.query("update field_learning.platform_events set available_at=clock_timestamp() where org_id=$1 and field_id=$2 and state='queued'",[f.org,field]);
    });
    await Promise.all([f.drain(),workDecisionMemory(f.store,f.org)]);
    const ready=await f.call(path+"decision-memory");
    assert.equal(ready.events[0].attempts,2);
    assert.equal(ready.events[0].effects.length,1);
    assert.equal(ready.events[0].effects[0].evidence.sameDates,true);
    assert.equal(ready.events[0].effects[0].evidence.nextReport,next);
    assert.equal(ready.events[0].effects[0].state,"recomputed");
    const touches=(await f.store.db.select().from(domainRecords)).length;
    assert.equal(touches,0);
  }finally{
    if(previous===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=previous;
    await f.store.close();
  }
});

test("a corrected root-zone dataset reaches the season plan through its verified water run",async()=>{
  const previous=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const f=await fixture();
  try{
    const field=uid(), sample=twinFixture(cutoff,true);
    await scoped(f.store,f.org,tx=>storeTwinFixture(tx,f.org,field,sample));
    await f.drain();
    const base="/api/v1/fields/"+field+"/learning/";
    const water=await f.call(base+"dynamic-twin",sample.input);
    const day=businessDay();
    const record=await saveDomainRecord(f.store.db,f.owner,"cost",{fieldId:field,date:day,title:"Bağlı gider",
      category:"labor",amountMinor:1000,currency:"TRY"});
    const draft=seasonInput(day,record.id);
    const options=water.run.result.options.map((item:{key:string})=>item.key);
    const input={...draft,waterRun:water.id,plans:draft.plans.map((plan,index)=>({...plan,waterOption:options[index]}))};
    const endpoint=base+"season-twin";
    const {basis}=await f.call(endpoint+"?start="+input.sowing+"&through="+input.through);
    const season=await f.call(endpoint,{input,stamp:basis.stamp,previous:null});
    await f.drain();
    const memory=base+"decision-memory";
    const track=(await f.call(memory)).tracks.find((item:{kind:string})=>item.kind==="season");
    const soil=sample.result.forecast!.balance.sources.find(item=>item.kind==="soil")!;
    const snapshot=await f.call(memory+"?track="+track.id+"&run="+season.run.id);
    const inherited=snapshot.run.sources.find((item:{id:string})=>item.id===soil.id);
    assert.equal(inherited.role,"input");
    assert.equal(inherited.detail.paths[0][0].id,water.id);
    assert.equal(inherited.detail.paths[0][1].type,"balance_run");
    await scoped(f.store,f.org,tx=>tx.query(`select field_learning.emit_platform_event($1,$2,$3,'correction',$4,$5,$6::jsonb)`,
      [f.org,field,sample.revision,uid(),uid(),JSON.stringify({category:"soil",before:soil.id,after:uid()})]));
    await f.drain();
    const affected=await f.call(memory+"/impacts?track="+track.id+"&action=request_review");
    assert.equal(affected.receipts[0].reason,"linked_water_dataset_replaced");
    assert.equal(affected.receipts[0].links[0].viaWater,true);
    assert.equal(affected.receipts[0].replayState,"verified");
    assert.equal((await f.call(memory+"/reviews?track="+track.id+"&state=active")).cases[0].run,season.run.id);
  }finally{
    if(previous===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=previous;
    await f.store.close();
  }
});

test("a root profile import flows through the existing learning worker and publishes a new tracked water revision",async()=>{
  const keys=["AGROMAX_FIELD_LEARNING_ENABLED","AGROMAX_WATER_PILOT_ENABLED","AGROMAX_WATER_PILOT_ORGS"] as const;
  const old=keys.map(key=>process.env[key]);
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const f=await fixture();
  try {
    process.env.AGROMAX_WATER_PILOT_ENABLED="true";
    process.env.AGROMAX_WATER_PILOT_ORGS=f.org;
    const model=waterFixture(cutoff), field=uid();
    const fieldBody=JSON.stringify({name:"Buğday kabul parseli",crop:"Kışlık buğday",location:"Tekirdağ",area:10,geometry:pilotGeometry});
    await f.store.db.insert(farmRecords).values({id:field,kind:"field",body:fieldBody,organizationId:f.org});
    await saveDomainRecord(f.store.db,f.owner,"season",{fieldId:field,crop:"wheat",cropName:"Kışlık buğday",name:"Pilot",
      sowingDate:model.sowing,harvestDate:null,countryCode:"TR"});
    const scope={org:f.org,field,actor:f.actor.id,legacy:false};
    const historyTime=new Date(Date.now()-60_000).toISOString();
    const balance={...model.balance.manifest,cutoff:historyTime};
    await scoped(f.store,f.org,async tx=>{
      for(const source of model.input.sources)
        await tx.query(`insert into terra_brain.datasets (id,org_id,field_id,season,geometry_version,kind,digest,metadata,rows,created_at)
          values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::timestamptz)`,
        [source.id,f.org,field,model.season,pilotRevision,source.kind,source.digest,JSON.stringify(source.metadata),JSON.stringify(source.rows),historyTime]);
      await tx.query(`insert into terra_brain.jobs(id,org_id,field_id,actor_id,legacy,season,geometry_version,kind,key,request_digest,
        manifest,state,ended_at,output) values($1,$2,$3,$4,false,$5,$6,'water_balance',$1,$7,$8::jsonb,'succeeded',$9::timestamptz,$10::jsonb)`,
      [model.balance.id,f.org,field,f.actor.id,model.season,pilotRevision,fingerprint(balance),JSON.stringify(balance),historyTime,JSON.stringify(model.balance.output)]);
      await assess(tx,f.org,{id:field,body:fieldBody});
    });
    await f.drain();
    while(await workTriggeredAssessments(f.store,f.org,assess)) { /* settle existing records */ }
    await f.drain();
    const path="/api/v1/fields/"+field+"/learning/";
    const water=await f.call(path+"dynamic-twin");
    assert.equal(water.source.state,"ready",JSON.stringify(water.source));
    const input=twinFixture(cutoff).input;
    const first=await f.call(path+"dynamic-twin",{...input,report:water.source.report});
    const measurement=parseImport({schemaVersion:1,season:model.season,geometryVersion:pilotRevision,kind:"moisture",
      csv:"date,top_cm,bottom_cm,moisture,unit\n"+cutoff+",0,100,24,%",source:"Isolated measured profile",
      measurementMethod:"Controlled profile",permissionConfirmed:true,origin:"measurement",observedOn:cutoff});
    const queued=await scoped(f.store,f.org,tx=>enqueue(tx,scope,model.season,pilotRevision,uid(),measurement.digest,{kind:"import",manifest:measurement}));
    assert.equal(await workOne(f.store,f.org,queued.id),true);
    assert.equal(await workTriggeredAssessments(f.store,f.org,assess),true);
    await f.drain();
    const desk=await f.call(path+"decision-memory");
    assert.notEqual(desk.tracks[0].currentRun,first.id);
    const published=desk.events.flatMap((event:{effects:{evidence:{measured?:{observedMm:number}}}[]})=>event.effects)
      .find((effect:{evidence:{measured?:{observedMm:number}}})=>effect.evidence.measured);
    assert.ok(published);
    assert.ok(Math.abs(published.evidence.measured.observedMm-60)<1e-6);
    const created=await f.call(path+"dynamic-twin/"+desk.tracks[0].currentRun);
    assert.equal(created.run.verified,true);
  }finally{
    keys.forEach((key,index)=>{if(old[index]===undefined)delete process.env[key];else process.env[key]=old[index];});
    await f.store.close();
  }
});
