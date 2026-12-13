import assert from "node:assert/strict";
import test from "node:test";
import { createCommercialApplication } from "../app";
import { createStore } from "../db/store";
import { domainRecords, farmJobs, farmRecords } from "../db/schema";
import { geometryHash } from "../../server/analysis-jobs.js";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { experimentMethod, legacyExperimentMethod } from "./training";
import { geographicBlock, geographicPolicy, reservedBlock } from "./geography";
import type { Footprint } from "./geography";
import { compareTrial, prospectiveSpatialMethod, requestAudit, reviewDeadline } from "./trial-metrics";
import type { TrialPrediction } from "./trial-metrics";

const row=(i:number):TrialPrediction=>{
  const positive=i%2===0;
  const year=i<32 ? "2023" : "2024";
  const label=positive ? "confirmed" : "not_observed";
  return {id:"case-"+i,field:"field-"+Math.floor(i/4)%8,crop:"wheat",season:year,issuedAt:year+"-05-06T08:00:00.000000Z",
    reviewThrough:year+"-05-20",currentAction:i%4===0||i%4===1 ? "inspect" : "monitor",
    candidateAction:positive?"inspect":"monitor",requested:true,
    observations:[{id:"report-"+i,observedOn:year+"-05-09",receivedAt:year+"-05-09T09:00:00.000000Z",state:label}]};
};
test("prospective score uses matured frozen predictions, excludes same-day, late and conflicting observations",()=>{
  const cohort=Array.from({length:64},(_,i)=>row(i));
  const full=compareTrial(cohort,"2024-06-01");
  assert.equal(full.status,"review_ready");
  assert.equal(full.counts.reviewed,64);
  assert.equal(full.current.fn,16);
  assert.equal(full.candidate.fn,0);
  assert.equal(full.current.fp,16);
  assert.equal(full.candidate.fp,0);
  assert.equal(compareTrial(cohort,"2024-05-23").status,"collecting");
  const disputed:TrialPrediction[]=[...cohort,
    {...row(66),observations:[...row(66).observations,
      {id:"conflict",observedOn:"2024-05-10",receivedAt:"2024-05-10T12:00:00.000000Z",state:"not_observed"}]},
    {...row(67),observations:[{id:"same-day",observedOn:"2024-05-06",receivedAt:"2024-05-06T12:00:00.000000Z",state:"not_observed"}]},
    {...row(68),observations:[{id:"late",observedOn:"2024-05-10",receivedAt:"2024-05-24T12:00:00.000000Z",state:"confirmed"}]},
    {...row(69),requested:false},
  ];
  const evaluated=compareTrial(disputed,"2024-06-01");
  assert.equal(evaluated.counts.conflict,1);
  assert.equal(evaluated.counts.missing,2);
  assert.equal(evaluated.counts.lateOrInvalid,2);
  assert.equal(evaluated.counts.reviewed,64);
  assert.equal(evaluated.counts.requested,67);
  assert.equal(compareTrial(cohort,"2024-06-01",true).status,"collecting");
  assert.equal(compareTrial(cohort.map(p=>({...p,candidateAction:p.currentAction})),"2024-06-01").status,"no_improvement");
  const attrition=compareTrial([...cohort,...Array.from({length:24},(_,i)=>({...row(70+i),currentAction:"monitor" as const,observations:[]}))],
    "2024-06-01");
  assert.equal(attrition.selectionBalanced,false);
  assert.equal(attrition.status,"collecting");
  assert.equal(reviewDeadline("2024-02-20T09:00:00.000000Z"),"2024-03-05");
});

test("prospective review measures geographic support using the recorded observation footprint",()=>{
  const cohort=Array.from({length:64},(_,i)=>{
    const longitude=27+Math.floor(i/4)%8*.5;
    return {...row(i),footprint:[longitude,41,longitude+.001,41.001] as Footprint};
  });
  const evaluate=(rows:TrialPrediction[])=>compareTrial(rows,"2024-06-01",false,rows.length,prospectiveSpatialMethod);
  assert.equal(evaluate(cohort).status,"review_ready");
  assert.equal(evaluate(cohort).spatial?.groups,8);
  const clustered=cohort.map((p,i)=>{
    const longitude=27+(Math.floor(i/4)%8)*.01;
    return {...p,footprint:[longitude,41,longitude+.001,41.001] as Footprint};
  });
  assert.equal(evaluate(clustered).status,"collecting");
  assert.equal(evaluate(clustered).spatial?.groups,1);
  const missing=cohort.map((p,i)=>({...p,footprint:i===0 ? undefined : p.footprint}));
  assert.equal(evaluate(missing).spatial?.missingFootprint,1);
  assert.equal(evaluate(missing).status,"collecting");
});

test("authenticated trial pins the candidate, keeps predictions hidden, records a distinct visit and stops new requests",async()=>{
  const flag=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const store=await createStore({migrate:true});
  try {
    const base="http://localhost:5180";
    const app=await createCommercialApplication({store,baseURL:base,secret:"isolated-trial-fixture-verification-123456789",
      rateLimit:false,enforceQuota:false});
    async function call(path:string,cookie="",body?:unknown) {
      const response=await app.handle(new Request(base+path,{method:body===undefined?"GET":"POST",
        headers:{Origin:base,Cookie:cookie,"Content-Type":"application/json"},
        ...(body!==undefined && {body:JSON.stringify(body)})}));
      return {status:response.status,data:await response.json(),cookie:response.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ")};
    }
    const owner=await call("/api/guest","",{}), stranger=await call("/api/guest","",{});
    const workspace=(await call("/api/v1/bootstrap",owner.cookie)).data;
    const org=workspace.organizations[0].id;
    const candidate=uid(), otherModel=uid(), legacy=uid(), incomplete=uid();
    const template={weights:[-1,0,0,0,0,0,0,0],lastHoldoutDay:"2024-01-01",eligibleCrops:["wheat"]};
    const sites={
      policy:geographicPolicy,
      training:[{field:uid(),footprint:[25,41,25.001,41.001]}],
      holdout:[{field:uid(),footprint:[26,41,26.001,41.001]}],
    };
    await scoped(store,org,async tx=>{
      for (const id of [candidate,otherModel,legacy,incomplete]) await tx.query(`insert into field_learning.experiments(id,org_id,digest,method,status,manifest,report)
        values($1,$2,$1,$3,'review_ready',$4::jsonb,$5::jsonb)`,[id,org,id===legacy ? legacyExperimentMethod : experimentMethod,
        JSON.stringify(id===incomplete ? {} : {geography:sites}),JSON.stringify(template)]);
    });
    const trialPath="/api/v1/field-learning/trials";
    const payload={experimentId:candidate,reason:"Isolated prospective trial"};
    for (const experimentId of [legacy,incomplete])
      assert.equal((await call(trialPath,owner.cookie,{...payload,experimentId})).status,422);
    const trial=await call(trialPath,owner.cookie,payload);
    assert.equal(trial.status,201,JSON.stringify(trial.data));
    assert.equal((await call(trialPath,owner.cookie,payload)).data.trial.id,trial.data.trial.id);
    assert.equal((await call(trialPath,owner.cookie,{...payload,experimentId:otherModel})).status,409);
    assert.equal((await call(trialPath+"/"+trial.data.trial.id,stranger.cookie)).status,404);

    const day=(offset=0)=>new Date(Date.now()+offset*86400000).toISOString().slice(0,10);
    let field=uid();
    while (!requestAudit(trial.data.trial.id,field,day())) field=uid();
    const west=Array.from({length:40},(_,i)=>27+i*.25).find(x=>reservedBlock(geographicBlock([x,41,x+.001,41.001])))!;
    const geometry={type:"Polygon",coordinates:[[[west,41],[west+.001,41],[west+.001,41.001],[west,41.001],[west,41]]]};
    const revision=geometryHash(geometry);
    await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",body:JSON.stringify({name:"Isolated trial parcel",geometry})});
    await store.db.insert(domainRecords).values({id:uid(),organizationId:org,fieldId:field,kind:"season",
      data:{name:"Fixture season",sowingDate:day(-50),crop:"wheat"},createdBy:workspace.user.id});
    await store.db.insert(farmJobs).values({id:uid(),organizationId:org,fieldId:field,geometryHash:revision,state:"completed",
      createdAt:new Date().toISOString(),snapshot:"{}",result:JSON.stringify({provider:"fixture",method:"fixture",resolution:20,
        observations:Array.from({length:7},(_,i)=>({from:day((i-6)*3),stats:{NDVI:{mean:.76-i*.02,coverage:.91}}}))})});
    const path="/api/v1/fields/"+field+"/learning";
    const run=await call(path+"/assess",owner.cookie,{});
    assert.equal(run.status,200,JSON.stringify(run.data));
    assert.equal(run.data.run.result.rating,"inspect");
    assert.equal(run.data.run.result.candidate,undefined);
    await call(path+"/assess",owner.cookie,{});
    const assessment=await call(path,owner.cookie);
    assert.equal(assessment.data.audits.length,1);
    const audit=assessment.data.audits[0];
    assert.equal(audit.reviewFrom,day(1));
    assert.equal(audit.candidateAction,undefined);
    const outcome={predictionId:audit.id,day:day(),outcome:"confirmed",note:"Fixture observer verified decline"};
    assert.equal((await call(path+"/trial-visits",owner.cookie,outcome)).status,422);
    assert.equal((await call(path+"/trial-visits",stranger.cookie,outcome)).status,404);
    const initial=await scoped(store,org,async tx=>(await tx.query(`select run_id,candidate_action,current_action,requested from field_learning.trial_predictions
      where org_id=$1 and trial_id=$2`,[org,trial.data.trial.id])).rows);
    assert.equal(initial.length,1);
    assert.equal(initial[0]?.candidate_action,"monitor");
    assert.equal(initial[0]?.current_action,"inspect");
    // Move the isolated prediction clock back to exercise the actual submission route without waiting for tomorrow.
    await scoped(store,org,tx=>tx.query(`update field_learning.trial_predictions set issued_at=now()-interval '2 days',review_through=$2
      where org_id=$1 and id=$3`,[org,day(12),audit.id]));
    const visit=await call(path+"/trial-visits",owner.cookie,outcome);
    assert.equal(visit.status,201,JSON.stringify(visit.data));
    assert.equal((await call(path+"/trial-visits",owner.cookie,outcome)).data.id,visit.data.id);
    assert.equal((await call(path+"/trial-visits",owner.cookie,{...outcome,outcome:"not_observed"})).status,409);
    assert.equal((await call(path,owner.cookie)).data.audits[0].reported,true);
    const score=await call(trialPath,owner.cookie);
    assert.equal(score.data.trial.metrics.counts.requested,1);
    assert.equal(score.data.trial.metrics.counts.reviewed,0);
    const stopped=await call(trialPath+"/"+trial.data.trial.id+"/stop",owner.cookie,{});
    assert.equal(stopped.data.trial.state,"stopped");
    await call(path+"/assess",owner.cookie,{});
    assert.equal((await call(trialPath+"/"+trial.data.trial.id,owner.cookie)).data.trial.metrics.counts.issued,1);
    assert.equal((await call(trialPath+"/"+trial.data.trial.id+"?asOf="+day(-1),owner.cookie)).status,404);
    assert.equal((await call(trialPath+"/"+trial.data.trial.id+"?asOf="+day(1),owner.cookie)).status,422);
    await scoped(store,org,async tx=>{
      await tx.query("update field_learning.trials set started_at=now()-interval '23 days' where org_id=$1 and id=$2",
        [org,trial.data.trial.id]);
      await tx.query("update field_learning.trial_predictions set issued_at=now()-interval '22 days',review_through=$3 where org_id=$1 and id=$2",
        [org,audit.id,day(-8)]);
      await tx.query("update field_learning.trial_visits set observed_on=$3,created_at=now()-interval '19 days' where org_id=$1 and id=$2",
        [org,visit.data.id,day(-20)]);
    });
    const matured=await call(trialPath+"/"+trial.data.trial.id,owner.cookie);
    assert.equal(matured.data.trial.metrics.counts.reviewed,1);
    assert.equal(matured.data.trial.metrics.method,prospectiveSpatialMethod);
    assert.equal(matured.data.trial.metrics.spatial.groups,1);
    assert.equal(matured.data.trial.metrics.current.tp,1);
    assert.equal(matured.data.trial.metrics.candidate.fn,1);
    const beforeMaturity=await call(trialPath+"/"+trial.data.trial.id+"?asOf="+day(-5),owner.cookie);
    assert.equal(beforeMaturity.data.trial.metrics.counts.reviewed,0);
    assert.equal(beforeMaturity.data.trial.state,"active");
  } finally {
    await store.close();
    if (flag===undefined) delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=flag;
  }
});
