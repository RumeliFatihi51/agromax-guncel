import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../db/store";
import { farmRecords,organizations } from "../db/schema";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { notifyFieldLearning,readReassessmentStatus,workTriggeredAssessments } from "./reassessment-queue";
import { geometryHash } from "../../server/analysis-jobs.js";
import { geometry,revision } from "./water-pilot-fixture";

test("coalesces real source events and commits their output once across competing consumers",async()=>{
  const store=await createStore({migrate:true});
  const old=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const org=uid(),other=uid(),field=uid();
  const base={org,field,geometry:revision};
  try {
    await store.db.insert(organizations).values([{id:org,name:"Signal fixture"},{id:other,name:"Foreign workspace"}]);
    await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",body:JSON.stringify({geometry})});
    await scoped(store,org,async tx=>{
      for(let i=0;i<20;i++) await notifyFieldLearning(tx,{...base,kind:"research_import",source:"dataset-A"});
      await notifyFieldLearning(tx,{...base,kind:"measurement",source:"measurement-A"});
      await notifyFieldLearning(tx,{...base,kind:"spatial_analysis",source:"obsolete",geometry:"f".repeat(64)});
    });
    const status=await scoped(store,org,tx=>readReassessmentStatus(tx,base));
    assert.equal(status.queued,2);
    let processed=0;
    const id=uid();
    const worker:Parameters<typeof workTriggeredAssessments>[2]=async(tx,scope,field)=>{
      processed++;
      await tx.query(`insert into field_learning.runs(id,org_id,field_id,geometry,digest,method,manifest,result)
        values($1,$2,$3,$4,$1,'worker-fixture','{}'::jsonb,'{}'::jsonb)`,[id,scope,field.id,revision]);
      return {id,geometry:revision};
    };
    assert.equal(await workTriggeredAssessments(store,other,worker),false);
    const racing=await Promise.all([workTriggeredAssessments(store,org,worker),workTriggeredAssessments(store,org,worker)]);
    assert.deepEqual(racing.sort(),[false,true]);
    assert.equal(processed,1);
    const verified=await scoped(store,org,tx=>readReassessmentStatus(tx,base));
    assert.equal(verified.queued,0);
    assert.deepEqual(verified.results.map(item=>item.runId),[id,id]);
    assert.ok(verified.results.every(item=>item.state==="applied"&&item.attempts===1));
    const previous=await scoped(store,org,tx=>readReassessmentStatus(tx,{...base,geometry:"f".repeat(64)}));
    assert.equal(previous.results[0]?.state,"superseded");
    assert.equal((await scoped(store,other,tx=>readReassessmentStatus(tx,{...base,org:other}))).results.length,0);
  } finally {
    if (old===undefined) delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=old;
    await store.close();
  }
});

test("rolls back partial computation, retries within budget and discards an obsolete boundary before executing",async()=>{
  const store=await createStore({migrate:true});
  const old=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const org=uid(),field=uid();
  const base={org,field,geometry:revision};
  try {
    await store.db.insert(organizations).values({id:org,name:"Recovery fixture"});
    await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",body:JSON.stringify({geometry})});
    await scoped(store,org,tx=>notifyFieldLearning(tx,{...base,kind:"water_balance",source:"balance"}));
    const interrupted:Parameters<typeof workTriggeredAssessments>[2]=async(tx,org,field)=>{
      await tx.query(`insert into field_learning.runs(id,org_id,field_id,geometry,digest,method,manifest,result)
        values($1,$2,$3,$4,$1,'worker-fixture','{}'::jsonb,'{}'::jsonb)`,[uid(),org,field.id,revision]);
      throw Object.assign(new Error("Simulated failed publication"),{status:503,code:"DB_RESTART"});
    };
    for(let i=0;i<3;i++) {
      assert.equal(await workTriggeredAssessments(store,org,interrupted),true);
      const status=await scoped(store,org,tx=>readReassessmentStatus(tx,base));
      assert.equal(status.results[0]?.attempts,i+1);
      assert.equal(status.queued,i===2?0:1);
      assert.equal((await scoped(store,org,tx=>tx.query("select count(*)::int as total from field_learning.runs where org_id=$1",[org]))).rows[0]?.total,0);
      if(i<2){
        assert.equal(await workTriggeredAssessments(store,org,interrupted),false);
        await scoped(store,org,tx=>tx.query("update field_learning.reassessment_signals set eligible_at=now() where org_id=$1",[org]));
      }
    }
    assert.equal((await scoped(store,org,tx=>readReassessmentStatus(tx,base))).failed,1);
    const shifted={type:"Polygon",coordinates:[[[27,41],[27.1,41],[27.1,41.1],[27,41.1],[27,41]]]};
    await scoped(store,org,async tx=>{
      await notifyFieldLearning(tx,{...base,kind:"research_import",source:"archived-data"});
      await tx.query("update farm_records set body=$2 where id=$1",[field,JSON.stringify({geometry:shifted})]);
    });
    assert.equal(await workTriggeredAssessments(store,org,async()=>assert.fail("Old boundaries cannot publish")),true);
    assert.ok(geometryHash(shifted)!==revision);
    const status=await scoped(store,org,tx=>readReassessmentStatus(tx,base));
    assert.equal(status.results.find(row=>row.source==="archived-data")?.state,"superseded");
  } finally {
    if (old===undefined) delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=old;
    await store.close();
  }
});
