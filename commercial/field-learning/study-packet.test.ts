import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../db/store";
import { farmRecords,organizations } from "../db/schema";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { fingerprint } from "../terra-brain/kernel";
import { calculatePilot } from "./water-pilot";
import { fixture,revision } from "./water-pilot-fixture";
import { buildStudyPacket,verifyStudyPacket } from "./study-packet";
import type { PacketNode } from "./study-packet";
import { draftStudyPacket,packetOptions,readStudyPacket,saveStudyPacket } from "./study-packet-store";

const id=uid(),field=uid();
test("packet digests are canonical and geometry lifecycle changes do not change recorded science",()=>{
  const cut="2025-04-19T01:00:00Z";
  const decision:PacketNode={kind:"decision",id,method:"model",title:"Recorded",state:"verified",sourceOrigin:"model",
    time:cut,digest:"digest",synthetic:false,facts:{value:2}};
  const dataset:PacketNode={...decision,id:"dataset",kind:"dataset",state:"mismatch",sourceOrigin:"measurement"};
  const base={field,geometry:revision,currentGeometry:true,season:2024,selection:{reportId:id,searches:[],investigations:[]},
    nodes:[decision,dataset],edges:[],decisionCutoff:cut};
  const packet=buildStudyPacket(base);
  assert.equal(packet.lineage,"needs_review");
  assert.equal(packet.totals.issues,1);
  assert.equal(buildStudyPacket({...base,nodes:base.nodes.slice().reverse(),currentGeometry:false}).digest,packet.digest);
  assert.equal(verifyStudyPacket({...packet,currentGeometry:false}),true);
  assert.equal(verifyStudyPacket({...packet,decisionCutoff:"2025-05-17T01:00:00Z"}),false);
});

test("freezes exact report roots and records missing references separately from checked source material",async()=>{
  const store=await createStore({migrate:true});
  const org=uid(),other=uid(),actor=uid();
  const scope={org,field,geometry:revision};
  const {input,season,balance,provider}=fixture();
  const result=calculatePilot(input);
  const now="2025-05-17T08:00:00Z";
  const sameDay="2025-05-17T08:10:00Z";
  const selection={reportId:id,searches:[],investigations:[],ledger:{from:"2025-05-14",through:"2025-05-15",asOf:"2025-05-17"}};
  try {
    await store.db.insert(organizations).values([{id:org,name:"Study packet fixture"},{id:other,name:"Different report scope"}]);
    await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",body:"{}"});
    await scoped(store,org,async tx=>{
      await tx.query(`insert into field_learning.pilot_reports(id,org_id,field_id,geometry,season,digest,
        issued_at,synthetic,manifest,result) values($1,$2,$3,$4,$5,$6,$7,false,$8::jsonb,$9::jsonb)`,
      [id,org,field,revision,season,fingerprint(result),input.cutoff,JSON.stringify({recipe:input,balance:balance.manifest,sources:[provider]}),JSON.stringify(result)]);
      await tx.query(`insert into terra_brain.datasets(id,org_id,field_id,season,geometry_version,kind,digest,metadata,rows,created_at)
        values($1,$2,$3,$4,$5,'forecast_weather',$6,$7::jsonb,$8::jsonb,$9)`,
      [provider.id,org,field,season,revision,provider.digest,JSON.stringify(provider.metadata),JSON.stringify(provider.rows),provider.availableAt]);
    });
    const draft=await scoped(store,org,tx=>draftStudyPacket(tx,scope,selection,now));
    assert.equal(draft.lineage,"needs_review");
    assert.ok(draft.nodes.some(node=>node.kind==="decision"&&node.state==="verified"));
    assert.ok(draft.nodes.some(node=>node.id===provider.id&&node.state==="verified"));
    assert.ok(draft.nodes.some(node=>node.kind==="water_balance"&&node.state==="missing"));
    const title="Yerel araştırma kanıt özeti";
    const record=await scoped(store,org,tx=>saveStudyPacket(tx,scope,actor,selection,title,draft.digest,sameDay));
    const storedId=String(record?.id);
    const matching=await scoped(store,org,tx=>readStudyPacket(tx,{...scope,geometry:"old"},storedId));
    assert.equal(matching.payload.currentGeometry,false);
    assert.equal(matching.payload.digest,draft.digest);
    assert.equal((await scoped(store,org,tx=>packetOptions(tx,scope,id))).records.length,1);
    await assert.rejects(scoped(store,other,tx=>readStudyPacket(tx,{...scope,org:other},storedId)),{code:"PACKET_NOT_FOUND"});
    await assert.rejects(scoped(store,org,tx=>draftStudyPacket(tx,scope,{...selection,searches:[uid()]},now)),{code:"SEARCH_NOT_FOUND"});
  } finally {
    await store.close();
  }
});
