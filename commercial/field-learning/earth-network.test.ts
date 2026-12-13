import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../db/store";
import { createCommercialApplication } from "../app";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { encryptedBackup, restoreEncryptedBackup } from "../operations/backup";
import { addDays } from "./water-pilot";
import { earthFixtureField, seedEarthField, seedEarthFixture } from "./earth-fixture";
import { forwardReadiness } from "./earth-protocol";
import { earthMethod, compareFields, publicAggregate, transferAssessment, type Historical, type ReleaseCandidate } from "./earth-engine";
import { changeConsent, publishEarthRelease, readSharedSummary, releasePeriod } from "./earth-store";

const profile={crop:"winter_wheat" as const,age:98,rootCm:90,capacity:150,fillGap:.42,rain:7,irrigation:5,gdd:55,index:{cohort:"S2/v1/10",change:-.07}};
const point=(n:number) => {
  const x=25.51+n*.27;
  return [x,41.51,x+.003,41.513] as [number,number,number,number];
};
function historical(n:number,season:number,offset=0):Historical {
  const day=addDays(season+"-12-01",offset);
  return {id:n+"/"+season+"/"+offset,field:String(n),name:"Test "+n,geometry:"geometry",season,issuedAt:day+"T05:00:00Z",day,
    footprint:point(n),profile,physical:65,persistence:60,threshold:75,sources:["source"],
    validation:{id:"measurement-"+n,day:addDays(day,3),availableAt:addDays(day,3)+"T17:00:00Z",observed:80,measurement:"m",irrigation:"i"}};
}

test("water and cover match independently and reject leaked, neighboring and repeated samples",()=>{
  const target=historical(0,2026);
  const inputs=[historical(1,2025),historical(1,2024),historical(2,2025),historical(3,2025),historical(4,2025)];
  inputs[0]!.profile={...profile,index:{cohort:"Landsat",change:-.04}};
  inputs[1]!.profile={...profile,index:{cohort:"Landsat",change:-.04}};
  inputs[3]!.validation.availableAt="2026-12-20T01:00:00Z";
  inputs[4]!.footprint=[25.511,41.512,25.514,41.515];
  assert.equal(compareFields(target,inputs,"water").sites,2);
  assert.equal(compareFields(target,inputs,"cover").sites,1);
  const enough=compareFields(target,[...inputs,historical(6,2024)],"water");
  assert.equal(enough.state,"observational");
  assert.equal(enough.association?.midpoint,.533);
  assert.equal(enough.rejected.dependent,1);
  assert.equal(enough.rejected.lateOutcome,1);
  assert.equal(enough.rejected.nearby,1);
  assert.equal(enough.influence?.strongestChange,0);
});
test("shadow validation needs future held-out seasons and beats both references before review",()=>{
  const data=Array.from({length:3},(_,season)=>Array.from({length:12},(_,site)=>Array.from({length:5},(_,day)=>
    historical(site+1,2023+season,day*4)))).flat(2);
  const result=transferAssessment(data);
  assert.equal(result.state,"review_ready");
  assert.equal(result.seasons,2);
  assert.ok(result.sites>=10);
  assert.equal(result.metrics.prediction.mae,0);
  assert.equal(result.noPublication,true);
  assert.equal(result.audit.gains.physical?.low,15);
  assert.equal(result.audit.gains.persistence?.high,20);
  assert.equal(result.audit.decisions[0]?.missed,0);
  const protocol={version:1,method:earthMethod,current:true,geometry:"geometry",rationale:"Önceden kaydedilen kabul test kuralı",
    maxMaeMm:15,maxMissedPct:10,createdAt:"2023-12-25T00:00:00Z"};
  assert.equal(forwardReadiness(protocol,data,false).state,"review_ready");
  assert.equal(forwardReadiness({...protocol,createdAt:"2024-12-25T00:00:00Z"},data,false).state,"needs_data");
  assert.equal(transferAssessment(data.map(row=>({...row,persistence:80}))).state,"hold");
  assert.equal(transferAssessment(data,true).state,"needs_data");
  assert.equal(transferAssessment(data.filter(item=>item.season===2025)).state,"needs_data");
});
test("aggregation withholds single organization, small samples and identifiers in released summary",()=>{
  const candidates=Array.from({length:12},(_,index):ReleaseCandidate=>({
    org:"owner"+index%5,field:"exact-site"+index,version:1,geometry:"private-geometry",
    depletion:.5+index*.013,footprint:point(index),season:2025,
  }));
  assert.equal(publicAggregate(candidates.slice(0,11)),null);
  assert.equal(publicAggregate(candidates.map(row=>({...row,org:"same"}))),null);
  const released=publicAggregate(candidates)!;
  assert.deepEqual(released.summary.medianBand,[50,60]);
  assert.doesNotMatch(JSON.stringify(released.summary),/exact-site|private-geometry|owner/);
});

test("local network records honest scope, exact source/digest, task return, Filiz and backup",async()=>{
  const store=await createStore({migrate:true});
  try {
    const base="http://localhost:5182";
    const app=await createCommercialApplication({store,baseURL:base,secret:"isolated-earth-network-api-test-phrase",rateLimit:false,enforceQuota:false});
    async function call(path:string,cookie="",input?:unknown) {
      const r=await app.handle(new Request(base+path,{method:input===undefined?"GET":"POST",
        headers:{Cookie:cookie,Origin:base,"Content-Type":"application/json"},...(input===undefined?{}:{body:JSON.stringify(input)})}));
      return {status:r.status,data:await r.json(),cookie:r.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ")};
    }
    const owner=(await call("/api/guest","",{})).cookie, outsider=(await call("/api/guest","",{})).cookie;
    const org=(await call("/api/v1/bootstrap",owner)).data.organizations[0].id;
    const target=await seedEarthFixture(store,org);
    const path="/api/v1/fields/"+earthFixtureField+"/earth-network";
    const fetched=await call(path,owner);
    assert.equal(fetched.status,200,JSON.stringify(fetched.data));
    assert.equal(fetched.data.study.target.id,target.id);
    assert.equal(fetched.data.study.analogues.sites,4);
    assert.equal(fetched.data.study.transfer.state,"needs_data");
    assert.equal(fetched.data.study.analogues.shadowMm,null);
    assert.equal(fetched.data.aggregate,null);
    assert.equal((await call(path,outsider)).status,404);
    const saved=await call(path+"/runs",owner,{question:"water"});
    assert.equal(saved.status,201,JSON.stringify(saved.data));
    const id=saved.data.id;
    assert.equal((await call(path+"/runs",owner,{question:"water"})).data.id,id);
    const exact=await call(path+"/runs/"+id,owner);
    assert.equal(exact.status,200,JSON.stringify(exact.data));
    assert.equal(exact.data.receipt.target.id,target.id);
    const brief=await call("/api/v1/assistant/brief?screen=earth-network&fieldId="+earthFixtureField+"&earthRun="+id,owner);
    assert.equal(brief.status,200,JSON.stringify(brief.data));
    assert.equal(brief.data.findings[0].code,"earth-network-run");
    const protocol={expectedVersion:0,maxMaeMm:10,maxMissedPct:15,rationale:"İleri saha ölçümlerinden önce belirlenmiş yöntem sınırı."};
    const registered=await call(path+"/protocol",owner,protocol);
    assert.equal(registered.status,201,JSON.stringify(registered.data));
    assert.equal(registered.data.protocol.version,1);
    assert.equal((await call(path+"/protocol",owner,protocol)).status,409);
    assert.equal((await call(path+"/protocol",outsider,protocol)).status,404);
    assert.equal((await call(path,owner)).data.study.prospective.state,"protocol_required");
    const consent=await call(path+"/consent",owner,{allowed:true,version:0});
    assert.equal(consent.data.consent.allowed,true);
    assert.equal((await call(path+"/consent",owner,{allowed:false,version:0})).status,409);
    assert.equal((await call(path+"/consent",owner,{allowed:false,version:1})).data.consent.allowed,false);
    const operations="/api/v1/farm-operations";
    const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul"}).format(new Date());
    const job=await call(operations,owner,{action:"create",field:earthFixtureField,earthRun:id,mutation:uid(),plan:{
      title:"Saha doğrulaması",kind:"inspection",day:today,start:540,minutes:30,team:"İzole ekip",equipment:"",
      priority:2,water:0,cost:40,maxRain:null,dependency:null,notes:""}});
    assert.equal(job.status,201,JSON.stringify(job.data));
    const task=job.data.row;
    assert.equal(task.plan.earthRun,id);
    assert.equal((await call(operations,owner,{action:"schedule",id:task.id,mutation:uid(),revision:1,
      slot:{day:today,start:540},limits:{water:null,cost:null}})).status,200);
    assert.equal((await call(operations,owner,{action:"observe",id:task.id,mutation:uid(),revision:2,outcome:{
      observedOn:today,minutes:28,water:0,cost:30,observation:"Kontrol gözlemi ve yüzey örneği alındı.",
      finding:"inconclusive",moisture:27,depthCm:15,checklist:{site:true,measurement:true},photo:null}})).status,200);
    const retained=await call(path+"/runs/"+id,owner);
    assert.equal(retained.data.operations[0].id,task.id);
    assert.equal(retained.data.operations[0].outcome.moisture,27);
    assert.equal(retained.data.observed,null,"single-depth Saha sample must stay out of model validation");
    const backup=await encryptedBackup(store,"isolated earth backup test phrase");
    const targetStore=await createStore({migrate:true});
    try {
      await restoreEncryptedBackup(targetStore,backup.bytes,"isolated earth backup test phrase");
      const rows=await scoped(targetStore,org,async tx=>(await tx.query("select id from field_learning.earth_runs where org_id=$1",[org])).rows);
      assert.equal(rows[0]?.id,id);
    } finally {await targetStore.close();}
  } finally {await store.close();}
});

test("fixed release uses permission, freezes once, and suppresses after revocation",async()=>{
  const store=await createStore({migrate:true});
  try {
    const base="http://localhost:5182", future=new Date("2026-10-04T12:00:00Z"), period=releasePeriod(future);
    const app=await createCommercialApplication({store,baseURL:base,secret:"isolated-earth-network-share-test-phrase",rateLimit:false});
    const orgs:string[]=[];
    for(let i=0;i<5;i++){
      const r=await app.handle(new Request(base+"/api/guest",{method:"POST",headers:{Origin:base,"Content-Type":"application/json"},body:"{}"}));
      const cookie=r.headers.getSetCookie().map(item=>item.split(";")[0]).join("; ");
      const boot=await app.handle(new Request(base+"/api/v1/bootstrap",{headers:{Cookie:cookie}}));
      const result=await boot.json(); orgs.push(result.organizations[0].id);
    }
    const entries=[];
    for(let index=0;index<12;index++){
      const org=orgs[index%5]!,field=uid();
      const actor=(await store.raw.query("select user_id from memberships where organization_id=$1",[org])).rows[0]!.user_id as string;
      const saved=await seedEarthField(store,org,field,"2025-11-20",25.51+(index%6)*.27,40.01+Math.floor(index/6)*.28,"Private fixture",true);
      const scope={org,field,geometry:saved.geometry};
      await scoped(store,org,async tx=>{
        await changeConsent(tx,scope,actor,true,0);
        await tx.query("update field_learning.earth_consent set updated_at=$3 where org_id=$1 and field_id=$2",[org,field,addDays(period.cutoff.slice(0,10),-1)]);
      });
      entries.push({scope,actor});
    }
    assert.equal((await publishEarthRelease(store,future)).state,"published");
    assert.equal((await publishEarthRelease(store,future)).state,"sealed");
    const read=()=>store.transaction(tx=>readSharedSummary(tx,future));
    const aggregate=await read();
    assert.equal(aggregate?.period,period.key);
    assert.doesNotMatch(JSON.stringify(aggregate),/members|geometry|Private fixture/);
    const {scope,actor}=entries[0]!;
    const abort=new Error("fixture transaction rollback");
    await assert.rejects(scoped(store,scope.org,async tx=>{
      const evidence=await tx.query("select measurement_id from field_learning.pilot_matches where field_id=$1",[scope.field]);
      await tx.query("delete from terra_brain.datasets where org_id=$1 and id=$2",[scope.org,evidence.rows[0]!.measurement_id]);
      assert.equal(await readSharedSummary(tx,future),null);
      throw abort;
    }),error=>error===abort);
    assert.ok(await read());
    await scoped(store,scope.org,tx=>changeConsent(tx,scope,actor,false,1));
    assert.equal(await read(),null);
    assert.equal((await publishEarthRelease(store,future)).state,"sealed");
  } finally {await store.close();}
});
