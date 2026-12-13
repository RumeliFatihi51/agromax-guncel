import assert from "node:assert/strict";
import test from "node:test";
import { farmRecords,organizations } from "../db/schema";
import { createStore } from "../db/store";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { calculatePilot } from "./water-pilot";
import { fixture,revision } from "./water-pilot-fixture";
import { irrigationSearchInput,searchPilotIrrigation } from "./irrigation-search";
import { runIrrigationSearch } from "./irrigation-search-store";
import { evaluateIrrigationFollowUp } from "./irrigation-follow-up";
import { readIrrigationFollowUps,recomputeIrrigationFollowUp,refreshIrrigationFollowUps } from "./irrigation-follow-up-store";

const {input,source,season}=fixture();
const forecast=calculatePilot(input).forecast!;
const reportId=uid();
const first="2025-05-16",second="2025-05-17",third="2025-05-18";
const cutoff="2025-05-19T20:00:00Z";
const request=irrigationSearchInput.parse({reportId,horizon:3,maxApplications:1,allowedDays:[first,second,third],depthOptionsMm:[10,20],
  minimumGapDays:1,waterLimitM3:1000,costLimitMinor:100000,lowRainPercent:0,highRainPercent:150,maxWorstStressDays:0});
const search=searchPilotIrrigation(forecast,request);
const experiment={id:uid(),forecast,search,savedAt:"2025-05-15T22:00:00Z",synthetic:false};
const irrigationLog=source("irrigation","date,gross_mm\n"+[first,second,third].map(day=>day+",0").join("\n"),third,third+"T23:00:00Z");
const profile=source("moisture","date,top_cm,bottom_cm,moisture,unit\n"+third+",0,100,23,%",third,third+"T21:00:00Z");
const actual=source("weather","date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c\n"+
  [first,second,third].map(day=>day+",7,3,1,20").join("\n"),third,third+"T23:30:00Z");

test("reconciles the frozen irrigation calendar, profile and actual weather as separate evidence",()=>{
  const match=evaluateIrrigationFollowUp(experiment,[profile,actual,irrigationLog],cutoff);
  assert.equal(match.status,"matched");
  assert.equal(match.mode,"forward");
  assert.ok(match.matches.some(item=>item.objectives.includes("baseline")));
  assert.equal(match.score?.expectedMm,73);
  assert.ok(Math.abs(match.score!.observedMm-70)<1e-6);
  assert.ok(Math.abs(match.score!.actualWeatherMm!-70)<1e-6);
  assert.ok(Math.abs(match.score!.weatherShiftMm!+3)<1e-6);
  assert.ok(Math.abs(match.score!.forecastResidualMm-3)<1e-6);
  assert.ok(Math.abs(match.score!.afterWeatherResidualMm!)<1e-6);
  assert.deepEqual(match.sources,{rootProfile:profile.id,weather:[actual.id],irrigation:[irrigationLog.id]});
  assert.ok(match.daily.every(day=>day.appliedMm===0 && day.actualRainMm===3));
  const diagnostic=evaluateIrrigationFollowUp({...experiment,savedAt:cutoff},[profile,irrigationLog],cutoff);
  assert.equal(diagnostic.mode,"retrospective");
  assert.equal(diagnostic.status,"matched_missing_weather");
  assert.equal(diagnostic.score?.afterWeatherResidualMm,null);
});

test("abstains for unknown irrigation, altered starting conditions, partial profiles and files received after cutoff",()=>{
  const shortLog={...irrigationLog,rows:irrigationLog.rows.slice(1)};
  const missing=evaluateIrrigationFollowUp(experiment,[shortLog,profile,actual],cutoff);
  assert.equal(missing.status,"missing_irrigation");
  assert.deepEqual(missing.issues.missingIrrigation,[first]);
  assert.equal(missing.score,null);
  const changed=source("irrigation","date,gross_mm\n"+first+",11\n"+second+",0\n"+third+",0",third,third+"T23:00:00Z");
  assert.equal(evaluateIrrigationFollowUp(experiment,[changed,profile,actual],cutoff).status,"different_calendar");
  const late={...profile,availableAt:"2025-05-20T00:00:00Z"};
  assert.equal(evaluateIrrigationFollowUp(experiment,[irrigationLog,late,actual],cutoff).status,"missing_profile");
  const shallow=source("moisture","date,top_cm,bottom_cm,moisture,unit\n"+third+",0,40,23,%",third,third+"T22:00:00Z");
  assert.equal(evaluateIrrigationFollowUp(experiment,[irrigationLog,shallow,actual,profile],cutoff).status,"missing_profile");
  const example=evaluateIrrigationFollowUp({...experiment,synthetic:true},[irrigationLog,profile,actual],cutoff);
  assert.equal(example.status,"fixture");
  assert.equal(example.score,null);
  assert.deepEqual(example.daily,[]);
});

test("worker and manual comparison reuse the same result and store revisions only when observations change",async()=>{
  const store=await createStore({migrate:true});
  const org=uid(),other=uid(),field=uid(),actor=uid();
  const scope={org,field,geometry:revision};
  try {
    await store.db.insert(organizations).values([{id:org,name:"Irrigation follow-up fixture"},{id:other,name:"Other workspace"}]);
    await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",body:"{}"});
    const id=await scoped(store,org,async tx=>{
      await tx.query(`insert into field_learning.pilot_reports(id,org_id,field_id,geometry,season,digest,
        issued_at,synthetic,manifest,result) values($1,$2,$3,$4,$5,$1,$6,false,'{}'::jsonb,$7::jsonb)`,
      [reportId,org,field,revision,season,"2025-05-15T20:00:00Z",JSON.stringify({forecast})]);
      const preview=await runIrrigationSearch(tx,scope,actor,{action:"simulate",input:request});
      const saved=await runIrrigationSearch(tx,scope,actor,{action:"save",input:request,name:"Saha testinde su planı",fingerprint:preview.fingerprint});
      const id=String(saved.saved!.id);
      await tx.query("update field_learning.irrigation_searches set created_at=$2 where id=$1",[id,experiment.savedAt]);
      return id;
    });
    await scoped(store,org,async tx=>{
      assert.equal(await refreshIrrigationFollowUps(tx,scope,season,[irrigationLog],cutoff),1);
      assert.equal(await refreshIrrigationFollowUps(tx,scope,season,[irrigationLog],cutoff),0);
      assert.equal(await refreshIrrigationFollowUps(tx,scope,season,[irrigationLog,actual,profile],"2025-05-20T21:00:00Z"),1);
    });
    const visible=await scoped(store,org,tx=>readIrrigationFollowUps(tx,scope,id));
    assert.equal(visible.reports.length,2);
    assert.equal(visible.reports[0]?.result.status,"matched");
    assert.equal(visible.reports[1]?.result.status,"missing_profile");
    const later=await scoped(store,org,tx=>readIrrigationFollowUps(tx,{...scope,geometry:"x"},id));
    assert.equal(later.currentGeometry,false);
    await assert.rejects(scoped(store,org,tx=>recomputeIrrigationFollowUp(tx,{...scope,geometry:"x"},id,cutoff)),{code:"GEOMETRY_CHANGED"});
    await assert.rejects(scoped(store,other,tx=>readIrrigationFollowUps(tx,{...scope,org:other},id)),{code:"SEARCH_NOT_FOUND"});
  } finally {
    await store.close();
  }
});
