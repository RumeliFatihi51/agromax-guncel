import {makeCropConfiguration} from "./crop-intelligence/catalog";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../db/store";
import { scoped } from "../terra-brain/service";
import { addDays } from "./water-pilot";
import { collectPeers,regionalBacktest,cohortKey,profileFor } from "./regional-intelligence-engine";
import { seedEarthField } from "./earth-fixture";
import { changeRegionalConsent,enrollRegional,reviewRegional,regionalField,regionalTriage,workRegionalIntelligence } from "./regional-intelligence-store";
import { fixtureCases,referenceFarms,regionalBox,seedRegionalFixtures } from "./regional-intelligence-fixture";
import { geometryHash } from "../../server/analysis-jobs.js";

test("frozen signals decay, matching conditions remain strict and independent false alarms block publication",()=>{
  const now=new Date(),{donors,evaluation,current}=fixtureCases(now);
  const source=donors.at(-1)!;
  const known=collectPeers(source.cohort,current,donors);
  assert.equal(known.members.length,8);
  assert.equal(known.summary?.businessBand,"6–10");
  const currentDonors=donors.slice(-8);
  assert.equal(collectPeers(source.cohort,current,currentDonors.map(row=>({...row,org:source.org}))).summary,null);
  assert.equal(collectPeers(source.cohort,current,currentDonors.slice(0,5)).summary,null);
  assert.equal(collectPeers(source.cohort,current,currentDonors.map(row=>({...row,reviewedAt:current+"T01:00:00.000Z"}))).summary,null);
  const stale=currentDonors.map(row=>({...row,outcome:{...row.outcome!,day:addDays(current,-8)}}));
  assert.equal(collectPeers(source.cohort,current,stale).summary,null);
  for(const profile of [{...source.profile,soil:"clay" as const},{...source.profile,irrigation:"light"},
    {...source.profile,stage:"late"},{...source.profile,heat:"warm"},{...source.profile,rain:"wet"}])
    assert.equal(collectPeers(cohortKey(profile),current,currentDonors).summary,null);
  const result=regionalBacktest([...donors,...evaluation],now.toISOString());
  assert.equal(result.state,"eligible");
  assert.equal(result.additionalHits,18);
  assert.equal(result.daysAheadOnAdditionalHits,3);
  assert.equal(result.metrics.regional.falseAlarm,0);
  assert.equal(regionalBacktest([...donors,...evaluation.map(row=>({...row,cohort:source.cohort}))],now.toISOString()).state,"suppressed");
  assert.equal(regionalBacktest([...donors,...evaluation],now.toISOString(),true).state,"needs_data");
});

test("200 farms / 1000 parcels isolate raw records, seal weekly cohorts, and immediately honor withdrawal", {timeout:120000},async()=>{
  const url=process.env.AGROMAX_TEST_REGIONAL_POSTGRES;
  if(url){
    const target=new URL(url);
    assert.ok(["localhost","127.0.0.1","[::1]"].includes(target.hostname)&&
      /^\/agromax_regional_test(?:_[a-z0-9]+)?$/.test(target.pathname),
      "Use a disposable agromax_regional_test database on loopback.");
    assert.equal(process.env.AGROMAX_POSTGRES_DRIVER,"pg");
  }
  const store=await createStore({migrate:true,url});
  const org="1".repeat(32),field="2".repeat(32),geometry=geometryHash(regionalBox),now=new Date();
  try{
    await store.raw.query("insert into organizations(id,name) values($1,'Recipient')",[org]);
    await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",
      [field,org,JSON.stringify({name:"Recipient field",geometry:regionalBox})]);
    const {target}=await seedRegionalFixtures(store,org,field,now,true);
    assert.equal(Number((await store.raw.query("select count(*) as n from farm_records")).rows[0]?.n),1001);
    assert.equal(await workRegionalIntelligence(store,org,now),true);
    assert.equal(await workRegionalIntelligence(store,org,now),false);
    const result=await scoped(store,org,tx=>regionalField(tx,org,field,geometry,now));
    assert.equal(result.alert?.kind,"water_stress");
    assert.equal(result.cluster?.businessBand,"6–10");
    for(const donor of referenceFarms)assert.ok(!JSON.stringify(result).includes(donor));
    assert.ok(!JSON.stringify(result).includes("ISOLATED REGIONAL FIXTURE"));
    assert.ok(!JSON.stringify(result).includes('"block"'));
    assert.ok(!JSON.stringify(result).includes("coordinates"));
    const repeat=await scoped(store,org,tx=>regionalField(tx,org,field,geometry,now));
    assert.equal(repeat.history.length,1);
    assert.equal(repeat.history[0]?.id,target.id);
    const ranking=await scoped(store,org,tx=>regionalTriage(tx,[{farm:org,field,geometry}],[org],now));
    assert.equal(ranking.has(field),true);
    const denied=await scoped(store,org,tx=>regionalTriage(tx,[{farm:org,field,geometry}],[],now));
    assert.equal(denied.size,0);

    await store.raw.query("create role regional_external_fixture noinherit");
    await store.raw.query("grant usage on schema field_learning to regional_external_fixture");
    await store.raw.query("grant select on field_learning.regional_cases,field_learning.regional_weekly,field_learning.regional_consent_history to regional_external_fixture");
    await store.transaction(async tx=>{
      await tx.query("set local role regional_external_fixture");
      await tx.query("select set_config('agromax.terra_org',$1,true)",[org]);
      assert.deepEqual((await tx.query("select distinct org_id from field_learning.regional_cases")).rows,[{org_id:org}]);
      assert.equal((await tx.query("select * from field_learning.regional_weekly")).rows.length,0);
      assert.equal((await tx.query("select * from field_learning.regional_consent_history")).rows.length,1);
    });

    const donor=referenceFarms[0]!;
    await scoped(store,donor,tx=>changeRegionalConsent(tx,donor,"owner",false,1));
    const withdrawn=await scoped(store,org,tx=>regionalField(tx,org,field,geometry,now));
    assert.equal(withdrawn.cluster,null);
    assert.equal(withdrawn.alert,null);
    assert.equal(withdrawn.history.length,1);
    await scoped(store,donor,tx=>changeRegionalConsent(tx,donor,"owner",true,2));
    const renewed=await scoped(store,org,tx=>regionalField(tx,org,field,geometry,now));
    assert.equal(renewed.cluster,null);
    assert.equal((await scoped(store,org,tx=>regionalField(tx,org,field,"a".repeat(64),now))).case,null);
  } finally{await store.close();}
});

test("an enrollment cannot precede consent, or be reviewed before its linked physical measurement",async()=>{
  const store=await createStore({migrate:true});
  const org="9".repeat(32),field="8".repeat(32);
  const today=addDays(new Date().toISOString().slice(0,10),-6);
  const when=(day:string)=>new Date(day+"T19:00:00Z");
  try{
    await store.raw.query("insert into organizations(id,name) values($1,'Verification fixture')",[org]);
    const {geometry}=await seedEarthField(store,org,field,today,27.51,41.25,"Measurement fixture",true);
    const run=(fn:Parameters<typeof scoped>[2])=>scoped(store,org,fn);
    await assert.rejects(run(tx=>enrollRegional(tx,org,field,geometry,"loam","Isolated soil test",when(today))),/paylaşım izni/i);
    await run(tx=>changeRegionalConsent(tx,org,"manager",true,0));
    const id=(await run(tx=>enrollRegional(tx,org,field,geometry,"loam","Isolated soil test",when(today)))) as string;
    await assert.rejects(run(tx=>reviewRegional(tx,org,field,geometry,id,"manager","Agronomist","Checked profile",when(today))),/ölçümü gerekli/i);
    const outcome=await run(tx=>reviewRegional(tx,org,field,geometry,id,"manager","Agronomist","Verified reference",when(addDays(today,4))));
    assert.equal((outcome as {id:string}).id,id);
    await assert.rejects(run(tx=>reviewRegional(tx,org,field,geometry,id,"manager","Agronomist","Duplicate check",when(addDays(today,4)))),/daha önce/);
  }finally{await store.close();}
});


test("regional profiles use registered crop calendars and never silently compare different crops",()=>{
  const input={age:65,soil:"loam" as const,rain:2,gdd:45,irrigation:0,latitude:41.25,longitude:27.51};
  const configuration=makeCropConfiguration("2026-04-01",{profile:"grain-maize-fao56-v1",stages:{
    development:"2026-04-20",mid:"2026-06-01",late:"2026-08-01",end:"2026-09-15",source:"Isolated test calendar",cultivar:"Reference",permission:true}});
  assert.ok(configuration);
  const maize=profileFor({...input,crop:"Dane mısır",configuration,day:"2026-06-10"});
  assert.equal(maize.crop,"grain-maize-fao56-v1");
  assert.equal(maize.stage,"midseason");
  assert.notEqual(cohortKey(maize),cohortKey(profileFor({...input,crop:"winter_wheat"})));
  assert.throws(()=>profileFor({...input,crop:"Dane mısır"}),/takvimi/);
  assert.throws(()=>profileFor({...input,crop:"bilinmeyen"}),/profil/);
});
