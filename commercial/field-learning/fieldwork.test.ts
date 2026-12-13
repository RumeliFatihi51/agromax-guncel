import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../db/store";
import { farmRecords,organizations } from "../db/schema";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { compileFieldOpportunities,scheduleFieldCampaign,taskKinds } from "./fieldwork-engine";
import type { FieldContext } from "./fieldwork-engine";
import { readFieldOpportunities } from "./fieldwork-opportunities";
import { decideFieldworkTask,listFieldCampaigns,listFieldworkEvidence,planFieldCampaign,readFieldCampaign } from "./fieldwork-store";
import { fixture,geometry,revision } from "./water-pilot-fixture";

const today="2025-05-16";
const next="2025-05-17";
const cutoff=today+"T20:00:00Z";
const taskSource="2025-05-16T17:00:00Z";
const field=uid();
const context:FieldContext={field,name:"Kuzey saha plânı",lastChange:"2025-05-10T00:00:00Z",geometry:revision,demo:false};
const base={title:"Mayıs saha incelemesi",startsOn:today,days:2,maxFieldVisitsPerDay:1,maxDeskChecksPerDay:1,
  allowed:[...taskKinds],fields:[field],selected:[]};

test("prefers date-bound audits, avoids duplicated visits and respects day-specific capacity",()=>{
  const first=compileFieldOpportunities({...context,
    audit:{id:uid(),at:taskSource,first:today,last:today,job:"job",region:"region-01",received:false},
    pilot:{id:uid(),at:taskSource,status:"vegetation",through:next,reason:"Sürekli gerileme",regionJob:"other",regionId:"region-2",missing:[]},
    survey:{id:uid(),at:taskSource,job:"job",region:"region-01",day:today},
  },today);
  const second=compileFieldOpportunities({...context,field:uid(),pilot:{
    id:uid(),at:taskSource,status:"soil",through:today,reason:"Kök nemi ölçümü",missing:[],
  }},today);
  const plan=scheduleFieldCampaign({...base,fields:[]},[...first,...second].reverse(),today);
  const audit=plan.tasks.find(row=>row.opportunity.kind==="regional_audit");
  assert.equal(audit?.day,today);
  assert.equal(plan.tasks.find(row=>row.opportunity.kind==="inspect_region")?.day,next);
  assert.equal(plan.skipped.some(row=>row.title==="Kök bölgesindeki nemi ölç"&&row.reason==="capacity"),true);
  assert.ok(plan.summary.every(row=>row.visits<=1&&row.desk<=1));
  const repeat=scheduleFieldCampaign({...base,fields:[]},[...first,...second],today);
  assert.equal(repeat.digest,plan.digest);
  assert.ok(scheduleFieldCampaign({...base,selected:["f".repeat(64)]},first,today).missing.length);
  assert.deepEqual(compileFieldOpportunities({...context,demo:true},today),[]);
});

test("persists checked schedules and accepts only separately recorded evidence for the same field and geometry",async()=>{
  const store=await createStore({migrate:true});
  const org=uid(),other=uid(),actor=uid(),otherField=uid();
  const scope={org,actor};
  const soil=fixture().input.sources.find(row=>row.kind==="soil")!;
  try {
    await store.db.insert(organizations).values([{id:org,name:"Worklist fixture"},{id:other,name:"Other worklist"}]);
    await store.db.insert(farmRecords).values([
      {id:field,organizationId:org,kind:"field",body:JSON.stringify({name:"Tarla",geometry,createdAt:context.lastChange})},
      {id:otherField,organizationId:other,kind:"field",body:JSON.stringify({name:"Diğer tarla",geometry})},
    ]);
    const initial=await scoped(store,org,tx=>readFieldOpportunities(tx,org,cutoff));
    assert.equal(initial.opportunities.length,1);
    assert.equal(initial.opportunities[0]?.kind,"refresh_inputs");
    const preview=await scoped(store,org,tx=>planFieldCampaign(tx,scope,base,cutoff));
    assert.equal(preview.preview?.tasks.length,1);
    await assert.rejects(scoped(store,org,tx=>planFieldCampaign(tx,scope,{...base,title:"Başka plan"},cutoff,preview.preview!.digest)),
      {code:"FIELDWORK_PREVIEW_CHANGED"});
    const saved=await scoped(store,org,tx=>planFieldCampaign(tx,scope,base,cutoff,preview.preview!.digest));
    const id=String(saved.campaign?.id);
    const retry=await scoped(store,org,tx=>planFieldCampaign(tx,scope,base,cutoff,preview.preview!.digest));
    assert.equal(retry.campaign?.id,id);
    const {tasks}=await scoped(store,org,tx=>readFieldCampaign(tx,org,id));
    assert.equal(tasks.length,1);
    assert.equal(tasks[0]?.currentGeometry,true);
    const taskId=String((tasks[0] as Record<string,unknown>).id);
    assert.equal((await scoped(store,org,tx=>readFieldOpportunities(tx,org,cutoff))).opportunities.length,0);
    assert.deepEqual(await scoped(store,org,tx=>listFieldworkEvidence(tx,org,taskId)),[]);
    const reason="İzinli kaynak parsel kayıtlarına eklendi.";
    await assert.rejects(scoped(store,org,tx=>decideFieldworkTask(tx,scope,taskId,{state:"observed",sourceId:soil.id,revision:0,reason})),
      {code:"FIELDWORK_EVIDENCE"});
    await scoped(store,org,tx=>tx.query(`insert into terra_brain.datasets
      (id,org_id,field_id,season,geometry_version,kind,digest,metadata,rows,created_at)
      values($1,$2,$3,2024,$4,'soil',$5,$6::jsonb,$7::jsonb,$8)`,[soil.id,org,field,revision,soil.digest,
    JSON.stringify({...soil.metadata,observedOn:today}),JSON.stringify(soil.rows),taskSource]));
    const choices=await scoped(store,org,tx=>listFieldworkEvidence(tx,org,taskId));
    assert.deepEqual(choices.map(({id})=>id),[soil.id]);
    const result=await scoped(store,org,tx=>decideFieldworkTask(tx,scope,taskId,{state:"observed",sourceId:soil.id,revision:0,reason}));
    assert.equal(result.state,"observed");
    assert.deepEqual(await scoped(store,org,tx=>decideFieldworkTask(tx,scope,taskId,{state:"observed",sourceId:soil.id,revision:0,reason})),result);
    const campaigns=await scoped(store,org,tx=>listFieldCampaigns(tx,org));
    assert.equal(campaigns[0]?.completed,1);
    const reopen=await scoped(store,org,tx=>decideFieldworkTask(tx,scope,taskId,{state:"reopen",revision:1,reason:"Yeni kontrol için açık bırakıldı."}));
    assert.equal(reopen.state,"open");
    await assert.rejects(scoped(store,other,tx=>readFieldCampaign(tx,other,id)),{code:"FIELDWORK_NOT_FOUND"});
    await assert.rejects(scoped(store,other,tx=>decideFieldworkTask(tx,{org:other,actor},taskId,{state:"dismissed",revision:2,reason})),
      {code:"FIELDWORK_TASK_NOT_FOUND"});
    await scoped(store,org,tx=>tx.query("update farm_records set body=$2 where id=$1",[field,JSON.stringify({geometry:{type:"Polygon",
      coordinates:[[[27,41],[27.004,41],[27.004,41.004],[27,41.004],[27,41]]]}})]));
    assert.equal((await scoped(store,org,tx=>readFieldCampaign(tx,org,id))).tasks[0]?.currentGeometry,false);
    await assert.rejects(scoped(store,org,tx=>decideFieldworkTask(tx,scope,taskId,{state:"observed",revision:2,sourceId:soil.id,reason})),
      {code:"GEOMETRY_CHANGED"});
  } finally {
    await store.close();
  }
});
