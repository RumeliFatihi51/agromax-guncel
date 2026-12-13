import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../db/store";
import { farmRecords,organizations } from "../db/schema";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { geometryHash } from "../../server/analysis-jobs.js";
import { addDays } from "./water-pilot";
import { inspectPairedSurvey,pairedSurveyInput,surveyColumns } from "./paired-survey";
import { decidePairedSurvey,listPairedSurveys,readPairedSurvey,submitPairedSurvey } from "./paired-survey-store";

const shape={type:"Polygon" as const, coordinates:[[[27,41],[27.004,41],[27.004,41.004],[27,41.004],[27,41]]]};
const geometry=geometryHash(shape);
const target:[number,number]=[27.001,41.001];
const reference:[number,number]=[27.002,41.002];
const current=new Date().toISOString();
const sceneDay=addDays(current.slice(0,10),-2);
const measured=addDays(sceneDay,1);
const lastDay=addDays(sceneDay,14);
const jobId=uid();
const regionId="region-3";
const metadata={source:"Yalıtılmış saha testi",protocol:"Altı kare fotoğraf sürüm 1",device:"Kontrollü cihaz fixture",
  visitReference:"Fixture saha notu 2",permissionConfirmed:true};
const lines=[surveyColumns.join(","),...Array.from({length:3},(_,index)=>[
  ["pair"+index,"target",measured+"T12:0"+index+":00+03:00",target[0]+index*.00001,target[1],8,20].join(","),
  ["pair"+index,"reference",measured+"T13:0"+index+":00+03:00",reference[0],reference[1]+index*.00001,15,20].join(","),
]).flat()];
const input=pairedSurveyInput.parse({mode:"check",geometry,jobId,regionId,csv:lines.join("\n"),metadata});
const area={shape,target,reference,sceneDay,lastDay,resolutionM:20};

test("checks a counted transect against the geometry, both control points and the observation time",()=>{
  const { review }=inspectPairedSurvey(input,area,current);
  assert.equal(review.ready,true);
  assert.equal(review.parsedPairs,3);
  assert.ok(Math.abs(review.summary!.target-40)<1e-12);
  assert.ok(Math.abs(review.summary!.difference+35)<1e-12);
  assert.equal(review.variation?.stableLabel,true);
  const altered=lines.slice();
  altered[1]=altered[1]!.replace("27.001,41.001","27.002,41.002");
  const crossSite=inspectPairedSurvey({...input,csv:altered.join("\n")},area,current);
  assert.ok(crossSite.review.issues.some(issue=>issue.code==="wrong_site" && issue.row===2));
  const future=inspectPairedSurvey(input,area,sceneDay+"T23:59:00Z");
  assert.ok(future.review.issues.some(issue=>issue.code==="outside_time_window"));
  const expectedProtocol={...area,audit:{firstVisit:measured,lastVisit:lastDay,protocol:"Farklı saha protokolü"}};
  assert.equal(inspectPairedSurvey(input,expectedProtocol,current).review.issues[0]?.code,"protocol_mismatch");
  const duplicate=inspectPairedSurvey({...input,csv:[...lines,lines[1]!.replace("pair0","pair5")].join("\n")},area,current);
  assert.ok(duplicate.review.issues.some(issue=>issue.code==="duplicate_sample"));
});

test("counts clustered field variations conservatively even when the file format is acceptable",()=>{
  const weak=lines.map((line,index)=>{
    if (index===1) return line.replace(/,8,20$/,",1,20");
    if (index===3 || index===5) return line.replace(/,8,20$/,",14,20");
    return line;
  });
  const result=inspectPairedSurvey({...input,csv:weak.join("\n")},area,current);
  assert.equal(result.review.ready,true);
  assert.equal(result.review.variation?.stableLabel,false);
  assert.ok(result.review.variation!.min< -12 && result.review.variation!.max> -12);
});

test("publishes a measured field observation once after a separate authorized review",async()=>{
  const store=await createStore({migrate:true});
  const org=uid(),other=uid(),field=uid(),submitter=uid(),reviewer=uid();
  const scope={org,field,geometry,shape};
  const run=uid();
  const reason="Kayıtlı koordinatlar ve sayım çizelgesi eşleşti.";
  try {
    await store.db.insert(organizations).values([{id:org,name:"Survey fixture"},{id:other,name:"Foreign fixture"}]);
    await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",body:JSON.stringify({geometry:shape})});
    await scoped(store,org,async tx=>{
      await tx.query(`insert into field_learning.runs(id,org_id,field_id,geometry,digest,method,manifest,result)
        values($1,$2,$3,$4,$1,'fixture','{"synthetic":false,"seasons":[]}'::jsonb,'{"synthetic":false,"indices":{"NDVI":{"reference":null}}}'::jsonb)`,
      [run,org,field,geometry]);
      const result={state:"ready",commonCoverage:.91,broadDeclineShare:.2,grid:{resolution:[20,20]},
        regions:[{id:regionId,point:target,comparison:{point:reference},pixels:5,meanChange:-.27}]};
      const recipe={frames:[{analysis:"a"},{analysis:"b"},{analysis:"c",day:sceneDay}]};
      await tx.query(`insert into field_learning.spatial_jobs(id,org_id,field_id,run_id,geometry,fingerprint,manifest,result,state)
        values($1,$2,$3,$4,$5,$1,$6::jsonb,$7::jsonb,'ready')`,[jobId,org,field,run,geometry,JSON.stringify(recipe),JSON.stringify(result)]);
    });
    const { review }=await scoped(store,org,tx=>submitPairedSurvey(tx,scope,submitter,input));
    assert.equal(review.ready,true);
    await assert.rejects(scoped(store,org,tx=>submitPairedSurvey(tx,scope,submitter,{...input,mode:"save",checkedDigest:"a".repeat(64)})),
      {code:"SURVEY_CHANGED"});
    const submit={...input,mode:"save" as const,checkedDigest:review.digest!};
    const saved=await scoped(store,org,tx=>submitPairedSurvey(tx,scope,submitter,submit));
    const id=String(saved.survey?.id);
    assert.equal((await scoped(store,org,tx=>submitPairedSurvey(tx,scope,submitter,submit))).survey?.id,id);
    assert.equal((await scoped(store,org,tx=>listPairedSurveys(tx,scope,jobId,regionId))).length,1);
    let report=await scoped(store,org,tx=>readPairedSurvey(tx,scope,id));
    assert.equal(report.csv,input.csv);
    assert.equal(report.measurementId,null);
    await assert.rejects(scoped(store,other,tx=>readPairedSurvey(tx,{...scope,org:other},id)),{code:"SURVEY_NOT_FOUND"});
    await assert.rejects(scoped(store,org,tx=>decidePairedSurvey(tx,scope,submitter,id,{decision:"accept",reason})),{code:"SURVEY_SELF_REVIEW"});
    await assert.rejects(scoped(store,org,tx=>decidePairedSurvey(tx,{...scope,geometry:"f".repeat(64)},reviewer,id,{decision:"accept",reason})),
      {code:"GEOMETRY_CHANGED"});
    const accepted=await scoped(store,org,tx=>decidePairedSurvey(tx,scope,reviewer,id,{decision:"accept",reason}));
    const retry=await scoped(store,org,tx=>decidePairedSurvey(tx,scope,reviewer,id,{decision:"accept",reason}));
    assert.equal(accepted.id,retry.id);
    await assert.rejects(scoped(store,org,tx=>decidePairedSurvey(tx,scope,reviewer,id,{decision:"reject",reason})),{code:"SURVEY_DECIDED"});
    report=await scoped(store,org,tx=>readPairedSurvey(tx,scope,id));
    assert.equal(report.measurementId,accepted.measurementId);
    const {rows}=await scoped(store,org,tx=>tx.query("select id,payload from field_learning.spatial_measurements where org_id=$1 and field_id=$2",[org,field]));
    assert.equal(rows.length,1);
    assert.equal((rows[0]?.payload as {difference:number}).difference,-35);
  } finally {
    await store.close();
  }
});
