import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../db/store";
import { farmRecords,memberships,organizations,user } from "../db/schema";
import { uid } from "../organizations/service";
import type { JobRequest } from "../terra-brain/service";
import { enqueue,loadJob,scoped } from "../terra-brain/service";
import { workOne } from "../terra-brain/worker";
import { checkSourceCorrection,correctionMethod,sourceCorrectionInput } from "./dataset-correction";
import { activeDatasetAt,sourceLineage } from "./dataset-correction-store";
import { fixture,geometry,revision } from "./water-pilot-fixture";

const {irrigation,input,issuedOn,season}=fixture();
const previous=irrigation.rows[0]!;
const day="date" in previous ? previous.date : "";
const csv=(amount:number)=>"date,gross_mm\n"+day+",0\n"+issuedOn+","+amount;
const base=sourceCorrectionInput.parse({
  mode:"check",previousId:irrigation.id,geometryVersion:revision,season,observedOn:issuedOn,
  source:"İzinli sulama kayıtları",measurementMethod:"Kalibre edilmiş debimetre",
  permissionConfirmed:true,csv:csv(18),reason:"Debimetre dosyasındaki eksik değer kontrol edildi.",
});
const request=(value:ReturnType<typeof checkSourceCorrection>):JobRequest=>({
  kind:"pilot_intake",manifest:{method:correctionMethod,datasets:[value.value],quality:value.review,digest:value.review.digest!,archive:value.archive},
});

test("requires all preceding rows and keeps the date and acquisition semantics of the replaced file",()=>{
  const valid=checkSourceCorrection(irrigation,base);
  assert.equal(valid.review.ready,true);
  assert.deepEqual(valid.review.changes.counts,{removed:0,added:0,changed:1,unchanged:1});
  assert.equal(valid.review.changes.differences[0]?.key,issuedOn);
  assert.equal(checkSourceCorrection(irrigation,{...base,csv:csv(0)}).review.issues[0],"same_values");
  const removed=checkSourceCorrection(irrigation,{...base,csv:"date,gross_mm\n"+issuedOn+",18"});
  assert.equal(removed.review.ready,false);
  assert.deepEqual(removed.review.changes.missingKeys,[day]);
  const forecast=input.sources.find(row=>row.kind==="forecast_weather")!;
  const plan=sourceCorrectionInput.parse({...base,previousId:forecast.id,observedOn:"2025-05-16",
    csv:"date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c\n"+
      forecast.rows.map((row,index)=>"date" in row?row.date+","+(index===0?8:5)+",0,1,20":"").join("\n")});
  assert.ok(checkSourceCorrection(forecast,plan).review.issues.includes("forecast_release_changed"));
});

test("atomically replaces a source once and retains old data for earlier reports",async()=>{
  const store=await createStore({migrate:true});
  const org=uid(),other=uid(),actor=uid(),field=uid();
  const scope={org,actor,field,legacy:false};
  try {
    await store.db.insert(user).values({id:actor,name:"Data test reviewer",email:actor+"@example.invalid"});
    await store.db.insert(organizations).values([{id:org,name:"Revision tests"},{id:other,name:"Foreign revisions"}]);
    await store.db.insert(memberships).values({id:uid(),organizationId:org,userId:actor,role:"owner"});
    await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",body:JSON.stringify({geometry})});
    await scoped(store,org,tx=>tx.query(`insert into terra_brain.datasets(id,org_id,field_id,season,geometry_version,kind,digest,metadata,rows,created_at)
      values($1,$2,$3,$4,$5,'irrigation',$6,$7::jsonb,$8::jsonb,$9)`,[irrigation.id,org,field,season,revision,irrigation.digest,
      JSON.stringify(irrigation.metadata),JSON.stringify(irrigation.rows),irrigation.availableAt]));
    const value=checkSourceCorrection(irrigation,base);
    const job=await scoped(store,org,tx=>enqueue(tx,scope,season,revision,"first",value.review.digest!,request(value)));
    const conflicting=checkSourceCorrection(irrigation,{...base,csv:csv(27)});
    const competing=await scoped(store,org,tx=>enqueue(tx,scope,season,revision,"second",conflicting.review.digest!,request(conflicting)));
    assert.equal(await workOne(store,org,job.id),true);
    const result=await scoped(store,org,tx=>loadJob(tx,org,job.id));
    assert.equal(result.state,"succeeded");
    const history=result.output?.history as {replacementId:string;publishedAt:string};
    assert.notEqual(history.replacementId,irrigation.id);
    assert.equal(await workOne(store,org,competing.id),true);
    const rejected=await scoped(store,org,tx=>loadJob(tx,org,competing.id));
    assert.equal(rejected.state,"failed");
    assert.equal(rejected.error?.code,"SOURCE_CORRECTION_STALE");
    const versions=await scoped(store,org,tx=>sourceLineage(tx,{org,field,geometry:revision,season},history.replacementId,new Date().toISOString()));
    assert.equal(versions.links[0]?.previousId,irrigation.id);
    const ids=(at:string)=>scoped(store,org,async tx=>(await tx.query(`select id from terra_brain.datasets d
      where org_id=$1 and field_id=$2 and geometry_version=$3 and season=$4 and created_at<=$5::timestamptz and ${activeDatasetAt("d","$5")}`,
    [org,field,revision,season,at])).rows.map(row=>row.id));
    assert.deepEqual(await ids("2026-01-01T00:00:00Z"),[irrigation.id]);
    assert.deepEqual(await ids(new Date().toISOString()),[history.replacementId]);
    await assert.rejects(scoped(store,other,tx=>sourceLineage(tx,{org:other,field,geometry:revision,season},history.replacementId,new Date().toISOString())),
      {code:"SOURCE_CORRECTION_NOT_FOUND"});
  } finally {
    await store.close();
  }
});
