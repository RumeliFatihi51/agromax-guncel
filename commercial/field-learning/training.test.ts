import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../db/store";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { evaluateParcel } from "./engine";
import type { Manifest } from "./engine";
import { fitExperiment, prepareSamples, scoreCandidate } from "./training";
import { geometryHash } from "../../server/analysis-jobs.js";
import { geographicBlock, geographicGroups, independentSite, lowerBoundDistance, minimumGapM, reservedBlock } from "./geography";
import type { Footprint } from "./geography";
import type { ReportedOutcome } from "./training";
import { shadowAssessment, workExperiment } from "./experiments";

const parcelGeometry=([w,s,e,n]:Footprint)=>({type:"Polygon",coordinates:[[[w,s],[e,s],[e,n],[w,n],[w,s]]]});
const parcelIsReserved = (footprint:Footprint) => reservedBlock(geographicBlock(footprint));
function dataset() {
  const parcels=Array.from({length:120},(_,i)=>{
    const west=17+i*.5;
    return {field:"isolated-"+i,footprint:[west,41,west+.003,41.003] as Footprint};
  });
  const training=parcels.filter(parcel=>!parcelIsReserved(parcel.footprint)).slice(0,8);
  const testing=parcels.filter(parcel=>parcelIsReserved(parcel.footprint)).slice(0,8);
  const build = (fields: typeof parcels,years: number[]) => fields.flatMap(({field,footprint})=>years.flatMap(year=>Array.from({length:8},(_,i)=>{
    const day=year+"-05-"+String(12+i).padStart(2,"0");
    const label=i%2===0;
    const manifest: Manifest={geometry:geometryHash(parcelGeometry(footprint)),footprint,synthetic:false,day,crop:"wheat",feedback:[],fieldEvidence:[],
      seasons:[{id:field+year,crop:"wheat",start:year+"-03-11",end:year+"-08-01"}],
      series:{NDVI:[],NDMI:[]}};
    const result=evaluateParcel(manifest);
    result.indices.NDVI.latest={day,id:"sat-"+i,cohort:"s2/l2a/20",coverage:.95,mean:.4};
    result.indices.NDVI.recentChange=label ? -.13 : -.01;
    result.rating=label && i%4===0 ? "inspect" : "monitor";
    return { id:field+day,field,run:"run-"+field+day,issued:day+"T08:00:00.000000Z",day,received:day+"T15:00:00.000000Z",
      outcome:label ? "confirmed" : "not_observed",manifest,result } satisfies ReportedOutcome;
  })));
  return [...build(training,[2020,2021]),...build(testing,[2023,2024])];
}

test("learns from distinct field checks and evaluates chronologically on entirely separate parcels",()=>{
  const rows=dataset();
  const report=fitExperiment(rows);
  assert.equal(report.status,"review_ready");
  assert.deepEqual(report.diagnostics.trainSeasons,["2020","2021"]);
  assert.deepEqual(report.diagnostics.testSeasons,["2023","2024"]);
  const testedFields=new Set(report.manifests.holdout.map(row=>row.field));
  assert.ok(report.manifests.train.every(row=>!testedFields.has(row.field)));
  assert.equal(report.baseline.fn,32);
  assert.equal(report.candidate?.fn,0);
  assert.equal(report.candidate?.fp,0);
  assert.deepEqual(fitExperiment([...rows].reverse()),report);
  assert.equal(scoreCandidate(report.weights!,rows[0]!.result)?.assessment,"inspect");
  assert.equal(scoreCandidate(report.weights!,rows[1]!.result)?.assessment,"monitor");
  const late=rows.map(row=>({...row,received:row.issued.startsWith("2020")?"2025-01-01T12:00:00Z":row.received}));
  assert.equal(fitExperiment(late).status,"needs_data");
  assert.equal(fitExperiment(late).diagnostics.lateTraining,64);
  const duplicateGeometry=rows.map(row=>({...row,manifest:{...row.manifest,geometry:"same-parcel"}}));
  assert.equal(fitExperiment(duplicateGeometry).diagnostics.duplicateGeometryEpisodes,rows.length);
  assert.equal(fitExperiment(duplicateGeometry).status,"needs_data");
  assert.equal(fitExperiment(rows.map(row=>({...row,result:{...row.result,rating:row.outcome==="confirmed"?"inspect":"monitor"}}))).status,"rejected");
});

test("the evaluation embargo crosses cell boundaries, and relocated or unknown parcels cannot bridge splits",()=>{
  const rows=dataset();
  const boundary=Array.from({length:60},(_,i)=>22+i*.25).map(longitude=>[
    [longitude-.004,41.02,longitude-.002,41.022],
    [longitude+.002,41.02,longitude+.004,41.022],
  ] as [Footprint,Footprint]).find(([left,right])=>parcelIsReserved(left)!==parcelIsReserved(right))!;
  const [trainBounds,testBounds]=[...boundary].sort((a,b)=>Number(parcelIsReserved(a))-Number(parcelIsReserved(b))) as [Footprint,Footprint];
  assert.ok(lowerBoundDistance(trainBounds,testBounds)<minimumGapM);
  assert.equal(new Set(geographicGroups([{field:"one",footprint:trainBounds},{field:"two",footprint:testBounds}]).values()).size,1);
  assert.ok(lowerBoundDistance([179.998,40,180,40.002],[-180,40,-179.998,40.002])<1);
  const [trainField,movedField,unknownField]=[...new Set(rows.filter(row=>!parcelIsReserved(row.manifest.footprint!)).map(row=>row.field))];
  const testField=rows.find(row=>parcelIsReserved(row.manifest.footprint!))!.field;
  const decorated=rows.map(row=>{
    const footprint=row.field===trainField ? trainBounds : row.field===testField ? testBounds :
      row.field===unknownField ? null : row.field===movedField && row.day.startsWith("2021") ? testBounds.map((n,i)=>i%2===0?n+.001:n) as Footprint : row.manifest.footprint!;
    return {...row,manifest:{...row.manifest,footprint,geometry:footprint ? geometryHash(parcelGeometry(footprint)) : row.manifest.geometry}};
  });
  const report=fitExperiment(decorated);
  assert.ok(report.diagnostics.spatial.bufferedTrainingEpisodes>=16);
  assert.equal(report.diagnostics.spatial.unlocatedEpisodes,16);
  assert.equal(report.diagnostics.spatial.relocatedEpisodes,16);
  assert.ok(!report.manifests.train.some(row=>row.field===trainField || row.field===movedField));
  assert.ok(!independentSite(testField,testBounds,report.manifests.geography,true));
});

test("disagreement, synthetic rows and overlapping seasons never create independent labels",()=>{
  const [row]=dataset();
  const repeat={...row!,id:"second"};
  let prepared=prepareSamples([row!,repeat]);
  assert.equal(prepared.samples.length,1);
  assert.equal(prepared.samples[0]?.sources.length,2);
  prepared=prepareSamples([row!,{...repeat,outcome:"not_observed"}]);
  assert.equal(prepared.samples.length,0);
  assert.equal(prepared.conflicts,1);
  assert.equal(prepareSamples([{...row!,result:{...row!.result,synthetic:true}}]).samples.length,0);
  assert.equal(prepareSamples([{...row!,manifest:{...row!.manifest,seasons:[...row!.manifest.seasons,...row!.manifest.seasons]}}]).samples.length,0);
});

test("worker records tenant-scoped experiments, retries idempotently and scores a future held-out view",async()=>{
  const store=await createStore({migrate:true});
  try {
    const org=uid(), foreign=uid();
    const rows=dataset();
    const fields=new Map<string,string>();
    const [legacyField,changedField]=[...new Set(rows.map(row=>row.field))];
    await store.transaction(async tx=>{
      await tx.query("insert into organizations(id,name) values($1,'Training fixture'),($2,'Other fixture')",[org,foreign]);
      for (const row of rows) {
        if (!fields.has(row.field)) {
          const id=uid();
          fields.set(row.field,id);
          const geometry=parcelGeometry(row.manifest.footprint!);
          if (row.field===changedField) geometry.coordinates[0]![1]![0]!+=.001;
          await tx.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",[id,org,JSON.stringify({geometry})]);
        }
      }
    });
    await scoped(store,org,async tx=>{
      for (const row of rows) {
        const field=fields.get(row.field)!;
        const id=uid();
        await tx.query(`insert into field_learning.runs(id,org_id,field_id,geometry,digest,method,manifest,result,created_at)
          values($1,$2,$3,$4,$1,$5,$6::jsonb,$7::jsonb,$8)`,
        [id,org,field,row.manifest.geometry,row.result.method,JSON.stringify({...row.manifest,footprint:[legacyField,changedField].includes(row.field) ? undefined : row.manifest.footprint}),JSON.stringify(row.result),row.issued]);
        await tx.query(`insert into field_learning.feedback(id,org_id,field_id,run_id,actor_id,observed_on,outcome,note,created_at)
          values($1,$2,$3,$4,'explicit-fixture-reporter',$5,$6,'Explicit fixture verdict',$7)`,[uid(),org,field,id,row.day,row.outcome,row.received]);
      }
    });
    const attempts=await Promise.all([workExperiment(store,org),workExperiment(store,org)]);
    assert.equal(attempts.filter(Boolean).length,1);
    const report=await scoped(store,org,async tx=>(await tx.query("select id,status,report from field_learning.experiments where org_id=$1",[org])).rows);
    assert.equal(report.length,1);
    assert.equal(report[0]?.status,"review_ready");
    assert.equal((report[0]?.report as ReturnType<typeof fitExperiment>).diagnostics.spatial.unlocatedEpisodes,16);
    await scoped(store,org,async tx=>{
      await tx.query("update field_learning.experiment_schedule set checked_at=now()-interval '31 minutes' where org_id=$1",[org]);
      const row=rows.find(item=>parcelIsReserved(item.manifest.footprint!))!;
      const result=structuredClone(row.result);
      result.indices.NDVI.latest!.day="2025-05-01";
      const shadow=await shadowAssessment(tx,org,fields.get(row.field)!,result,"wheat",row.manifest.footprint);
      assert.equal(shadow?.experimentId,report[0]?.id);
      assert.equal(shadow?.assessment,"inspect");
      assert.equal(await shadowAssessment(tx,foreign,fields.get(row.field)!,result,"wheat",row.manifest.footprint),null);
      assert.equal(await shadowAssessment(tx,org,fields.get(row.field)!,result,"barley",row.manifest.footprint),null);
    });
    assert.equal(await workExperiment(store,org),false);
  } finally { await store.close(); }
});
