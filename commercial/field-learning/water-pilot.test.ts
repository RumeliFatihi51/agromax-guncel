import assert from "node:assert/strict";
import test from "node:test";
import { createCipheriv,createDecipheriv,createHash,randomBytes,scryptSync } from "node:crypto";
import { createCommercialApplication } from "../app";
import { createStore } from "../db/store";
import { domainRecords, farmRecords, observationCache } from "../db/schema";
import { uid } from "../organizations/service";
import { encryptedBackup,restoreEncryptedBackup } from "../operations/backup";
import { fingerprint } from "../terra-brain/kernel";
import { runWaterBalance } from "../simulation/water-balance";
import { claimJob, handleJob, scoped } from "../terra-brain/service";
import { workOne } from "../terra-brain/worker";
import { assess } from "./service";
import { addDays, calculatePilot, etScales, horizonValues, matchObservation } from "./water-pilot";
import type { PilotSource } from "./water-pilot";
import { geographicBlock, reservedBlock } from "./geography";
import type { Footprint } from "./geography";
import { backtestMethod, runWaterBacktest } from "./water-backtest";
import type { BacktestRow } from "./water-backtest";

import { fixture,geometry,revision } from "./water-pilot-fixture";

const limits={minimumGainMm:1,maximumAbsBiasMm:2,maximumIntervalWidthMm:12,minimumCoverage:.7};

function legacyBackup(bytes:Buffer,passphrase:string) {
  const magic=Buffer.from("AGROMAX_BACKUP_V1\n");
  const start=magic.length;
  const salt=bytes.subarray(start,start+16),iv=bytes.subarray(start+16,start+28);
  const key=scryptSync(passphrase,salt,32);
  const decipher=createDecipheriv("aes-256-gcm",key,iv);
  decipher.setAAD(magic);
  decipher.setAuthTag(bytes.subarray(start+28,start+44));
  const snapshot=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(start+44)),decipher.final()]).toString("utf8"));
  snapshot.schemaVersion="commercial-schema-0014";
  for (const table of ["pilot_reports","pilot_matches","pilot_protocols","shadow_decisions","region_models","region_model_decisions","region_predictions","irrigation_searches","paired_surveys","paired_survey_decisions","irrigation_followups","fieldwork_campaigns","fieldwork_tasks","fieldwork_events","source_corrections","reassessment_signals","forecast_investigations","study_packets",
    "zone_twins","zone_boundaries","zone_seasons","zone_inputs","zone_assessments",
    "zone_reason_runs","zone_reason_checks","zone_reason_handoffs","zone_reason_refresh",
    "zone_economy_tariffs","zone_economy_runs","zone_economy_plans","zone_economy_slots","zone_economy_actuals","zone_economy_events",
    "crop_protocols","crop_enrollments","crop_forecasts","crop_scores","crop_reports","crop_decisions","crop_scenarios","crop_fit_attempts",
    "discovery_cases","discovery_checks","discovery_reviews","dynamic_twin_runs","dynamic_twin_outcomes","farm_operations","farm_operation_events","earth_consent","earth_consent_events","earth_runs","earth_releases","earth_protocols",
    "season_twin_runs","season_twin_actuals","platform_events","decision_tracks","decision_effects",
    "decision_run_sources","decision_run_receipts","decision_memory_actions","decision_resource_slots","resource_unavailability",
    "resource_calendar_mutations","decision_resource_checks","decision_state_history","decision_event_assessments",
    "decision_review_cases","decision_review_entries","decision_region_impacts","farm_portfolios","field_studies","field_study_events",
    "crop_decision_chains","crop_decision_scenarios"]) delete snapshot.tables["field_learning."+table];
  snapshot.tables["terra_brain.jobs"]=snapshot.tables["terra_brain.jobs"].filter((row:{kind:string})=>row.kind!=="pilot_backtest");
  const jobIds=new Set(snapshot.tables["terra_brain.jobs"].map((row:{id:string})=>row.id));
  snapshot.tables["terra_brain.events"]=snapshot.tables["terra_brain.events"].filter((row:{job_id:string})=>jobIds.has(row.job_id));
  const freshIv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key,freshIv);
  cipher.setAAD(magic);
  const data=Buffer.concat([cipher.update(JSON.stringify(snapshot)),cipher.final()]);
  key.fill(0);
  return Buffer.concat([magic,salt,freshIv,cipher.getAuthTag(),data]);
}

test("root-zone budget matches an independently calculated seven-day trace and missing source windows stay empty",()=>{
  const {input,provider,irrigation}=fixture();
  const scored=calculatePilot(input);
  assert.equal(scored.water?.depletionMm,58); // 50 - 2 rain + two 5 mm crop ET days
  assert.equal(horizonValues(scored.forecast!,1),63);
  assert.equal(horizonValues(scored.forecast!,3),73);
  let storage=150-58;
  for (let day=0;day<7;day++) storage-=Math.min(storage,5*Math.min(1,storage/75));
  assert.ok(Math.abs(scored.outlook[2]!.physicalMm!-(150-storage))<1e-6);
  assert.equal(scored.comparison?.difference.volumeM3,100);
  assert.equal(scored.comparison?.difference.costMinor,20000);
  const altered={...provider,rows:provider.rows.filter((_row,i)=>i!==2)};
  assert.deepEqual(calculatePilot({...input,sources:[...input.sources.slice(0,3),altered]}).outlook.map(row=>row.state),
    ["research_only","needs_data","needs_data"]);
  assert.equal(calculatePilot({...input,sources:[...input.sources.slice(0,3),
    {...provider,availableAt:"2025-05-16T04:00:00.000Z"}]}).forecast,null);
  assert.equal(calculatePilot({...input,sources:input.sources.map(row=>row.id===irrigation.id ? {...row,rows:row.rows.slice(1)} : row)}).water,null);
  assert.equal(calculatePilot({...input,cutoff:"2025-05-18T04:00:00.000Z"}).forecast,null);
});

test("a provider issue-day bridge uses the last completed weather day without backdating the forecast",()=>{
  const {input,source,issuedOn,season}=fixture();
  const issued=addDays(issuedOn,1), target=addDays(issued,1);
  const forecastSource=source("forecast_weather",["date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c",
    ...Array.from({length:8},(_,index)=>addDays(issued,index)+",5,0,1,20")].join("\n"),issued,issued+"T08:00:00.000Z");
  const cutoff=issued+"T10:00:00.000Z";
  const output=calculatePilot({...input,cutoff,sources:[...input.sources,forecastSource]});
  assert.equal(output.water?.day,issuedOn);
  assert.equal(output.forecast?.issuedOn,issued);
  assert.equal(output.forecast?.bridge?.persistedMm,58);
  assert.equal(output.outlook[0]!.physicalMm,68);
  const log=source("irrigation","date,gross_mm\n"+target+",0",target,target+"T20:00:00.000Z");
  const moisture=source("moisture","date,top_cm,bottom_cm,moisture,unit\n"+target+",0,100,22,%",target,target+"T20:00:00.000Z");
  const report={id:uid(),field:uid(),geometry:revision,season,issuedAt:cutoff,forecast:output.forecast!};
  assert.equal(matchObservation(report,1,moisture,log),null);
  const complete=source("irrigation","date,gross_mm\n"+issued+",0\n"+target+",0",target,target+"T20:00:00.000Z");
  assert.equal(matchObservation(report,1,moisture,complete)?.persistenceMm,58);
});

test("FAO-56 example 37 water stress trace matches the published precision",()=>{
  const balance=fixture().balance.manifest.input;
  const days=Array.from({length:10},(_,i)=>({date:addDays("2025-05-15",i),
    et0Mm:5,cropCoefficient:1.2,effectiveRainMm:0,meanTempC:20}));
  // FAO-56 Chapter 8 Example 37, table column 8 rounded to 0.1 mm.
  // Allow cumulative rounding of the figures published in each row.
  const reference=[61,67,72.8,78.3,83.4,88.2,92.6,96.9,100.8,104.5];
  const actual=runWaterBalance({...balance,days,soil:{fieldCapacity:.32,wiltingPoint:.12,rootDepthM:.8,
    depletionFraction:.4,initialDepletionMm:55},scenarios:[{name:"FAO example 37",irrigation:[]}]},10000);
  assert.ok(Math.abs(actual.capacityMm-160)<1e-6);
  assert.ok(Math.abs(actual.readilyAvailableMm-64)<1e-6);
  actual.scenarios[0]!.days.forEach((day,index)=>{
    assert.ok(Math.abs(day.depletionMm-reference[index]!)<.15,`Day ${index+1}: ${day.depletionMm}`);
  });
});

test("forecast matching requires a new complete profile and the actual irrigation that was forecast",()=>{
  const {input,source,issuedOn,season}=fixture();
  const target=addDays(issuedOn,1);
  const report={id:uid(),field:uid(),geometry:revision,season,issuedAt:input.cutoff,forecast:calculatePilot(input).forecast!};
  const observed=(rows:string)=>source("moisture","date,top_cm,bottom_cm,moisture,unit\n"+rows,target,target+"T13:00:00.000Z");
  const profile=observed(target+",0,40,22,%\n"+target+",40,100,20,%");
  const log=(depth:number)=>source("irrigation","date,gross_mm\n"+target+","+depth,target,target+"T12:00:00.000Z");
  const match=matchObservation(report,1,profile,log(0));
  assert.ok(Math.abs(match!.observedMm-92)<1e-6);
  assert.equal(match?.physicalMm,63);
  assert.equal(matchObservation(report,1,observed(target+",0,40,22,%"),log(0)),null);
  assert.equal(matchObservation(report,1,profile,log(10)),null);
  assert.equal(matchObservation(report,1,{...profile,availableAt:input.cutoff},log(0)),null);
  assert.equal(matchObservation({...report,issuedAt:target+"T04:00:00.000Z"},1,profile,log(0)),null);
});

test("ET calibration uses separate location and chronological groups and reports true holdout losses",()=>{
  const clusters=Array.from({length:250},(_,i)=>[-67+i*.5,41,-66.999+i*.5,41.001] as Footprint);
  const rank=(point:Footprint)=>{
    const block=geographicBlock(point);
    if (reservedBlock(block)) return 3;
    const hash=createHash("sha256").update(backtestMethod+"/"+block).digest()[0]!;
    return hash<86?0:hash<171?1:2;
  };
  const rows:BacktestRow[]=[];
  for (let group=0;group<4;group++) {
    for (const [field,footprint] of clusters.filter(point=>rank(point)===group).slice(0,8).entries()) {
      for (const season of (group===3?[2023,2024]:[2019+group])) {
        for (let i=0;i<8;i++) {
          const issueDay=season+"-11-"+String(i+1).padStart(2,"0");
          const targetDay=addDays(issueDay,1);
          rows.push({reportId:uid(),field:group+"/"+field,geometry:revision,season,issueDay,targetDay,
            availableAt:targetDay+"T19:00:00.000Z",horizon:1 as const,observedMm:65,physicalMm:60,persistenceMm:50,
            measurementId:uid(),irrigationId:uid(),candidates:etScales.map(scale=>60+50*(scale-1)),footprint});
        }
      }
    }
  }
  const input={method:backtestMethod,cutoff:"2025-01-01T22:00:00.000Z",cases:rows,limits,reason:"Test protocol locked",truncated:false} as const;
  const model=runWaterBacktest(input).results[0]!;
  assert.equal(model.status,"review_ready");
  assert.equal(model.etScale,1.1);
  assert.equal(model.candidate?.maeMm,0);
  assert.equal(model.physical.maeMm,5);
  assert.equal(model.interval?.independentCoverage,1);
  const compromised=rows.map(row=>({...row,availableAt:row.season<2023?"2024-12-31T19:00:00.000Z":row.availableAt}));
  assert.equal(runWaterBacktest({...input,cases:compromised}).results[0]?.status,"needs_data");
  assert.equal(runWaterBacktest({...input,truncated:true}).results[0]?.status,"needs_data");
});

test("authenticated pilot freezes, replays and scores observations, deduplicates jobs and blocks cross-tenant reads",async()=>{
  const store=await createStore({migrate:true});
  const old={on:process.env.AGROMAX_FIELD_LEARNING_ENABLED,pilot:process.env.AGROMAX_WATER_PILOT_ENABLED,
    orgs:process.env.AGROMAX_WATER_PILOT_ORGS};
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  process.env.AGROMAX_WATER_PILOT_ENABLED="true";
  try {
    const base="http://localhost:5180";
    const app=await createCommercialApplication({store,baseURL:base,secret:"water-pilot-fixture-local-verification-123456",
      rateLimit:false,enforceQuota:false});
    async function call(path:string,cookie="",body?:unknown) {
      const response=await app.handle(new Request(base+path,{method:body===undefined?"GET":"POST",
        headers:{Origin:base,Cookie:cookie,"Content-Type":"application/json"},...(body!==undefined && {body:JSON.stringify(body)})}));
      return {status:response.status,data:await response.json(),cookie:response.headers.getSetCookie().map(value=>value.split(";")[0]).join("; ")};
    }
    const owner=await call("/api/guest","",{}), stranger=await call("/api/guest","",{});
    const ctx=(await call("/api/v1/bootstrap",owner.cookie)).data;
    const other=(await call("/api/v1/bootstrap",stranger.cookie)).data;
    const org=ctx.organizations[0].id, otherOrg=other.organizations[0].id;
    process.env.AGROMAX_WATER_PILOT_ORGS=[org,otherOrg].join(",");
    const date=new Date().toISOString().slice(0,10);
    const initial=fixture(addDays(date,-3));
    const field={id:uid(),body:JSON.stringify({name:"Pilot test parseli",geometry,location:"Tekirdağ"})};
    const scope={org,field:field.id,actor:ctx.user.id,legacy:false};
    await store.db.insert(farmRecords).values({id:field.id,organizationId:org,kind:"field",body:field.body});
    await store.db.insert(domainRecords).values({id:uid(),organizationId:org,fieldId:field.id,kind:"season",
      data:{name:"Test pilotu",sowingDate:initial.sowing,crop:"Kışlık buğday"},createdBy:ctx.user.id,
      createdAt:new Date(initial.issuedOn+"T00:00:00Z"),updatedAt:new Date(initial.issuedOn+"T00:00:00Z")});
    const saveSource=async (row:PilotSource)=>scoped(store,org,tx=>tx.query(`insert into terra_brain.datasets
      (id,org_id,field_id,season,geometry_version,kind,digest,metadata,rows,created_at)
      values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10)`,
      [row.id,org,field.id,initial.season,revision,row.kind,row.digest,JSON.stringify(row.metadata),JSON.stringify(row.rows),row.availableAt]));
    for (const row of initial.input.sources) await saveSource(row);
    const {balance}=initial;
    await scoped(store,org,tx=>tx.query(`insert into terra_brain.jobs
      (id,org_id,field_id,actor_id,legacy,season,geometry_version,kind,key,request_digest,manifest,state,output,ended_at,created_at)
      values($1,$2,$3,$4,false,$5,$6,'water_balance',$1,$7,$8::jsonb,'succeeded',$9::jsonb,$10,$10)`,
      [balance.id,org,field.id,scope.actor,initial.season,revision,fingerprint(balance.manifest),
        JSON.stringify(balance.manifest),JSON.stringify(balance.output),balance.availableAt]));
    const expiresAt=new Date(date+"T23:59:59Z");
    for (const [hour,value] of [[2,3],[6,90]]) {
      await store.db.insert(observationCache).values({key:"rain-test-"+hour,provider:"nasa-power",organizationId:org,
        fieldId:field.id,geometryVersion:revision,fetchedAt:new Date(initial.issuedOn+"T0"+hour+":00:00Z"),expiresAt,
        body:{methodVersion:"power-daily-test",observations:[{date:initial.issuedOn,values:{PRECTOTCORR:value}}]}});
    }
    await scoped(store,org,tx=>assess(tx,org,field,new Date(initial.input.cutoff)));
    await scoped(store,org,tx=>assess(tx,org,field,new Date(initial.input.cutoff)));
    const endpoint="/api/v1/fields/"+field.id+"/learning/pilot";
    const saved=await call(endpoint+"?asOf="+initial.issuedOn,owner.cookie);
    assert.equal(saved.status,200,JSON.stringify(saved.data));
    assert.equal(saved.data.report.result.outlook[0].physicalMm,63);
    assert.equal(saved.data.history.length,1);
    const detail=endpoint+"/reports/"+saved.data.report.id;
    const archived=(await call(detail,owner.cookie)).data.report;
    assert.equal(archived.replayVerified,true);
    const decisionPath = "/api/v1/collaboration/fields/" + field.id + "/" + saved.data.report.id;
    const decision = await call(decisionPath + "?depth=10",owner.cookie);
    assert.equal(decision.status,200,JSON.stringify(decision.data));
    assert.equal(decision.data.decision.replayVerified,true);
    assert.equal(decision.data.decision.review.trace[0].state,"verified");
    assert.equal(decision.data.options.options[1].volumeM3,100);
    assert.equal((await call(decisionPath,stranger.cookie)).status,404);
    assert.equal((await call("/api/v1/collaboration/daily",stranger.cookie)).data.priorities.length,0);
    assert.deepEqual(archived.manifest.fieldSources.map((row:{value:number})=>row.value),[3]);
    assert.match(archived.manifest.fieldSources[0].resolution,/0,625/);
    assert.equal((await call(detail,stranger.cookie)).status,404);
    const replay=await call(endpoint+"/replay?asOf="+initial.issuedOn,owner.cookie);
    assert.equal(replay.status,200,JSON.stringify(replay.data));
    assert.equal(replay.data.replay.mode,"current_method_historical_inputs");
    assert.equal(replay.data.replay.result.water.depletionMm,58);
    assert.equal(replay.data.replay.result.outlook[0].physicalMm,63);
    assert.equal((await call(endpoint+"/replay?asOf="+addDays(initial.issuedOn,-10),owner.cookie)).status,422);
    assert.equal((await call(endpoint+"/replay?asOf="+initial.issuedOn,stranger.cookie)).status,404);
    const scenario={reportId:saved.data.report.id,horizon:3,rainPercent:75,irrigation:[{date:addDays(initial.issuedOn,1),grossMm:10}]};
    const compared=await call(endpoint+"/scenarios",owner.cookie,scenario);
    assert.equal(compared.status,200,JSON.stringify(compared.data));
    assert.equal(compared.data.scenario.baseline.depletionMm,73);
    assert.equal(compared.data.scenario.alternative.depletionMm,65);
    assert.equal(compared.data.scenario.difference.waterM3,100);
    assert.equal((await call(endpoint+"/scenarios",owner.cookie,{...scenario,irrigation:[{date:initial.issuedOn,grossMm:10}]})).status,422);
    assert.equal((await call(endpoint+"/scenarios",stranger.cookie,scenario)).status,404);
    const target=addDays(initial.issuedOn,1);
    await saveSource(initial.source("irrigation","date,gross_mm\n"+target+",0",target,target+"T08:00:00.000Z"));
    await saveSource(initial.source("moisture","date,top_cm,bottom_cm,moisture,unit\n"+target+",0,100,22,%",target,target+"T08:30:00.000Z"));
    const refresh=await call(endpoint+"/refresh",owner.cookie,{});
    assert.equal(refresh.status,200,JSON.stringify(refresh.data));
    assert.equal(refresh.data.matches.length,1);
    assert.equal(refresh.data.decisionChange.reportId,saved.data.report.id);
    assert.equal(refresh.data.decisionChange.previousTitle,"Toprak nemini kontrol et");
    assert.equal(refresh.data.report.result.monitoring.horizons[0].state,"needs_data");
    assert.equal(refresh.data.report.result.monitoring.horizons[0].recent.count,1);
    assert.equal(refresh.data.matches[0].physicalMm,63);
    const followed = (await call(decisionPath,owner.cookie)).data.decision;
    assert.equal(followed.outcomes[0].result.physicalMm,63);
    assert.equal(followed.replayVerified,true);
    const newest = (await call("/api/v1/collaboration/fields/" + field.id,owner.cookie)).data.decision;
    assert.equal(newest.previous.id,saved.data.report.id);
    const oldDraft = await call("/api/v1/assistant/proposals",owner.cookie,{
      kind:"task",payload:{name:"Verify soil",date,fieldId:field.id,decisionId:saved.data.report.id},
    });
    assert.equal(oldDraft.status,201);
    assert.equal((await call("/api/v1/assistant/proposals/"+oldDraft.data.id+"/confirm",owner.cookie,{})).status,409);
    assert.ok(Math.abs(refresh.data.matches[0].observedMm-80)<1e-6);
    assert.equal((await call(endpoint+"?asOf="+initial.issuedOn,owner.cookie)).data.matches.length,0);
    const request={season:initial.season,cutoff:target,reason:"Fixture expert decision before independent review",limits};
    const attempts=await Promise.all(Array.from({length:20},()=>call(endpoint+"/backtests",owner.cookie,request)));
    assert.ok(attempts.every(entry=>entry.status===202),JSON.stringify(attempts.filter(entry=>entry.status!==202)));
    const id=attempts[0]!.data.job.id;
    assert.equal(new Set(attempts.map(entry=>entry.data.job.id)).size,1);
    assert.equal((await call(endpoint+"/backtests",owner.cookie,{...request,limits:{...limits,minimumGainMm:4}})).status,409);
    const first=await scoped(store,org,tx=>claimJob(tx,org,id));
    assert.ok(first);
    await scoped(store,org,tx=>tx.query("update terra_brain.jobs set lease_until=now()-interval '1 second' where org_id=$1 and id=$2",[org,id]));
    await Promise.all([workOne(store,org,id),workOne(store,org,id)]);
    assert.equal(await handleJob(store,first!),"superseded");
    assert.equal((await call(endpoint+"/backtests",owner.cookie)).data.job.result.results[0].status,"needs_data");
    const notifications=await scoped(store,org,async tx=>(await tx.query("select id from farm_notifications where user_id=$1 and job_id=$2",[org,id])).rows);
    assert.equal(notifications.length,1);
    const passphrase="isolated water pilot restoration fixture only";
    const backup=await encryptedBackup(store,passphrase);
    const restored=await createStore({migrate:true});
    try {
      await restoreEncryptedBackup(restored,backup.bytes,passphrase);
      const durable=await scoped(restored,org,async tx=>{
        const [row]=(await tx.query(`select (select count(*) from field_learning.pilot_reports where org_id=$1) as reports,
          (select count(*) from field_learning.pilot_matches where org_id=$1) as matches,
          (select count(*) from field_learning.pilot_protocols where org_id=$1) as protocols,
          (select digest from field_learning.pilot_reports where id=$2) as digest`,[org,saved.data.report.id])).rows;
        return row;
      });
      assert.equal(Number(durable?.reports),2);
      assert.equal(Number(durable?.matches),1);
      assert.equal(Number(durable?.protocols),1);
      assert.equal(durable?.digest,saved.data.report.digest);
    } finally {await restored.close();}
    const previousStore=await createStore({migrate:true});
    try {
      await restoreEncryptedBackup(previousStore,legacyBackup(backup.bytes,passphrase),passphrase);
      const [row]=await scoped(previousStore,org,async tx=>(await tx.query(`select
        (select count(*) from field_learning.pilot_reports where org_id=$1) as pilots,
        (select count(*) from terra_brain.datasets where org_id=$1) as datasets`,[org])).rows);
      assert.equal(Number(row?.pilots),0);
      assert.equal(Number(row?.datasets),6);
    } finally {await previousStore.close();}
    const before=addDays(initial.issuedOn,-1);
    const intakeHeader="date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c";
    await saveSource(initial.source("weather",[intakeHeader,before+",5,2,1,20",initial.issuedOn+",5,0,1,20",
      target+",6,0,1,20"].join("\n"),target,target+"T12:00:00.000Z"));
    await saveSource(initial.source("irrigation",["date,gross_mm",before+",0",initial.issuedOn+",0",target+",0"].join("\n"),
      target,target+"T12:00:00.000Z"));
    await call(endpoint+"/refresh",owner.cookie,{});
    await call(endpoint+"/refresh",owner.cookie,{});
    const autoJobs=await scoped(store,org,async tx=>(await tx.query("select id from terra_brain.jobs where org_id=$1 and key like 'pilot-balance:%'",[org])).rows);
    assert.equal(autoJobs.length,1);
    await workOne(store,org,String(autoJobs[0]?.id));
    const updated=await call(endpoint+"/refresh",owner.cookie,{});
    assert.equal(updated.data.report.result.water.day,target);
    assert.equal(updated.data.report.result.water.depletionMm,64);
    const assets=initial.input.sources.slice(0,2).map(item=>({kind:item.kind,label:item.kind+".csv",
      source:"Toplu veri paketi test kaynağı",measurementMethod:"Paket testi",observedOn:initial.issuedOn,
      origin:"measurement",permissionConfirmed:true,csv:item.kind==="soil" ?
        "field_capacity,wilting_point,root_depth_m,initial_depletion_mm,unit\n31,15,1,50,%" :
        "date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c\n"+before+",4,2,1,20\n"+initial.issuedOn+",5,0,1,20"}));
    const intake={season:initial.season,geometryVersion:revision,files:assets};
    const checked=await call(endpoint+"/intake",owner.cookie,{...intake,mode:"check"});
    assert.equal(checked.status,200,JSON.stringify(checked.data));
    assert.equal(checked.data.review.ready,true);
    assert.equal(checked.data.review.quality.balanced,false);
    assert.equal((await call(endpoint+"/intake",stranger.cookie,{...intake,mode:"check"})).status,404);
    assert.equal((await call(endpoint+"/intake",owner.cookie,{...intake,mode:"save",checkedDigest:"0".repeat(64)})).status,409);
    const confirm={...intake,mode:"save",checkedDigest:checked.data.review.digest};
    const importJobs=await Promise.all(Array.from({length:3},()=>call(endpoint+"/intake",owner.cookie,confirm)));
    assert.ok(importJobs.every(entry=>entry.status===202),JSON.stringify(importJobs));
    const importId=importJobs[0]!.data.job.id;
    assert.equal(new Set(importJobs.map(item=>item.data.job.id)).size,1);
    await workOne(store,org,importId);
    const record=await scoped(store,org,async tx=>(await tx.query("select output from terra_brain.jobs where org_id=$1 and id=$2",[org,importId])).rows[0]);
    assert.equal((record?.output as {datasets:unknown[]}).datasets.length,2);

    const candidates=[uid(),uid()];
    await scoped(store,org,async tx=>{
      for (const candidate of candidates) await tx.query(`insert into terra_brain.jobs
        (id,org_id,field_id,actor_id,legacy,season,geometry_version,kind,key,request_digest,manifest,state,output,ended_at)
        values($1,$2,$3,$4,false,$5,$6,'pilot_backtest',$1,$1,$7::jsonb,'succeeded',$8::jsonb,now())`,
        [candidate,org,field.id,scope.actor,initial.season,revision,
          JSON.stringify({method:backtestMethod,truncated:false,cases:[]}),
          JSON.stringify({results:[{status:"review_ready",horizon:1,interval:{radiusMm:2},etScale:1.05}]})]);
    });
    const models=endpoint+"/models";
    const choose=(action:string,revision:number,jobId?:string)=>({action,revision,
      reason:"Controlled registry audit "+action+(jobId??""),...(jobId && {jobId})});
    assert.equal((await call(models,stranger.cookie)).status,404);
    assert.equal((await call(models,owner.cookie,choose("activate",0,id))).status,422);
    assert.equal((await call(models,owner.cookie,choose("rollback",0,candidates[0]))).status,422);
    const firstChoice=choose("activate",0,candidates[0]);
    assert.equal((await call(models,owner.cookie,firstChoice)).data.revision,1);
    assert.equal((await call(models,owner.cookie,firstChoice)).data.revision,1);
    assert.equal((await call(models,owner.cookie,choose("activate",0,candidates[1]))).status,409);
    assert.equal((await call(models,owner.cookie,choose("activate",1,candidates[1]))).data.current.jobId,candidates[1]);
    assert.equal((await call(models,owner.cookie,choose("rollback",2,candidates[0]))).data.current.jobId,candidates[0]);
    const stopped=await call(models,owner.cookie,choose("pause",3));
    assert.equal(stopped.data.current.action,"pause");
    assert.deepEqual(stopped.data.history.map((item:{action:string})=>item.action),["pause","rollback","activate","activate"]);
  } finally {
    for (const [key,value] of [["AGROMAX_FIELD_LEARNING_ENABLED",old.on],["AGROMAX_WATER_PILOT_ENABLED",old.pilot],["AGROMAX_WATER_PILOT_ORGS",old.orgs]] as const)
      if (value===undefined) delete process.env[key]; else process.env[key]=value;
    await store.close();
  }
});
