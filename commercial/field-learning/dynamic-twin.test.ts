import test from "node:test";
import assert from "node:assert/strict";
import { createCommercialApplication } from "../app";
import { createStore } from "../db/store";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { fingerprint } from "../terra-brain/kernel";
import { runDynamicTwin,twinMethod,twinInput,type TwinSnapshot } from "./dynamic-twin";
import { storeTwinFixture,twinFixture } from "./dynamic-twin-fixture";
import { archiveTwinOutcomes,readTwin,saveTwin } from "./dynamic-twin-store";
import { matchPlanForecast } from "./field-evidence/actuals";

test("twin compares fixed initial conditions, physical conservation, tariff bounds and restricted schedules",()=>{
  const study=twinFixture("2025-05-15");
  const snapshot:TwinSnapshot={method:twinMethod,geometry:study.revision,season:study.study.season,synthetic:false,
    input:study.input,forecast:study.result.forecast!,discovery:null,initialSource:study.result.sourceRunId!};
  const result=runDynamicTwin(snapshot);
  assert.equal(result.state,"ready");
  if(result.state!=="ready") return;
  const first=result.options.find(row=>row.key==="day-0")!;
  assert.equal(first.volumeM3,200);
  assert.equal(first.bill?.waterMinor,40_000);
  assert.equal(first.bill?.energyMinor,2000);
  assert.equal(first.bill?.laborMinor,24000);
  assert.equal(first.bill?.totalMinor,66500);
  assert.ok(first.traces.every(trace=>trace.verified));
  assert.equal(result.options.find(row=>row.key==="none")!.traces[0]!.rows[0]!.depletionMm,63);
  assert.equal(result.options.length,10);
  assert.equal(fingerprint(runDynamicTwin(JSON.parse(JSON.stringify(snapshot)))),fingerprint(result));
  const tight=runDynamicTwin({...snapshot,input:{...snapshot.input,availableOffsets:[2],maxWaterM3:100}});
  assert.equal(tight.state,"ready");
  if(tight.state==="ready") {
    assert.ok(tight.options.find(row=>row.key==="day-0")!.excluded.includes("unavailable_day"));
    assert.equal(tight.options.find(row=>row.key==="day-2")!.excluded[0],"water_limit");
  }
  const missing=runDynamicTwin({...snapshot,forecast:{...snapshot.forecast,future:{...snapshot.forecast.future,rows:snapshot.forecast.future.rows.slice(0,3)}}});
  assert.equal(missing.state,"weather_gap");
  const noTariff=runDynamicTwin({...snapshot,input:{...snapshot.input,tariff:null,goal:"save_money"}});
  assert.equal(noTariff.state,"ready");
  if(noTariff.state==="ready") assert.equal(noTariff.advice,null);
  assert.equal(twinInput.safeParse({...study.input,availableOffsets:[2,2]}).success,false);
});

test("shared scenario API persists exact runs, Filiz binds to them, and observed outcomes preserve source versions",async()=>{
  const prior=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const store=await createStore({migrate:true});
  try {
    const origin="http://localhost:5180";
    const app=await createCommercialApplication({store,baseURL:origin,secret:"dynamic-twin-isolated-long-secret",rateLimit:false,enforceQuota:false});
    async function call(path:string,cookie="",body?:unknown) {
      const response=await app.handle(new Request(origin+path,{method:body===undefined?"GET":"POST",
        headers:{Origin:origin,Cookie:cookie,"Content-Type":"application/json"},
        ...(body!==undefined&&{body:JSON.stringify(body)})}));
      return {status:response.status,data:await response.json(),cookie:response.headers.getSetCookie().map(value=>value.split(";")[0]).join("; ")};
    }
    const owner=(await call("/api/guest","",{})).cookie;
    const outsider=(await call("/api/guest","",{})).cookie;
    const boot=(await call("/api/v1/bootstrap",owner)).data;
    const org=boot.organizations[0].id;
    const field=uid();
    const sample=twinFixture("2025-05-15",true);
    await scoped(store,org,tx=>storeTwinFixture(tx,org,field,sample));
    const path="/api/v1/fields/"+field+"/learning/dynamic-twin";
    const source=await call(path,owner);
    assert.equal(source.data.source.report,sample.report,JSON.stringify(source.data));
    const saved=await call(path,owner,sample.input);
    assert.equal(saved.status,200,JSON.stringify(saved.data));
    assert.equal(saved.data.run.verified,true);
    assert.equal(saved.data.run.manifest.synthetic,true);
    assert.equal((await call(path,owner,sample.input)).data.id,saved.data.id);
    assert.equal((await call(path+"/"+saved.data.id,outsider)).status,404);
    assert.equal((await call(path,owner,{...sample.input,report:uid()})).status,409);
    const brief=await call("/api/v1/assistant/brief?screen=economics&fieldId="+field+"&twinRun="+saved.data.id,owner);
    assert.equal(brief.status,200);
    assert.ok(brief.data.findings.some((item:{fact?:{source:string}})=>item.fact?.source==="dynamic-twin:"+saved.data.id));

    const historical=twinFixture("2025-05-15");
    const second=uid();
    const scope={org,field:second,geometry:historical.revision,actor:"isolated-worker"};
    const issued=historical.study.issuedOn+"T05:00:00.000Z";
    await scoped(store,org,async tx=>{
      await storeTwinFixture(tx,org,second,historical);
      const created=await saveTwin(tx,scope,historical.input,issued);
      assert.equal(created.state,"ready");
      if(created.state!=="ready") return;
      assert.equal((await readTwin(tx,scope,created.id,issued)).active,true);
      await tx.query(`insert into field_learning.pilot_reports(id,org_id,field_id,geometry,season,digest,issued_at,synthetic,manifest,result)
        select $1,org_id,field_id,geometry,season,$2,$3::timestamptz,synthetic,manifest||'{"refresh":true}'::jsonb,result
        from field_learning.pilot_reports where id=$4`,[uid(),fingerprint([{refresh:true},historical.result,historical.review]),
        "2025-05-15T06:00:00Z",historical.report]);
      assert.equal((await readTwin(tx,scope,created.id,"2025-05-15T07:00:00Z")).active,false);
      const day="2025-05-16";
      const reading=historical.study.source("moisture",`date,top_cm,bottom_cm,moisture,unit\n${day},0,100,24,%`,day,day+"T23:00:00Z");
      const log=historical.study.source("irrigation",`date,gross_mm\n${day},0`,day,day+"T23:00:00Z");
      for(const source of [historical.study.input.sources[0]!,reading,log])
        await tx.query(`insert into terra_brain.datasets(id,org_id,field_id,season,geometry_version,kind,digest,metadata,rows,created_at)
          values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10)`,[source.id,org,second,historical.study.season,
          historical.revision,source.kind,source.digest,JSON.stringify(source.metadata),JSON.stringify(source.rows),source.availableAt]);
      const now="2025-05-17T10:00:00Z";
      await archiveTwinOutcomes(tx,scope,now);
      const first=await readTwin(tx,scope,created.id,now);
      const row=first.outcomes.find(item=>item.option==="none");
      assert.equal(row?.measurement,reading.id);
      assert.equal(row?.predictedMm,63);
      assert.ok(Math.abs(row!.errorMm-3)<1e-6);
      assert.equal(first.outcomes.some(item=>item.option==="day-0"),false);
      const frozen={run:created.id,option:"none",resultDigest:first.resultDigest,issued:first.manifest.forecast.issuedOn,
        validDays:first.result.dates,season:first.season,rootDepthCm:100,bridgeDay:null};
      assert.equal((await matchPlanForecast(tx,scope,frozen,issued)).state,"needs_root_profile_and_irrigation_log");
      const comparison=await matchPlanForecast(tx,scope,frozen,now);
      assert.equal(comparison.state,"matched");
      assert.ok(comparison.matches.some(item=>item.measurement===reading.id));
      assert.equal((await matchPlanForecast(tx,scope,{...frozen,resultDigest:"f".repeat(64)},now)).state,"forecast_unverified");
      await archiveTwinOutcomes(tx,scope,now);
      assert.equal((await readTwin(tx,scope,created.id,now)).outcomeHistory.length,first.outcomes.length);
    });
  } finally {
    if(prior===undefined) delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=prior;
    await store.close();
  }
});
